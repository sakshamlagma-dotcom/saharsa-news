import { canonicalizeArticleUrl, parseRssFeed, safeImageUrl } from './rss.js';

export class NewsImportError extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.name = 'NewsImportError';
    this.code = code;
    this.status = status;
  }
}

const MAX_SOURCE_TEXT = 12000;
const MAX_FEED_CHOICES = 20;

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_match, code) => {
      const hex = code[0].toLowerCase() === 'x';
      const number = Number.parseInt(hex ? code.slice(1) : code, hex ? 16 : 10);
      try { return Number.isFinite(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : ''; } catch { return ''; }
    })
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'");
}

function htmlText(value) {
  return decodeEntities(String(value || '')
    .replace(/<(script|style|noscript|nav|header|footer|aside|form|iframe|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|h[1-6]|article|section)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[\t\u00a0 ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

function attributes(tag) {
  const result = {};
  const source = String(tag || '').replace(/^<[^\s>]+\s*|\s*\/?>$/g, '');
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of source.matchAll(pattern)) {
    result[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

function metaValues(html) {
  const result = new Map();
  for (const match of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
    const attr = attributes(match[0]);
    const key = String(attr.property || attr.name || attr.itemprop || '').toLowerCase();
    if (key && attr.content && !result.has(key)) result.set(key, attr.content.trim());
  }
  return result;
}

function first(...values) {
  return values.find(value => typeof value === 'string' && value.trim())?.trim() || '';
}

function structuredArticles(html) {
  const found = [];
  for (const match of String(html || '').matchAll(/<script\b([^>]*)type\s*=\s*(["'])application\/ld\+json\2[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      const parsed = JSON.parse(decodeEntities(match[3]).replace(/^\s*<!--|-->\s*$/g, '').trim());
      const visit = value => {
        if (Array.isArray(value)) return value.forEach(visit);
        if (!value || typeof value !== 'object') return;
        if (value['@graph']) visit(value['@graph']);
        const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
        if (types.some(type => /^(NewsArticle|Article|BlogPosting|ReportageNewsArticle)$/i.test(String(type || '').split(':').at(-1)))) found.push(value);
      };
      visit(parsed);
    } catch { /* Ignore invalid publisher JSON-LD and use HTML metadata. */ }
  }
  return found;
}

function structuredAuthor(value) {
  const author = Array.isArray(value) ? value[0] : value;
  return typeof author === 'string' ? author : String(author?.name || '').trim();
}

function structuredImage(value, baseUrl) {
  const candidate = Array.isArray(value) ? value[0] : value;
  const raw = typeof candidate === 'string' ? candidate : candidate?.url || candidate?.contentUrl;
  return safeImageCandidate(raw, baseUrl);
}

function safeImageCandidate(value, baseUrl) {
  const safe = safeImageUrl(value, baseUrl);
  if (!safe) return '';
  try {
    const url = new URL(safe);
    return url.search || url.hash ? '' : url.toString();
  } catch { return ''; }
}

function publisherFromUrl(value) {
  try { return new URL(value).hostname.replace(/^www\./i, ''); } catch { return 'Original publisher'; }
}

function canonicalFromHtml(html, baseUrl) {
  const match = String(html || '').match(/<link\b[^>]*>/gi)?.find(tag => String(attributes(tag).rel || '').toLowerCase().split(/\s+/).includes('canonical'));
  const href = match ? attributes(match).href : '';
  const candidate = canonicalizeArticleUrl(href, baseUrl);
  if (!candidate) return canonicalizeArticleUrl(baseUrl);
  try { return new URL(candidate).origin === new URL(baseUrl).origin ? candidate : canonicalizeArticleUrl(baseUrl); } catch { return canonicalizeArticleUrl(baseUrl); }
}

export function isRssDocument(document) {
  const contentType = String(document?.contentType || '').toLowerCase().split(';', 1)[0].trim();
  const prefix = String(document?.body || '').slice(0, 1000);
  return /^(?:application\/(?:rss\+xml|atom\+xml|xml|rdf\+xml)|text\/xml)$/.test(contentType)
    || /^\s*(?:<\?xml[^>]*>\s*)?<(?:(?:[\w.-]+):)?(?:rss|feed|rdf:rdf)\b/i.test(prefix);
}

export function listRssImportChoices(document) {
  const feed = parseRssFeed(String(document?.body || ''));
  const items = feed.items.filter(item => canonicalizeArticleUrl(item.link, document?.finalUrl)).slice(0, MAX_FEED_CHOICES);
  return {
    feedTitle: feed.title || publisherFromUrl(document?.finalUrl),
    items: items.map(item => ({
      title: String(item.title || '').slice(0, 180),
      url: canonicalizeArticleUrl(item.link, document?.finalUrl),
      publishedAt: item.publishedAt || null,
      description: String(item.body || '').slice(0, 500)
    })).filter(item => item.title && item.url)
  };
}

export function extractSelectedRssArticle(document, selectedUrl) {
  const feed = parseRssFeed(String(document?.body || ''));
  const selected = canonicalizeArticleUrl(selectedUrl, document?.finalUrl);
  const item = feed.items.find(candidate => canonicalizeArticleUrl(candidate.link, document?.finalUrl) === selected);
  if (!item || !selected) throw new NewsImportError('RSS_ITEM_NOT_FOUND', 'Select a story that appears in this publisher feed.', 400);
  const body = htmlText(item.body).slice(0, MAX_SOURCE_TEXT);
  if (body.length < 20) throw new NewsImportError('SOURCE_TOO_SHORT', 'This feed item does not contain enough text to create a careful draft.', 422);
  return {
    title: item.title,
    description: body.slice(0, 1200),
    body,
    publishedAt: item.publishedAt || null,
    author: '',
    sourceName: feed.title || publisherFromUrl(document?.finalUrl),
    sourceUrl: selected,
    canonicalUrl: selected,
    featuredImage: safeImageCandidate(item.featuredImage, selected),
    submittedUrl: document?.finalUrl || selected
  };
}

export function extractArticleMetadata(html, { finalUrl, contentType = '' } = {}) {
  if (!finalUrl || !/^https?:/i.test(finalUrl)) throw new NewsImportError('INVALID_SOURCE_URL', 'The publisher response did not provide a valid article URL.', 422);
  if (!/html|xhtml|xml/i.test(contentType) && !/<(?:!doctype\s+html|html\b|article\b|meta\b)/i.test(String(html || '').slice(0, 1000))) {
    throw new NewsImportError('UNSUPPORTED_DOCUMENT', 'This URL did not return a supported HTML news article.', 415);
  }
  const meta = metaValues(html);
  const structured = structuredArticles(html)[0] || {};
  const pageTitle = String(html || '').match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || '';
  const publisher = structured.publisher?.name || structured.publisher?.['@id'] || '';
  const title = first(structured.headline, meta.get('og:title'), meta.get('twitter:title'), htmlText(pageTitle));
  const description = first(structured.description, meta.get('og:description'), meta.get('description'), meta.get('twitter:description'));
  const articleBlock = String(html || '').match(/<article\b[^>]*>[\s\S]*?<\/article\s*>/i)?.[0]
    || String(html || '').match(/<main\b[^>]*>[\s\S]*?<\/main\s*>/i)?.[0]
    || String(html || '').match(/<body\b[^>]*>[\s\S]*?<\/body\s*>/i)?.[0]
    || String(html || '');
  const paragraphs = [...articleBlock.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].map(match => htmlText(match[1])).filter(value => value.length > 30);
  const extracted = first(htmlText(structured.articleBody), paragraphs.join('\n'), htmlText(articleBlock)).slice(0, MAX_SOURCE_TEXT);
  const body = extracted.length >= 20 ? extracted : description;
  if (title.length < 5) throw new NewsImportError('ARTICLE_TITLE_MISSING', 'A usable article headline could not be found on this page.', 422);
  if (body.length < 20) throw new NewsImportError('SOURCE_TOO_SHORT', 'The page does not expose enough article text to create a careful draft.', 422);
  const candidateImage = structuredImage(structured.image, finalUrl)
    || safeImageCandidate(meta.get('og:image'), finalUrl)
    || safeImageCandidate(meta.get('twitter:image'), finalUrl);
  const date = first(structured.datePublished, meta.get('article:published_time'), meta.get('datepublished'), meta.get('pubdate'));
  const dateMs = date ? Date.parse(date) : NaN;
  return {
    title: title.slice(0, 300), description: description.slice(0, 1200), body,
    publishedAt: Number.isFinite(dateMs) ? new Date(dateMs).toISOString() : null,
    author: structuredAuthor(structured.author) || first(meta.get('author'), meta.get('article:author')).slice(0, 120),
    sourceName: first(publisher, meta.get('og:site_name'), publisherFromUrl(finalUrl)).slice(0, 120),
    sourceUrl: finalUrl,
    canonicalUrl: canonicalFromHtml(html, finalUrl),
    featuredImage: candidateImage,
    submittedUrl: finalUrl
  };
}

export function redactSubmittedUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(url.protocol)) return '[invalid URL]';
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString().slice(0, 2048);
  } catch { return '[invalid URL]'; }
}

export function duplicateArticleQuery(canonicalUrl, title) {
  const originalTitle = String(title || '').trim();
  const normalizedTitle = originalTitle.normalize('NFKC').toLocaleLowerCase('hi-IN').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return { $or: [
    { canonical_url: canonicalUrl }, { source_url: canonicalUrl }, { url_import_key: canonicalUrl },
    ...(originalTitle ? [{ title: originalTitle }] : []),
    ...(normalizedTitle ? [{ rss_title_key: normalizedTitle }] : [])
  ] };
}
