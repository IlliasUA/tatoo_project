const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture({ all = false, wide = true, observe = false } = {}) {
  let document;
  class Element {
    constructor(tag = 'div', className = '') {
      this.tagName = tag.toUpperCase(); this.className = className; this.children = [];
      this.dataset = {}; this.attributes = {}; this.events = {};
      this.style = { setProperty() {} }; this.scrollWidth = 1000;
      this.classList = {
        contains: name => this.className.split(' ').includes(name),
        add: name => { if (!this.classList.contains(name)) this.className += ` ${name}`; },
        remove: name => { this.className = this.className.split(' ').filter(item => item !== name).join(' '); },
        toggle: (name, value) => value ? this.classList.add(name) : this.classList.remove(name),
      };
    }
    append(...nodes) { for (const node of nodes) { node.parentElement?.removeChild(node); this.children.push(node); node.parentElement = this; } }
    removeChild(node) { this.children = this.children.filter(child => child !== node); node.parentElement = null; }
    replaceChildren(...nodes) { for (const child of [...this.children]) this.removeChild(child); this.append(...nodes); }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    matches(selector) {
      if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
      if (selector.startsWith('[')) {
        const name = selector.slice(1, -1);
        if (name.startsWith('data-')) return Object.hasOwn(this.dataset, name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
        return Object.hasOwn(this.attributes, name);
      }
      return this.tagName.toLowerCase() === selector;
    }
    closest(selector) { for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null; }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    setAttribute(name, value) {
      this.attributes[name] = value;
      if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
    }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(type, handler) { (this.events[type] ||= []).push(handler); }
    fire(type, event = {}) {
      event.target ||= this; event.preventDefault ||= () => {};
      for (let node = this; node; node = node.parentElement) for (const handler of node.events[type] || []) handler(event);
    }
    focus() { document.activeElement?.fire('focusout', { relatedTarget: this }); document.activeElement = this; this.fire('focusin'); }
    click() { this.focus(); this.fire('click'); }
    decode() { return new Promise(resolve => { this.finishDecode = resolve; }); }
    getBoundingClientRect() { return {width: 240, height: 400, left: 0, top: 0}; }
    get isConnected() { return document.contains(this); }
    cloneNode(deep) {
      const copy = new Element(this.tagName, this.className);
      copy.dataset = {...this.dataset}; copy.attributes = {...this.attributes};
      for (const name of ['src', 'alt', 'width', 'height']) copy[name] = this[name];
      if (deep) copy.append(...this.children.map(child => child.cloneNode(true)));
      return copy;
    }
  }
  document = new Element(); document.body = new Element('body'); document.documentElement = new Element('html');
  document.append(document.documentElement); document.documentElement.append(document.body);
  document.activeElement = document.body;
  const phone = new Element(), panel = new Element(), viewport = new Element('div', 'portfolio-strip-viewport'), grid = new Element('div', 'gallery-grid');
  if (all) panel.dataset.portfolioMode = 'all';
  panel.append(viewport); viewport.append(grid); phone.append(panel); document.body.append(phone);
  for (let index = 0; index < 2; index++) {
    const card = new Element('button', 'gallery-card'), image = new Element('img');
    image.src = `images/test-${index}.webp`; image.alt = `Work ${index}`; image.width = 600; image.height = 800;
    card.append(image); grid.append(card);
  }
  const viewer = new Element('dialog'), frame = new Element('div', 'portfolio-viewer-frame');
  const stage = new Element('div', 'portfolio-viewer-stage'), image = new Element('img', 'portfolio-viewer-image');
  const close = new Element('button', 'portfolio-close');
  viewer.append(frame); frame.append(stage, close); stage.append(image); document.body.append(viewer);
  for (const attr of ['data-zoom-in', 'data-zoom-out', 'data-zoom-reset', 'data-image-prev', 'data-image-next']) {
    const button = new Element('button'); button.setAttribute(attr, ''); frame.append(button);
  }
  frame.append(new Element('output', 'portfolio-zoom-value'));
  viewer.showModal = () => { viewer.open = true; };
  viewer.close = () => { viewer.open = false; viewer.fire('close'); };
  document.getElementById = id => ({portfolio: panel, phone, 'portfolio-viewer': viewer})[id];
  document.createElement = tag => new Element(tag);
  const media = new Element(); media.matches = wide;
  let resolveCatalogue;
  const catalogue = new Promise(resolve => { resolveCatalogue = resolve; });
  const translations = {};
  const observed = new Set(); let intersection;
  class TestObserver {
    constructor(callback) { intersection = callback; }
    observe(target) { observed.add(target); }
    unobserve(target) { observed.delete(target); }
    disconnect() { observed.clear(); }
  }
  const window = { addEventListener() {} };
  if (observe) window.IntersectionObserver = TestObserver;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/portfolio.js'), 'utf8'), {
    document, matchMedia: query => query.startsWith('(prefers-reduced-motion') ? {matches: false} : media,
    window, ...(observe ? {IntersectionObserver: TestObserver} : {}),
    fetch: () => catalogue, requestAnimationFrame: callback => callback(), queueMicrotask,
    location: {href: 'http://example.test/', origin: 'http://example.test'}, URL, console,
    performance: {now: () => 1000},
    AlinaI18n: {translate: text => translations[text] || text},
  });
  return {document, panel, viewport, grid, viewer, media, translations,
    observed, intersect(card) { intersection([{target: card, isIntersecting: true}]); },
    toggle: viewport.querySelector('[data-strip-toggle]'),
    card: () => grid.querySelector('.gallery-card'),
    async loadCatalogue(items = [1, 2].map(id => ({id, src: `images/new-${id}.webp`, pinned: true}))) {
      resolveCatalogue({ok: true, json: async () => items});
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('homepage uses a static numbered selection without carousel controls', async () => {
  const f = fixture(); await f.loadCatalogue([
    {id: 1, src: 'images/one.webp', pinned: true, homePosition: 2},
    {id: 2, src: 'images/two.webp', pinned: true, homePosition: 1},
  ]);
  assert.equal(f.viewport.querySelector('.portfolio-strip-controls'), null);
  assert.equal(f.grid.querySelectorAll('.gallery-card').length, 2);
  assert.equal(f.grid.children[0].dataset.galleryId, '2');
  assert.equal(f.grid.style.animationPlayState, undefined);
});
test('full gallery reveals the final photo only after its image is decoded', async () => {
  const f = fixture({all: true, observe: true});
  f.intersect(f.card());
  assert.equal(f.card().classList.contains('is-revealed'), false);
  await f.loadCatalogue();
  const card = f.card(), photo = card.querySelector('img');
  assert.equal(f.observed.has(card), true);
  f.intersect(card);
  assert.equal(card.classList.contains('is-revealed'), false);
  assert.equal(photo.loading, 'eager');
  photo.finishDecode();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(card.classList.contains('is-revealed'), true);
});
test('photo viewer still opens from the new grid and closes cleanly', async () => {
  const f = fixture(); await f.loadCatalogue(); f.card().click();
  assert.equal(f.viewer.open, true);
  f.viewer.close(); assert.equal(f.viewer.open, false);
});
test('static all-works catalogue has no scrolling controls', () => {
  const f = fixture({all: true});
  assert.equal(f.viewport.querySelector('.portfolio-strip-controls'), null);
});
test('homepage membership is respected on wide and narrow layouts while portfolio retains all photos', async () => {
  const items = [{id: 1, src: 'images/one.webp', pinned: true}, {id: 2, src: 'api/gallery/images/11111111-1111-1111-1111-111111111111.webp', pinned: false}];
  for (const wide of [true, false]) {
    const home = fixture({wide}); await home.loadCatalogue(items);
    assert.equal(home.grid.querySelectorAll('.gallery-card').length, 1);
  }
  const all = fixture({all: true}); await all.loadCatalogue(items);
  assert.equal(all.grid.querySelectorAll('.gallery-card').length, 2);
});
