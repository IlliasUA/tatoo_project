const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function fixture({ supported = true } = {}) {
  const image = (attributes = {}) => ({
    attributes: { ...attributes }, isConnected: true, events: {},
    classList: { values: new Set(), add(name) { this.values.add(name); } },
    style: { setProperty(name, value) { this[name] = value; } },
    getAttribute(name) { return this.attributes[name] || null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    matches() { return Boolean(this.attributes['data-defer-src'] || this.attributes['data-defer-href'] || this.attributes['data-defer-background']); },
    closest() { return null; },
    querySelectorAll() { return []; },
    addEventListener(name, callback) { this.events[name] = callback; },
  });
  const about = {}, portfolio = {}, hero = image();
  hero.complete = false; hero.naturalWidth = 0;
  const near = image({ 'data-defer-src': 'about.webp', 'data-defer-section': '#about' });
  near.closest = (selector) => selector === '.about-photo' ? about : null;
  const far = image({ 'data-defer-src': 'work.webp', 'data-defer-section': '#portfolio' });
  const menu = image({ 'data-defer-src': 'portrait.webp', 'data-defer-on': 'menu' });
  const svg = image({ 'data-defer-href': 'art.webp', 'data-defer-section': '#portfolio' });
  const background = image({ 'data-defer-background': 'images/background.webp', 'data-defer-property': '--art', 'data-defer-section': '#portfolio' });
  const frames = [], events = {}, observed = new Set(); let intersection;
  const window = { addEventListener(name, callback) { events[name] = callback; } };
  const document = {
    baseURI: 'https://example.test/',
    querySelector(selector) { return selector === '#about' ? about : selector === '#portfolio' ? portfolio : hero; },
    querySelectorAll(selector) {
      if (selector === '.about-photo img[data-defer-src], .drawer-portrait[data-defer-src]') {
        return [near, menu].filter(item => item.getAttribute('data-defer-src'));
      }
      return [near, far, menu, svg, background];
    },
  };
  const context = { window, document, URL, requestAnimationFrame(callback) { frames.push(callback); } };
  if (supported) context.IntersectionObserver = class {
    constructor(callback, options) { intersection = callback; assert.equal(options.rootMargin, '250px 0px'); }
    observe(target) { observed.add(target); }
    unobserve(target) { observed.delete(target); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/deferred-images.js'), 'utf8'), context);
  return { near, far, menu, svg, background, hero, about, portfolio, image, observed, api: window.AlinaDeferredImages,
    intersect(target, isIntersecting = true) { intersection([{ target, isIntersecting }]); },
    start() { hero.events.load(); while (frames.length) frames.shift()(); },
    windowLoaded() { events.load(); while (frames.length) frames.shift()(); },
  };
}

test('hero paints before the about photo and menu portrait warm up; distant sections stay deferred', () => {
  const f = fixture(); f.intersect(f.about);
  assert.equal(f.near.getAttribute('src'), null);
  f.start();
  assert.equal(f.near.getAttribute('src'), 'about.webp');
  assert.equal(f.far.getAttribute('src'), null);
  assert.equal(f.menu.getAttribute('src'), 'portrait.webp');
  assert.equal(f.near.fetchPriority, 'high');
  assert.equal(f.near.decoding, 'async');
  assert.equal(f.menu.decoding, 'async');
  assert.equal(f.observed.has(f.about), false);
  f.intersect(f.portfolio);
  assert.equal(f.far.getAttribute('src'), 'work.webp');
  assert.equal(f.svg.getAttribute('href'), 'art.webp');
  assert.equal(f.background.style['--art'], 'url("https://example.test/images/background.webp")');
  assert.equal(f.background.getAttribute('data-defer-background'), null);
});

test('opening a menu loads its portrait immediately; the about photo warms after hero paint', () => {
  const f = fixture(); f.intersect(f.about); f.intersect(f.about, false);
  f.api.loadWithin({ querySelectorAll: () => [f.menu] });
  assert.equal(f.menu.getAttribute('src'), 'portrait.webp');
  f.start(); assert.equal(f.near.getAttribute('src'), 'about.webp');
  f.intersect(f.about); assert.equal(f.near.getAttribute('src'), 'about.webp');
});

test('new gallery clones load in an already activated section, removed images do not load', () => {
  const f = fixture(); f.far.isConnected = false;
  f.intersect(f.portfolio); f.start();
  assert.equal(f.far.getAttribute('src'), null);
  const clone = f.image({ 'data-defer-src': 'clone.webp' });
  f.api.watchWithin(clone, f.portfolio);
  assert.equal(clone.getAttribute('src'), 'clone.webp');
});

test('without IntersectionObserver, window load releases content and warms the menu portrait', () => {
  const f = fixture({ supported: false });
  assert.equal(f.near.getAttribute('src'), null);
  f.windowLoaded();
  assert.equal(f.near.getAttribute('src'), 'about.webp');
  assert.equal(f.far.getAttribute('src'), 'work.webp');
  assert.equal(f.menu.getAttribute('src'), 'portrait.webp');
});

test('opt-in SVG artwork stays transparent until its load event, including cached resources', () => {
  const f = fixture();
  const art = f.image({ 'data-defer-href': 'bust.webp', 'data-defer-reveal': 'fade' });
  f.api.loadWithin(art);
  assert.equal(art.getAttribute('href'), 'bust.webp');
  assert.equal(art.classList.values.has('is-revealed'), false);
  assert.equal(typeof art.events.load, 'function');
  art.events.load();
  f.start();
  assert.equal(art.classList.values.has('is-revealed'), true);
});
test('opt-in image artwork reveals only after loading', () => {
  const f = fixture();
  const art = f.image({ 'data-defer-src': 'composition3-roses.webp', 'data-defer-reveal': 'fade' });
  f.api.loadWithin(art);
  assert.equal(art.getAttribute('src'), 'composition3-roses.webp');
  assert.equal(art.classList.values.has('is-revealed'), false);
  art.events.load(); f.start();
  assert.equal(art.classList.values.has('is-revealed'), true);
});
test('ordinary SVG artwork keeps its existing behaviour and removed artwork is not revealed', () => {
  const f = fixture();
  const regular = f.image({ 'data-defer-href': 'other.webp' });
  f.api.loadWithin(regular);
  assert.equal(regular.events.load, undefined);
  const removed = f.image({ 'data-defer-href': 'bust.webp', 'data-defer-reveal': 'fade' });
  f.api.loadWithin(removed); removed.isConnected = false; removed.events.load(); f.start();
  assert.equal(removed.classList.values.has('is-revealed'), false);
});
