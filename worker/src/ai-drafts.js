import { classifyLocation, ARTICLE_LOCATIONS } from '../../location.js';
import { GeminiApiError, generateGeminiDraft, resolveGeminiModel, validateGeminiDraft } from './gemini.js';

export class AiDraftWorkflowError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'AiDraftWorkflowError';
    this.status = status;
  }
}

const now = () => new Date();
const adminRoles = new Set(['SUPER_ADMIN', 'ADMIN']);

async function writeAudit(db, user, action, articleId, draftId) {
  await db.collection('audit_logs').insertOne({
    _id: crypto.randomUUID(), userId: user?.id || null, action, entity: 'article',
    entityId: articleId, details: { draftId }, createdAt: now()
  });
}

export async function createWorkerAiDraft({
  db, article, env, user, categories, fetchImpl = fetch
}) {
  if (!env.GEMINI_API_KEY) throw new GeminiApiError('NOT_CONFIGURED', 'Gemini API server secret configured नहीं है।', 503);
  const model = resolveGeminiModel(env.AI_MODEL);
  const classification = classifyLocation(`${article.title}\n${article.body}`);
  const trustedLocation = ARTICLE_LOCATIONS.includes(classification.location) && classification.location !== 'Unknown'
    ? classification.location
    : ARTICLE_LOCATIONS.includes(article.location) ? article.location : 'Unknown';
  const draft = await generateGeminiDraft({
    article, apiKey: env.GEMINI_API_KEY, model, categories,
    locations: ARTICLE_LOCATIONS, trustedLocation, fetchImpl
  });
  const record = {
    _id: crypto.randomUUID(), articleId: article._id, provider: 'gemini', model, draft,
    createdAt: now(), updatedAt: now(), status: 'NEEDS_EDITOR_REVIEW'
  };
  await db.collection('ai_drafts').insertOne(record);
  await writeAudit(db, user, 'ai_draft_generated', article._id, record._id);
  return record;
}

export async function getPendingWorkerAiDraft(db, articleId) {
  const rows = await db.collection('ai_drafts').find({
    articleId, status: { $in: ['NEEDS_EDITOR_REVIEW', 'APPROVING'] }
  }).sort({ createdAt: -1 }).limit(1).toArray();
  return rows[0] || null;
}

export async function editWorkerAiDraft({ db, record, draft, categories, user }) {
  if (!record) throw new AiDraftWorkflowError('AI draft नहीं मिला।', 404);
  if (record.status !== 'NEEDS_EDITOR_REVIEW') throw new AiDraftWorkflowError('यह draft अब edit नहीं किया जा सकता।', 409);
  let normalized;
  try {
    normalized = validateGeminiDraft(draft, { categories, locations: ARTICLE_LOCATIONS });
  } catch (error) {
    if (error instanceof GeminiApiError) throw new AiDraftWorkflowError(error.message, 400);
    throw error;
  }
  const updated = await db.collection('ai_drafts').updateOne(
    { _id: record._id, status: 'NEEDS_EDITOR_REVIEW' },
    { $set: { draft: normalized, updatedAt: now() } }
  );
  if (!updated.matchedCount) throw new AiDraftWorkflowError('Draft review के दौरान बदल गया है। Refresh करके पुनः प्रयास करें।', 409);
  await writeAudit(db, user, 'ai_draft_edited', record.articleId, record._id);
  return db.collection('ai_drafts').findOne({ _id: record._id });
}

export async function transitionWorkerAiDraft({ db, record, status, user, categories, sensitive }) {
  if (!record) throw new AiDraftWorkflowError('AI draft नहीं मिला।', 404);
  if (!adminRoles.has(user?.role)) throw new AiDraftWorkflowError('इस कार्रवाई की अनुमति नहीं है।', 403);
  if (!['APPROVED', 'REJECTED'].includes(status)) throw new AiDraftWorkflowError('अमान्य AI draft status।', 400);
  if (!['NEEDS_EDITOR_REVIEW', 'APPROVING'].includes(record.status)) {
    throw new AiDraftWorkflowError('यह AI draft पहले ही review हो चुका है।', 409);
  }

  if (status === 'REJECTED') {
    if (record.status !== 'NEEDS_EDITOR_REVIEW') throw new AiDraftWorkflowError('यह draft review के दौरान approve हो रहा है।', 409);
    await db.collection('ai_drafts').updateOne(
      { _id: record._id, status: 'NEEDS_EDITOR_REVIEW' },
      { $set: { status: 'REJECTED', updatedAt: now() } }
    );
    await writeAudit(db, user, 'ai_draft_rejected', record.articleId, record._id);
    return { draft: await db.collection('ai_drafts').findOne({ _id: record._id }) };
  }

  const article = await db.collection('articles').findOne({ _id: record.articleId });
  if (!article) throw new AiDraftWorkflowError('मूल खबर अब उपलब्ध नहीं है।', 409);
  let draft;
  try {
    draft = validateGeminiDraft(record.draft, { categories, locations: ARTICLE_LOCATIONS });
  } catch (error) {
    if (error instanceof GeminiApiError) throw new AiDraftWorkflowError('AI draft को approve करने से पहले सभी fields सही करें।', 409);
    throw error;
  }
  const verifiedForApproval = article.status === 'VERIFIED' ||
    (article.status === 'APPROVED' && article.aiDraftId === record._id && Boolean(article.verified));
  if (sensitive.test(`${article.title} ${article.body} ${draft.headline} ${draft.body}`) && !verifiedForApproval) {
    throw new AiDraftWorkflowError('संवेदनशील खबर के लिए पहले संपादक द्वारा स्रोत और तथ्यों का verification जरूरी है।', 422);
  }

  if (record.status === 'NEEDS_EDITOR_REVIEW') {
    const claimed = await db.collection('ai_drafts').updateOne(
      { _id: record._id, status: 'NEEDS_EDITOR_REVIEW' },
      { $set: { status: 'APPROVING', updatedAt: now() } }
    );
    if (!claimed.matchedCount) throw new AiDraftWorkflowError('यह draft किसी अन्य reviewer ने बदल दिया है।', 409);
  }

  const updated = await db.collection('articles').updateOne(
    { _id: article._id, status: article.status },
    { $set: {
      title: draft.headline, slug: `${draft.headline.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 75) || 'news'}-${crypto.randomUUID().slice(0, 8)}`,
      summary: draft.summary, body: draft.body, seoTitle: draft.seoTitle, seoDescription: draft.seoDescription,
      category: draft.category, location: draft.location, status: 'APPROVED', verified: true,
      aiDraftId: record._id, updatedAt: now()
    } }
  );
  if (!updated.matchedCount) throw new AiDraftWorkflowError('मूल खबर बदल गई है। Refresh करके पुनः प्रयास करें।', 409);
  const finalized = await db.collection('ai_drafts').updateOne(
    { _id: record._id, status: 'APPROVING' },
    { $set: { status: 'APPROVED', updatedAt: now() } }
  );
  if (!finalized.matchedCount) throw new AiDraftWorkflowError('Draft approval पूरा नहीं हुआ। Refresh करके approval दोबारा जाँचें।', 409);
  await writeAudit(db, user, 'ai_draft_approved', article._id, record._id);
  return {
    draft: await db.collection('ai_drafts').findOne({ _id: record._id }),
    article: await db.collection('articles').findOne({ _id: article._id })
  };
}
