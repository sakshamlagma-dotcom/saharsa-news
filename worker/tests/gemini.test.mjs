import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerAiDraft, editWorkerAiDraft, transitionWorkerAiDraft } from '../src/ai-drafts.js';
import { GeminiApiError, generateGeminiDraft } from '../src/gemini.js';
import { executeBulkArticleAction } from '../src/index.js';

const categories = ['सहरसा', 'राजनीति', 'अपराध', 'शिक्षा', 'रोजगार', 'स्वास्थ्य', 'खेल', 'व्यापार', 'गांव की खबरें', 'सरकारी योजनाएं', 'बिहार', 'देश', 'मौसम', 'अन्य'];
const generated = {
  headline: 'सहरसा के विद्यालय में नई पहल शुरू',
  summary: 'विद्यालय में शुरू हुई पहल का स्रोत-आधारित सारांश।',
  body: 'सहरसा के विद्यालय में नई पहल शुरू हुई। उपलब्ध स्रोत में कार्यक्रम का संक्षिप्त विवरण दिया गया है।',
  seoTitle: 'सहरसा विद्यालय की नई पहल',
  seoDescription: 'सहरसा के विद्यालय में शुरू हुई नई पहल की जानकारी।',
  category: 'शिक्षा',
  location: 'Supaul',
  needsVerification: ['कार्यक्रम की तारीख मूल स्रोत से जाँचें।']
};
const jsonResponse = value => new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }]
}), { status: 200, headers: { 'content-type': 'application/json' } });

class Collection {
  constructor(rows = []) { this.rows = rows; }
  async findOne(query = {}) {
    return this.rows.find(row => Object.entries(query).every(([key, value]) => {
      if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(row[key]);
      return row[key] === value;
    })) || null;
  }
  async insertOne(document) {
    const row = structuredClone(document);
    this.rows.push(row);
    return { insertedId: row._id };
  }
  async updateOne(query, update) {
    const row = await this.findOne(query);
    if (!row) return { matchedCount: 0 };
    Object.assign(row, structuredClone(update.$set || {}));
    return { matchedCount: 1 };
  }
  async deleteOne(query) {
    const index = this.rows.findIndex(row => Object.entries(query).every(([key, value]) => row[key] === value));
    if (index < 0) return { deletedCount: 0 };
    this.rows.splice(index, 1);
    return { deletedCount: 1 };
  }
  find(query = {}) {
    let rows = this.rows.filter(row => Object.entries(query).every(([key, value]) => {
      if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(row[key]);
      return row[key] === value;
    }));
    return {
      sort() { rows = [...rows].reverse(); return this; },
      limit(count) { rows = rows.slice(0, count); return this; },
      async toArray() { return structuredClone(rows); }
    };
  }
}

function makeDb(article) {
  const collections = {
    articles: new Collection([structuredClone(article)]),
    ai_drafts: new Collection(),
    audit_logs: new Collection()
  };
  return {
    collections,
    collection(name) { return collections[name] ||= new Collection(); }
  };
}

test('Gemini requests are grounded, validated, and persisted for Worker human review', async () => {
  const article = {
    _id: 'worker-article-1', title: 'सहरसा में विद्यालय की पहल',
    body: 'सहरसा जिले के विद्यालय में नई शैक्षणिक पहल शुरू हुई। स्रोत ने कार्यक्रम का विवरण दिया है।',
    sourceName: 'Test Feed', sourceUrl: 'https://news.example.test/saharsa-school',
    category: 'शिक्षा', location: 'Saharsa Sadar', status: 'NEEDS_VERIFICATION'
  };
  const db = makeDb(article);
  let requestUrl = '';
  let requestOptions;
  const record = await createWorkerAiDraft({
    db, article, env: { GEMINI_API_KEY: 'test-gemini-secret' }, categories,
    user: { id: 'editor-1', role: 'EDITOR' },
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return jsonResponse(generated);
    }
  });

  assert.match(requestUrl, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(requestOptions.headers['x-goog-api-key'], 'test-gemini-secret');
  assert.equal(requestOptions.body.includes('test-gemini-secret'), false);
  assert.match(JSON.parse(requestOptions.body).contents[0].parts[0].text, /कोई नाम, तारीख.*न गढ़ो/s);
  assert.equal(record.status, 'NEEDS_EDITOR_REVIEW');
  assert.equal(record.draft.location, 'Saharsa Sadar', 'event location is anchored to the existing deterministic classifier');
  assert.equal(record.draft.seoTitle, generated.seoTitle);
  assert.equal(db.collections.ai_drafts.rows.length, 1);
  assert.equal(db.collections.audit_logs.rows[0].action, 'ai_draft_generated');

  const updated = await editWorkerAiDraft({
    db, record, draft: { ...record.draft, headline: 'संपादित हिंदी हेडलाइन' },
    categories, user: { id: 'editor-1', role: 'EDITOR' }
  });
  assert.equal(updated.draft.headline, 'संपादित हिंदी हेडलाइन');

  await assert.rejects(
    transitionWorkerAiDraft({ db, record: updated, status: 'APPROVED', user: { role: 'EDITOR' }, categories, sensitive: /दुर्घटना/ }),
    error => error.status === 403
  );
  const approved = await transitionWorkerAiDraft({
    db, record: updated, status: 'APPROVED', user: { id: 'admin-1', role: 'ADMIN' }, categories, sensitive: /दुर्घटना/
  });
  assert.equal(approved.draft.status, 'APPROVED');
  assert.equal(approved.article.status, 'APPROVED');
  assert.equal(approved.article.seoTitle, generated.seoTitle);
  assert.equal(approved.article.aiDraftId, updated._id);
  assert.equal(approved.article.publishedAt, undefined, 'approval does not publish the article');
});

test('sensitive Worker drafts stay unapproved until the source is verified; rejection leaves source unchanged', async () => {
  const article = {
    _id: 'worker-accident-1', title: 'सहरसा में सड़क दुर्घटना',
    body: 'स्रोत में दुर्घटना का संक्षिप्त विवरण है।', sourceName: 'Test Feed',
    sourceUrl: 'https://news.example.test/accident', category: 'अपराध',
    location: 'Saharsa Sadar', status: 'NEEDS_VERIFICATION'
  };
  const db = makeDb(article);
  const record = await createWorkerAiDraft({
    db, article, env: { GEMINI_API_KEY: 'test-secret' }, categories,
    user: { id: 'editor-1' }, fetchImpl: async () => jsonResponse({ ...generated, headline: 'सड़क दुर्घटना का स्रोत आधारित विवरण' })
  });
  await assert.rejects(
    transitionWorkerAiDraft({ db, record, status: 'APPROVED', user: { role: 'ADMIN' }, categories, sensitive: /दुर्घटना/ }),
    error => error.status === 422
  );
  assert.equal(db.collections.articles.rows[0].status, 'NEEDS_VERIFICATION');

  db.collections.articles.rows[0].status = 'VERIFIED';
  const approved = await transitionWorkerAiDraft({
    db, record, status: 'APPROVED', user: { role: 'ADMIN' }, categories, sensitive: /दुर्घटना/
  });
  assert.equal(approved.article.status, 'APPROVED');

  const secondArticle = { ...article, _id: 'worker-article-2', title: 'विद्यालय की नई योजना', body: 'विद्यालय में नई योजना के बारे में स्रोत विवरण।', status: 'NEEDS_VERIFICATION' };
  db.collections.articles.rows.push(structuredClone(secondArticle));
  const second = await createWorkerAiDraft({
    db, article: secondArticle,
    env: { GEMINI_API_KEY: 'test-secret' }, categories, user: { role: 'EDITOR' },
    fetchImpl: async () => jsonResponse({ ...generated, headline: 'विद्यालय की नई योजना' })
  });
  const rejected = await transitionWorkerAiDraft({
    db, record: second, status: 'REJECTED', user: { role: 'SUPER_ADMIN' }, categories, sensitive: /दुर्घटना/
  });
  assert.equal(rejected.draft.status, 'REJECTED');
  assert.equal(db.collections.articles.rows.find(row => row._id === 'worker-article-2').status, 'NEEDS_VERIFICATION');
});

test('Gemini errors expose safe timeout, quota, network, invalid-response, and missing-secret outcomes', async () => {
  const request = overrides => generateGeminiDraft({
    article: { title: 'सहरसा समाचार', body: 'स्रोत में खबर का पर्याप्त विवरण उपलब्ध कराया गया है।' },
    apiKey: 'test-secret', categories, locations: ['Saharsa Sadar', 'Unknown'],
    trustedLocation: 'Saharsa Sadar', ...overrides
  });

  test('Worker bulk actions enforce roles and preserve approval and verification gates', async () => {
    const db = makeDb({
      _id: 'worker-approved', title: 'सहरसा विद्यालय की पुष्टि की गई खबर',
      body: 'मूल स्रोत के अनुसार विद्यालय में कार्यक्रम आयोजित किया गया।', status: 'APPROVED', verified: true
    });
    db.collections.articles.rows.push(
      { _id: 'worker-pending', title: 'सहरसा में दुर्घटना', body: 'घटना की पुष्टि जारी है।', status: 'NEEDS_VERIFICATION', verified: false },
      { _id: 'worker-ai', title: 'स्वीकृत AI खबर', body: 'स्रोत से सत्यापित विवरण।', status: 'APPROVED', verified: true, aiDraftId: 'missing-approved-draft' },
      { _id: 'worker-delete', title: 'हटाई जाने वाली खबर', body: 'यह रिकॉर्ड bulk delete परीक्षण के लिए है।', status: 'NEW', verified: false }
    );
    const denied = await executeBulkArticleAction({
      db, user: { role: 'PUBLIC' }, action: 'DELETE', ids: ['worker-delete']
    });
    assert.equal(denied.status, 403);
    const publish = await executeBulkArticleAction({
      db, user: { id: 'editor-1', role: 'EDITOR' }, action: 'PUBLISHED',
      ids: ['worker-approved', 'worker-pending', 'worker-ai']
    });
    assert.equal(publish.status, 200);
    assert.equal(publish.body.successCount, 1);
    assert.equal(publish.body.failedCount, 2);
    assert.equal(db.collections.articles.rows.find(row => row._id === 'worker-approved').status, 'PUBLISHED');
    assert.equal(db.collections.articles.rows.find(row => row._id === 'worker-pending').status, 'NEEDS_VERIFICATION');
    const duplicatePublish = await executeBulkArticleAction({
      db, user: { id: 'editor-1', role: 'EDITOR' }, action: 'PUBLISHED', ids: ['worker-approved']
    });
    assert.equal(duplicatePublish.body.results[0].status, 'FAILED', 'bulk publication cannot publish the same story twice');
    const deletion = await executeBulkArticleAction({
      db, user: { id: 'admin-1', role: 'ADMIN' }, action: 'DELETE', ids: ['worker-delete']
    });
    assert.equal(deletion.body.results[0].status, 'DELETED');
    assert.equal(db.collections.articles.rows.some(row => row._id === 'worker-delete'), false);
  });

  await assert.rejects(request({ apiKey: '' }), error => error instanceof GeminiApiError && error.status === 503 && error.code === 'NOT_CONFIGURED');
  await assert.rejects(request({ fetchImpl: async () => new Response('', { status: 429, headers: { 'retry-after': '30' } }) }),
    error => error.status === 429 && error.code === 'QUOTA_EXCEEDED' && error.retryAfter === '30');
  await assert.rejects(request({ fetchImpl: async () => new Response('', { status: 429, headers: { 'retry-after': 'not-a-duration' } }) }),
    error => error.status === 429 && error.retryAfter === undefined);
  await assert.rejects(request({ fetchImpl: async () => { throw new DOMException('timeout', 'TimeoutError'); } }),
    error => error.status === 504 && error.code === 'TIMEOUT');
  await assert.rejects(request({ fetchImpl: async () => { throw new TypeError('network down'); } }),
    error => error.status === 502 && error.code === 'NETWORK_ERROR' && !error.message.includes('network down'));
  await assert.rejects(request({ fetchImpl: async () => new Response('invalid json', { status: 200 }) }),
    error => error.status === 502 && error.code === 'INVALID_RESPONSE');
  await assert.rejects(request({ fetchImpl: async () => jsonResponse({ headline: 'अधूरा' }) }),
    error => error.status === 502 && error.code === 'INVALID_RESPONSE');
});
