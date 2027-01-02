import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fetchRssFeed, isPublicIp, normalizeTitle, parseRssFeed, RssFeedError, safeImageUrl, validateFeedUrl } from '../rss.js';
import { runRssDiscovery } from '../server.js';
import { MemoryDatabase } from './memory-mongo.js';

const recentFeedDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
const rssXml = `<?xml version="1.0"?><rss version="2.0"><channel><title>सहरसा समाचार</title><item><title><![CDATA[सहरसा में विद्यालय की नई पहल]]></title><link>https://news.example.test/story/1?utm_source=rss</link><description><![CDATA[जिले के विद्यालयों में नई पहल के बारे में स्रोत का संक्षिप्त विवरण।]]></description><media:content url="https://images.example.test/school.jpg" type="image/jpeg"/><pubDate>${recentFeedDate.toUTCString()}</pubDate></item></channel></rss>`;
const atomXml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>सहरसा अपडेट</title><entry><title>सहरसा के बाजार की खबर</title><link rel="alternate" href="https://news.example.test/story/2"/><summary>स्रोत से मिला छोटा सारांश।</summary><updated>2026-11-27T10:00:00Z</updated></entry></feed>`;

const parsed = parseRssFeed(rssXml);
assert.equal(parsed.title, 'सहरसा समाचार');
assert.equal(parsed.items.length, 1);
assert.equal(parsed.items[0].title, 'सहरसा में विद्यालय की नई पहल');
assert.match(parsed.items[0].body, /विद्यालयों में नई पहल/);
assert.equal(parsed.items[0].publishedAt, new Date(recentFeedDate.toUTCString()).toISOString());
assert.equal(parsed.items[0].featuredImage, 'https://images.example.test/school.jpg');
assert.equal(parseRssFeed(atomXml).items[0].link, 'https://news.example.test/story/2');
assert.throws(() => parseRssFeed('<html><body>Not a feed</body></html>'), error => error.code === 'INVALID_FEED');
assert.throws(() => parseRssFeed('<!DOCTYPE rss [<!ENTITY x "unsafe">]><rss/>'), error => error.code === 'INVALID_FEED');
assert.equal(normalizeTitle('सहरसा में बड़ी खबर!'), normalizeTitle('सहरसा में बड़ी खबर'));

const feedImage = xml => parseRssFeed(`<rss><channel><item><title>सहरसा खबर</title><link>https://news.example.test/story</link>${xml}</item></channel></rss>`).items[0].featuredImage;
assert.equal(feedImage('<media:thumbnail url="https://images.example.test/thumb.jpg"/>'), 'https://images.example.test/thumb.jpg', 'media:thumbnail is retained');
assert.equal(feedImage('<media:content url="https://images.example.test/video.mp4" type="video/mp4"/>'), '', 'non-image media content is ignored');
assert.equal(feedImage('<enclosure url="https://images.example.test/enclosure.jpg" type="image/jpeg"/>'), 'https://images.example.test/enclosure.jpg', 'image enclosures are retained');
assert.equal(feedImage('<enclosure url="https://images.example.test/audio.mp3" type="audio/mpeg"/>'), '', 'non-image enclosures are ignored');
assert.equal(feedImage('<description><![CDATA[<p>समाचार</p><img src="https://images.example.test/description.jpg">]]></description>'), 'https://images.example.test/description.jpg', 'description HTML images are extracted');
assert.equal(feedImage('<content:encoded><![CDATA[<img src="https://images.example.test/encoded.jpg">]]></content:encoded>'), 'https://images.example.test/encoded.jpg', 'content:encoded HTML images are extracted');
const atomImage = parseRssFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>सहरसा अपडेट</title><link rel="alternate" href="https://news.example.test/atom-story"/><link rel="enclosure" type="image/jpeg" href="https://images.example.test/atom.jpg"/><summary>संक्षिप्त खबर</summary></entry></feed>');
assert.equal(atomImage.items[0].featuredImage, 'https://images.example.test/atom.jpg', 'Atom image links are extracted');
const atomHtmlImage = parseRssFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>सहरसा अपडेट</title><link rel="alternate" href="https://news.example.test/atom-story"/><content type="html">&lt;img src="https://images.example.test/atom-content.jpg"/&gt;</content></entry></feed>');
assert.equal(atomHtmlImage.items[0].featuredImage, 'https://images.example.test/atom-content.jpg', 'Atom HTML content images are extracted');
const atomLinkedImage = parseRssFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>सहरसा अपडेट</title><link rel="alternate" href="https://news.example.test/atom-story"/><link rel="image" href="https://images.example.test/atom-link.jpg"/></entry></feed>');
assert.equal(atomLinkedImage.items[0].featuredImage, 'https://images.example.test/atom-link.jpg', 'Atom image links without a MIME type are supported');
assert.equal(feedImage(''), '', 'missing images remain empty');
assert.equal(feedImage('<media:content url="javascript:alert(1)"/>'), '', 'script URLs are rejected');
assert.equal(feedImage('<media:content url="data:image/png;base64,abc"/>'), '', 'data URLs are rejected');
assert.equal(feedImage('<media:content url="http://127.0.0.1/private.jpg"/>'), '', 'private IP image URLs are rejected');
assert.equal(safeImageUrl('/images/news.jpg', 'https://news.example.test/story'), 'https://news.example.test/images/news.jpg', 'relative images resolve against the article URL');
assert.equal(safeImageUrl('javascript:alert(1)'), '');

assert.equal(isPublicIp('93.184.216.34'), true);
assert.equal(isPublicIp('10.0.0.1'), false);
assert.equal(isPublicIp('169.254.169.254'), false);
assert.equal(isPublicIp('::1'), false);
await assert.rejects(validateFeedUrl('http://127.0.0.1/rss.xml'), error => error.code === 'UNSAFE_URL');
await assert.rejects(validateFeedUrl('http://feed.example.test/rss.xml', { lookup: async () => [{ address: '192.168.1.4', family: 4 }] }), error => error.code === 'UNSAFE_URL');
await assert.rejects(validateFeedUrl('https://feed.example.test/rss.xml?api_key=hidden', { lookup: async () => [{ address: '93.184.216.34', family: 4 }] }), error => error.code === 'UNSAFE_URL');
await assert.rejects(validateFeedUrl('https://feed.example.test/rss.xml?key=hidden', { lookup: async () => [{ address: '93.184.216.34', family: 4 }] }), error => error.code === 'UNSAFE_URL');
const publicUrl = await validateFeedUrl('https://feed.example.test/rss.xml', { lookup: async () => [{ address: '93.184.216.34', family: 4 }] });
assert.equal(publicUrl.url.hostname, 'feed.example.test');
let retryFeedCalls = 0;
await assert.rejects(fetchRssFeed('https://feed.example.test/rss.xml', {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }], retryLimit: 2,
  requestImpl: async url => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: SaharsaNews-RSS\nAllow: /\n' };
    retryFeedCalls++;
    return { status: 503, body: '' };
  }
}), error => error.code === 'HTTP_503');
assert.equal(retryFeedCalls, 3, 'transient feed failures use only the configured retry limit');

let deniedFeedRequests = 0;
await assert.rejects(fetchRssFeed('https://feed.example.test/private/rss.xml', {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  requestImpl: async url => {
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: SaharsaNews-RSS\nDisallow: /private\nAllow: /private/public$\n' };
    deniedFeedRequests++;
    return { status: 200, body: rssXml };
  }
}), error => error.code === 'ROBOTS_DENIED');
assert.equal(deniedFeedRequests, 0, 'disallowed feeds are never requested');

const allowedFeed = await fetchRssFeed('https://feed.example.test/private/public', {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  requestImpl: async url => url.pathname === '/robots.txt'
    ? { status: 200, body: 'User-agent: *\nDisallow: /\nUser-agent: SaharsaNews-RSS\nAllow: /private/public$\n' }
    : { status: 200, body: rssXml }
});
assert.equal(allowedFeed.items.length, 1, 'specific publisher rules override wildcard rules and the more specific allow rule applies');

let restrictedCalls = 0;
await assert.rejects(fetchRssFeed('https://feed.example.test/restricted.xml', {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  requestImpl: async url => {
    restrictedCalls++;
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: SaharsaNews-RSS\nAllow: /\n' };
    return { status: 403, body: '' };
  }
}), error => error.code === 'ACCESS_RESTRICTED');
assert.equal(restrictedCalls, 2, 'publisher access restrictions are not retried');

const noRobotsFeed = await fetchRssFeed('https://feed.example.test/no-robots.xml', {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  requestImpl: async url => url.pathname === '/robots.txt'
    ? { status: 404, body: '' }
    : { status: 200, body: rssXml }
});
assert.equal(noRobotsFeed.items.length, 1, 'a missing robots.txt permits normal feed validation');

await assert.rejects(fetchRssFeed('https://feed.example.test/policy-unknown.xml', {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  requestImpl: async () => ({ status: 503, body: '' })
}), error => error.code === 'ROBOTS_UNAVAILABLE');

const noSourceDb = new MemoryDatabase();
const noSourceRun = await runRssDiscovery(noSourceDb, { env: {} });
assert.equal(noSourceRun.state, 'SKIPPED');
assert.equal(noSourceRun.reason, 'no_enabled_sources');
assert.equal(noSourceRun.sourceCount, 0);
assert.equal(noSourceRun.processedSources, 0);
const noSourceJob = await noSourceDb.collection('render_automation_jobs').findOne({ id: noSourceRun.jobId });
assert.equal(noSourceJob.state, 'SKIPPED', 'the persisted job does not claim success when no feeds were selected');
assert.equal(noSourceJob.skip_reason, 'no_enabled_sources');

const productionFallbackDb = new MemoryDatabase();
const productionFallbackRun = await runRssDiscovery(productionFallbackDb, {
  env: { NODE_ENV: 'production' },
  fetchFeed: async url => ({ finalUrl: url, items: [] })
});
assert.equal(productionFallbackRun.sourceCount, 4, 'production adds verified fallback feeds when no custom sources are configured');

const blockedSourceDb = new MemoryDatabase();
await blockedSourceDb.collection('render_news_sources').insertOne({
  id: 'blocked-source', name: 'Blocked test feed', url: 'https://feed.example.test/blocked.xml',
  category: 'शिक्षा', region: 'Saharsa City', enabled: 1, discovered_count: 0, created_at: new Date().toISOString()
});
const blockedSourceRun = await runRssDiscovery(blockedSourceDb, {
  env: {},
  fetchFeed: async () => { throw new RssFeedError('ROBOTS_DENIED', 'Publisher robots.txt disallows this feed URL.'); }
});
assert.equal(blockedSourceRun.state, 'FAILED');
assert.equal(blockedSourceRun.sourceCount, 1);
assert.equal(blockedSourceRun.processedSources, 1);
assert.equal(blockedSourceRun.errors[0].message, 'Publisher robots.txt disallows this feed URL.');
const blockedSourceRecord = await blockedSourceDb.collection('render_news_sources').findOne({ id: 'blocked-source' });
assert.equal(blockedSourceRecord.enabled, 0, 'a publisher-blocked feed is disabled rather than retried automatically');
assert.equal(blockedSourceRecord.last_error_code, 'ROBOTS_DENIED');

const db = new MemoryDatabase();
const source = { id: 'feed-one', name: 'Test Saharsa Feed', url: 'https://feed.example.test/rss.xml', type: 'RSS', category: 'शिक्षा', region: 'Saharsa City', enabled: 1, discovered_count: 0, created_at: new Date().toISOString() };
await db.collection('render_news_sources').insertOne(source);
let feedCalls = 0;
const workingFetcher = async () => { feedCalls++; return { ...parsed, finalUrl: source.url }; };
const firstRun = await runRssDiscovery(db, { env: {}, fetchFeed: workingFetcher });
assert.equal(firstRun.state, 'SUCCEEDED');
assert.equal(firstRun.added, 1);
assert.equal(firstRun.duplicates, 0);
const discovered = await db.collection('render_articles').find({}).toArray();
assert.equal(discovered.length, 1);
assert.equal(discovered[0].location, 'Saharsa Sadar');
assert.equal(discovered[0].rss_region, 'Saharsa Sadar');
assert.equal(discovered[0].status, 'PENDING_REVIEW');
assert.equal(discovered[0].source_url, 'https://news.example.test/story/1');
assert.equal(discovered[0].source_name, source.name);
assert.equal(discovered[0].source_published_at, parsed.items[0].publishedAt);
assert.equal(discovered[0].featured_image, parsed.items[0].featuredImage, 'RSS image is stored with the discovered article');
assert.ok(discovered[0].discovered_at);
const secondRun = await runRssDiscovery(db, { env: {}, fetchFeed: workingFetcher });
assert.equal(secondRun.added, 0);
assert.equal(secondRun.duplicates, 1, 'canonical URL/title duplicates are skipped');
assert.equal(feedCalls, 2);
assert.equal((await db.collection('render_news_sources').findOne({ id: source.id })).discovered_count, 1);

const staleItemDb = new MemoryDatabase();
await staleItemDb.collection('render_news_sources').insertOne({ ...source, id: 'stale-item-source' });
const oldFeedDate = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
const futureFeedDate = new Date(Date.now() + 60 * 60 * 1000).toISOString();
const staleItemRun = await runRssDiscovery(staleItemDb, {
  env: {},
  fetchFeed: async url => ({
    finalUrl: url,
    items: [
      { title: 'सहरसा में ताजा खबर', body: 'नई घटना का स्रोत-आधारित विवरण।', link: 'https://news.example.test/recent', publishedAt: recentFeedDate.toISOString() },
      { title: 'सहरसा में बहुत पुरानी खबर', body: 'पुरानी घटना का स्रोत-आधारित विवरण।', link: 'https://news.example.test/old', publishedAt: oldFeedDate },
      { title: 'सहरसा में बिना तारीख की खबर', body: 'तारीख विहीन खबर का स्रोत-आधारित विवरण।', link: 'https://news.example.test/undated' },
      { title: 'सहरसा में गलत तारीख की खबर', body: 'गलत तारीख की खबर का स्रोत-आधारित विवरण।', link: 'https://news.example.test/invalid-date', publishedAt: 'not-a-date' },
      { title: 'सहरसा में भविष्य की खबर', body: 'भविष्य की खबर का स्रोत-आधारित विवरण।', link: 'https://news.example.test/future', publishedAt: futureFeedDate }
    ]
  })
});
assert.equal(staleItemRun.added, 1, 'only recent RSS items with a valid publication date are ingested');
assert.equal(staleItemRun.rejected, 4, 'old, missing, invalid, and future publication dates are rejected');
const recentFeedRows = await staleItemDb.collection('render_articles').find({}).toArray();
assert.equal(recentFeedRows[0].source_url, 'https://news.example.test/recent');
assert.equal(recentFeedRows[0].source_published_at, recentFeedDate.toISOString());
const freshnessJob = await staleItemDb.collection('render_automation_jobs').findOne({ id: staleItemRun.jobId });
assert.equal(freshnessJob.rejected, 4, 'freshness rejections are retained in discovery history');

const actualLocationDb = new MemoryDatabase();
const saharsaSource = { ...source, id: 'saharsa-focused-feed', region: 'Saharsa City' };
await actualLocationDb.collection('render_news_sources').insertOne(saharsaSource);
const actualLocationRun = await runRssDiscovery(actualLocationDb, {
  env: {},
  fetchFeed: async url => ({
    finalUrl: url,
    items: [{ title: 'सहरसा सांसद ने सुपौल में सभा की', body: 'सुपौल में सभा और स्थानीय अधिकारियों की प्रतिक्रिया का विवरण।', link: 'https://news.example.test/supaul-event', publishedAt: recentFeedDate.toISOString() }]
  })
});
assert.equal(actualLocationRun.added, 1);
assert.equal((await actualLocationDb.collection('render_articles').findOne({ source_url: 'https://news.example.test/supaul-event' })).location, 'Supaul', 'event location takes precedence over the feed region and passing Saharsa mention');

const mentionOnlyDb = new MemoryDatabase();
await mentionOnlyDb.collection('render_news_sources').insertOne({ ...saharsaSource, id: 'mention-only-feed' });
const mentionOnlyRun = await runRssDiscovery(mentionOnlyDb, {
  env: {},
  fetchFeed: async url => ({
    finalUrl: url,
    items: [{ title: 'सहरसा सांसद ने सुपौल का उल्लेख किया', body: 'लेख में दोनों स्थानों का जिक्र है, पर घटना का स्थान नहीं बताया गया।', link: 'https://news.example.test/mention-only', publishedAt: recentFeedDate.toISOString() }]
  })
});
assert.equal(mentionOnlyRun.added, 0, 'a source region or unqualified place-name mention does not imply event location');

const titleDuplicateDb = new MemoryDatabase();
await titleDuplicateDb.collection('render_news_sources').insertOne({ ...source, id: 'title-source-a' });
let titleFeedRequest = 0;
const titleFetcher = async url => ({ ...parsed, items: [{ ...parsed.items[0], link: `${url}/story/${++titleFeedRequest}` }], finalUrl: url });
await runRssDiscovery(titleDuplicateDb, { env: {}, fetchFeed: titleFetcher });
const titleDuplicateRun = await runRssDiscovery(titleDuplicateDb, { env: {}, fetchFeed: titleFetcher });
assert.equal(titleDuplicateRun.added, 0);
assert.equal(titleDuplicateRun.duplicates, 1, 'normalized title duplicates are detected across canonical URLs');

const failingSource = { id: 'bad-feed', name: 'Unavailable feed', url: 'https://offline.example.test/rss.xml', category: 'सहरसा', region: 'Kosi Region', enabled: 1, created_at: new Date().toISOString() };
await db.collection('render_news_sources').insertOne(failingSource);
const failureRun = await runRssDiscovery(db, { env: {}, fetchFeed: async url => {
  if (url === failingSource.url) throw new Error('private server detail and credential text');
  return { ...parsed, finalUrl: source.url };
} });
assert.equal(failureRun.state, 'PARTIAL');
assert.equal(failureRun.errors[0].message, 'Feed could not be fetched.');
const failedSourceState = await db.collection('render_news_sources').findOne({ id: failingSource.id });
assert.match(failedSourceState.last_error, /Feed could not be fetched/);
assert.equal(failedSourceState.last_fetched !== undefined, true);
assert.equal(JSON.stringify(failureRun).includes('credential text'), false);

const overlapDb = new MemoryDatabase();
await overlapDb.collection('render_news_sources').insertOne({ ...source, id: 'overlap-feed' });
let releaseFetch;
let fetchStarted = false;
const blockedFetcher = async () => {
  fetchStarted = true;
  return new Promise(resolve => { releaseFetch = () => resolve({ ...parsed, finalUrl: source.url }); });
};
const pendingRun = runRssDiscovery(overlapDb, { env: {}, fetchFeed: blockedFetcher });
while (!fetchStarted) await delay(1);
const { runRssDiscovery: independentDiscovery } = await import('../server.js?independent-worker=true');
const overlapped = await independentDiscovery(overlapDb, { env: {}, fetchFeed: blockedFetcher });
assert.deepEqual(overlapped, { skipped: true, reason: 'already_running' });
releaseFetch();
const completedRun = await pendingRun;
assert.equal(completedRun.state, 'SUCCEEDED');

console.log('RSS tests passed: RSS/Atom parsing, unsafe and invalid feeds, duplicate detection, freshness validation, failed feed logging, pending review, and overlap prevention.');
