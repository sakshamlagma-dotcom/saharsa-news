import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { createApp, registerPostListenLifecycle, safeMongoFailureDetails, safeStartupFailureDetails, validateStartupEnvironment } from '../server.js';
import { RssFeedError } from '../rss.js';
import { MemoryDatabase } from './memory-mongo.js';

const startupLogs = [];
assert.throws(() => validateStartupEnvironment({ NODE_ENV: 'production', SESSION_SECRET: 'test-only-secret-0123456789012345' }, line => startupLogs.push(line)), error => error.code === 'MISSING_MONGODB_URI' && error.startupStage === 'environment_validation');
const missingUriLog = JSON.parse(startupLogs.at(-1));
assert.equal(missingUriLog.mongodbUriConfigured, false);
assert.equal(startupLogs.join('\n').includes('test-only-secret'), false, 'startup diagnostics must not include secrets');
assert.throws(() => validateStartupEnvironment({ NODE_ENV: 'production', MONGODB_URI: 'mongodb+srv://example.invalid/saharsa_news' }, line => startupLogs.push(line)), error => error.code === 'INVALID_SESSION_SECRET');
assert.equal(startupLogs.join('\n').includes('mongodb+srv://'), false, 'startup diagnostics must not include connection strings');
assert.equal(validateStartupEnvironment({ NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/saharsa_news', PORT: '10000' }, line => startupLogs.push(line)).port, 10000);
const authFailure = safeMongoFailureDetails({ name: 'MongoServerError', code: 8000, codeName: 'AtlasError', message: 'bad auth: authentication failed; secret=not-for-logs' });
assert.equal(authFailure.failureCategory, 'authentication_failed');
assert.equal(authFailure.errorCode, 8000);
assert.equal(authFailure.errorCodeName, 'AtlasError');
assert.equal(JSON.stringify(authFailure).includes('not-for-logs'), false, 'Mongo diagnostics must not include raw server messages');
assert.equal(safeMongoFailureDetails({ name: 'MongoServerError', message: 'IP address 192.0.2.4 is not allowed to access this cluster' }).failureCategory, 'atlas_network_access_denied');
assert.equal(safeMongoFailureDetails({ name: 'MongoServerSelectionError', cause: { name: 'MongoNetworkError' } }).failureCategory, 'network_or_server_selection_failed');
const startupFailure = safeStartupFailureDetails({
  name: 'MongoRuntimeError', code: 'ECONNRESET', startupStage: 'mongodb_initialization',
  cause: { name: 'MongoNetworkError', code: 'ETIMEDOUT', message: 'credential=not-for-logs' }
});
assert.deepEqual(startupFailure, {
  stage: 'mongodb_initialization', errorType: 'MongoRuntimeError', errorCode: 'ECONNRESET',
  causeType: 'MongoNetworkError', causeCode: 'ETIMEDOUT'
});
assert.equal(JSON.stringify(startupFailure).includes('not-for-logs'), false, 'startup diagnostics exclude raw exception messages');
assert.equal(safeStartupFailureDetails({ startupStage: 'mongodb_initialization', cause: { name: 'credential=not-for-logs' } }).causeType, 'Error');

const setupRaceDb = new MemoryDatabase();
const setupRaceApp = createApp({
  db: setupRaceDb,
  env: { NODE_ENV: 'test', SESSION_SECRET: 'integration-test-session-secret-0123456789' }
});
const setupRaceServer = setupRaceApp.listen(0, '127.0.0.1');
await new Promise((resolve, reject) => { setupRaceServer.once('listening', resolve); setupRaceServer.once('error', reject); });
try {
  const setupUrl = `http://127.0.0.1:${setupRaceServer.address().port}/api/auth/setup`;
  const setupResponses = await Promise.all([
    fetch(setupUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'first-admin@example.test', password: 'strong-test-password-123' }) }),
    fetch(setupUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'second-admin@example.test', password: 'another-strong-password-123' }) })
  ]);
  assert.deepEqual(setupResponses.map(response => response.status).sort(), [201, 409], 'concurrent first-run setup creates exactly one SUPER_ADMIN');
  assert.equal(await setupRaceDb.collection('render_users').countDocuments(), 1);
} finally {
  await new Promise(resolve => setupRaceServer.close(resolve));
}

const lifecycleLogs = [];
const lifecycleErrors = [];
const lifecycleServer = new EventEmitter();
lifecycleServer.close = callback => callback?.();
const lifecycleClient = { close: async () => {} };
const lifecycleProcess = new EventEmitter();
lifecycleProcess.exitCode = 0;
lifecycleProcess.exit = code => { lifecycleProcess.exitCode = code; };
registerPostListenLifecycle({
  server: lifecycleServer,
  client: lifecycleClient,
  processRef: lifecycleProcess,
  log: line => lifecycleLogs.push(line),
  errorLog: line => lifecycleErrors.push(line)
});
lifecycleServer.emit('error', Object.assign(new Error('secret=not-for-logs'), { code: 'EADDRINUSE' }));
assert.equal(lifecycleProcess.exitCode, 1);
assert.deepEqual(JSON.parse(lifecycleErrors[0]), { event: 'http_runtime_error', errorType: 'Error', errorCode: 'EADDRINUSE' });
assert.equal(lifecycleErrors.length, 1);
assert.equal(JSON.stringify(lifecycleErrors).includes('not-for-logs'), false);
assert.equal(JSON.stringify(lifecycleLogs).includes('not-for-logs'), false);
assert.equal(lifecycleLogs.some(line => line.includes('startup_failed') || line.includes('POST_LISTEN_INITIALIZATION_FAILED')), false);

const db = new MemoryDatabase();
const recentFeedDate = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
const testFeedItems = [
  { title: 'सहरसा में विद्यालय कार्यक्रम की शुरुआत', body: 'स्रोत के RSS सारांश में जिले के विद्यालयों के कार्यक्रम का विवरण दिया गया है।', link: 'https://news.example.test/saharsa-school', publishedAt: recentFeedDate },
  { title: 'सहरसा शहर में सड़क दुर्घटना की नई पुष्टि', body: 'स्रोत ने सड़क दुर्घटना और स्थानीय प्रशासन की प्रतिक्रिया का संक्षिप्त विवरण दिया है।', link: 'https://news.example.test/saharsa-accident', publishedAt: recentFeedDate }
];
const rssFetcher = async url => {
  if (url.includes('invalid-feed.example.test')) throw new RssFeedError('INVALID_FEED', 'Response is not an RSS or Atom feed.');
  return { title: 'Test feed', items: testFeedItems, finalUrl: url };
};
const generatedGeminiDraft = {
  headline: 'सहरसा में समाचार से जुड़ी नई पहल',
  summary: 'स्रोत के अनुसार जिले में एक नई पहल शुरू हुई।',
  body: 'स्रोत में जिले की नई पहल का विवरण दिया गया है। आगे की जानकारी संबंधित विभाग से सत्यापित की जानी चाहिए।',
  seoTitle: 'सहरसा में नई पहल की जानकारी',
  seoDescription: 'सहरसा जिले में शुरू हुई पहल और उसके स्रोत-आधारित विवरण की खबर।',
  category: 'शिक्षा',
  location: 'Unknown',
  needsVerification: ['कार्यक्रम की तारीख मूल स्रोत से जाँचें।']
};
const accidentGeminiDraft = {
  headline: 'सहरसा में सड़क दुर्घटना की स्रोत-आधारित खबर',
  summary: 'स्रोत में सड़क दुर्घटना का संक्षिप्त विवरण दिया गया है।',
  body: 'सहरसा में हुई सड़क दुर्घटना की जानकारी स्रोत में दी गई है। घटना और संबंधित तथ्यों की पुष्टि संपादक को मूल स्रोत से करनी होगी।',
  seoTitle: 'सहरसा सड़क दुर्घटना की जानकारी',
  seoDescription: 'सहरसा में हुई सड़क दुर्घटना के बारे में स्रोत-आधारित जानकारी।',
  category: 'अपराध',
  location: 'Unknown',
  needsVerification: ['घटना का विवरण और तारीख मूल स्रोत से सत्यापित करें।']
};
const successfulGeminiMock = async (_url, options) => {
  const prompt = JSON.parse(options.body).contents[0].parts[0].text;
  const result = prompt.includes('दुर्घटना') ? accidentGeminiDraft : generatedGeminiDraft;
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }]
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
let geminiMock = successfulGeminiMock;
const geminiCalls = [];
const geminiFetcher = async (url, options) => {
  geminiCalls.push({ url, options });
  return geminiMock(url, options);
};
const importedArticleHtml = `<!doctype html><html><head><title>Community project title</title><meta property="og:title" content="सहरसा में सामुदायिक पुस्तकालय योजना की बैठक"><meta property="og:description" content="सहरसा में सामुदायिक पुस्तकालय योजना पर चर्चा की गई।"><meta property="og:site_name" content="Test Publisher"><meta property="og:image" content="https://images.example.test/publisher-photo.jpg"><link rel="canonical" href="https://publisher.example.test/news/saharsa-school?utm_source=feed"></head><body><article><p>सहरसा में सामुदायिक पुस्तकालय योजना पर बैठक हुई। आयोजकों ने इसके उद्देश्य और आगे की गतिविधियों के बारे में जानकारी साझा की।</p></article></body></html>`;
const importedRssXml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test Publisher Feed</title><item><title>सहरसा में सड़क परिवहन योजनाओं का निरीक्षण</title><link>https://publisher.example.test/news/rss-story</link><description><![CDATA[<p>सहरसा जिले में सड़क परिवहन योजना का निरीक्षण किया गया। अधिकारियों ने परियोजना की प्रगति और आगे के काम का विवरण दिया।</p>]]></description><pubDate>Tue, 27 Dec 2026 09:00:00 GMT</pubDate><enclosure url="https://images.example.test/rss-photo.jpg" type="image/jpeg" /></item></channel></rss>`;
const urlImportFetcher = async url => url.endsWith('/feed.xml')
  ? { status: 200, contentType: 'application/rss+xml', body: importedRssXml, finalUrl: url }
  : { status: 200, contentType: 'text/html; charset=utf-8', body: importedArticleHtml, finalUrl: url };
const urlImportValidator = async value => {
  const url = new URL(value);
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.internal')) throw new RssFeedError('UNSAFE_URL', 'Feed hostname resolves to a private or non-public network address.');
  return { url, addresses: [{ address: '203.0.113.5', family: 4 }] };
};
const cloudinaryTestSecret = 'integration-test-cloudinary-secret';
const geminiTestSecret = 'integration-test-gemini-secret';
const appEnv = { ...process.env, NODE_ENV: 'test', SESSION_SECRET: 'integration-test-session-secret-0123456789', AUTOMATION_TOKEN: 'integration-test-automation-token', GEMINI_API_KEY: geminiTestSecret, AI_MODEL: 'gemini-2.5-flash', CLOUDINARY_CLOUD_NAME: 'integration-test-cloud', CLOUDINARY_API_KEY: 'integration-test-api-key', CLOUDINARY_API_SECRET: cloudinaryTestSecret };
const app = createApp({ db, rssFetcher, geminiFetcher, urlImportFetcher, urlImportValidator, env: appEnv });
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
const base = `http://127.0.0.1:${server.address().port}`;
let cookie = '';
async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(base + url, { ...options, headers });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return response;
}

try {
  const health = await request('/api/health');
  assert.equal(health.status, 200, 'health requires a successful MongoDB ping');
  assert.equal((await health.json()).database, 'mongodb');
  const config = await (await fetch(base + '/api/config')).json();
  assert.deepEqual(config.locations, ['Saharsa Sadar', 'Kahara', 'Simri Bakhtiyarpur', 'Sonbarsa Raj', 'Saur Bazar', 'Mahishi', 'Nauhatta', 'Paterghat', 'Salkhua', 'Banma Itahari']);
  assert.ok(config.rssRegions.includes('Supaul'));
  assert.ok(config.rssRegions.includes('National'));
  assert.equal(config.integrations.ai, true);
  assert.equal(config.integrations.urlImport, true);
  assert.equal(JSON.stringify(config).includes(geminiTestSecret), false, 'public config does not disclose the Gemini secret');
  const adminPage = await fetch(`${base}/admin`);
  assert.equal(adminPage.status, 200);
  const adminHtml = await adminPage.text();
  assert.match(adminHtml, /<html lang="en">[\s\S]*Web scraper management/, 'the /admin route serves the English web scraper management UI');
  assert.match(adminHtml, /id="retry-dashboard"/, 'dashboard failures expose an inline retry action');
  assert.match(adminPage.headers.get('content-security-policy'), /connect-src 'self' https:\/\/api\.cloudinary\.com/, 'the admin image uploader can connect to Cloudinary');
  assert.equal((await request('/api/sources')).status, 401, 'RSS management requires an authenticated SUPER_ADMIN');
  assert.equal((await request('/api/media/sign', { method: 'POST' })).status, 401, 'Cloudinary upload signing requires an authenticated newsroom user');
  assert.equal((await request('/api/ai/draft/not-yet-logged-in', { method: 'POST' })).status, 401, 'Gemini generation requires an authenticated newsroom user');
  assert.equal((await request('/api/url-imports/history')).status, 401, 'URL import history requires an authenticated admin');
  assert.equal((await request('/api/url-imports/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://publisher.example.test/story' }) })).status, 401, 'URL import previews require an authenticated admin');
  assert.equal((await request('/api/articles/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'DELETE', ids: ['article-1'] }) })).status, 401, 'bulk article actions require an authenticated newsroom user');
  assert.equal(geminiCalls.length, 0, 'unauthenticated requests never call Gemini');

  const first = await request('/api/auth/me');
  assert.equal((await first.json()).setupRequired, true);
  const setup = await request('/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: 'strong-test-password-123' }) });
  assert.equal(setup.status, 201);

  const mediaSignatureResponse = await request('/api/media/sign', { method: 'POST' });
  assert.equal(mediaSignatureResponse.status, 200);
  const mediaSignature = await mediaSignatureResponse.json();
  assert.equal(mediaSignature.cloudName, 'integration-test-cloud');
  assert.equal(mediaSignature.apiKey, 'integration-test-api-key');
  assert.equal(mediaSignature.folder, 'saharsa-news');
  assert.match(mediaSignature.signature, /^[a-f0-9]{40}$/);
  assert.equal(mediaSignature.signature, createHash('sha1').update(`folder=saharsa-news&timestamp=${mediaSignature.timestamp}${cloudinaryTestSecret}`).digest('hex'));
  assert.equal(JSON.stringify(mediaSignature).includes(cloudinaryTestSecret), false, 'Cloudinary upload signatures do not expose the API secret');

  const blockedImport = await request('/api/url-imports/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1/private' }) });
  assert.equal(blockedImport.status, 422, 'private and loopback import targets are rejected');
  assert.equal((await blockedImport.json()).code, 'UNSAFE_URL');
  const importPreviewResponse = await request('/api/url-imports/preview', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://publisher.example.test/news/saharsa-school' })
  });
  assert.equal(importPreviewResponse.status, 201);
  const importPreview = await importPreviewResponse.json();
  assert.equal(importPreview.source.name, 'Test Publisher');
  assert.equal(importPreview.source.url, 'https://publisher.example.test/news/saharsa-school');
  assert.equal(importPreview.draft.headline, generatedGeminiDraft.headline);
  assert.ok(importPreview.imageCandidate);
  const unauthorizedImageImport = await request(`/api/url-imports/${importPreview.importId}/confirm`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draft: generatedGeminiDraft, imageUrl: importPreview.imageCandidate, imageAuthorized: false })
  });
  assert.equal(unauthorizedImageImport.status, 400, 'publisher images require an explicit newsroom rights confirmation');
  const signedImageImport = await request(`/api/url-imports/${importPreview.importId}/confirm`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draft: generatedGeminiDraft, imageUrl: `${importPreview.imageCandidate}?token=publisher-private`, imageAuthorized: true })
  });
  assert.equal(signedImageImport.status, 400, 'signed image URLs are rejected so publisher tokens are not stored');
  const importedResponse = await request(`/api/url-imports/${importPreview.importId}/confirm`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draft: generatedGeminiDraft, imageUrl: importPreview.imageCandidate, imageAuthorized: true })
  });
  assert.equal(importedResponse.status, 201);
  const imported = (await importedResponse.json()).article;
  assert.equal(imported.status, 'PENDING_REVIEW');
  assert.equal(imported.verified, false);
  assert.equal(imported.requiresAdminVerification, true);
  assert.equal(imported.submissionType, 'url_import');
  assert.equal(imported.sourceName, 'Test Publisher');
  assert.equal(imported.canonicalUrl, 'https://publisher.example.test/news/saharsa-school');
  assert.equal(imported.sourceUrl, imported.canonicalUrl);
  assert.ok(imported.importedAt);
  assert.equal(imported.featuredImage, importPreview.imageCandidate);
  assert.equal((await request(`/api/articles/${imported.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 422, 'imported articles cannot skip human verification');
  assert.equal((await request(`/api/articles/${imported.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) })).status, 200);
  assert.equal((await request(`/api/articles/${imported.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 200);
  assert.equal((await request(`/api/articles/${imported.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) })).status, 200);
  const duplicateImport = await request('/api/url-imports/preview', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://publisher.example.test/news/saharsa-school' })
  });
  assert.equal(duplicateImport.status, 409, 'canonical article URLs are checked against existing articles');
  assert.equal((await duplicateImport.json()).code, 'DUPLICATE');
  const rssImportChoices = await request('/api/url-imports/preview', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://publisher.example.test/feed.xml' })
  });
  const rssChoices = await rssImportChoices.json();
  assert.equal(rssImportChoices.status, 200);
  assert.equal(rssChoices.needsSelection, true, 'RSS import requires the admin to choose a story');
  const geminiMockBeforeDuplicatePreview = geminiMock;
  geminiMock = async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /Existing newsroom headline candidates/);
    assert.ok(prompt.includes(imported.id), 'Gemini receives only candidate IDs and headlines for duplicate comparison');
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...generatedGeminiDraft, possibleDuplicateIds: [imported.id] }) }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const selectedRssPreview = await request('/api/url-imports/preview', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://publisher.example.test/feed.xml', selectedItemUrl: rssChoices.items[0].url })
  });
  assert.equal(selectedRssPreview.status, 201, 'selected RSS stories generate an editable AI preview');
  const selectedRssDraft = await selectedRssPreview.json();
  assert.equal(selectedRssDraft.possibleDuplicates[0].id, imported.id, 'Gemini identifies likely same-event headlines for human review');
  const unacknowledgedPossibleDuplicate = await request(`/api/url-imports/${selectedRssDraft.importId}/confirm`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ draft: selectedRssDraft.draft })
  });
  assert.equal(unacknowledgedPossibleDuplicate.status, 422, 'an AI duplicate warning requires explicit human review');
  geminiMock = geminiMockBeforeDuplicatePreview;
  const importHistory = await request('/api/url-imports/history').then(response => response.json());
  assert.ok(importHistory.items.some(item => item.status === 'IMPORTED' && item.articleId === imported.id));
  assert.ok(importHistory.items.some(item => item.status === 'DUPLICATE'));
  assert.ok(importHistory.items.some(item => item.status === 'FAILED' && item.errorCode === 'UNSAFE_URL'));
  assert.equal((await db.collection('render_url_imports').findOne({ id: importPreview.importId })).draft, null, 'successful history keeps import metadata without retaining source text or the generated preview');

  const created = await request('/api/articles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'सहरसा में स्कूलों की नई पहल', body: 'सहरसा जिले के स्कूलों में आज एक नई शैक्षणिक पहल शुरू की गई है। अधिकारियों ने कार्यक्रम की जानकारी साझा की।', category: 'शिक्षा', location: 'Saharsa City', sourceName: 'जिला संवाददाता', sourceUrl: 'https://source.example.test/original-report', featuredImage: 'https://images.example.test/manual.jpg', imageCaption: 'विद्यालय कार्यक्रम की तस्वीर', imageAlt: 'विद्यालय में छात्र कार्यक्रम में भाग लेते हुए', isFeatured: true, isBreaking: true, isTrending: true }) });
  assert.equal(created.status, 201);
  const article = await created.json();
  assert.equal(article.status, 'PENDING_REVIEW');
  assert.equal(article.requiresAdminVerification, true, 'manual submissions require explicit Admin verification');
  assert.equal(article.submissionType, 'manual');
  assert.equal(article.category, 'शिक्षा');
  assert.equal(article.location, 'Saharsa Sadar');
  assert.equal(article.sourceName, 'जिला संवाददाता');
  assert.equal(article.sourceUrl, 'https://source.example.test/original-report');
  assert.equal(article.featuredImage, 'https://images.example.test/manual.jpg');
  assert.equal(article.imageCaption, 'विद्यालय कार्यक्रम की तस्वीर');
  assert.equal(article.imageAlt, 'विद्यालय में छात्र कार्यक्रम में भाग लेते हुए');
  assert.equal(article.isFeatured, true);
  assert.equal(article.isBreaking, true);
  assert.equal(article.isTrending, true);
  const invalidImage = await request('/api/articles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'सहरसा में स्कूलों की दूसरी पहल', body: 'सहरसा जिले के स्कूलों में कार्यक्रम का सत्यापित विवरण साझा किया गया है।', category: 'शिक्षा', location: 'Saharsa City', featuredImage: 'javascript:alert(1)' }) });
  assert.equal(invalidImage.status, 400, 'unsafe image URLs are rejected');
  const credentialSourceLink = await request('/api/articles', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'सहरसा में स्कूलों की तीसरी पहल', body: 'स्रोत लिंक में credential-जैसा query parameter है, इसलिए इसे संग्रहित नहीं किया जाना चाहिए।', sourceName: 'स्थानीय रिपोर्टर', sourceUrl: 'https://source.example.test/story?token=fixture-only' })
  });
  assert.equal(credentialSourceLink.status, 400, 'credential-bearing source URLs are rejected instead of being published');

  const sensitive = await request('/api/articles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'सहरसा में दुर्घटना की खबर', body: 'स्थानीय रिपोर्ट में दुर्घटना में लोगों के घायल होने की बात कही गई है। पुष्टि जारी है।', category: 'अपराध', location: 'Saharsa City' }) });
  assert.equal(sensitive.status, 201);
  const sensitiveArticle = await sensitive.json();
  assert.equal(sensitiveArticle.status, 'PENDING_REVIEW');
  assert.equal(sensitiveArticle.sensitiveReviewRequired, true, 'sensitive submissions receive the additional verification flag');
  const blocked = await request(`/api/articles/${sensitiveArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) });
  assert.equal(blocked.status, 422);
  assert.equal((await request(`/api/articles/${sensitiveArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) })).status, 200);
  assert.equal((await request(`/api/articles/${sensitiveArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 422, 'sensitive manual stories require an additional explicit Admin verification');
  const sensitiveVerified = await request(`/api/articles/${sensitiveArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'SENSITIVE_VERIFIED' }) });
  assert.equal(sensitiveVerified.status, 200);
  assert.equal((await sensitiveVerified.json()).sensitiveVerified, true);
  const directPublish = await request(`/api/articles/${article.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) });
  assert.equal(directPublish.status, 422, 'manual stories cannot skip verification and approval');

  const verified = await request(`/api/articles/${article.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) });
  assert.equal(verified.status, 200);
  const approved = await request(`/api/articles/${article.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) });
  assert.equal(approved.status, 200);
  const published = await request(`/api/articles/${article.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) });
  assert.equal(published.status, 200);

  const publicList = await fetch(base + '/api/public/articles');
  const publicArticles = await publicList.json();
  assert.equal(publicArticles.length, 2);
  const manualPublicArticle = publicArticles.find(item => item.id === article.id);
  assert.equal(manualPublicArticle.isBreaking, true);
  assert.equal(manualPublicArticle.isFeatured, true);
  assert.equal(manualPublicArticle.isTrending, true);
  assert.equal(manualPublicArticle.submissionType, undefined, 'public articles do not expose newsroom review metadata');
  const importedPublicArticle = publicArticles.find(item => item.id === imported.id);
  assert.ok(importedPublicArticle);
  assert.equal(importedPublicArticle.needsVerification, undefined, 'private verification notes stay in the newsroom');
  assert.equal(importedPublicArticle.importedAt, undefined, 'internal import timestamps stay out of the public API');
  const publicPageResponse = await fetch(base + '/api/public/articles?page=1&limit=1&category=%E0%A4%B6%E0%A4%BF%E0%A4%95%E0%A5%8D%E0%A4%B7%E0%A4%BE&q=%E0%A4%B8%E0%A5%8D%E0%A4%95%E0%A5%82%E0%A4%B2%E0%A5%8B%E0%A4%82');
  const publicPage = await publicPageResponse.json();
  assert.equal(publicPage.items.length, 1);
  assert.equal(publicPage.total, 1);
  assert.equal(publicPage.totalPages, 1);
  assert.equal(publicPage.items[0].id, article.id, 'public pagination filters published articles by category and search text');
  const clampedPublicPage = await fetch(base + '/api/public/articles?page=99&limit=1&category=%E0%A4%B6%E0%A4%BF%E0%A4%95%E0%A5%8D%E0%A4%B7%E0%A4%BE&q=%E0%A4%B8%E0%A5%8D%E0%A4%95%E0%A5%82%E0%A4%B2%E0%A5%8B%E0%A4%82');
  assert.equal((await clampedPublicPage.json()).page, 1, 'out-of-range public page requests clamp to the last available page');
  const invalidRegexSearch = await fetch(base + '/api/public/articles?page=1&q=%5B');
  assert.equal((await invalidRegexSearch.json()).total, 0, 'public search treats regular-expression syntax as literal text');
  const bulkCandidateResponse = await request('/api/articles', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'सहरसा के विद्यालय में सामुदायिक कार्यक्रम', body: 'विद्यालय में आयोजित कार्यक्रम का सत्यापित विवरण स्रोत से प्राप्त किया गया है।', category: 'शिक्षा', location: 'Saharsa Sadar' })
  });
  const bulkCandidate = await bulkCandidateResponse.json();
  await request(`/api/articles/${bulkCandidate.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) });
  await request(`/api/articles/${bulkCandidate.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) });
  const bulkPublish = await request('/api/articles/bulk', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'PUBLISHED', ids: [bulkCandidate.id, sensitiveArticle.id, bulkCandidate.id] })
  });
  const bulkPublishResult = await bulkPublish.json();
  assert.equal(bulkPublish.status, 200);
  assert.equal(bulkPublishResult.successCount, 1, 'bulk publishing publishes only approved and verified articles');
  assert.equal(bulkPublishResult.failedCount, 1, 'duplicate ids are deduplicated and unverified stories are rejected');
  assert.equal((await db.collection('render_articles').findOne({ id: bulkCandidate.id })).status, 'PUBLISHED');
  assert.equal((await db.collection('render_articles').findOne({ id: sensitiveArticle.id })).status, 'VERIFIED', 'bulk publish cannot bypass the additional sensitive review or approval');
  assert.equal((await db.collection('render_articles').findOne({ id: sensitiveArticle.id })).sensitive_verified, 1);
  const duplicateBulkPublish = await request('/api/articles/bulk', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'PUBLISHED', ids: [bulkCandidate.id] })
  });
  assert.equal((await duplicateBulkPublish.json()).results[0].status, 'FAILED', 'already-published stories cannot be published twice');
  assert.equal((await request('/api/articles/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'PUBLISHED', ids: [] }) })).status, 400, 'empty bulk actions are rejected');
  const feed = await fetch(base + '/feed.xml');
  assert.equal(feed.status, 200);
  assert.match(await feed.text(), /<rss/);
  const sitemap = await fetch(base + '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(await sitemap.text(), /<urlset/);
  const articlePage = await fetch(base + `/article/${article.slug}`);
  assert.equal(articlePage.status, 200);
  const articleHtml = await articlePage.text();
  assert.match(articleHtml, /NewsArticle/);
  assert.match(articleHtml, /https:\/\/images\.example\.test\/manual\.jpg/);
  assert.match(articleHtml, /alt="विद्यालय में छात्र कार्यक्रम में भाग लेते हुए"/);
  assert.match(articleHtml, /विद्यालय कार्यक्रम की तस्वीर/);
  assert.match(articleHtml, /class="image-fallback" hidden/);

  const list = await request('/api/articles');
  assert.equal((await list.json()).total, 4);
  const edit = await request(`/api/articles/${article.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ summary: 'संपादित सारांश', featuredImage: 'https://images.example.test/edited.jpg', imageCaption: 'नई तस्वीर', imageAlt: 'कार्यक्रम का दृश्य', isFeatured: false, isBreaking: false, isTrending: false }) });
  const editedArticle = await edit.json();
  assert.equal(editedArticle.status, 'PENDING_REVIEW', 'editing a published manual article withdraws it for Admin re-review');
  assert.equal(editedArticle.publishedAt, null);
  assert.equal(editedArticle.summary, 'संपादित सारांश');
  assert.equal(editedArticle.featuredImage, 'https://images.example.test/edited.jpg');
  assert.equal(editedArticle.imageCaption, 'नई तस्वीर');
  assert.equal(editedArticle.imageAlt, 'कार्यक्रम का दृश्य');
  assert.equal(editedArticle.isFeatured, false);
  assert.equal(editedArticle.isBreaking, false);
  assert.equal(editedArticle.isTrending, false);
  const removeImage = await request(`/api/articles/${article.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ featuredImage: '' }) });
  assert.equal((await removeImage.json()).featuredImage, '', 'an editor can remove a wrong image');
  const sources = await request('/api/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Test RSS', url: 'https://feeds.example.test/feed.xml', category: 'शिक्षा', region: 'Saharsa City', enabled: true }) });
  assert.equal(sources.status, 201);
  const source = await sources.json();
  assert.equal(source.category, 'शिक्षा');
  assert.equal(source.region, 'Saharsa City');
  assert.equal(source.status, 'ACTIVE');
  assert.ok(source.lastSuccess, 'an active feed is fetched successfully before it is saved');
  const invalidSource = await request('/api/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Invalid Feed', url: 'https://invalid-feed.example.test/rss.xml', category: 'शिक्षा', region: 'Saharsa City', enabled: true }) });
  assert.equal(invalidSource.status, 422, 'an invalid feed cannot be saved as active');
  const sourceListAfterInvalid = await request('/api/sources').then(response => response.json());
  assert.equal(sourceListAfterInvalid.some(item => item.name === 'Invalid Feed'), false);
  assert.equal((await request('/api/sources')).status, 200);
  const disabledSourceResponse = await request('/api/sources', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Unverified fixture', url: 'https://93.184.216.34/unverified.xml', category: 'शिक्षा', region: 'Saharsa City' })
  });
  assert.equal(disabledSourceResponse.status, 201);
  const disabledSource = await disabledSourceResponse.json();
  assert.equal(disabledSource.status, 'DISABLED', 'new sources default to disabled until explicitly verified and enabled');
  assert.equal(disabledSource.lastSuccess, null, 'a disabled source is not falsely marked as fetched');
  await db.collection('render_news_sources').insertOne({
    id: 'fixture-failed-source', name: 'Failed fixture', url: 'https://failed.example.test/feed.xml', type: 'RSS',
    category: 'शिक्षा', region: 'Saharsa City', enabled: 1, last_success: new Date().toISOString(),
    last_error: 'Response is not an RSS or Atom feed.', last_error_code: 'INVALID_FEED', created_at: new Date().toISOString()
  });
  await db.collection('render_news_sources').insertOne({
    id: 'fixture-blocked-source', name: 'Blocked fixture', url: 'https://blocked.example.test/feed.xml', type: 'RSS',
    category: 'शिक्षा', region: 'Saharsa City', enabled: 0, last_error: 'Publisher robots.txt disallows this feed URL.',
    last_error_code: 'ROBOTS_DENIED', created_at: new Date().toISOString()
  });
  const sourceStatuses = await request('/api/sources').then(response => response.json());
  assert.equal(sourceStatuses.find(item => item.id === 'fixture-failed-source').status, 'FAILED', 'invalid feed responses are reported as failed, not blocked');
  assert.equal(sourceStatuses.find(item => item.id === 'fixture-failed-source').lastErrorCode, 'INVALID_FEED');
  assert.equal(sourceStatuses.find(item => item.id === 'fixture-blocked-source').status, 'BLOCKED', 'publisher restrictions are surfaced as blocked');
  assert.equal(sourceStatuses.find(item => item.id === 'fixture-blocked-source').lastErrorCode, 'ROBOTS_DENIED');
  await db.collection('render_news_sources').updateOne({ id: 'fixture-failed-source' }, { $set: { enabled: 0 } });
  const sourceUpdate = await request(`/api/sources/${source.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
  assert.equal((await sourceUpdate.json()).enabled, false);
  const sourceReenabled = await request(`/api/sources/${source.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
  assert.equal((await sourceReenabled.json()).enabled, true, 'a feed is revalidated before it is re-enabled');
  const feedTest = await request(`/api/sources/${source.id}/test`, { method: 'POST' });
  assert.equal(feedTest.status, 200);
  assert.equal((await feedTest.json()).itemCount, 2);
  const discovery = await request('/api/ingest', { method: 'POST' });
  const discovered = await discovery.json();
  assert.equal(discovery.status, 200);
  assert.equal(discovered.added, 2);
  const inboxResponse = await request('/api/articles');
  const inbox = await inboxResponse.json();
  const rssStories = inbox.items.filter(item => item.status === 'PENDING_REVIEW' && item.sourceName === 'Test RSS');
  assert.equal(rssStories.length, 2);
  assert.ok(rssStories[0].sourceUrl);
  assert.equal(rssStories[0].sourceName, 'Test RSS');
  assert.ok(rssStories[0].discoveredAt);
  assert.ok(rssStories[0].sourcePublishedAt);
  const publicAfterDiscovery = await request('/api/public/articles');
  assert.equal(publicAfterDiscovery.status, 200);
  assert.equal((await publicAfterDiscovery.json()).some(item => rssStories.some(story => story.id === item.id)), false, 'discovery does not publish articles');
  const repeatedDiscovery = await request('/api/ingest', { method: 'POST' });
  assert.equal((await repeatedDiscovery.json()).added, 0, 'canonical/title duplicates are skipped');
  const schoolStory = rssStories.find(item => !item.title.includes('दुर्घटना'));
  assert.ok(schoolStory);
  const geminiCallsBeforeMissingSecret = geminiCalls.length;
  appEnv.GEMINI_API_KEY = '';
  const missingGeminiSecret = await request(`/api/ai/draft/${schoolStory.id}`, { method: 'POST' });
  assert.equal(missingGeminiSecret.status, 503, 'draft generation fails clearly when the server-side secret is absent');
  appEnv.GEMINI_API_KEY = geminiTestSecret;
  assert.equal(geminiCalls.length, geminiCallsBeforeMissingSecret, 'missing-secret requests do not call the provider');
  const generatedResponse = await request(`/api/ai/draft/${schoolStory.id}`, { method: 'POST' });
  assert.equal(generatedResponse.status, 201);
  const generatedRecord = await generatedResponse.json();
  assert.equal(generatedRecord.status, 'NEEDS_EDITOR_REVIEW');
  assert.equal(generatedRecord.draft.location, schoolStory.location, 'the generated location is grounded in the saved event classification');
  assert.equal(generatedRecord.draft.seoTitle, generatedGeminiDraft.seoTitle);
  assert.equal(geminiCalls.at(-1).options.headers['x-goog-api-key'], geminiTestSecret);
  assert.equal(geminiCalls.at(-1).options.body.includes(geminiTestSecret), false, 'the secret is sent only in the server-side header');
  assert.equal(JSON.stringify(generatedRecord).includes(geminiTestSecret), false, 'the Gemini secret is never returned to the dashboard');
  const storedDraft = await db.collection('render_ai_drafts').findOne({ id: generatedRecord.id });
  assert.equal(storedDraft.status, 'NEEDS_EDITOR_REVIEW');
  assert.equal(storedDraft.article_id, schoolStory.id);
  assert.equal((await request(`/api/articles/${schoolStory.id}/ai-draft`)).status, 200, 'saved drafts can be reopened after refresh');
  assert.equal((await request(`/api/articles/${schoolStory.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 422, 'pending AI drafts cannot bypass Admin review');
  assert.equal((await request(`/api/articles/${schoolStory.id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'stale source edit' })
  })).status, 409, 'the source article cannot change underneath a pending AI draft');

  const editorPassword = 'integration-editor-password-123';
  await db.collection('render_users').insertOne({
    id: 'ai-editor-test-user', email: 'ai-editor@example.test', password_hash: await bcrypt.hash(editorPassword, 4),
    role: 'EDITOR', created_at: new Date().toISOString()
  });
  const aiEditorLogin = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ai-editor@example.test', password: editorPassword })
  });
  assert.equal(aiEditorLogin.status, 200);
  const editorCookie = aiEditorLogin.headers.get('set-cookie').split(';')[0];
  const editorApproval = await fetch(`${base}/api/ai/drafts/${generatedRecord.id}/status`, {
    method: 'POST', headers: { cookie: editorCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'APPROVED' })
  });
  assert.equal(editorApproval.status, 403, 'only ADMIN/SUPER_ADMIN can approve AI drafts');

  const editedDraft = {
    ...generatedRecord.draft, headline: 'सहरसा विद्यालय की संपादित पहल',
    seoTitle: 'सहरसा विद्यालय की संपादित SEO हेडलाइन'
  };
  const savedEdit = await request(`/api/ai/drafts/${generatedRecord.id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ draft: editedDraft })
  });
  assert.equal((await savedEdit.json()).draft.headline, editedDraft.headline);
  const rejected = await request(`/api/ai/drafts/${generatedRecord.id}/status`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'REJECTED' })
  });
  assert.equal((await rejected.json()).status, 'REJECTED');
  assert.equal((await db.collection('render_articles').findOne({ id: schoolStory.id })).status, 'PENDING_REVIEW', 'rejected drafts leave the source article unchanged');

  const approvedDraftResponse = await request(`/api/ai/draft/${schoolStory.id}`, { method: 'POST' });
  const approvedDraftRecord = await approvedDraftResponse.json();
  const approvedDraftResult = await request(`/api/ai/drafts/${approvedDraftRecord.id}/status`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' })
  });
  assert.equal(approvedDraftResult.status, 200);
  const approvedDraft = await approvedDraftResult.json();
  assert.equal(approvedDraft.draft.status, 'APPROVED');
  assert.equal(approvedDraft.article.status, 'APPROVED');
  assert.equal(approvedDraft.article.title, generatedGeminiDraft.headline);
  assert.equal(approvedDraft.article.seoTitle, generatedGeminiDraft.seoTitle);
  const editorCannotEditApprovedAiStory = await fetch(`${base}/api/articles/${schoolStory.id}`, {
    method: 'PATCH', headers: { cookie: editorCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'अनधिकृत बदलाव' })
  });
  assert.equal(editorCannotEditApprovedAiStory.status, 403, 'editors cannot alter AI content after Admin approval');
  const publicBeforePublish = await request('/api/public/articles').then(response => response.json());
  assert.equal(publicBeforePublish.some(item => item.id === schoolStory.id), false, 'Admin approval does not publish AI content');
  assert.equal((await request(`/api/articles/${schoolStory.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) })).status, 200);
  assert.equal((await request('/api/public/articles').then(response => response.json())).some(item => item.id === schoolStory.id), true, 'publishing is allowed only after Admin approval');

  const accidentStory = rssStories.find(item => item.title.includes('दुर्घटना'));
  assert.ok(accidentStory);
  const sensitiveDraftResponse = await request(`/api/ai/draft/${accidentStory.id}`, { method: 'POST' });
  const sensitiveDraft = await sensitiveDraftResponse.json();
  assert.equal(sensitiveDraftResponse.status, 201);
  const unverifiedApproval = await request(`/api/ai/drafts/${sensitiveDraft.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) });
  assert.equal(unverifiedApproval.status, 422, 'sensitive AI drafts require human verification before Admin approval');
  assert.equal((await request(`/api/articles/${accidentStory.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 422, 'sensitive RSS articles cannot bypass verification or AI review');
  assert.equal((await request(`/api/articles/${accidentStory.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) })).status, 200);
  assert.equal((await request(`/api/ai/drafts/${sensitiveDraft.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 200);
  assert.equal((await request(`/api/articles/${accidentStory.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) })).status, 200);

  const providerErrorStoryId = 'gemini-provider-error-fixture';
  const providerErrorStory = await db.collection('render_articles').findOne({ id: schoolStory.id });
  delete providerErrorStory._id;
  await db.collection('render_articles').insertOne({
    ...providerErrorStory, id: providerErrorStoryId, slug: providerErrorStoryId,
    source_url: 'https://news.example.test/gemini-provider-error-fixture',
    status: 'PENDING_REVIEW', ai_draft_id: null, published_at: null
  });
  geminiMock = async () => new Response('', { status: 429, headers: { 'retry-after': '45' } });
  const quotaResponse = await request(`/api/ai/draft/${providerErrorStoryId}`, { method: 'POST' });
  assert.equal(quotaResponse.status, 429);
  assert.equal(quotaResponse.headers.get('retry-after'), '45');
  assert.equal((await quotaResponse.json()).code, 'QUOTA_EXCEEDED');
  geminiMock = async () => new Response('not json', { status: 200 });
  const invalidResponse = await request(`/api/ai/draft/${providerErrorStoryId}`, { method: 'POST' });
  assert.equal(invalidResponse.status, 502);
  assert.equal((await invalidResponse.json()).code, 'INVALID_RESPONSE');
  geminiMock = async () => { throw new DOMException('timeout', 'TimeoutError'); };
  const timeoutResponse = await request(`/api/ai/draft/${providerErrorStoryId}`, { method: 'POST' });
  assert.equal(timeoutResponse.status, 504);
  const timeoutBody = await timeoutResponse.text();
  assert.match(timeoutBody, /TIMEOUT/);
  assert.equal(timeoutBody.includes(geminiTestSecret), false);
  geminiMock = async () => { throw new TypeError('upstream network detail must not be exposed'); };
  const networkResponse = await request(`/api/ai/draft/${providerErrorStoryId}`, { method: 'POST' });
  assert.equal(networkResponse.status, 502);
  const networkBody = await networkResponse.text();
  assert.match(networkBody, /NETWORK_ERROR/);
  assert.equal(networkBody.includes('upstream network detail'), false);
  const bulkDelete = await request('/api/articles/bulk', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'DELETE', ids: [providerErrorStoryId] })
  });
  assert.equal((await bulkDelete.json()).results[0].status, 'DELETED');
  assert.equal(await db.collection('render_articles').findOne({ id: providerErrorStoryId }), null, 'bulk delete removes the record from the database');

  const automationStatus = await request('/api/automation/status');
  assert.equal(automationStatus.status, 200);
  assert.equal((await automationStatus.json()).schedulerReady, true);
  const badAutomationAuth = await fetch(`${base}/api/automation/discover`, { method: 'POST', headers: { authorization: 'Bearer wrong-token', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(badAutomationAuth.status, 401);
  const automationRun = await fetch(`${base}/api/automation/discover`, { method: 'POST', headers: { authorization: 'Bearer integration-test-automation-token', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(automationRun.status, 200);
  const automationResult = await automationRun.json();
  assert.equal(automationResult.sourceCount, 1);
  assert.equal(automationResult.processedSources, 1);
  assert.equal(automationResult.rejected, 0);
  const automationStatusWithCounts = await request('/api/automation/status').then(response => response.json());
  assert.equal(automationStatusWithCounts.jobs[0].sourceCount, 1);
  assert.equal(automationStatusWithCounts.jobs[0].processedSources, 1);
  assert.equal(automationStatusWithCounts.jobs[0].rejected, 0);
  const paused = await request('/api/automation/control', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
  assert.equal((await paused.json()).enabled, false);
  const pausedRun = await fetch(`${base}/api/automation/discover`, { method: 'POST', headers: { authorization: 'Bearer integration-test-automation-token', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(pausedRun.status, 409);
  await request('/api/automation/control', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
  const sourceEdit = await request(`/api/sources/${source.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Updated Test RSS', category: 'बिहार' }) });
  assert.equal((await sourceEdit.json()).name, 'Updated Test RSS');
  assert.equal((await request(`/api/sources/${source.id}`, { method: 'DELETE' })).status, 204);
  const articlesAfterDelete = await request('/api/articles');
  assert.equal((await articlesAfterDelete.json()).items.some(item => item.sourceName === 'Test RSS'), true, 'deleting a feed preserves discovered articles and their attribution');
  const audit = await request('/api/audit');
  assert.equal(audit.status, 200);
  assert.ok((await audit.json()).length > 0);

  const logout = await request('/api/auth/logout', { method: 'POST' });
  assert.equal(logout.status, 204);
  const denied = await request('/api/articles');
  assert.equal(denied.status, 401);
  const login = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: 'strong-test-password-123' }) });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.role, 'SUPER_ADMIN');
  assert.equal((await request('/api/auth/logout', { method: 'POST' })).status, 204);
  await db.collection('render_users').insertOne({ id: 'editor-user', email: 'editor@example.test', role: 'EDITOR', password_hash: await bcrypt.hash('editor-test-password-123', 4), created_at: new Date().toISOString() });
  const editorLogin = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'editor@example.test', password: 'editor-test-password-123' }) });
  assert.equal(editorLogin.status, 200);
  assert.equal((await request('/api/sources')).status, 403, 'non-SUPER_ADMIN users cannot manage RSS sources');
  assert.equal((await request('/api/url-imports/history')).status, 403, 'URL import history is restricted to admins');
  assert.equal((await request('/api/url-imports/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://publisher.example.test/news/saharsa-school' }) })).status, 403, 'editors cannot create URL import previews');
  assert.equal((await request('/api/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Forbidden', url: 'https://feeds.example.test/nope', category: 'शिक्षा', region: 'Saharsa City' }) })).status, 403);
  assert.equal((await request('/api/sources/nonexistent', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) })).status, 403);
  assert.equal((await request('/api/sources/nonexistent', { method: 'DELETE' })).status, 403);
  assert.equal((await request('/api/sources/nonexistent/test', { method: 'POST' })).status, 403);
  assert.equal((await request('/api/ingest', { method: 'POST' })).status, 403, 'manual RSS ingestion requires SUPER_ADMIN');
  assert.equal((await request('/api/automation/status')).status, 403, 'automation controls require SUPER_ADMIN');
  assert.equal((await request('/api/articles')).status, 200, 'existing newsroom article access remains available to editors');
  await db.collection('render_users').insertOne({ id: 'reporter-user', email: 'reporter@example.test', role: 'REPORTER', password_hash: await bcrypt.hash('reporter-test-password-123', 4), created_at: new Date().toISOString() });
  const reporterLogin = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'reporter@example.test', password: 'reporter-test-password-123' }) });
  assert.equal(reporterLogin.status, 200);
  assert.equal((await reporterLogin.json()).user.role, 'REPORTER');
  assert.equal((await request('/api/media/sign', { method: 'POST' })).status, 200, 'authorized reporters can upload a submission image');
  const reporterSubmission = await request('/api/articles', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'पतरघट में सामुदायिक स्वास्थ्य शिविर',
      body: 'स्थानीय संवाददाता के अनुसार पतरघट में सामुदायिक स्वास्थ्य शिविर आयोजित हुआ। आयोजकों से प्रतिभागियों की संख्या की पुष्टि जारी है।',
      category: 'स्वास्थ्य', location: 'Paterghat', sourceName: 'स्थानीय संवाददाता',
      sourceUrl: 'https://source.example.test/health-camp', featuredImage: 'https://images.example.test/health-camp.jpg'
    })
  });
  assert.equal(reporterSubmission.status, 201);
  const reporterArticle = await reporterSubmission.json();
  assert.equal(reporterArticle.status, 'PENDING_REVIEW');
  assert.equal(reporterArticle.sourceUrl, 'https://source.example.test/health-camp');
  assert.equal(reporterArticle.featuredImage, 'https://images.example.test/health-camp.jpg');
  assert.equal((await request(`/api/articles/${reporterArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) })).status, 403, 'reporters cannot verify their own submission');
  assert.equal((await fetch(base + '/api/public/articles').then(response => response.json())).some(item => item.id === reporterArticle.id), false, 'pending submissions are never public');
  assert.equal((await request('/api/auth/logout', { method: 'POST' })).status, 204);
  const adminLogin = await request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: 'strong-test-password-123' }) });
  assert.equal(adminLogin.status, 200);
  geminiMock = successfulGeminiMock;
  const manualAiDraftResponse = await request(`/api/ai/draft/${reporterArticle.id}`, { method: 'POST' });
  assert.equal(manualAiDraftResponse.status, 201, 'Gemini can assist with reporter submissions');
  const manualAiDraft = await manualAiDraftResponse.json();
  const manualAiApproval = await request(`/api/ai/drafts/${manualAiDraft.id}/status`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' })
  });
  assert.equal(manualAiApproval.status, 200);
  const manuallyEditedStory = (await manualAiApproval.json()).article;
  assert.equal(manuallyEditedStory.status, 'PENDING_REVIEW', 'approving Gemini edits does not approve or publish a manual submission');
  assert.equal(manuallyEditedStory.verified, false, 'AI-assisted edits invalidate prior verification');
  assert.equal(manuallyEditedStory.sourceName, 'स्थानीय संवाददाता');
  assert.equal(manuallyEditedStory.sourceUrl, 'https://source.example.test/health-camp');
  const manualEdit = await request(`/api/articles/${reporterArticle.id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'पतरघट में स्वास्थ्य शिविर के दौरान दुर्घटना',
      body: 'पतरघट में स्वास्थ्य शिविर के दौरान हुई दुर्घटना की जानकारी प्रशासन से सत्यापित की जानी बाकी है।'
    })
  });
  assert.equal(manualEdit.status, 200);
  const revisedReport = await manualEdit.json();
  assert.equal(revisedReport.status, 'PENDING_REVIEW', 'editing a manual report invalidates its prior verification');
  assert.equal(revisedReport.verified, false);
  assert.equal(revisedReport.sensitiveReviewRequired, true, 'edited sensitive claims trigger the additional review gate');
  assert.equal((await request(`/api/articles/${reporterArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) })).status, 200);
  assert.equal((await request(`/api/articles/${reporterArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 422, 'sensitive manual reports require extra verification after the standard verification');
  assert.equal((await request(`/api/articles/${reporterArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'SENSITIVE_VERIFIED' }) })).status, 200);
  assert.equal((await request(`/api/articles/${reporterArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'APPROVED' }) })).status, 200);
  assert.equal((await fetch(base + '/api/public/articles').then(response => response.json())).some(item => item.id === reporterArticle.id), false, 'Admin approval alone does not publish a story');
  assert.equal((await request(`/api/articles/${reporterArticle.id}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) })).status, 200);
  const publishedReport = await fetch(base + '/api/public/articles').then(response => response.json());
  const publicReport = publishedReport.find(item => item.id === reporterArticle.id);
  assert.ok(publicReport, 'Admin-verified and approved manual reports become public only after publish');
  assert.equal(publicReport.sourceName, 'स्थानीय संवाददाता', 'published stories retain source attribution');
  assert.equal(publicReport.sourceUrl, 'https://source.example.test/health-camp', 'published stories retain the original source link');
  assert.equal(publicReport.requiresAdminVerification, undefined);
  console.log('Integration flow passed: API auth/roles, reporter submissions, Admin verification and approval, RSS source CRUD, automation, newsroom, public news and sitemap.');

  const raceArticleId = 'concurrent-status-test';
  await db.collection('render_articles').insertOne({
    id: raceArticleId, slug: raceArticleId, title: 'सहरसा विद्यालय की खबर',
    body: 'स्रोत से प्राप्त विद्यालय की खबर का सत्यापन किया जा रहा है।',
    category: 'शिक्षा', location: 'Saharsa Sadar', status: 'PENDING_REVIEW',
    verified: 0, requires_admin_verification: true, created_at: new Date().toISOString()
  });
  const raceArticles = db.collection('render_articles');
  const findRaceArticle = raceArticles.findOne.bind(raceArticles);
  let statusReads = 0;
  let releaseStatusReads;
  const bothStatusReads = new Promise(resolve => { releaseStatusReads = resolve; });
  raceArticles.findOne = async (query, options) => {
    const row = await findRaceArticle(query, options);
    if (query.id === raceArticleId) {
      statusReads++;
      if (statusReads === 2) releaseStatusReads();
      await bothStatusReads;
    }
    return row;
  };
  const concurrentStatuses = await Promise.all([
    request(`/api/articles/${raceArticleId}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'VERIFIED' }) }),
    request(`/api/articles/${raceArticleId}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'REJECTED' }) })
  ]);
  assert.deepEqual(concurrentStatuses.map(response => response.status).sort(), [200, 409], 'competing article status changes cannot overwrite each other');
  raceArticles.findOne = findRaceArticle;
} finally {
  await new Promise(resolve => server.close(resolve));
  await delay(20);
}
