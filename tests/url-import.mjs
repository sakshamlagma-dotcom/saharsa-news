import assert from 'node:assert/strict';
import { fetchSafeDocument, RssFeedError, validateFeedUrl } from '../rss.js';
import { duplicateArticleQuery, extractArticleMetadata, extractSelectedRssArticle, isRssDocument, listRssImportChoices, NewsImportError } from '../news-import.js';
import { generateGeminiDraft } from '../worker/src/gemini.js';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const validUrl = 'https://publisher.example.test/news/saharsa-story';

for (const unsafe of [
  'http://localhost/admin', 'http://127.0.0.1/private', 'http://10.0.0.12/', 'http://169.254.169.254/latest/meta-data',
  'http://[::1]/private', 'https://service.internal/news', 'https://user:pass@publisher.example.test/story',
  'https://publisher.example.test:8443/story', 'https://publisher.example.test/story?api_key=secret', 'file:///etc/passwd'
]) {
  await assert.rejects(validateFeedUrl(unsafe, { lookup: publicLookup }), error => error instanceof RssFeedError && ['UNSAFE_URL', 'INVALID_URL'].includes(error.code), `unsafe URL is rejected: ${unsafe}`);
}
await assert.rejects(validateFeedUrl(validUrl, { lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '192.168.1.8', family: 4 }] }), error => error.code === 'UNSAFE_URL', 'mixed public/private DNS answers are rejected');
assert.deepEqual((await validateFeedUrl(validUrl, { lookup: publicLookup })).addresses, [{ address: '93.184.216.34', family: 4 }]);

const html = `<!doctype html><html><head>
  <title>Fallback browser title</title>
  <meta property="og:title" content="सहरसा में नई सामुदायिक पहल">
  <meta property="og:description" content="सहरसा जिले में कार्यक्रम शुरू हुआ।">
  <meta property="og:site_name" content="Verified Publisher">
  <meta property="og:image" content="https://images.example.test/story.jpg">
  <meta property="article:published_time" content="2026-12-27T10:30:00+05:30">
  <link href="https://publisher.example.test/news/saharsa-story?utm_source=feed" rel="canonical">
  <script type="application/ld+json">{"@type":"NewsArticle","headline":"JSON-LD Saharsa headline","author":{"@type":"Person","name":"A. Reporter"},"articleBody":"सहरसा में सार्वजनिक कार्यक्रम हुआ। आयोजकों ने इसके उद्देश्य और आगे की गतिविधियों की जानकारी साझा की।","publisher":{"@type":"Organization","name":"Structured Publisher"},"image":{"url":"https://images.example.test/structured.jpg"},"datePublished":"2026-12-27T10:30:00+05:30"}</script>
</head><body><nav>Ignore navigation</nav><article><p>सहरसा में सार्वजनिक कार्यक्रम हुआ। आयोजकों ने इसके उद्देश्य और आगे की गतिविधियों की जानकारी साझा की।</p><script>ignoreThis()</script></article></body></html>`;
const extracted = extractArticleMetadata(html, { finalUrl: validUrl, contentType: 'text/html; charset=utf-8' });
assert.equal(extracted.title, 'JSON-LD Saharsa headline', 'JSON-LD headline has priority over Open Graph and title');
assert.equal(extracted.author, 'A. Reporter');
assert.equal(extracted.sourceName, 'Structured Publisher');
assert.equal(extracted.canonicalUrl, validUrl);
assert.equal(extracted.featuredImage, 'https://images.example.test/structured.jpg');
assert.equal(extracted.publishedAt, '2026-12-27T05:00:00.000Z');
assert.match(extracted.body, /सहरसा में सार्वजनिक कार्यक्रम हुआ/);
assert.doesNotMatch(extracted.body, /ignoreThis|Ignore navigation/);
assert.equal(extractArticleMetadata('<html><head><title>Fallback Article headline</title><meta name="description" content="यह एक सार्वजनिक समाचार लेख का पर्याप्त विवरण है।"></head><body></body></html>', { finalUrl: validUrl, contentType: 'text/html' }).title, 'Fallback Article headline', 'standard title and description metadata are supported');
assert.throws(() => extractArticleMetadata('no article content here', { finalUrl: validUrl, contentType: 'application/pdf' }), error => error instanceof NewsImportError && error.code === 'UNSUPPORTED_DOCUMENT');

const rss = {
  contentType: 'application/rss+xml',
  finalUrl: 'https://publisher.example.test/feed.xml',
  body: '<?xml version="1.0"?><rss version="2.0"><channel><title>Publisher RSS</title><item><title>सहरसा में सड़क कार्यक्रम</title><link>https://publisher.example.test/news/road-program</link><description><![CDATA[<p>सहरसा जिले में सड़क निर्माण कार्यक्रम की जानकारी दी गई। प्रशासन ने आगे का काम जारी रखने की बात कही।</p>]]></description><pubDate>Tue, 27 Dec 2026 09:00:00 GMT</pubDate><enclosure url="https://images.example.test/road.jpg" type="image/jpeg" /></item></channel></rss>'
};
assert.equal(isRssDocument(rss), true);
assert.equal(isRssDocument({ contentType: 'application/xhtml+xml; charset=utf-8', body: '<html><body><article>Story</article></body></html>' }), false, 'XHTML article pages are not mistaken for RSS feeds');
const choices = listRssImportChoices(rss);
assert.equal(choices.feedTitle, 'Publisher RSS');
assert.equal(choices.items.length, 1);
assert.equal(choices.items[0].url, 'https://publisher.example.test/news/road-program');
const rssArticle = extractSelectedRssArticle(rss, choices.items[0].url);
assert.equal(rssArticle.sourceName, 'Publisher RSS');
assert.equal(rssArticle.canonicalUrl, choices.items[0].url);
assert.match(rssArticle.body, /सहरसा जिले में सड़क निर्माण कार्यक्रम/);
assert.equal(rssArticle.featuredImage, 'https://images.example.test/road.jpg');
assert.throws(() => extractSelectedRssArticle(rss, 'https://publisher.example.test/news/not-in-feed'), error => error.code === 'RSS_ITEM_NOT_FOUND');

assert.deepEqual(duplicateArticleQuery(validUrl, 'सहरसा में नई पहल').$or, [
  { canonical_url: validUrl }, { source_url: validUrl }, { url_import_key: validUrl },
  { title: 'सहरसा में नई पहल' }, { rss_title_key: 'सहरसा में नई पहल' }
]);

let geminiPrompt = '';
const geminiDuplicateDraft = await generateGeminiDraft({
  article: { title: 'सहरसा में नई पहल', body: 'सहरसा जिले में एक सार्वजनिक कार्यक्रम शुरू हुआ। आयोजकों ने इसके उद्देश्य की जानकारी साझा की।', sourceName: 'Publisher', sourceUrl: validUrl },
  apiKey: 'test-key', model: 'gemini-2.5-flash', categories: ['शिक्षा'], locations: ['Unknown'], trustedLocation: 'Unknown',
  duplicateCandidates: [{ id: 'existing-story-1', title: 'सहरसा में कार्यक्रम शुरू', sourceName: 'Desk', sourceUrl: 'https://news.example.test/existing' }],
  fetchImpl: async (_url, options) => {
    geminiPrompt = JSON.parse(options.body).contents[0].parts[0].text;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      headline: 'सहरसा में नई पहल शुरू', summary: 'स्रोत के अनुसार जिले में एक पहल शुरू हुई।',
      body: 'सहरसा जिले में पहल शुरू हुई। आयोजकों ने इसका विवरण साझा किया और आगे की जानकारी दी।',
      seoTitle: 'सहरसा पहल की जानकारी', seoDescription: 'सहरसा में शुरू हुई पहल का स्रोत आधारित विवरण।',
      category: 'शिक्षा', location: 'Unknown', needsVerification: [], possibleDuplicateIds: ['existing-story-1', 'unprovided-story']
    }) }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
});
assert.match(geminiPrompt, /Existing newsroom headline candidates/);
assert.match(geminiPrompt, /स्रोत के वाक्य.*दोबारा न लिखो/s, 'Gemini is told not to reproduce source wording');
assert.deepEqual(geminiDuplicateDraft.possibleDuplicateIds, ['existing-story-1'], 'Gemini duplicate IDs are limited to the candidate set');

let requestCount = 0;
const requestImpl = async (url, addresses, options) => {
  requestCount++;
  assert.equal(addresses[0].address, '93.184.216.34');
  if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /' };
  assert.equal(options.userAgent, 'SaharsaNews-RSS/1.0');
  return { status: 200, contentType: 'text/html', body: html };
};
const document = await fetchSafeDocument(validUrl, { lookup: publicLookup, requestImpl });
assert.equal(document.finalUrl, validUrl);
assert.equal(document.contentType, 'text/html');
assert.equal(document.body, html);
assert.equal(requestCount, 2, 'robots policy is checked before the article request');

await assert.rejects(fetchSafeDocument(validUrl, {
  lookup: publicLookup,
  requestImpl: async url => url.pathname === '/robots.txt'
    ? { status: 200, body: 'User-agent: *\nDisallow: /news/' }
    : { status: 200, body: html }
}), error => error.code === 'ROBOTS_DENIED', 'publisher robots.txt restrictions stop the request');

await assert.rejects(fetchSafeDocument(validUrl, {
  lookup: publicLookup,
  requestImpl: async url => url.pathname === '/robots.txt'
    ? { status: 200, body: 'User-agent: *\nAllow: /' }
    : { status: 302, location: 'http://127.0.0.1/private' }
}), error => error.code === 'UNSAFE_URL', 'redirects to private hosts are rejected');

console.log('URL news import extraction, SSRF, robots, and duplicate checks passed.');
