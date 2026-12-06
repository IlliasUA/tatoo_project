const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture({ all = false, wide = true } = {}) {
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
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/portfolio.js'), 'utf8'), {
    document, matchMedia: () => media, window: { addEventListener() {} },
    fetch: () => catalogue, requestAnimationFrame: callback => callback(), queueMicrotask,
    location: {href: 'http://example.test/', origin: 'http://example.test'}, URL, console,
    performance: {now: () => 1000},
    AlinaI18n: {translate: text => translations[text] || text},
  });
  return {document, panel, viewport, grid, viewer, media, translations,
    toggle: viewport.querySelector('[data-strip-toggle]'),
    card: () => grid.querySelector('.gallery-card'),
    async loadCatalogue(items = [1, 2].map(id => ({id, src: `images/new-${id}.webp`, pinned: true}))) {
      resolveCatalogue({ok: true, json: async () => items});
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('focus pauses cards and leaving resumes without a pause button', async () => {
  const f = fixture(); assert.equal(f.toggle, null); await f.loadCatalogue();
  f.card().focus(); assert.equal(f.grid.style.animationPlayState, 'paused');
  f.document.body.focus(); await Promise.resolve();
  assert.equal(f.grid.style.animationPlayState, 'running');
});
test('image viewing pauses the strip and returning focus keeps it paused', async () => {
  const f = fixture(); await f.loadCatalogue(); f.card().click();
  assert.equal(f.viewer.open, true); assert.equal(f.grid.style.animationPlayState, 'paused');
  f.viewer.close(); assert.equal(f.grid.style.animationPlayState, 'paused');
  f.document.body.focus(); await Promise.resolve();
  assert.equal(f.grid.style.animationPlayState, 'running');
});
test('dragging pauses the strip and releasing resumes it', () => {
  const f = fixture();
  f.viewport.fire('pointerdown', {pointerId: 1, clientX: 100, clientY: 100, pointerType: 'mouse', button: 0});
  assert.equal(f.grid.style.animationPlayState, 'paused');
  f.viewport.fire('pointerup', {pointerId: 1});
  assert.equal(f.grid.style.animationPlayState, 'running');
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
