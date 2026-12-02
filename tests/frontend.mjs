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
const context = {
  document,
  location: { search: '', href: 'https://saharsanews.online/' },
  fetch: async () => {
    fetchCount++;
    if (fetchCount === 1) throw new TypeError('network unavailable');
    return { ok: true, status: 200, json: async () => [] };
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
assert.match(stories.innerHTML, /अभी कोई प्रकाशित खबर उपलब्ध नहीं है।/, 'an empty successful API response is not shown as a loading error');

const adminHtml = await readFile(new URL('../public/admin.html', import.meta.url), 'utf8');
const adminScript = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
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
assert.match(adminScript, /सर्वर से अधूरा या अमान्य परिणाम मिला/, 'missing or malformed per-story results are reported as failures');
assert.match(adminScript, /result\.error \|\| 'कार्रवाई पूरी नहीं हुई।'/, 'server returns individual bulk failure reasons');
assert.match(adminScript, /Are you sure you want to publish all selected news\?/, 'bulk publishing asks for explicit confirmation');
assert.match(adminScript, /showActionConfirmation/, 'publishing and deletion use an explicit confirmation dialog');
assert.match(adminScript, /\/api\/auth\/logout/, 'the security lock revokes the active session');
assert.match(adminScript, /function icon\(name/, 'dashboard actions use inline Lucide-style SVG icons');
assert.match(adminHtml, /id="security-panel"/, 'the dashboard includes an explicit session-security card');

console.log('Frontend tests passed: public-news retry, AI review, publishing selection, and security controls are wired.');
