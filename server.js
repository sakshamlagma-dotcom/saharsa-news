import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { MongoClient } from 'mongodb';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalizeArticleUrl, feedErrorMessage, fetchRssFeed, fetchSafeDocument, normalizeTitle, safeImageUrl, validateFeedUrl } from './rss.js';
import { ARTICLE_LOCATIONS, RSS_REGIONS, SAHARSA_BLOCKS, canonicalLocation, classifyLocation } from './location.js';
import { GeminiApiError, generateGeminiDraft, resolveGeminiModel, validateGeminiDraft } from './worker/src/gemini.js';
import { duplicateArticleQuery, extractArticleMetadata, extractSelectedRssArticle, isRssDocument, listRssImportChoices, NewsImportError, redactSubmittedUrl } from './news-import.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const locations = SAHARSA_BLOCKS;
const categories = ['सहरसा', 'राजनीति', 'अपराध', 'शिक्षा', 'रोजगार', 'स्वास्थ्य', 'खेल', 'व्यापार', 'गांव की खबरें', 'सरकारी योजनाएं', 'बिहार', 'देश', 'मौसम', 'अन्य'];
const RSS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RSS_FEEDS = [
  'https://feeds.feedburner.com/NDTV-LatestNews',
  'https://feeds.feedburner.com/ndtvnews-top-stories',
  'https://feeds.bbci.co.uk/news/world/asia/india/rss.xml',
  'https://feeds.bbci.co.uk/news/rss.xml',
  'https://www.prabhatkhabar.com/feed',
  'https://hindi.oneindia.com/rss/hindi-news-fb.xml',
  'https://www.amarujala.com/rss/bihar.xml'
];
const sensitive = /अपराध|हत्या|दुर्घटना|आरोप|बलात्कार|चोरी|पुलिस|राजनीति|घायल|मौत|मृत्यु|crime|death|accident|allegation/i;
const collectionNames = { users: 'render_users', sessions: 'render_sessions', articles: 'render_articles', sources: 'render_news_sources', audit: 'render_audit_logs', imports: 'render_url_imports' };
let activeDiscoveryPromise = null;
const rssRegions = [...RSS_REGIONS, 'Saharsa City', 'Patarghat', 'Banma Itahri'];
const startupStages = new Set(['environment_validation', 'mongodb_initialization', 'http_initialization', 'post_listen_initialization']);

function now() { return new Date().toISOString(); }
function articleRow(row) {
  return row ? {
    id: row.id, title: row.title, slug: row.slug, body: row.body, summary: row.summary || '',
    seoTitle: row.seo_title || '', seoDescription: row.seo_description || '', sourceUrl: row.source_url || '',
    sourceName: row.source_name || '', sourceAuthor: row.source_author || '', canonicalUrl: row.canonical_url || '', importedAt: row.imported_at || null,
    category: row.category, location: row.location, status: row.status,
    featuredImage: row.featured_image || row.featuredImage || '',
    imageCaption: row.image_caption || row.imageCaption || '',
    imageAlt: row.image_alt || row.imageAlt || row.title || '',
    isFeatured: row.is_featured === true || row.is_featured === 1 || row.isFeatured === true,
    isBreaking: row.is_breaking === true || row.is_breaking === 1 || row.isBreaking === true,
    isTrending: row.is_trending === true || row.is_trending === 1 || row.isTrending === true,
    region: row.rss_region || row.location, sourcePublishedAt: row.source_published_at || null, discoveredAt: row.discovered_at || null,
    needsVerification: Array.isArray(row.needs_verification) ? row.needs_verification : [],
    verified: Boolean(row.verified), requiresAdminVerification: row.requires_admin_verification === true,
    sensitiveReviewRequired: row.sensitive_review_required === true, sensitiveVerified: row.sensitive_verified === true || row.sensitive_verified === 1,
    submissionType: row.submission_type || 'rss',
    authorId: row.author_id || null, createdAt: row.created_at,
    updatedAt: row.updated_at, publishedAt: row.published_at || null
  } : null;
}
function publicArticleRow(row) {
  const article = articleRow(row);
  if (!article) return null;
  delete article.requiresAdminVerification;
  delete article.sensitiveReviewRequired;
  delete article.sensitiveVerified;
  delete article.submissionType;
  delete article.authorId;
  delete article.needsVerification;
  delete article.importedAt;
  return article;
}
function aiDraftRow(row) {
  return row ? {
    id: row.id, articleId: row.article_id, provider: row.provider, model: row.model,
    draft: row.draft, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at
  } : null;
}
function parseBoolean(value) {
  return value === true || value === 1 || value === 'true' || value === '1' || value === 'on';
}
function plainDocument(value) {
  if (!value) return null;
  const { _id, ...document } = value;
  return document;
}
function text(value = '') {
  return String(value).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}
function slugifyHindi(value) {
  return `${value.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 90) || 'news'}-${randomUUID().slice(0, 8)}`;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeXml(value) {
  return String(value || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}
function startupError(code, message, stage, cause) {
  const error = new Error(message);
  error.code = code;
  error.safeMessage = message;
  if (stage) error.startupStage = stage;
  if (cause) error.cause = cause;
  return error;
}
function safeDriverCode(value) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;
}
function safeErrorType(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value) ? value : 'Error';
}
export function safeStartupFailureDetails(error) {
  return {
    stage: startupStages.has(error?.startupStage) ? error.startupStage : 'unknown',
    errorType: safeErrorType(error?.name),
    errorCode: safeDriverCode(error?.code),
    causeType: error?.cause ? safeErrorType(error.cause.name) : undefined,
    causeCode: error?.cause ? safeDriverCode(error.cause.code) : undefined
  };
}

function safeTokenMatches(provided, configured) {
  if (typeof provided !== 'string' || typeof configured !== 'string' || !provided || !configured) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(configured);
  return left.length === right.length && timingSafeEqual(left, right);
}

function enabledFilter() { return { $in: [1, true] }; }
function isEnabled(source) { return source?.enabled === true || source?.enabled === 1; }
function feedErrorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(error.code) ? error.code : 'FETCH_FAILED';
}
function sourceStatus(source) {
  const errorCode = source.last_error_code || '';
  const blocked = ['ROBOTS_DENIED', 'ACCESS_RESTRICTED'].includes(errorCode) ||
    (!errorCode && /robots\.txt|HTTP 40[13]/i.test(source.last_error || ''));
  if (blocked) return 'BLOCKED';
  if (!isEnabled(source)) return 'DISABLED';
  if (source.last_error) return 'FAILED';
  if (!source.last_success) return 'UNVERIFIED';
  return 'ACTIVE';
}
function sourceDto(source) {
  return {
    id: source.id, name: source.name, url: source.url, type: source.type || 'RSS',
    category: source.category || 'सहरसा', region: source.region || 'Saharsa Sadar', enabled: isEnabled(source),
    reliability: source.reliability ?? 50, lastFetched: source.last_fetched || null,
    lastSuccess: source.last_success || null, lastError: source.last_error || null,
    lastErrorCode: source.last_error_code || null, status: sourceStatus(source),
    discoveredCount: Number(source.discovered_count) || 0, lastTestItemCount: Number(source.last_test_item_count) || 0,
    createdAt: source.created_at || null
  };
}

function safeFeedMessage(error) {
  return feedErrorMessage(error).slice(0, 180);
}

function titlePattern(title) {
  return new RegExp(`^${String(title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

function escapedSearchPattern(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function ingestOneSource({ source, sources, articles, fetchFeed }) {
  const fetchedAt = now();
  let added = 0;
  let duplicates = 0;
  let rejected = 0;
  const rejectedReasons = { stale: 0, missingOrInvalidDate: 0, invalidArticle: 0, irrelevantLocation: 0 };
  if (source.id) await sources.updateOne({ id: source.id }, { $set: { last_fetched: fetchedAt } });
  try {
    const feed = await fetchFeed(source.url);
    for (const item of feed.items.slice(0, 50)) {
      const sourcePublishedAt = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
      const currentTime = Date.now();
      if (!Number.isFinite(sourcePublishedAt)) {
        rejected++;
        rejectedReasons.missingOrInvalidDate++;
        continue;
      }
      if (sourcePublishedAt < currentTime - RSS_MAX_AGE_MS || sourcePublishedAt > currentTime) {
        rejected++;
        rejectedReasons.stale++;
        continue;
      }
      const title = String(item.title || '').trim().slice(0, 300);
      const titleKey = normalizeTitle(title);
      const canonicalUrl = canonicalizeArticleUrl(item.link, feed.finalUrl || source.url);
      if (!titleKey || !canonicalUrl) {
        rejected++;
        rejectedReasons.invalidArticle++;
        continue;
      }
      const sourceRegion = canonicalLocation(source.region || 'Saharsa City');
      const classification = classifyLocation(`${title}\n${item.body || ''}`, sourceRegion);
      if (!classification.relevant) {
        rejected++;
        rejectedReasons.irrelevantLocation++;
        continue;
      }
      const duplicate = await articles.findOne({ $or: [
        { canonical_url: canonicalUrl }, { source_url: canonicalUrl }, { rss_title_key: titleKey }, { title: titlePattern(title) }
      ] }, { projection: { id: 1 } });
      if (duplicate) { duplicates++; continue; }

      const timestamp = now();
      const location = classification.location;
      const row = {
        id: randomUUID(), title, slug: slugifyHindi(title), body: String(item.body || '').slice(0, 4000),
        summary: String(item.body || '').slice(0, 1200), seo_title: '', seo_description: '',
        source_url: canonicalUrl, source_name: source.name, category: source.category || 'सहरसा', location,
        featured_image: safeImageUrl(item.featuredImage, canonicalUrl) || '',
        rss_region: location, rss_source_id: source.id || null, canonical_url: canonicalUrl, rss_title_key: titleKey,
        source_published_at: Number.isFinite(sourcePublishedAt) ? new Date(sourcePublishedAt).toISOString() : null, discovered_at: timestamp,
        status: 'PENDING_REVIEW', verified: 0, author_id: null, created_at: timestamp, updated_at: timestamp, published_at: null
      };
      try { await articles.insertOne(row); added++; }
      catch (error) { if (error?.code === 11000) duplicates++; else throw error; }
    }
    if (source.id) await sources.updateOne({ id: source.id }, { $set: { last_success: now(), last_error: null, last_error_code: null }, $inc: { discovered_count: added } });
    return { added, duplicates, rejected, rejectedReasons, error: null };
  } catch (error) {
    const message = safeFeedMessage(error);
    const errorCode = feedErrorCode(error);
    if (source.id) await sources.updateOne({ id: source.id }, {
      $set: {
        last_error: message,
        last_error_code: errorCode,
        ...(sourceStatus({ ...source, last_error: message, last_error_code: errorCode }) === 'BLOCKED' ? { enabled: 0 } : {})
      }
    });
    return { added: 0, duplicates: 0, rejected, rejectedReasons, error: message };
  }
}

export async function runRssDiscovery(db, { env = process.env, fetchFeed = fetchRssFeed, trigger = 'manual' } = {}) {
  if (activeDiscoveryPromise) return { skipped: true, reason: 'already_running' };
  const run = (async () => {
    const jobs = db.collection('render_automation_jobs');
    const lockId = 'rss-discovery-lock';
    const lockToken = randomUUID();
    const lockTime = new Date();
    await jobs.updateOne({ _id: lockId }, { $setOnInsert: { locked_until: new Date(0) } }, { upsert: true });
    const lock = await jobs.findOneAndUpdate(
      { _id: lockId, locked_until: { $lte: lockTime } },
      { $set: { lock_token: lockToken, locked_until: new Date(lockTime.getTime() + 20 * 60 * 1000), updated_at: lockTime.toISOString() } },
      { returnDocument: 'after' }
    );
    if (!lock) return { skipped: true, reason: 'already_running' };

    const job = { _id: randomUUID(), id: null, type: 'rss_discovery', state: 'RUNNING', trigger, added: 0, duplicates: 0, rejected: 0, rejected_reasons: { stale: 0, missingOrInvalidDate: 0, invalidArticle: 0, irrelevantLocation: 0 }, errors: [], source_count: 0, processed_sources: 0, created_at: now(), started_at: now(), finished_at: null };
    job.id = job._id;
    try {
      await jobs.insertOne(job);
      const sources = db.collection(collectionNames.sources);
      const articles = db.collection(collectionNames.articles);
      const configured = await sources.find({ enabled: enabledFilter() }).sort({ created_at: 1 }).limit(50).toArray();
      const configuredLegacyFeedUrls = (env.RSS_FEEDS || '').split(',').map(value => value.trim()).filter(Boolean);
      const legacyFeedUrls = configuredLegacyFeedUrls.length
        ? configuredLegacyFeedUrls
        : (env.NODE_ENV === 'production' ? DEFAULT_RSS_FEEDS : []);
      const legacyFeeds = legacyFeedUrls.slice(0, Math.max(0, 50 - configured.length)).map(url => {
        try { return { name: new URL(url).hostname, url, category: 'सहरसा', region: 'Saharsa City' }; } catch { return null; }
      }).filter(Boolean);
      const feeds = [...configured, ...legacyFeeds];
      job.source_count = feeds.length;
      await jobs.updateOne({ _id: job._id }, { $set: { source_count: job.source_count } });
      if (!feeds.length) {
        job.state = 'SKIPPED';
        job.skip_reason = 'no_enabled_sources';
        job.finished_at = now();
        const { _id: _skippedJobId, ...skippedJob } = job;
        await jobs.updateOne({ _id: job._id }, { $set: skippedJob });
        return { jobId: job.id, state: job.state, reason: job.skip_reason, added: 0, duplicates: 0, rejected: 0, sourceCount: 0, processedSources: 0, errors: [] };
      }
      let nextFeed = 0;
      const workerCount = Math.min(4, feeds.length);
      await Promise.all(Array.from({ length: workerCount }, async () => {
        while (nextFeed < feeds.length) {
          const source = feeds[nextFeed++];
          const result = await ingestOneSource({ source, sources, articles, fetchFeed });
          job.added += result.added;
          job.duplicates += result.duplicates;
          job.rejected += result.rejected;
          for (const [reason, count] of Object.entries(result.rejectedReasons || {})) {
            job.rejected_reasons[reason] = (job.rejected_reasons[reason] || 0) + Number(count);
          }
          job.processed_sources++;
          if (result.error) job.errors.push({ source: String(source.name).slice(0, 100), message: result.error });
          await jobs.updateOne({ _id: job._id }, { $set: { added: job.added, duplicates: job.duplicates, rejected: job.rejected, rejected_reasons: job.rejected_reasons, errors: job.errors, processed_sources: job.processed_sources } });
        }
      }));
      job.state = job.errors.length ? (job.processed_sources > job.errors.length ? 'PARTIAL' : 'FAILED') : 'SUCCEEDED';
      job.finished_at = now();
      const { _id: _completedJobId, ...completedJob } = job;
      await jobs.updateOne({ _id: job._id }, { $set: completedJob });
      return { jobId: job.id, state: job.state, added: job.added, duplicates: job.duplicates, rejected: job.rejected, rejectedReasons: job.rejected_reasons, sourceCount: job.source_count, processedSources: job.processed_sources, errors: job.errors };
    } catch (error) {
      job.state = 'FAILED';
      job.errors = [...job.errors, { message: 'RSS discovery job failed before completion.' }];
      job.finished_at = now();
      const { _id: _failedJobId, ...failedJob } = job;
      await jobs.updateOne({ _id: job._id }, { $set: failedJob });
      throw error;
    } finally {
      await jobs.updateOne({ _id: lockId, lock_token: lockToken }, { $set: { locked_until: new Date(0), lock_token: null, updated_at: now() } });
    }
  })();
  activeDiscoveryPromise = run;
  try { return await run; }
  finally { if (activeDiscoveryPromise === run) activeDiscoveryPromise = null; }
}

export function safeMongoFailureDetails(error) {
  const rawDetails = [error?.message, error?.errmsg, error?.cause?.message]
    .filter(value => typeof value === 'string')
    .join(' ');
  let failureCategory = 'mongo_server_rejection';
  if (/bad auth|authentication failed|sasl.*(?:fail|error)/i.test(rawDetails)) {
    failureCategory = 'authentication_failed';
  } else if (/ip address.{0,80}(?:not allowed|not in|not on)|(?:not allowed|not in|not on).{0,80}ip access list/i.test(rawDetails)) {
    failureCategory = 'atlas_network_access_denied';
  } else if (/MongoServerSelectionError|MongoNetworkError/.test(`${error?.name || ''} ${error?.cause?.name || ''}`)) {
    failureCategory = 'network_or_server_selection_failed';
  }

  return {
    errorType: typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(error.name) ? error.name : 'MongoError',
    errorCode: safeDriverCode(error?.code),
    errorCodeName: safeDriverCode(error?.codeName),
    failureCategory
  };
}

export function validateStartupEnvironment(env = process.env, log = message => console.info(message)) {
  const uri = typeof env.MONGODB_URI === 'string' ? env.MONGODB_URI : '';
  const uriConfigured = Boolean(uri.trim());
  const uriScheme = uri.match(/^(mongodb(?:\+srv)?):\/\//i)?.[1]?.toLowerCase() || null;
  const production = env.NODE_ENV === 'production';
  const sessionSecretValid = !production || (typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= 32);
  const port = env.PORT === undefined || env.PORT === '' ? 4310 : Number(env.PORT);
  const portValid = Number.isInteger(port) && port > 0 && port <= 65535;
  log(JSON.stringify({
    event: 'startup_config',
    nodeVersion: process.versions.node,
    nodeMajor: Number(process.versions.node.split('.')[0]),
    production,
    portConfigured: env.PORT !== undefined && env.PORT !== '',
    portValid,
    mongodbUriConfigured: uriConfigured,
    mongodbUriScheme: uriScheme,
    sessionSecretConfigured: Boolean(env.SESSION_SECRET),
    sessionSecretValid
  }));
  if (!uriConfigured) throw startupError('MISSING_MONGODB_URI', 'Required environment variable MONGODB_URI is missing.', 'environment_validation');
  if (!uriScheme) throw startupError('INVALID_MONGODB_URI_FORMAT', 'MONGODB_URI must use mongodb:// or mongodb+srv://. Its value was not logged.', 'environment_validation');
  if (production && !sessionSecretValid) throw startupError('INVALID_SESSION_SECRET', 'SESSION_SECRET must be set to at least 32 characters in production. Its value was not logged.', 'environment_validation');
  if (!portValid) throw startupError('INVALID_PORT', 'PORT must be an integer from 1 through 65535.', 'environment_validation');
  return { port };
}

export async function ensureIndexes(db) {
  await Promise.all([
    db.collection(collectionNames.users).createIndex({ email: 1 }, { unique: true }),
    db.collection(collectionNames.articles).createIndex({ slug: 1 }, { unique: true }),
    db.collection(collectionNames.articles).createIndex({ created_at: -1 }),
    db.collection(collectionNames.articles).createIndex({ status: 1, created_at: -1 }),
    db.collection(collectionNames.articles).createIndex({ category: 1, location: 1 }),
    db.collection(collectionNames.articles).createIndex({ canonical_url: 1 }),
    db.collection(collectionNames.articles).createIndex({ rss_title_key: 1 }),
    db.collection(collectionNames.articles).createIndex({ url_import_key: 1 }, { unique: true, sparse: true }),
    db.collection(collectionNames.sources).createIndex({ url: 1 }, { unique: true }),
    db.collection(collectionNames.sources).createIndex({ enabled: 1 }),
    db.collection(collectionNames.audit).createIndex({ created_at: -1 }),
    db.collection(collectionNames.sessions).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('render_automation_jobs').createIndex({ type: 1, created_at: -1 }),
    db.collection(collectionNames.imports).createIndex({ id: 1 }, { unique: true }),
    db.collection(collectionNames.imports).createIndex({ created_at: -1 }),
    db.collection(collectionNames.imports).createIndex({ admin_id: 1, created_at: -1 })
  ]);
}

class MongoSessionStore extends session.Store {
  constructor(collection) { super(); this.collection = collection; }
  get(sid, callback) {
    this.collection.findOne({ _id: sid }).then(async row => {
      if (!row || row.expiresAt.getTime() <= Date.now()) {
        if (row) await this.destroy(sid, () => {});
        callback(null, null);
        return;
      }
      callback(null, row.session);
    }).catch(callback);
  }
  set(sid, value, callback = () => {}) {
    const expiry = value.cookie?.expires ? new Date(value.cookie.expires) : new Date(Date.now() + 86400000);
    this.collection.updateOne({ _id: sid }, { $set: { session: value, expiresAt: expiry } }, { upsert: true }).then(() => callback()).catch(callback);
  }
  destroy(sid, callback = () => {}) {
    this.collection.deleteOne({ _id: sid }).then(() => callback()).catch(callback);
  }
  touch(sid, value, callback = () => {}) {
    const expiry = value.cookie?.expires ? new Date(value.cookie.expires) : new Date(Date.now() + 86400000);
    this.collection.updateOne({ _id: sid }, { $set: { expiresAt: expiry } }).then(() => callback()).catch(callback);
  }
}

export function createApp({ db, env = process.env, rssFetcher = fetchRssFeed, geminiFetcher = fetch, urlImportFetcher = fetchSafeDocument, urlImportValidator = validateFeedUrl } = {}) {
  if (!db) throw new Error('A connected MongoDB database is required.');
  if (env.NODE_ENV === 'production' && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
    throw new Error('Set a SESSION_SECRET of at least 32 characters in production.');
  }
  const app = express();
  const users = db.collection(collectionNames.users);
  const sessions = db.collection(collectionNames.sessions);
  const articles = db.collection(collectionNames.articles);
  const sources = db.collection(collectionNames.sources);
  const auditLogs = db.collection(collectionNames.audit);
  const aiDrafts = db.collection('render_ai_drafts');
  const automationJobs = db.collection('render_automation_jobs');
  const settings = db.collection('render_settings');
  const urlImports = db.collection(collectionNames.imports);
  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const rssTestLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const articleSubmissionLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const aiDraftLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const urlImportLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const automationLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const countEnabledSources = () => sources.countDocuments({ enabled: enabledFilter() });
  const addAudit = async (req, action, entity, id, details = {}) => {
    await auditLogs.insertOne({ id: randomUUID(), user_id: req.session.user?.id || null, action, entity, entity_id: id, details: JSON.stringify(details), created_at: now() });
  };
  const requireAuth = (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ error: 'लॉगिन आवश्यक है।' });
    next();
  };
  const requireRole = (...roles) => (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ error: 'लॉगिन आवश्यक है।' });
    if (!roles.includes(req.session.user.role)) return res.status(403).json({ error: 'इस कार्रवाई की अनुमति नहीं है।' });
    next();
  };
  const createArticle = async (req, fields) => {
    const id = randomUUID();
    const timestamp = now();
    const row = {
      id, title: fields.title, slug: slugifyHindi(fields.title), body: fields.body,
      source_url: fields.sourceUrl || '', source_name: fields.sourceName || '', category: fields.category, location: fields.location,
      source_author: fields.sourceAuthor || '', canonical_url: fields.canonicalUrl || '', imported_url: fields.importedUrl || '', imported_at: fields.importedAt || null,
      source_published_at: fields.sourcePublishedAt || null, summary: fields.summary || '', seo_title: fields.seoTitle || '', seo_description: fields.seoDescription || '',
      rss_title_key: fields.rssTitleKey || normalizeTitle(fields.title), needs_verification: Array.isArray(fields.needsVerification) ? fields.needsVerification : [],
      featured_image: fields.featuredImage || '',
      image_caption: fields.imageCaption || '', image_alt: fields.imageAlt || fields.title,
      is_featured: Boolean(fields.isFeatured), is_breaking: Boolean(fields.isBreaking), is_trending: Boolean(fields.isTrending),
      status: fields.status, verified: 0, sensitive_verified: 0, requires_admin_verification: Boolean(fields.requiresAdminVerification),
      sensitive_review_required: Boolean(fields.sensitiveReviewRequired), submission_type: fields.submissionType || 'manual',
      author_id: req.session.user?.id || null, created_at: timestamp, updated_at: timestamp, published_at: null
    };
    if (fields.urlImportKey) row.url_import_key = fields.urlImportKey;
    await articles.insertOne(row);
    return articleRow(row);
  };

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'], imgSrc: ["'self'", 'https:', 'data:'], connectSrc: ["'self'", 'https://api.cloudinary.com'], objectSrc: ["'none'"], baseUri: ["'self'"] } }, crossOriginEmbedderPolicy: false }));
  app.use(express.json({ limit: '1mb' }));
  app.use(session({ store: new MongoSessionStore(sessions), secret: env.SESSION_SECRET || 'dev-only-change-this-secret-before-deploy', resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'lax', secure: env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 12 } }));
  app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));
  app.get('/admin', (_req, res) => res.sendFile('admin.html', { root: path.join(root, 'public') }));
  app.use(express.static(path.join(root, 'public')));

  app.get('/api/health', async (_req, res) => {
    try {
      await db.command({ ping: 1 });
      res.json({ status: 'ok', database: 'mongodb', time: now() });
    } catch {
      res.status(503).json({ status: 'error', database: 'mongodb', time: now() });
    }
  });
  app.get('/api/config', async (_req, res) => res.json({ siteName: env.SITE_NAME || 'Saharsa News', tagline: 'सहरसा की हर खबर, सबसे पहले।', locations, articleLocations: ARTICLE_LOCATIONS, categories, rssRegions, integrations: { rss: Boolean(await countEnabledSources() || env.RSS_FEEDS?.trim()), ai: Boolean(env.GEMINI_API_KEY), cloudinary: Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET), facebook: Boolean(env.META_PAGE_ACCESS_TOKEN && env.META_PAGE_ID), instagram: Boolean(env.INSTAGRAM_ACCOUNT_ID && env.META_PAGE_ACCESS_TOKEN), urlImport: true } }));
  app.get('/api/url-imports/history', requireRole('SUPER_ADMIN', 'ADMIN'), async (req, res) => {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 25));
    const rows = await urlImports.find({}).sort({ created_at: -1 }).limit(limit).toArray();
    res.json({ items: rows.map(row => ({
      id: row.id, status: row.status, title: row.title || '', sourceName: row.source_name || '', sourceUrl: row.canonical_url || row.submitted_url || '',
      createdAt: row.created_at, importedAt: row.imported_at || null, adminEmail: row.admin_email || '', errorCode: row.error_code || '',
      errorMessage: row.error_message || '', duplicateTitle: row.duplicate_title || '', articleId: row.article_id || null
    })) });
  });
  app.post('/api/url-imports/preview', requireRole('SUPER_ADMIN', 'ADMIN'), urlImportLimiter, async (req, res) => {
    const inputUrl = String(req.body?.url || '').trim();
    const selectedItemUrl = String(req.body?.selectedItemUrl || '').trim();
    const safeSubmittedUrl = redactSubmittedUrl(inputUrl);
    const saveAttempt = async (status, fields = {}) => {
      const id = randomUUID();
      const row = {
        _id: id, id, status, admin_id: req.session.user.id, admin_email: req.session.user.email || '', submitted_url: safeSubmittedUrl,
        created_at: now(), updated_at: now(), ...fields
      };
      await urlImports.insertOne(row);
      return row;
    };
    if (!inputUrl || inputUrl.length > 2048) {
      await saveAttempt('FAILED', { error_code: 'INVALID_URL', error_message: 'Enter a valid article URL.' });
      return res.status(400).json({ error: 'Enter an article URL up to 2,048 characters.', code: 'INVALID_URL' });
    }
    try {
      await urlImportValidator(inputUrl);
      const document = await urlImportFetcher(inputUrl);
      let source;
      if (isRssDocument(document)) {
        const choices = listRssImportChoices(document);
        if (!choices.items.length) throw new NewsImportError('RSS_EMPTY', 'No usable story links were found in this publisher feed.', 422);
        if (!selectedItemUrl) return res.json({ needsSelection: true, feedTitle: choices.feedTitle, items: choices.items });
        await urlImportValidator(selectedItemUrl);
        source = extractSelectedRssArticle(document, selectedItemUrl);
      } else {
        if (selectedItemUrl) throw new NewsImportError('RSS_SELECTION_INVALID', 'The selected story no longer matches an RSS feed. Submit the article URL again.', 400);
        source = extractArticleMetadata(document.body, document);
      }
      const canonicalUrl = canonicalizeArticleUrl(source.canonicalUrl || source.sourceUrl);
      if (!canonicalUrl || !source.title || !source.body) throw new NewsImportError('ARTICLE_METADATA_INVALID', 'The article did not expose enough safe metadata to import.', 422);
      const recentArticles = await articles.find({}).sort({ created_at: -1 }).limit(100).toArray();
      const normalizedSourceTitle = normalizeTitle(source.title);
      const duplicate = await articles.findOne(duplicateArticleQuery(canonicalUrl, source.title))
        || recentArticles.find(article => article.title && normalizeTitle(article.title) === normalizedSourceTitle);
      if (duplicate) {
        await saveAttempt('DUPLICATE', { title: source.title, source_name: source.sourceName, canonical_url: canonicalUrl, duplicate_article_id: duplicate.id, duplicate_title: duplicate.title });
        return res.status(409).json({ error: 'A possible matching article already exists. Review it in the newsroom before importing again.', code: 'DUPLICATE', duplicate: { id: duplicate.id, title: duplicate.title, status: duplicate.status } });
      }
      const classification = classifyLocation(`${source.title}\n${source.body}`);
      const trustedLocation = ARTICLE_LOCATIONS.includes(classification.location) && classification.location !== 'Unknown' ? classification.location : 'Unknown';
      const duplicateCandidates = recentArticles.filter(article => article.status !== 'REJECTED' && article.id && article.title).slice(0, 20).map(article => ({
        id: article.id, title: article.title, sourceName: article.source_name || '', sourceUrl: article.canonical_url || article.source_url || ''
      }));
      const draft = await generateGeminiDraft({
        article: { title: source.title, body: source.body, sourceName: source.sourceName, sourceUrl: canonicalUrl },
        apiKey: env.GEMINI_API_KEY, model: resolveGeminiModel(env.AI_MODEL), categories, locations: ARTICLE_LOCATIONS,
        trustedLocation, duplicateCandidates, fetchImpl: geminiFetcher
      });
      const possibleDuplicates = duplicateCandidates.filter(candidate => draft.possibleDuplicateIds.includes(candidate.id));
      const id = randomUUID();
      const createdAt = now();
      const row = {
        _id: id, id, status: 'PREVIEW_READY', admin_id: req.session.user.id, admin_email: req.session.user.email || '',
        submitted_url: safeSubmittedUrl, source_name: source.sourceName, source_author: source.author || '', source_url: canonicalUrl,
        canonical_url: canonicalUrl, title: source.title.slice(0, 300), published_at_source: source.publishedAt || null,
        featured_image_candidate: source.featuredImage || '', possible_duplicate_ids: possibleDuplicates.map(candidate => candidate.id), draft, created_at: createdAt, updated_at: createdAt,
        expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString()
      };
      await urlImports.insertOne(row);
      await addAudit(req, 'url_news_import_preview_created', 'url_import', id, { canonicalUrl, sourceName: source.sourceName });
      return res.status(201).json({
        importId: id,
        source: { name: source.sourceName, author: source.author || '', url: canonicalUrl, submittedUrl: safeSubmittedUrl, publishedAt: source.publishedAt || null },
        imageCandidate: source.featuredImage || '', possibleDuplicates, draft
      });
    } catch (error) {
      const code = error instanceof NewsImportError || error instanceof GeminiApiError ? error.code : String(error?.code || 'IMPORT_FAILED');
      const status = error instanceof NewsImportError || error instanceof GeminiApiError ? error.status : 422;
      const message = error instanceof NewsImportError || error instanceof GeminiApiError ? error.message : feedErrorMessage(error);
      try { await saveAttempt('FAILED', { error_code: code, error_message: message.slice(0, 300) }); } catch { /* Preserve the safe API error if history storage is unavailable. */ }
      if (error instanceof GeminiApiError && error.retryAfter && /^\d{1,5}$/.test(error.retryAfter)) res.set('Retry-After', error.retryAfter);
      return res.status(status).json({ error: message, code });
    }
  });
  app.post('/api/url-imports/:id/confirm', requireRole('SUPER_ADMIN', 'ADMIN'), urlImportLimiter, async (req, res) => {
    const record = await urlImports.findOne({ id: req.params.id });
    if (!record) return res.sendStatus(404);
    if (record.admin_id !== req.session.user.id) return res.status(403).json({ error: 'Only the admin who created this preview can save it.' });
    if (record.status !== 'PREVIEW_READY' || !record.expires_at || Date.parse(record.expires_at) <= Date.now()) return res.status(409).json({ error: 'This preview has expired or was already used. Import the article again.' });
    if (record.possible_duplicate_ids?.length && !parseBoolean(req.body?.acknowledgePossibleDuplicates)) return res.status(422).json({ error: 'Review the possible duplicate stories before saving this draft.', code: 'POSSIBLE_DUPLICATE_REVIEW_REQUIRED' });
    let draft;
    try {
      const supplied = req.body?.draft || {};
      draft = validateGeminiDraft({ ...supplied, headline: text(supplied.headline), summary: text(supplied.summary), body: text(supplied.body), seoTitle: text(supplied.seoTitle), seoDescription: text(supplied.seoDescription) }, { categories, locations: ARTICLE_LOCATIONS });
    } catch (error) {
      if (error instanceof GeminiApiError) return res.status(error.status).json({ error: 'Review the headline, summary, story, category, location and SEO fields before saving.', code: error.code });
      throw error;
    }
    const imageUrl = String(req.body?.imageUrl || '').trim();
    const imageAuthorized = parseBoolean(req.body?.imageAuthorized);
    let featuredImage = '';
    if (imageUrl) {
      let parsedImageUrl;
      try { parsedImageUrl = new URL(imageUrl); } catch { return res.status(400).json({ error: 'Enter a valid public image URL.' }); }
      if (parsedImageUrl.search || parsedImageUrl.hash) return res.status(400).json({ error: 'Use a public image URL without query tokens or fragments.' });
      featuredImage = safeImageUrl(imageUrl);
      if (!imageAuthorized || !featuredImage) return res.status(400).json({ error: 'Add a public image URL and confirm that the newsroom has permission to use it.' });
      try {
        const validationUrl = new URL(featuredImage);
        validationUrl.search = '';
        await urlImportValidator(validationUrl.toString());
      } catch { return res.status(400).json({ error: 'The image URL must use a public HTTP or HTTPS host.' }); }
    }
    const claim = await urlImports.updateOne({ id: record.id, admin_id: req.session.user.id, status: 'PREVIEW_READY' }, { $set: { status: 'SAVING', updated_at: now() } });
    if (!claim.matchedCount) return res.status(409).json({ error: 'This preview was already handled. Refresh import history.' });
    const recentArticles = await articles.find({}).sort({ created_at: -1 }).limit(100).toArray();
    const normalizedTitles = new Set([normalizeTitle(record.title), normalizeTitle(draft.headline)].filter(Boolean));
    const duplicate = await articles.findOne(duplicateArticleQuery(record.canonical_url, draft.headline))
      || await articles.findOne(duplicateArticleQuery(record.canonical_url, record.title))
      || recentArticles.find(article => article.title && normalizedTitles.has(normalizeTitle(article.title)));
    if (duplicate) {
      await urlImports.updateOne({ id: record.id }, { $set: { status: 'DUPLICATE', duplicate_article_id: duplicate.id, duplicate_title: duplicate.title, updated_at: now() } });
      return res.status(409).json({ error: 'A matching article was saved while this preview was open.', code: 'DUPLICATE', duplicate: { id: duplicate.id, title: duplicate.title, status: duplicate.status } });
    }
    const sensitiveReviewRequired = sensitive.test(`${draft.headline} ${draft.body}`);
    const importedAt = now();
    let article;
    try {
      article = await createArticle(req, {
        title: draft.headline, body: draft.body, summary: draft.summary, seoTitle: draft.seoTitle, seoDescription: draft.seoDescription,
        category: draft.category, location: draft.location, sourceName: record.source_name, sourceAuthor: record.source_author,
        sourceUrl: record.canonical_url, canonicalUrl: record.canonical_url, importedUrl: record.submitted_url, importedAt,
        sourcePublishedAt: record.published_at_source, rssTitleKey: normalizeTitle(record.title), featuredImage, imageAlt: featuredImage ? `${draft.headline} (authorized publisher image)` : draft.headline,
        status: 'PENDING_REVIEW', requiresAdminVerification: true, sensitiveReviewRequired, needsVerification: draft.needsVerification,
        submissionType: 'url_import', urlImportKey: record.canonical_url
      });
    } catch (error) {
      if (error?.code === 11000) {
        const existing = await articles.findOne(duplicateArticleQuery(record.canonical_url, draft.headline));
        await urlImports.updateOne({ id: record.id }, { $set: { status: 'DUPLICATE', duplicate_article_id: existing?.id || null, duplicate_title: existing?.title || draft.headline, updated_at: now() } });
        return res.status(409).json({ error: 'A matching article was imported by another newsroom session.', code: 'DUPLICATE' });
      }
      await urlImports.updateOne({ id: record.id }, { $set: { status: 'FAILED', error_code: 'ARTICLE_SAVE_FAILED', error_message: 'The article could not be saved.', updated_at: now() } });
      throw error;
    }
    await urlImports.updateOne({ id: record.id, status: 'SAVING' }, { $set: { status: 'IMPORTED', article_id: article.id, imported_at: importedAt, updated_at: importedAt, draft: null } });
    await addAudit(req, 'url_news_imported', 'article', article.id, { importId: record.id, canonicalUrl: record.canonical_url, status: 'PENDING_REVIEW' });
    return res.status(201).json({ article, status: 'PENDING_REVIEW' });
  });
  app.post('/api/media/sign', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR', 'REPORTER'), (req, res) => {
    if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
      return res.status(503).json({ error: 'Cloudinary image uploads are not configured.' });
    }
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'saharsa-news';
    const signature = createHash('sha1')
      .update(`folder=${folder}&timestamp=${timestamp}${env.CLOUDINARY_API_SECRET}`)
      .digest('hex');
    res.json({ cloudName: env.CLOUDINARY_CLOUD_NAME, apiKey: env.CLOUDINARY_API_KEY, timestamp, folder, signature });
  });
  app.get('/api/auth/me', async (req, res) => res.json({ user: req.session.user || null, setupRequired: !(await users.findOne({}, { projection: { _id: 1 } })) }));
  app.post('/api/auth/setup', loginLimiter, async (req, res) => {
    if (await users.findOne({}, { projection: { _id: 1 } })) return res.status(409).json({ error: 'प्रारंभिक admin पहले से बनाया जा चुका है।' });
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12) return res.status(400).json({ error: 'सही email और कम से कम 12 अक्षरों का password दें।' });
    const user = { id: randomUUID(), email, role: 'SUPER_ADMIN' };
    try {
      await users.insertOne({ _id: 'initial-admin-setup', ...user, password_hash: await bcrypt.hash(password, 12), created_at: now() });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ error: 'प्रारंभिक admin पहले से बनाया जा चुका है।' });
      throw error;
    }
    req.session.user = user;
    await addAudit(req, 'initial_admin_created', 'user', user.id);
    res.status(201).json({ user });
  });
  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const user = await users.findOne({ email });
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'Email या password सही नहीं है।' });
    req.session.regenerate(async err => {
      if (err) return res.status(500).json({ error: 'लॉगिन नहीं हो पाया।' });
      req.session.user = { id: user.id, email: user.email, role: user.role };
      try {
        await addAudit(req, 'login', 'user', user.id);
        res.json({ user: req.session.user });
      } catch {
        res.status(500).json({ error: 'लॉगिन नहीं हो पाया।' });
      }
    });
  });
  app.post('/api/auth/logout', requireAuth, (req, res) => {
    addAudit(req, 'logout', 'user', req.session.user.id).then(() => req.session.destroy(() => res.status(204).end())).catch(() => res.status(500).json({ error: 'लॉगआउट नहीं हो पाया।' }));
  });

  app.get('/api/dashboard', requireAuth, async (_req, res) => {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const dayStart = today.toISOString();
    today.setUTCDate(today.getUTCDate() + 1);
    const dayEnd = today.toISOString();
    const pendingStatuses = ['PENDING_REVIEW', 'NEEDS_VERIFICATION'];
    const draftStatuses = ['NEW', 'VERIFIED'];
    const [total, todayCount, pending, drafts, approved, published, rejected, enabledSources, failedJobs, lastJob] = await Promise.all([
      articles.countDocuments(), articles.countDocuments({ created_at: { $gte: dayStart, $lt: dayEnd } }),
      articles.countDocuments({ status: { $in: pendingStatuses } }),
      articles.countDocuments({ status: { $in: draftStatuses } }),
      articles.countDocuments({ status: 'APPROVED' }), articles.countDocuments({ status: 'PUBLISHED' }),
      articles.countDocuments({ status: 'REJECTED' }), countEnabledSources(),
      automationJobs.countDocuments({ type: 'rss_discovery', state: { $in: ['FAILED', 'PARTIAL'] } }),
      automationJobs.find({ type: 'rss_discovery' }).sort({ created_at: -1 }).limit(1).toArray()
    ]);
    const setting = await settings.findOne({ _id: 'rss_discovery' });
    res.json({
      total, today: todayCount, pending, pendingReview: pending, drafts, approved, published, rejected,
      inbox: { all: total, review: pending, draft: drafts, approved, published, rejected },
      sources: enabledSources, failedJobs, automation: setting?.enabled === false ? 'paused' : (env.AUTOMATION_TOKEN ? 'hourly' : 'setup_required'),
      lastDiscoveryAt: lastJob[0]?.finished_at || lastJob[0]?.started_at || null
    });
  });
  app.get('/api/articles', requireAuth, async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const filter = {};
    for (const key of ['status', 'category', 'location']) if (req.query[key]) filter[key] = String(req.query[key]);
    const [total, rows] = await Promise.all([articles.countDocuments(filter), articles.find(filter).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).toArray()]);
    res.json({ items: rows.map(articleRow), page, limit, total });
  });
  app.get('/api/articles/:id/ai-draft', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), async (req, res) => {
    const article = await articles.findOne({ id: req.params.id });
    if (!article) return res.sendStatus(404);
    const rows = await aiDrafts.find({
      article_id: article.id, status: { $in: ['NEEDS_EDITOR_REVIEW', 'APPROVING'] }
    }).sort({ created_at: -1 }).limit(1).toArray();
    if (!rows[0]) return res.sendStatus(404);
    res.json(aiDraftRow(rows[0]));
  });
  app.post('/api/ai/draft/:id', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), aiDraftLimiter, async (req, res) => {
    const article = await articles.findOne({ id: req.params.id });
    if (!article) return res.sendStatus(404);
    if (!['NEW', 'VERIFIED', 'PENDING_REVIEW', 'NEEDS_VERIFICATION'].includes(article.status)) {
      return res.status(409).json({ error: 'इस खबर की मौजूदा स्थिति में नया AI draft नहीं बनाया जा सकता।' });
    }
    try {
      const classification = classifyLocation(`${article.title}\n${article.body}`);
      const trustedLocation = ARTICLE_LOCATIONS.includes(classification.location) && classification.location !== 'Unknown'
        ? classification.location
        : ARTICLE_LOCATIONS.includes(article.location) ? article.location : 'Unknown';
      const model = resolveGeminiModel(env.AI_MODEL);
      const draft = await generateGeminiDraft({
        article: { title: article.title, body: article.body, sourceName: article.source_name, sourceUrl: article.source_url },
        apiKey: env.GEMINI_API_KEY, model, categories, locations: ARTICLE_LOCATIONS, trustedLocation, fetchImpl: geminiFetcher
      });
      const record = {
        id: randomUUID(), article_id: article.id, provider: 'gemini', model, draft,
        status: 'NEEDS_EDITOR_REVIEW', created_at: now(), updated_at: now()
      };
      await aiDrafts.insertOne(record);
      await addAudit(req, 'ai_draft_generated', 'article', article.id, { draftId: record.id });
      res.status(201).json(aiDraftRow(record));
    } catch (error) {
      if (!(error instanceof GeminiApiError)) throw error;
      if (error.retryAfter && /^\d{1,5}$/.test(error.retryAfter)) res.set('Retry-After', error.retryAfter);
      res.status(error.status).json({ error: error.message, code: error.code, retryAfter: error.retryAfter });
    }
  });
  app.patch('/api/ai/drafts/:id', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), async (req, res) => {
    const row = await aiDrafts.findOne({ id: req.params.id });
    if (!row) return res.sendStatus(404);
    if (row.status !== 'NEEDS_EDITOR_REVIEW') return res.status(409).json({ error: 'यह draft अब edit नहीं किया जा सकता।' });
    let draft;
    try {
      draft = validateGeminiDraft(req.body?.draft, { categories, locations: ARTICLE_LOCATIONS });
    } catch (error) {
      if (!(error instanceof GeminiApiError)) throw error;
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    await aiDrafts.updateOne({ id: row.id, status: 'NEEDS_EDITOR_REVIEW' }, { $set: { draft, updated_at: now() } });
    await addAudit(req, 'ai_draft_edited', 'article', row.article_id, { draftId: row.id });
    res.json(aiDraftRow(await aiDrafts.findOne({ id: row.id })));
  });
  app.post('/api/ai/drafts/:id/status', requireRole('SUPER_ADMIN', 'ADMIN'), async (req, res) => {
    const record = await aiDrafts.findOne({ id: req.params.id });
    if (!record) return res.sendStatus(404);
    const action = String(req.body?.status || '');
    if (!['APPROVED', 'REJECTED'].includes(action)) return res.status(400).json({ error: 'अमान्य AI draft status।' });
    if (!['NEEDS_EDITOR_REVIEW', 'APPROVING'].includes(record.status)) return res.status(409).json({ error: 'यह AI draft पहले ही review हो चुका है।' });
    if (action === 'REJECTED') {
      if (record.status !== 'NEEDS_EDITOR_REVIEW') return res.status(409).json({ error: 'यह draft review के दौरान approve हो रहा है; इसे अभी reject नहीं किया जा सकता।' });
      const rejected = await aiDrafts.updateOne({ id: record.id, status: record.status }, { $set: { status: 'REJECTED', updated_at: now() } });
      if (!rejected.matchedCount) return res.status(409).json({ error: 'Draft review के दौरान बदल गया है। Refresh करके पुनः प्रयास करें।' });
      await addAudit(req, 'ai_draft_rejected', 'article', record.article_id, { draftId: record.id });
      return res.json(aiDraftRow(await aiDrafts.findOne({ id: record.id })));
    }

    const article = await articles.findOne({ id: record.article_id });
    if (!article) return res.status(409).json({ error: 'मूल खबर अब उपलब्ध नहीं है।' });
    let draft;
    try {
      draft = validateGeminiDraft(record.draft, { categories, locations: ARTICLE_LOCATIONS });
    } catch (error) {
      if (!(error instanceof GeminiApiError)) throw error;
      return res.status(409).json({ error: 'AI draft को approve करने से पहले सभी fields सही करें।', code: error.code });
    }
    const verifiedForApproval = article.status === 'VERIFIED' ||
      (article.status === 'APPROVED' && article.ai_draft_id === record.id && Boolean(article.verified));
    const manualSubmission = article.requires_admin_verification === true;
    if (!manualSubmission && sensitive.test(`${article.title} ${article.body} ${draft.headline} ${draft.body}`) && !verifiedForApproval) {
      return res.status(422).json({ error: 'संवेदनशील खबर के लिए पहले संपादक द्वारा स्रोत और तथ्यों का verification जरूरी है।' });
    }
    if (record.status === 'NEEDS_EDITOR_REVIEW') {
      const claimed = await aiDrafts.updateOne({ id: record.id, status: 'NEEDS_EDITOR_REVIEW' }, { $set: { status: 'APPROVING', updated_at: now() } });
      if (!claimed.matchedCount) return res.status(409).json({ error: 'यह draft किसी अन्य reviewer ने बदल दिया है। Refresh करके पुनः प्रयास करें।' });
    }
    const updatedArticle = await articles.updateOne({ id: article.id, status: article.status }, { $set: {
      title: draft.headline, slug: slugifyHindi(draft.headline), summary: draft.summary, body: draft.body,
      seo_title: draft.seoTitle, seo_description: draft.seoDescription, category: draft.category,
      location: draft.location, status: manualSubmission ? 'PENDING_REVIEW' : 'APPROVED',
      verified: manualSubmission ? 0 : 1,
      sensitive_verified: manualSubmission ? 0 : article.sensitive_verified || 0,
      sensitive_review_required: manualSubmission ? sensitive.test(`${draft.headline} ${draft.body}`) : article.sensitive_review_required,
      ai_draft_id: record.id, updated_at: now()
    } });
    if (!updatedArticle.matchedCount) return res.status(409).json({ error: 'मूल खबर बदल गई है। Refresh करके पुनः प्रयास करें।' });
    const finalizedDraft = await aiDrafts.updateOne({ id: record.id, status: 'APPROVING' }, { $set: { status: 'APPROVED', updated_at: now() } });
    if (!finalizedDraft.matchedCount) return res.status(409).json({ error: 'Draft approval पूरा नहीं हुआ। Refresh करके approval दोबारा जाँचें।' });
    await addAudit(req, 'ai_draft_approved', 'article', article.id, { draftId: record.id });
    res.json({ draft: aiDraftRow(await aiDrafts.findOne({ id: record.id })), article: articleRow(await articles.findOne({ id: article.id })) });
  });
  app.post('/api/articles', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR', 'REPORTER'), articleSubmissionLimiter, async (req, res) => {
    const title = text(req.body?.title);
    const body = text(req.body?.body);
    const category = String(req.body?.category || 'सहरसा');
    const location = canonicalLocation(req.body?.location || locations[0]);
    const sourceName = text(req.body?.sourceName || 'स्थानीय रिपोर्टर').slice(0, 120);
    const sourceUrlInput = String(req.body?.sourceUrl || '').trim();
    const canonicalSourceUrl = sourceUrlInput ? canonicalizeArticleUrl(sourceUrlInput) : null;
    const sourceUrl = canonicalSourceUrl ? safeImageUrl(canonicalSourceUrl) : '';
    if (title.length < 5 || title.length > 180 || body.length < 20 || body.length > 20000) return res.status(400).json({ error: 'शीर्षक 5–180 अक्षर और विवरण 20–20,000 अक्षरों के बीच होना चाहिए।' });
    if (!categories.includes(category) || !location || !ARTICLE_LOCATIONS.includes(location)) return res.status(400).json({ error: 'अमान्य category या location।' });
    if (!sourceName) return res.status(400).json({ error: 'मूल स्रोत या रिपोर्टर का नाम आवश्यक है।' });
    if (sourceUrlInput.length > 2048 || (sourceUrlInput && !sourceUrl)) return res.status(400).json({ error: 'मूल स्रोत के लिए सार्वजनिक HTTP(S) URL दें।' });
    const sensitiveReviewRequired = sensitive.test(`${title} ${body}`);
    const status = 'PENDING_REVIEW';
    const imageValue = String(req.body?.featuredImage || '').trim();
    const featuredImage = safeImageUrl(imageValue);
    if (imageValue && !featuredImage) return res.status(400).json({ error: 'फीचर इमेज के लिए सार्वजनिक HTTP(S) URL आवश्यक है।' });
    const article = await createArticle(req, {
      title, body, sourceUrl, sourceName,
      featuredImage, imageCaption: String(req.body?.imageCaption || '').trim().slice(0, 200),
      imageAlt: String(req.body?.imageAlt || '').trim().slice(0, 200) || title,
      isFeatured: parseBoolean(req.body?.isFeatured), isBreaking: parseBoolean(req.body?.isBreaking),
      isTrending: parseBoolean(req.body?.isTrending), category, location, status, requiresAdminVerification: true,
      sensitiveReviewRequired, submissionType: 'manual'
    });
    await addAudit(req, 'article_created', 'article', article.id, { status });
    res.status(201).json(article);
  });
  app.patch('/api/articles/:id', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), async (req, res) => {
    const row = await articles.findOne({ id: req.params.id });
    if (!row) return res.sendStatus(404);
    const activeAiDraft = await aiDrafts.findOne({ article_id: row.id, status: { $in: ['NEEDS_EDITOR_REVIEW', 'APPROVING'] } });
    if (activeAiDraft) return res.status(409).json({ error: 'AI review के दौरान मूल खबर नहीं बदली जा सकती। पहले AI draft edit, approve या reject करें।' });
    if (row.ai_draft_id && !['SUPER_ADMIN', 'ADMIN'].includes(req.session.user.role)) {
      return res.status(403).json({ error: 'AI-approved खबर में बदलाव के लिए Admin अनुमति जरूरी है।' });
    }
    const allowed = ['title', 'body', 'summary', 'seoTitle', 'seoDescription', 'category', 'location', 'featuredImage', 'imageCaption', 'imageAlt', 'isFeatured', 'isBreaking', 'isTrending'];
    const fields = {
      title: 'title', body: 'body', summary: 'summary', seoTitle: 'seo_title', seoDescription: 'seo_description',
      category: 'category', location: 'location', featuredImage: 'featured_image', imageCaption: 'image_caption', imageAlt: 'image_alt',
      isFeatured: 'is_featured', isBreaking: 'is_breaking', isTrending: 'is_trending'
    };
    const updates = {};
    for (const key of allowed) {
      if (req.body?.[key] === undefined) continue;
      if (key === 'featuredImage') {
        const value = String(req.body[key] || '').trim();
        if (value && !safeImageUrl(value)) return res.status(400).json({ error: 'फीचर इमेज के लिए सार्वजनिक HTTP(S) URL आवश्यक है।' });
        updates[fields[key]] = value ? safeImageUrl(value) : '';
      } else if (['isFeatured', 'isBreaking', 'isTrending'].includes(key)) {
        updates[fields[key]] = parseBoolean(req.body[key]);
      } else if (['imageCaption', 'imageAlt'].includes(key)) {
        updates[fields[key]] = String(req.body[key] || '').trim().slice(0, 200);
      } else {
        updates[fields[key]] = key === 'title' || key === 'body' ? text(req.body[key]) : key === 'location' ? canonicalLocation(req.body[key]) : String(req.body[key]);
      }
    }
    if ((updates.category && !categories.includes(updates.category)) || (updates.location !== undefined && (!updates.location || !ARTICLE_LOCATIONS.includes(updates.location)))) return res.status(400).json({ error: 'अमान्य category या location।' });
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'अपडेट करने के लिए कोई मान्य field नहीं मिला।' });
    if (row.requires_admin_verification === true) {
      updates.status = 'PENDING_REVIEW';
      updates.verified = 0;
      updates.sensitive_verified = 0;
      updates.sensitive_review_required = sensitive.test(`${updates.title ?? row.title} ${updates.body ?? row.body}`);
      updates.published_at = null;
    }
    updates.updated_at = now();
    await articles.updateOne({ id: row.id }, { $set: updates });
    await addAudit(req, 'article_updated', 'article', row.id, Object.keys(updates).filter(key => key !== 'updated_at'));
    res.json(articleRow(await articles.findOne({ id: row.id })));
  });
  app.post('/api/articles/:id/status', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), async (req, res) => {
    const row = await articles.findOne({ id: req.params.id });
    if (!row) return res.sendStatus(404);
    const action = String(req.body?.status || '');
    const allowed = ['VERIFIED', 'SENSITIVE_VERIFIED', 'APPROVED', 'REJECTED', 'PUBLISHED'];
    if (!allowed.includes(action)) return res.status(400).json({ error: 'अमान्य status।' });
    const requiresAdminVerification = row.requires_admin_verification === true;
    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(req.session.user.role);
    if (requiresAdminVerification && ['VERIFIED', 'SENSITIVE_VERIFIED', 'APPROVED'].includes(action) && !isAdmin) {
      return res.status(403).json({ error: 'इस रिपोर्ट के सत्यापन और अनुमोदन के लिए Admin अनुमति जरूरी है।' });
    }
    if (requiresAdminVerification && action === 'VERIFIED' && row.status !== 'PENDING_REVIEW') {
      return res.status(422).json({ error: 'रिपोर्ट सत्यापन के लिए लंबित समीक्षा में होनी चाहिए।' });
    }
    if (requiresAdminVerification && action === 'APPROVED' && row.status !== 'VERIFIED') {
      return res.status(422).json({ error: 'Admin approval से पहले रिपोर्ट का मानवीय सत्यापन जरूरी है।' });
    }
    if (action === 'SENSITIVE_VERIFIED') {
      if (!requiresAdminVerification || !(row.sensitive_review_required || sensitive.test(`${row.title} ${row.body}`))) {
        return res.status(422).json({ error: 'यह रिपोर्ट संवेदनशील अतिरिक्त सत्यापन के लिए चिह्नित नहीं है।' });
      }
      if (row.status !== 'VERIFIED') return res.status(422).json({ error: 'अतिरिक्त सत्यापन से पहले सामान्य मानवीय सत्यापन जरूरी है।' });
      const verified = await articles.updateOne({ id: row.id, status: 'VERIFIED' }, { $set: { sensitive_verified: 1, updated_at: now() } });
      if (!verified.matchedCount) return res.status(409).json({ error: 'रिपोर्ट बदल गई है। Refresh करके पुनः प्रयास करें।' });
      await addAudit(req, 'article_sensitive_verified', 'article', row.id);
      return res.json(articleRow(await articles.findOne({ id: row.id })));
    }
    if (['APPROVED', 'PUBLISHED'].includes(action)) {
      const activeDraft = await aiDrafts.findOne({ article_id: row.id, status: { $in: ['NEEDS_EDITOR_REVIEW', 'APPROVING'] } });
      if (activeDraft) return res.status(422).json({ error: 'AI draft को Admin द्वारा review किए बिना खबर approve/publish नहीं हो सकती।' });
    }
    if (action === 'PUBLISHED' && row.status !== 'APPROVED') return res.status(422).json({ error: 'पहले खबर को APPROVED करना जरूरी है।' });
    if (action === 'PUBLISHED' && row.ai_draft_id) {
      const approvedDraft = await aiDrafts.findOne({ id: row.ai_draft_id, status: 'APPROVED' });
      if (!approvedDraft) return res.status(422).json({ error: 'AI draft के Admin approval के बाद ही खबर प्रकाशित हो सकती है।' });
    }
    if (action === 'APPROVED' && sensitive.test(`${row.title} ${row.body}`) && row.status !== 'VERIFIED') return res.status(422).json({ error: 'संवेदनशील खबर के लिए पहले संपादक द्वारा सत्यापन जरूरी है।' });
    if (action === 'APPROVED' && requiresAdminVerification && (row.sensitive_review_required || sensitive.test(`${row.title} ${row.body}`)) && !row.sensitive_verified) {
      return res.status(422).json({ error: 'संवेदनशील रिपोर्ट के लिए अतिरिक्त Admin सत्यापन जरूरी है।' });
    }
    const changes = { status: action, verified: ['VERIFIED', 'APPROVED', 'PUBLISHED'].includes(action) ? 1 : row.verified, updated_at: now() };
    if (action === 'PUBLISHED') changes.published_at = now();
    const updated = await articles.updateOne({ id: row.id, status: row.status }, { $set: changes });
    if (!updated.matchedCount) return res.status(409).json({ error: 'खबर की स्थिति बदल गई; रिफ्रेश करके फिर प्रयास करें।' });
    await addAudit(req, `article_${action.toLowerCase()}`, 'article', row.id);
    res.json(articleRow(await articles.findOne({ id: row.id })));
  });
  app.post('/api/articles/bulk', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), async (req, res) => {
    const action = String(req.body?.action || '');
    const requestedIds = req.body?.ids;
    if (!['PUBLISHED', 'DELETE'].includes(action) || !Array.isArray(requestedIds) || requestedIds.length < 1 || requestedIds.length > 100 ||
      requestedIds.some(id => typeof id !== 'string' || !id.trim() || id.trim().length > 128)) {
      return res.status(400).json({ error: 'वैध bulk action और 1 से 100 खबरों की सूची आवश्यक है।' });
    }
    const ids = [...new Set(requestedIds.map(id => id.trim()))];
    const results = [];
    for (const id of ids) {
      const row = await articles.findOne({ id });
      if (!row) {
        results.push({ id, status: 'FAILED', error: 'खबर नहीं मिली।' });
        continue;
      }
      if (action === 'DELETE') {
        const deleted = await articles.deleteOne({ id });
        if (!deleted.deletedCount) {
          results.push({ id, status: 'FAILED', error: 'खबर हटाने से पहले बदल गई।' });
          continue;
        }
        await addAudit(req, 'article_deleted', 'article', id, { bulk: true });
        results.push({ id, status: 'DELETED' });
        continue;
      }
      if (row.status !== 'APPROVED' || !row.verified) {
        results.push({ id, status: 'FAILED', error: 'केवल सत्यापित और स्वीकृत खबर प्रकाशित की जा सकती है।' });
        continue;
      }
      const activeDraft = await aiDrafts.findOne({ article_id: id, status: { $in: ['NEEDS_EDITOR_REVIEW', 'APPROVING'] } });
      if (activeDraft) {
        results.push({ id, status: 'FAILED', error: 'AI draft का Admin review पूरा नहीं हुआ है।' });
        continue;
      }
      if (row.ai_draft_id && !(await aiDrafts.findOne({ id: row.ai_draft_id, status: 'APPROVED' }))) {
        results.push({ id, status: 'FAILED', error: 'AI draft को Admin द्वारा approve करना जरूरी है।' });
        continue;
      }
      if (sensitive.test(`${row.title} ${row.body}`) && !row.verified) {
        results.push({ id, status: 'FAILED', error: 'संवेदनशील खबर के लिए मानव सत्यापन जरूरी है।' });
        continue;
      }
      const publishedAt = now();
      const updated = await articles.updateOne(
        { id, status: 'APPROVED', verified: 1 },
        { $set: { status: 'PUBLISHED', published_at: publishedAt, updated_at: publishedAt } }
      );
      if (!updated.matchedCount) {
        results.push({ id, status: 'FAILED', error: 'खबर की स्थिति बदल गई; रिफ्रेश करके फिर प्रयास करें।' });
        continue;
      }
      await addAudit(req, 'article_published', 'article', id, { bulk: true });
      results.push({ id, status: 'PUBLISHED' });
    }
    const successCount = results.filter(result => result.status !== 'FAILED').length;
    res.json({ action, results, successCount, failedCount: results.length - successCount });
  });
  app.delete('/api/articles/:id', requireRole('SUPER_ADMIN', 'ADMIN', 'EDITOR'), async (req, res) => {
    const row = await articles.findOne({ id: req.params.id }, { projection: { id: 1 } });
    if (!row) return res.sendStatus(404);
    await articles.deleteOne({ id: row.id });
    await addAudit(req, 'article_deleted', 'article', row.id);
    res.sendStatus(204);
  });

  app.get('/api/sources', requireRole('SUPER_ADMIN'), async (_req, res) => {
    const rows = await sources.find({}).sort({ created_at: -1 }).toArray();
    res.json(rows.map(sourceDto));
  });
  app.post('/api/sources', requireRole('SUPER_ADMIN'), rssTestLimiter, async (req, res) => {
    const name = text(req.body?.name).slice(0, 100);
    const url = String(req.body?.url || '').trim().slice(0, 2048);
    const category = String(req.body?.category || 'सहरसा');
    const region = String(req.body?.region || 'Saharsa City');
    const enabled = req.body?.enabled === true;
    if (name.length < 2 || !url || !categories.includes(category) || !rssRegions.includes(region)) return res.status(400).json({ error: 'सोर्स नाम, RSS URL, category और क्षेत्र सही चुनें।' });
    let validationFeed = null;
    try {
      if (enabled) validationFeed = await rssFetcher(url);
      else await validateFeedUrl(url);
    } catch (error) { return res.status(422).json({ code: feedErrorCode(error), error: safeFeedMessage(error) }); }
    const validatedAt = enabled ? now() : null;
    const id = randomUUID();
    const row = {
      id, name, url, type: 'RSS', category, region, enabled: enabled ? 1 : 0, reliability: 50,
      last_fetched: validatedAt, last_success: validatedAt, last_error: null, last_error_code: null, discovered_count: 0,
      last_test_item_count: validationFeed?.items.length || 0, created_at: now()
    };
    try { await sources.insertOne(row); } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ error: 'यह RSS URL पहले से जोड़ा गया है।' });
      throw error;
    }
    await addAudit(req, 'rss_source_created', 'news_source', id, { category, region, enabled });
    res.status(201).json(sourceDto(row));
  });
  app.patch('/api/sources/:id', requireRole('SUPER_ADMIN'), rssTestLimiter, async (req, res) => {
    const row = await sources.findOne({ id: req.params.id });
    if (!row) return res.sendStatus(404);
    const updates = {};
    if (req.body?.name !== undefined) {
      const name = text(req.body.name).slice(0, 100);
      if (name.length < 2) return res.status(400).json({ error: 'सोर्स का नाम कम से कम 2 अक्षर का होना चाहिए।' });
      updates.name = name;
    }
    if (req.body?.category !== undefined) {
      if (!categories.includes(req.body.category)) return res.status(400).json({ error: 'अमान्य category।' });
      updates.category = req.body.category;
    }
    if (req.body?.region !== undefined) {
      if (!rssRegions.includes(req.body.region)) return res.status(400).json({ error: 'अमान्य जिला या क्षेत्र।' });
      updates.region = req.body.region;
    }
    if (req.body?.enabled !== undefined && typeof req.body.enabled !== 'boolean') return res.status(400).json({ error: 'enabled का मान true या false होना चाहिए।' });
    const nextEnabled = req.body?.enabled === undefined ? isEnabled(row) : req.body.enabled;
    const nextUrl = req.body?.url === undefined ? row.url : String(req.body.url).trim().slice(0, 2048);
    if (!nextUrl) return res.status(400).json({ error: 'RSS URL आवश्यक है।' });
    let validationFeed = null;
    try {
      if (nextEnabled && (req.body?.url !== undefined || !isEnabled(row))) validationFeed = await rssFetcher(nextUrl);
      else if (req.body?.url !== undefined) await validateFeedUrl(nextUrl);
    } catch (error) { return res.status(422).json({ code: feedErrorCode(error), error: safeFeedMessage(error) }); }
    updates.url = nextUrl;
    updates.enabled = nextEnabled ? 1 : 0;
    if (validationFeed) {
      updates.last_fetched = now();
      updates.last_success = updates.last_fetched;
      updates.last_error = null;
      updates.last_error_code = null;
      updates.last_test_item_count = validationFeed.items.length;
    }
    updates.updated_at = now();
    await sources.updateOne({ id: row.id }, { $set: updates });
    await addAudit(req, 'rss_source_updated', 'news_source', row.id, { enabled: nextEnabled, fields: Object.keys(updates).filter(key => key !== 'updated_at') });
    res.json(sourceDto({ ...row, ...updates }));
  });
  app.delete('/api/sources/:id', requireRole('SUPER_ADMIN'), rssTestLimiter, async (req, res) => {
    const row = await sources.findOne({ id: req.params.id });
    if (!row) return res.sendStatus(404);
    await sources.deleteOne({ id: row.id });
    await addAudit(req, 'rss_source_deleted', 'news_source', row.id, { name: row.name });
    res.sendStatus(204);
  });
  app.post('/api/sources/:id/test', requireRole('SUPER_ADMIN'), rssTestLimiter, async (req, res) => {
    const row = await sources.findOne({ id: req.params.id });
    if (!row) return res.sendStatus(404);
    const testedAt = now();
    try {
      const feed = await rssFetcher(row.url);
      await sources.updateOne({ id: row.id }, { $set: { last_fetched: testedAt, last_success: now(), last_error: null, last_error_code: null, last_test_item_count: feed.items.length } });
      res.json({ ok: true, itemCount: feed.items.length, testedAt, finalHost: new URL(feed.finalUrl).hostname });
    } catch (error) {
      const message = safeFeedMessage(error);
      const errorCode = feedErrorCode(error);
      await sources.updateOne({ id: row.id }, {
        $set: {
          last_fetched: testedAt, last_error: message, last_error_code: errorCode,
          ...(sourceStatus({ ...row, last_error: message, last_error_code: errorCode }) === 'BLOCKED' ? { enabled: 0 } : {})
        }
      });
      res.status(502).json({ ok: false, itemCount: 0, testedAt, code: errorCode, error: message });
    }
  });
  app.get('/api/audit', requireRole('SUPER_ADMIN', 'ADMIN'), async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const rows = await auditLogs.find({}).sort({ created_at: -1 }).limit(limit).toArray();
    const userIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
    const auditUsers = userIds.length ? await users.find({ id: { $in: userIds } }).toArray() : [];
    const emails = new Map(auditUsers.map(user => [user.id, user.email]));
    res.json(rows.map(row => ({ ...plainDocument(row), email: emails.get(row.user_id) || null })));
  });

  app.post('/api/ingest', requireRole('SUPER_ADMIN'), rssTestLimiter, async (req, res) => {
    try {
      const result = await runRssDiscovery(db, { env, fetchFeed: rssFetcher, trigger: 'admin' });
      if (result.skipped) return res.status(409).json({ error: 'RSS discovery पहले से चल रहा है।', reason: result.reason });
      await addAudit(req, 'rss_discovery_started', 'automation_job', result.jobId, { added: result.added, state: result.state });
      res.json(result);
    } catch (error) {
      console.error(JSON.stringify({ event: 'rss_discovery_failed', errorType: typeof error?.name === 'string' ? error.name : 'Error', errorCode: safeDriverCode(error?.code) }));
      res.status(500).json({ error: 'RSS discovery पूरा नहीं हो पाया।' });
    }
  });
  app.post('/api/automation/discover', automationLimiter, async (req, res) => {
    if (!env.AUTOMATION_TOKEN) return res.status(503).json({ error: 'Automation authentication is not configured.' });
    const authorization = String(req.get('authorization') || '');
    const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!safeTokenMatches(provided, env.AUTOMATION_TOKEN)) return res.status(401).json({ error: 'unauthorized' });
    const setting = await settings.findOne({ _id: 'rss_discovery' });
    if (setting?.enabled === false) return res.status(409).json({ error: 'RSS automation is paused.' });
    try {
      const result = await runRssDiscovery(db, { env, fetchFeed: rssFetcher, trigger: 'github_actions' });
      if (result.skipped) return res.status(409).json({ error: 'RSS discovery is already running.', reason: result.reason });
      res.json(result);
    } catch (error) {
      console.error(JSON.stringify({ event: 'rss_discovery_failed', errorType: typeof error?.name === 'string' ? error.name : 'Error', errorCode: safeDriverCode(error?.code) }));
      res.status(500).json({ error: 'RSS discovery could not complete.' });
    }
  });
  app.get('/api/automation/status', requireRole('SUPER_ADMIN'), async (_req, res) => {
    const [setting, jobs] = await Promise.all([
      settings.findOne({ _id: 'rss_discovery' }),
      automationJobs.find({ type: 'rss_discovery' }).sort({ created_at: -1 }).limit(10).toArray()
    ]);
    res.json({
      enabled: setting?.enabled !== false, schedulerReady: Boolean(env.AUTOMATION_TOKEN),
      interval: 'Hourly GitHub Actions schedule', lastRunAt: jobs[0]?.finished_at || jobs[0]?.started_at || null,
      jobs: jobs.map(job => ({ id: job.id, state: job.state, added: job.added, duplicates: job.duplicates, rejected: job.rejected || 0, sourceCount: job.source_count || 0, processedSources: job.processed_sources || 0, reason: job.skip_reason || null, errors: job.errors, createdAt: job.created_at, startedAt: job.started_at, finishedAt: job.finished_at }))
    });
  });
  app.patch('/api/automation/control', requireRole('SUPER_ADMIN'), async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled का मान true या false होना चाहिए।' });
    await settings.updateOne({ _id: 'rss_discovery' }, { $set: { enabled: req.body.enabled, updated_at: now(), updated_by: req.session.user.id } }, { upsert: true });
    await addAudit(req, req.body.enabled ? 'rss_automation_enabled' : 'rss_automation_paused', 'automation', 'rss_discovery');
    res.json({ enabled: req.body.enabled });
  });

  app.get('/api/public/articles', async (req, res) => {
    const paginationRequested = req.query.page !== undefined;
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const filter = { status: 'PUBLISHED' };
    const category = String(req.query.category || '').trim().slice(0, 80);
    const query = String(req.query.q || '').trim().slice(0, 100);
    if (category) filter.category = category;
    if (query) {
      const search = new RegExp(escapedSearchPattern(query), 'i');
      filter.$or = [{ title: search }, { summary: search }, { body: search }, { category: search }];
    }

    if (!paginationRequested && !category && !query) {
      const rows = await articles.find(filter).sort({ published_at: -1 }).limit(limit).toArray();
      return res.json(rows.map(publicArticleRow));
    }

    const requestedPage = Math.max(1, Math.min(1_000_000, Number(req.query.page) || 1));
    const total = await articles.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);
    const page = totalPages ? Math.min(requestedPage, totalPages) : 1;
    const rows = await articles.find(filter).sort({ published_at: -1 }).skip((page - 1) * limit).limit(limit).toArray();
    res.json({ items: rows.map(publicArticleRow), page, limit, total, totalPages });
  });
  app.get('/article/:slug', async (req, res) => {
    const row = await articles.findOne({ slug: req.params.slug, status: 'PUBLISHED' });
    if (!row) return res.status(404).sendFile('not-found.html', { root: path.join(root, 'public') });
    const article = publicArticleRow(row);
    const description = article.seoDescription || article.summary || article.body.slice(0, 155);
    const origin = env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    const url = `${origin}/article/${encodeURIComponent(article.slug)}`;
    const schemaJson = JSON.stringify({ '@context': 'https://schema.org', '@type': 'NewsArticle', headline: article.title, description, image: article.featuredImage ? [article.featuredImage] : undefined, datePublished: article.publishedAt, dateModified: article.updatedAt, author: { '@type': 'Organization', name: env.SITE_NAME || 'Saharsa News' }, publisher: { '@type': 'Organization', name: env.SITE_NAME || 'Saharsa News' }, mainEntityOfPage: url }).replace(/</g, '\\u003c');
    const imageMeta = article.featuredImage ? `<meta property="og:image" content="${escapeHtml(article.featuredImage)}"><meta name="twitter:image" content="${escapeHtml(article.featuredImage)}">` : '';
    const image = article.featuredImage ? `<figure class="article-image-wrap"><img class="article-image" data-src="${escapeHtml(article.featuredImage)}" alt="${escapeHtml(article.imageAlt || article.title)}" loading="eager"><div class="image-fallback" hidden>सहरसा <b>NEWS</b></div>${article.imageCaption ? `<figcaption>${escapeHtml(article.imageCaption)}</figcaption>` : ''}</figure>` : '';
    res.type('html').send(`<!doctype html><html lang="hi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(article.seoTitle || article.title)} | Saharsa News</title><meta name="description" content="${escapeHtml(description)}"><link rel="canonical" href="${escapeHtml(url)}"><meta property="og:type" content="article"><meta property="og:title" content="${escapeHtml(article.title)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:url" content="${escapeHtml(url)}">${imageMeta}<meta name="twitter:card" content="${article.featuredImage ? 'summary_large_image' : 'summary'}"><script type="application/ld+json">${schemaJson}</script><link rel="stylesheet" href="/portal.css"><script src="/article.js" defer></script></head><body><header><a class="logo" href="/">सहरसा <b>NEWS</b></a><nav><a href="/">होम</a><a href="/#latest">ताज़ा खबरें</a><a href="/admin">न्यूज़रूम</a></nav></header><main class="article"><a class="back" href="/">← मुख्य पृष्ठ</a><div class="crumb">होम / ${escapeHtml(article.category)} / ${escapeHtml(article.location)}</div><span class="tag">${escapeHtml(article.category)} · ${escapeHtml(article.location)}</span><h1>${escapeHtml(article.title)}</h1><p class="summary">${escapeHtml(description)}</p>${image}<div class="byline">Saharsa News Desk · ${new Date(article.publishedAt).toLocaleDateString('hi-IN', { dateStyle: 'long' })} · ${escapeHtml(article.sourceName || 'स्रोत विवरण')}</div><div class="body">${escapeHtml(article.body).split(/\n+/).map(paragraph => `<p>${paragraph}</p>`).join('')}</div><div class="source">मूल स्रोत: ${article.sourceUrl ? `<a href="${escapeHtml(article.sourceUrl)}" rel="nofollow noopener">${escapeHtml(article.sourceName || new URL(article.sourceUrl).hostname)}</a>` : escapeHtml(article.sourceName || 'स्थानीय डेस्क')}</div></main><footer>सहरसा की हर खबर, सबसे पहले।</footer></body></html>`);
  });
  app.get('/feed.xml', async (_req, res) => {
    const rows = await articles.find({ status: 'PUBLISHED' }).sort({ published_at: -1 }).limit(50).toArray();
    const base = env.PUBLIC_URL || `${_req.protocol}://${_req.get('host')}`;
    res.type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Saharsa News</title><link>${escapeXml(base)}</link><description>सहरसा की हर खबर, सबसे पहले।</description><language>hi-IN</language>${rows.map(article => `<item><title>${escapeXml(article.title)}</title><link>${escapeXml(base)}/article/${encodeURIComponent(article.slug)}</link><guid>${escapeXml(base)}/article/${encodeURIComponent(article.slug)}</guid><description>${escapeXml(article.seo_description || article.summary || '')}</description><pubDate>${new Date(article.published_at).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`);
  });
  app.get('/sitemap.xml', async (_req, res) => {
    const rows = await articles.find({ status: 'PUBLISHED' }, { projection: { slug: 1, updated_at: 1 } }).toArray();
    const base = env.PUBLIC_URL || `${_req.protocol}://${_req.get('host')}`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[`<url><loc>${escapeXml(base)}/</loc></url>`, ...rows.map(article => `<url><loc>${escapeXml(base)}/article/${encodeURIComponent(article.slug)}</loc><lastmod>${new Date(article.updated_at).toISOString()}</lastmod></url>`)].join('')}</urlset>`);
  });
  app.get('/news-sitemap.xml', async (_req, res) => {
    const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const rows = await articles.find({ status: 'PUBLISHED', published_at: { $gte: cutoff } }).sort({ published_at: -1 }).toArray();
    const base = env.PUBLIC_URL || `${_req.protocol}://${_req.get('host')}`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">${rows.map(article => `<url><loc>${escapeXml(base)}/article/${encodeURIComponent(article.slug)}</loc><news:news><news:publication><news:name>Saharsa News</news:name><news:language>hi</news:language></news:publication><news:publication_date>${new Date(article.published_at).toISOString()}</news:publication_date><news:title>${escapeXml(article.title)}</news:title></news:news></url>`).join('')}</urlset>`);
  });
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${env.PUBLIC_URL || `${_req.protocol}://${_req.get('host')}`}/sitemap.xml\n`));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route नहीं मिला।' }));
  app.get('/', (_req, res) => res.sendFile('index.html', { root: path.join(root, 'public') }));
  return app;
}

export async function connectDatabase(env = process.env, { validated = false } = {}) {
  if (!validated) validateStartupEnvironment(env);
  let client;
  try {
    client = new MongoClient(env.MONGODB_URI, { appName: 'saharsa-news-render', serverSelectionTimeoutMS: 10000 });
    await client.connect();
    const db = client.db(env.MONGODB_DB?.trim() || 'saharsa_news');
    await db.command({ ping: 1 });
    await ensureIndexes(db);
    return { client, db };
  } catch (error) {
    await client?.close().catch(() => {});
    console.error(JSON.stringify({
      event: 'mongodb_startup_failed',
      stage: 'mongodb_initialization',
      ...safeMongoFailureDetails(error),
      causeType: error?.cause ? safeErrorType(error.cause.name) : undefined,
      causeCode: safeDriverCode(error?.cause?.code)
    }));
    throw startupError('MONGODB_CONNECT_FAILED', 'MongoDB connection failed. Check Atlas network access and the Render MONGODB_URI setting; secret values were not logged.', 'mongodb_initialization', error);
  }
}

export function registerPostListenLifecycle({
  server,
  client,
  processRef = process,
  log = message => console.info(message),
  errorLog = message => console.error(message)
} = {}) {
  if (!server || !client) {
    console.error(JSON.stringify({ event: 'post_listen_initialization_failed', errorCode: 'INVALID_LIFECYCLE_STATE' }));
    return;
  }

  let shuttingDown = false;
  const shutdown = signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(JSON.stringify({ event: 'server_shutdown_started', signal, stage: 'shutdown' }));
    server.close(() => {
      client.close().catch(() => {}).finally(() => {
        if (typeof processRef.exit === 'function') processRef.exit(0);
        else processRef.exitCode = 0;
      });
    });
  };

  try {
    processRef.once('SIGTERM', () => shutdown('SIGTERM'));
    processRef.once('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    errorLog(JSON.stringify({
      event: 'post_listen_initialization_failed',
      errorType: safeErrorType(error?.name),
      errorCode: safeDriverCode(error?.code) || 'SIGNAL_HANDLER_SETUP_FAILED'
    }));
  }

  try {
    server.once('error', error => {
      const code = safeDriverCode(error?.code) || 'HTTP_RUNTIME_ERROR';
      errorLog(JSON.stringify({
        event: 'http_runtime_error',
        errorType: safeErrorType(error?.name),
        errorCode: code
      }));
      processRef.exitCode = 1;
    });
  } catch (error) {
    errorLog(JSON.stringify({
      event: 'post_listen_initialization_failed',
      errorType: safeErrorType(error?.name),
      errorCode: safeDriverCode(error?.code) || 'SERVER_ERROR_HANDLER_SETUP_FAILED'
    }));
  }
}

export async function startServer(env = process.env) {
  const { port } = validateStartupEnvironment(env);
  const { client, db } = await connectDatabase(env, { validated: true });
  let server;
  try {
    const app = createApp({ db, env });
    server = app.listen(port, '0.0.0.0');
    await new Promise((resolve, reject) => {
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      const onError = error => {
        server.off('listening', onListening);
        reject(error);
      };
      server.once('listening', onListening);
      server.once('error', onError);
    });
  } catch (error) {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.close().catch(() => {});
    const code = safeDriverCode(error?.code) || 'HTTP_LISTEN_FAILED';
    error.startupStage = 'http_initialization';
    console.error(JSON.stringify({ event: 'http_startup_failed', ...safeStartupFailureDetails(error), errorCode: code }));
    throw startupError('HTTP_LISTEN_FAILED', 'HTTP server could not bind to the configured PORT.', 'http_initialization', error);
  }
  console.info(JSON.stringify({ event: 'http_listening', host: '0.0.0.0', port, nodeVersion: process.versions.node }));
  registerPostListenLifecycle({ server, client });
  return { app, server, client };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch(error => {
    if (error?.startupStage === 'post_listen_initialization') {
      console.error(JSON.stringify({
        event: 'post_listen_initialization_failed',
        ...safeStartupFailureDetails(error),
        code: safeDriverCode(error?.code) || 'POST_LISTEN_INITIALIZATION_FAILED',
        message: 'The HTTP server started, but post-listen setup failed.'
      }));
      process.exitCode = 1;
      return;
    }
    console.error(JSON.stringify({
      event: 'startup_failed',
      ...safeStartupFailureDetails(error),
      code: safeDriverCode(error?.code) || 'STARTUP_FAILED',
      message: error?.safeMessage || 'Server startup failed. See the sanitized startup diagnostics above.'
    }));
    process.exitCode = 1;
  });
}
