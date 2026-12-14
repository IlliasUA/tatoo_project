const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/js/section-loader.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture({ section = 'about', referrer = 'https://site.test/formation', navigation = 'navigate', decode = () => Promise.resolve(), catalogue = null, hero = null, savedReturn = null } = {}) {
  const classes = new Set(), events = {}, windowEvents = {}, timers = new Map(), frames = [], requested = [];
  let sequence = 0, scrolls = 0, busy = false;
  const phone = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 800, left: 0, right: 400 }) };
  const media = { attrs: { 'data-defer-src': 'images/photo.webp' },
    getAttribute(name) { return this.attrs[name] || null; }, closest() { return null; },
    getBoundingClientRect() { return { top: 100, bottom: 200, left: 0, right: 100, width: 100, height: 100 }; } };
  const target = { querySelectorAll: () => [media], scrollIntoView() { scrolls++; } };
  const stage = { setAttribute() { busy = true; }, removeAttribute() { busy = false; } };
  const root = { dataset: {}, classList: { add(...names) { names.forEach(name => classes.add(name)); }, remove(...names) { names.forEach(name => classes.delete(name)); } } };
  const document = { documentElement: root, referrer, baseURI: 'https://site.test/', readyState: 'loading', fonts: { ready: Promise.resolve() },
    addEventListener(name, callback) { events[name] = callback; }, dispatchEvent() {}, querySelectorAll: () => [media],
    getElementById(id) { return id === section ? target : id === 'alina-mobile-concept' ? stage : id === 'phone' ? phone : null; } };
  const window = { addEventListener(name, callback) { windowEvents[name] = callback; }, AlinaPortfolioReady: catalogue, AlinaHeroReady: hero,
    AlinaDeferredImages: { loadWithin(node) { if (node.attrs['data-defer-src']) { node.attrs.src = node.attrs['data-defer-src']; delete node.attrs['data-defer-src']; } } } };
  class Image { set src(value) { this.url = value; requested.push(value); } decode() { return decode(this.url); } }
  vm.runInNewContext(source, { window, document, Image, URL, location: new URL('https://site.test/#' + section),
    sessionStorage: { getItem() { return savedReturn && JSON.stringify(savedReturn); } }, performance: { getEntriesByType: () => [{ type: navigation }] },
    CustomEvent: class { constructor(type) { this.type = type; } }, requestAnimationFrame(callback) { frames.push(callback); },
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, delay }); return id; }, clearTimeout(id) { timers.delete(id); } });
  return { window, root, classes, timers, requested, media, phone,
    start() { return events.DOMContentLoaded?.(); }, hide() { windowEvents.pagehide?.(); },
    fire(delay) { for (const [id, timer] of timers) if (timer.delay === delay) { timers.delete(id); timer.callback(); } },
    async flush() { for (let i = 0; i < 10; i++) { await tick(); frames.splice(0).forEach(callback => callback()); } await tick(); },
    get busy() { return busy; }, get scrolls() { return scrolls; } };
}
test('loader covers clean and legacy service paths', async () => {
  for (const section of ['home', 'about', 'portfolio', 'contact', 'formation-card', 'maquillage-permanent-card']) for (const page of ['formation', 'maquillage-permanent', 'formation.html', 'maquillage-permanent.html']) {
    const f = fixture({ section, referrer: 'https://site.test/' + page });
    f.start(); await f.flush();
    assert.equal(f.root.dataset.sectionLoader, 'ready');
    assert.equal(f.classes.size, 0);
  }
  for (const options of [{ section: 'faq' }, { referrer: '' }, { referrer: 'https://external.test/formation' }, { navigation: 'reload' }, { navigation: 'back_forward' }]) {
    const f = fixture(options); assert.equal(f.classes.size, 0); assert.equal(f.window.AlinaSectionLoader, undefined);
  }
});
test('service return keeps the previous scroll position behind the loader', async () => {
  const f = fixture({ section: 'formation-card', savedReturn: { url: 'https://site.test/', scrollTop: 1720 } });
  f.start(); await f.flush();
  assert.equal(f.root.dataset.sectionLoader, 'ready');
  assert.equal(f.phone.scrollTop, 1720);
  assert.equal(f.scrolls, 0);
});
test('return from portfolio reaches the selected homepage section', async () => {
  for (const section of ['home', 'about', 'portfolio', 'contact']) for (const page of ['portfolio', 'portfolio.html']) {
    const f = fixture({ section, referrer: 'https://site.test/' + page });
    f.start(); await f.flush();
    assert.equal(f.root.dataset.sectionLoader, 'ready');
  }
});
test('already decoded content completes without showing the spinner or retaining busy state', async () => {
  const f = fixture(); f.start(); await f.flush();
  assert.equal(await f.window.AlinaSectionLoader.ready, 'ready');
  assert.equal(f.timers.size, 0); assert.equal(f.busy, false);
  assert.equal(f.requested.length, 1);
  assert.equal(f.media.attrs.src, 'images/photo.webp');
});
test('a pending image keeps the page covered until decoding finishes', async () => {
  let finish; const pending = new Promise(resolve => { finish = resolve; });
  const f = fixture({ decode: () => pending }); f.start(); await f.flush(); f.fire(120);
  assert.equal(f.classes.has('section-pending'), true); assert.equal(f.classes.has('section-loading'), true);
  finish(); await f.flush();
  assert.equal(f.root.dataset.sectionLoader, 'ready'); assert.equal(f.classes.size, 0);
});
test('Portfolio and Contact wait for catalogue changes before loading their final content', async () => {
  for (const section of ['portfolio', 'contact']) {
    let finish; const catalogue = new Promise(resolve => { finish = resolve; });
    const f = fixture({ section, catalogue }); f.start(); await f.flush();
    assert.equal(f.requested.length, 0); assert.equal(f.classes.has('section-pending'), true);
    f.media.attrs['data-defer-src'] = 'images/final-catalogue.webp'; finish(); await f.flush();
    assert.equal(f.root.dataset.sectionLoader, 'ready'); assert.equal(f.requested[0], 'https://site.test/images/final-catalogue.webp');
  }
});
test('About is not blocked by an unrelated pending gallery request', async () => {
  const f = fixture({ catalogue: new Promise(() => {}) }); f.start(); await f.flush();
  assert.equal(f.root.dataset.sectionLoader, 'ready');
});
test('a broken image releases the page instead of trapping visitors', async () => {
  const f = fixture({ decode: () => Promise.reject(new Error('broken image')) }); f.start(); await f.flush();
  assert.equal(f.root.dataset.sectionLoader, 'ready'); assert.equal(f.classes.size, 0);
});
test('deadline releases the page and a late response cannot reopen the overlay', async () => {
  let finish; const f = fixture({ decode: () => new Promise(resolve => { finish = resolve; }) });
  f.start(); await f.flush(); f.fire(120); f.fire(7000);
  assert.equal(f.root.dataset.sectionLoader, 'timeout'); assert.equal(f.classes.size, 0); assert.equal(f.busy, false);
  finish(); await f.flush(); assert.equal(f.root.dataset.sectionLoader, 'timeout');
});
test('leaving during loading clears the overlay for a later history restore', async () => {
  const f = fixture({ catalogue: new Promise(() => {}), section: 'contact' }); f.start(); await f.flush(); f.hide();
  assert.equal(f.root.dataset.sectionLoader, 'cancelled'); assert.equal(f.classes.size, 0); assert.equal(f.timers.size, 0);
});
test('a timeout before DOM parsing completes cannot leave a stale busy indicator', async () => {
  const f = fixture(); f.fire(7000); f.start(); await f.flush();
  assert.equal(f.busy, false); assert.equal(f.root.dataset.sectionLoader, 'timeout');
});
test('Legal information enables the loader for every homepage section', async () => {
  for (const section of ['home', 'about', 'portfolio', 'avis', 'tatouage-process', 'faq', 'other-services', 'contact']) for (const page of ['mentions-legales', 'mentions-legales.html']) {
    const f = fixture({ section, referrer: 'https://site.test/' + page });
    f.start(); await f.flush();
    assert.equal(f.root.dataset.sectionLoader, 'ready', section);
    assert.equal(f.classes.size, 0);
  }
  for (const options of [{ section: 'unknown' }, { section: 'home', navigation: 'reload' }, { section: 'home', referrer: 'https://external.test/mentions-legales.html' }]) {
    const f = fixture({ referrer: 'https://site.test/mentions-legales.html', ...options });
    assert.equal(f.window.AlinaSectionLoader, undefined);
  }
});
test('Home from Legal information waits for its first photo, not the unrelated gallery', async () => {
  let finish;
  const hero = new Promise(resolve => { finish = resolve; });
  const f = fixture({ section: 'home', referrer: 'https://site.test/mentions-legales.html', hero, catalogue: new Promise(() => {}) });
  f.start(); await f.flush(); f.fire(120);
  assert.equal(f.classes.has('section-loading'), true);
  assert.equal(f.requested.length, 0);
  finish(); await f.flush();
  assert.equal(f.root.dataset.sectionLoader, 'ready');
});
