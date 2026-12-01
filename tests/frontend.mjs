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

console.log('Frontend tests passed: public-news load errors expose a working retry and empty data remains an empty state.');
