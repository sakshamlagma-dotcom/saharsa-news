import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.innerHTML = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.attributes = new Map();
    this.listeners = new Map();
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  getAttribute(name) { return this.attributes.get(name) || (name === 'aria-expanded' ? 'false' : null); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  closest(selector) { return selector === `#${this.id}` ? this : null; }
  focus() {}
  replaceChildren() { this.innerHTML = ''; }
}

const elements = new Map();
const getElement = selector => {
  if (!elements.has(selector)) elements.set(selector, new FakeElement(selector.slice(1)));
  return elements.get(selector);
};
const documentListeners = new Map();
const document = {
  querySelector: getElement,
  addEventListener(type, listener) { documentListeners.set(type, listener); }
};
let fetchCount = 0;
const fetchUrls = [];
const context = {
  document,
  location: { search: '', href: 'https://saharsanews.online/' },
  fetch: async url => {
    fetchCount++;
    fetchUrls.push(url);
    if (fetchCount === 1) throw new TypeError('network unavailable');
    return { ok: true, status: 200, json: async () => ({ items: [{ id: 'one', title: 'सहरसा विद्यालय समाचार', slug: 'saharsa-school', summary: 'विद्यालय समाचार', category: 'शिक्षा', location: 'Saharsa Sadar', status: 'PUBLISHED', publishedAt: '2026-01-03T00:00:00.000Z' }], page: 1, limit: 13, total: 26, totalPages: 2 }) };
  },
  console: { error() {} },
  setImmediate,
  Date,
  URL,
  URLSearchParams
};
const script = await readFile(new URL('../public/portal.js', import.meta.url), 'utf8');
await vm.runInNewContext(script, context);
await new Promise(resolve => setImmediate(resolve));

const stories = getElement('#stories');
assert.match(stories.innerHTML, /id="retry-stories"/, 'load failures show an explicit retry control');
assert.match(stories.innerHTML, /कनेक्शन जाँचें/, 'load failures explain the next action');
const retry = new FakeElement('retry-stories');
stories.listeners.get('click')[0]({ target: retry });
await new Promise(resolve => setImmediate(resolve));
assert.equal(fetchCount, 2, 'retry fetches the public API again');
assert.match(fetchUrls[1], /page=1&limit=13/, 'the homepage requests a bounded first page');
assert.match(stories.innerHTML, /इस सूची में कोई अन्य खबर उपलब्ध नहीं है।/, 'a paginated result renders as a successful response');
assert.equal(getElement('#pagination').hidden, false, 'multiple pages expose navigation controls');
assert.equal(getElement('#next-page').disabled, false);
getElement('#next-page').listeners.get('click')[0]();
assert.match(context.location.href, /page=2#latest/, 'next-page navigation preserves the requested page');
context.fetch = async () => ({
  ok: true, status: 200,
  json: async () => ({ items: [], page: 1, limit: 13, total: 0, totalPages: 0 })
});
stories.listeners.get('click')[0]({ target: new FakeElement('retry-stories') });
await new Promise(resolve => setImmediate(resolve));
assert.match(stories.innerHTML, /class="empty news-empty-state" role="status"/, 'an empty public API response renders a dedicated accessible empty state');
assert.match(stories.innerHTML, /अभी कोई प्रकाशित खबर उपलब्ध नहीं है/, 'the empty state does not fabricate news');
assert.match(stories.innerHTML, /सत्यापित खबरें प्रकाशित होने पर यहाँ दिखाई देंगी/, 'the empty state explains what readers should expect');
assert.equal(getElement('#hero-section').hidden, true, 'empty news hides the lead story section');
assert.equal(getElement('#pagination').hidden, true, 'empty news hides pagination');

const adminHtml = await readFile(new URL('../public/admin.html', import.meta.url), 'utf8');
const adminScript = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const discoveryWorkflow = await readFile(new URL('../.github/workflows/discover.yml', import.meta.url), 'utf8');
assert.match(adminHtml, /<html lang="en">/, 'the newsroom interface is declared in English');
assert.match(adminHtml, /class="nav-label">All stories/, 'the main newsroom navigation uses clear English labels');
assert.match(adminHtml, /Web scraper management/, 'the newsroom exposes a named scraper management panel');
assert.match(adminHtml, /id="scraper-source-total"/, 'scraper management shows source totals');
assert.match(adminHtml, /data-icon="layout-dashboard"/, 'navigation uses consistent inline SVG icons');
assert.doesNotMatch(adminHtml, /[\u0900-\u097F]/, 'static admin controls contain no Hindi interface text');
assert.match(adminScript, /function displayLabel\(value\)/, 'Hindi backend categories can be shown as English labels');
assert.match(adminScript, /value="\$\{escapeHtml\(value\)\}"\>\$\{escapeHtml\(displayLabel\(value\)\)\}/, 'translated category labels retain their original backend values');
assert.match(discoveryWorkflow, /\.state \| strings/, 'scheduled discovery checks the job result state');
assert.match(discoveryWorkflow, /\.sourceCount \| numbers/, 'scheduled discovery rejects empty source selection');
assert.match(discoveryWorkflow, /\.processedSources \| numbers/, 'scheduled discovery requires processed feed counts');
assert.match(discoveryWorkflow, /state: \$state, sources: \$source_count, processed: \$processed_sources/, 'scheduled failures report discovery state and source counts');
for (const field of ['ai-title', 'ai-summary', 'ai-body', 'ai-category', 'ai-location', 'ai-seo-title', 'ai-seo-description', 'ai-verification']) {
  assert.match(adminHtml, new RegExp(`id="${field}"`), `AI review dialog exposes ${field}`);
}
assert.match(adminHtml, /id="ai-save"/, 'editors can save a draft');
assert.match(adminHtml, /id="ai-approve"/, 'admins can approve a draft');
assert.match(adminHtml, /id="ai-reject"/, 'admins can reject a draft');
assert.match(adminScript, /\/api\/articles\/\$\{articleId\}\/ai-draft/, 'the dashboard reopens persisted drafts');
assert.match(adminScript, /method: 'PATCH'[\s\S]*JSON\.stringify\(\{ draft: aiDraftValues\(\) \}\)/, 'edited fields are persisted before review');
assert.match(adminScript, /status: 'APPROVED'/, 'the admin approval action is explicit');
assert.match(adminScript, /status: 'REJECTED'/, 'the admin rejection action is explicit');
assert.match(adminHtml, /id="select-all-stories"/, 'the newsroom inbox provides a select-all control');
assert.match(adminHtml, /id="bulk-action-bar"/, 'selected stories expose a bulk action bar');
assert.match(adminHtml, /id="select-all-eligible"/, 'all eligible stories can be selected from one control');
assert.match(adminHtml, /id="deselect-all"/, 'selection can be cleared immediately');
assert.match(adminHtml, /id="bulk-progress-fill"/, 'bulk processing exposes a progress bar');
assert.match(adminHtml, /id="bulk-results-list"/, 'bulk failures have a dedicated per-story results list');
assert.match(adminHtml, /role="progressbar"/, 'bulk progress is accessible to assistive technology');
assert.match(adminHtml, /data-filter="published"/, 'published stories have a dedicated status filter');
assert.match(adminScript, /fetch\('\/api\/articles\/bulk'/, 'bulk actions persist through the authenticated API');
assert.match(adminScript, /status=APPROVED/, 'select-all scans eligible records using the paginated API');
assert.match(adminScript, /page \* pageSize|pageSize[\s\S]*scanned < total/, 'select-all continues across result pages');
assert.match(adminScript, /article\.verified === true/, 'unverified stories are excluded from eligible selection');
assert.match(adminScript, /for \(let offset = 0; offset < ids\.length; offset \+= 100\)/, 'large publishing selections are safely chunked');
assert.match(adminScript, /The server returned an incomplete result/, 'missing or malformed per-story results are reported as failures');
assert.match(adminScript, /adminError\(result\.error, 'The action could not be completed\.'/, 'server errors are shown in English with an actionable fallback');
assert.match(adminScript, /Are you sure you want to publish all selected stories\?/, 'bulk publishing asks for explicit confirmation');
assert.match(adminScript, /showActionConfirmation/, 'publishing and deletion use an explicit confirmation dialog');
assert.match(adminHtml, /id="url-import-panel"/, 'admins have a dedicated URL import section');
assert.match(adminHtml, /id="url-import-input"/, 'the importer accepts an article or RSS URL');
assert.match(adminHtml, /id="url-import-review-form"/, 'URL imports have an editable review preview');
assert.match(adminHtml, /id="url-import-image-authorized"/, 'publisher images require an explicit rights confirmation');
assert.match(adminScript, /\/api\/url-imports\/preview/, 'the admin creates a server-side URL import preview');
assert.match(adminScript, /\/api\/url-imports\/\$\{encodeURIComponent\(urlImportId\)\}\/confirm/, 'the admin explicitly saves an import for review');
assert.match(adminScript, /acknowledgePossibleDuplicates/, 'AI duplicate warnings require human acknowledgment');
assert.match(adminScript, /PENDING_REVIEW/, 'the dashboard confirms imported stories remain in review');
assert.match(adminScript, /\/api\/auth\/logout/, 'the security lock revokes the active session');
assert.match(adminScript, /function icon\(name/, 'dashboard actions use inline Lucide-style SVG icons');
assert.match(adminHtml, /id="security-panel"/, 'the dashboard includes an explicit session-security card');
for (const field of ['story-category', 'story-location']) {
  assert.match(adminHtml, new RegExp(`id="${field}"`), `manual submission exposes ${field}`);
}
for (const field of ['sourceName', 'sourceUrl', 'featuredImage', 'image']) {
  assert.match(adminHtml, new RegExp(`name="${field}"`), `manual submission supports ${field}`);
}
assert.match(adminHtml, /PENDING_REVIEW/, 'manual submissions explain their review-only state');
assert.match(adminScript, /requiresAdminVerification === true/, 'manual review actions are gated by the Admin role');
assert.match(adminScript, /data-action="SENSITIVE_VERIFIED"/, 'sensitive manual stories require an explicit second verification action');
assert.match(adminScript, /sensitiveReviewPending/, 'sensitive manual stories cannot be approved before the second verification');
assert.match(adminScript, /statusLabels = \{ ACTIVE: 'Active', DISABLED: 'Disabled', FAILED: 'Failed', BLOCKED: 'Blocked', UNVERIFIED: 'Not checked' \}/, 'RSS status rendering distinguishes active, disabled, failed, blocked and unchecked feeds');
assert.match(adminScript, /source\.lastErrorCode[\s\S]*Last success:[\s\S]*Last checked:/, 'RSS source rows show last success, last attempt and classified errors');

console.log('Frontend tests passed: public-news retry and empty state, reporter submission fields, RSS status rendering, AI review, publishing selection, and security controls.');
