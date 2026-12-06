const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture({ desktop = false } = {}) {
  let document;
  class Element {
    constructor() {
      this.events = {}; this.attributes = {}; this.children = []; this.inert = false;
      const classes = new Set();
      this.classList = {
        add: value => classes.add(value), remove: value => classes.delete(value),
        contains: value => classes.has(value),
        toggle(value, on) { if (on) classes.add(value); else classes.delete(value); },
      };
      this.style = { setProperty() {} };
    }
    append(...children) { for (const child of children) { this.children.push(child); child.parentElement = this; } }
    addEventListener(name, callback) { (this.events[name] ||= []).push(callback); }
    dispatchEvent(event) {
      event.target ||= this; event.preventDefault ||= () => { event.prevented = true; };
      for (const callback of this.events[event.type] || []) callback(event);
      return event;
    }
    click() { return this.dispatchEvent({ type: 'click' }); }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    contains(target) { return target === this || this.children.some(child => child.contains(target)); }
    closest() { for (let node = this; node; node = node.parentElement) if (node.inert || node.hidden) return node; return null; }
    getClientRects() { return this.closest() ? [] : [{}]; }
    focus() { if (this.closest()) return; document.activeElement = this; document.dispatchEvent({type: 'focusin', target: this}); }
    scrollIntoView(options) { this.scrolled = options; }
  }
  document = new Element(); document.body = new Element(); document.documentElement = new Element();
  const shell = new Element(), header = new Element(), phone = new Element(), content = new Element();
  const drawer = new Element(), burger = new Element(), close = new Element(), veil = new Element();
  const brand = new Element(), link = new Element(), reserve = new Element(), desktopLink = new Element(), privacy = new Element();
  const alreadyInert = new Element(); alreadyInert.inert = true;
  document.body.append(shell, privacy, alreadyInert); shell.append(header, phone);
  header.append(burger, desktopLink, brand); phone.append(content, veil, drawer); drawer.append(close, link, reserve);
  drawer.querySelectorAll = () => [close, link, reserve]; phone.querySelector = () => drawer;
  link.attributes.href = '#about'; link.hash = '#about';
  brand.attributes.href = '#home'; brand.hash = '#home';
  document.activeElement = burger;
  const ids = {phone, burger, close, veil, home: content, about: content};
  document.getElementById = id => ids[id];
  document.querySelector = () => desktopLink;
  document.querySelectorAll = selector => selector === '.drawer-reserve' ? [reserve] : [link, desktopLink, brand];
  const media = new Element(); media.matches = desktop;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/home-menu.js'), 'utf8'), {
    document, matchMedia: () => media,
    CustomEvent: class { constructor(type) { this.type = type; } },
  });
  const key = (key, shiftKey = false) => document.dispatchEvent({type: 'keydown', key, shiftKey});
  return {document, phone, drawer, burger, close, veil, header, content, brand, link, reserve, desktopLink, privacy, alreadyInert, media, key};
}

test('closed menu is inert and hidden without stealing initial focus', () => {
  const f = fixture();
  assert.equal(f.drawer.inert, true); assert.equal(f.drawer.attributes['aria-hidden'], 'true');
  assert.equal(f.document.activeElement, f.burger); assert.equal(f.header.inert, false);
});
test('opening focuses the menu and locks the background, including the separate header', () => {
  const f = fixture(); f.burger.click();
  assert.equal(f.document.activeElement, f.close); assert.equal(f.drawer.inert, false);
  assert.equal(f.burger.attributes['aria-expanded'], 'true');
  for (const node of [f.header, f.content, f.privacy]) assert.equal(node.inert, true);
  assert.equal(f.veil.inert, false);
  f.document.dispatchEvent({type: 'focusin', target: f.content});
  assert.equal(f.document.activeElement, f.close);
});
test('Tab wraps both ways and Escape restores focus and original background states', () => {
  const f = fixture(); f.burger.click();
  assert.equal(f.key('Tab', true).prevented, true); assert.equal(f.document.activeElement, f.reserve);
  assert.equal(f.key('Tab').prevented, true); assert.equal(f.document.activeElement, f.close);
  f.key('Escape');
  assert.equal(f.document.activeElement, f.burger); assert.equal(f.drawer.inert, true);
  for (const node of [f.header, f.content, f.privacy]) assert.equal(node.inert, false);
  assert.equal(f.alreadyInert.inert, true);
  assert.equal(f.document.body.classList.contains('menu-locked'), false);
});
test('close button and backdrop both restore focus after repeated opening', () => {
  const f = fixture();
  for (const control of [f.close, f.veil]) {
    f.burger.click(); control.click();
    assert.equal(f.document.activeElement, f.burger); assert.equal(f.drawer.inert, true);
    assert.equal(f.header.inert, false);
  }
});
test('desktop transition closes the menu and focuses visible desktop navigation', () => {
  const f = fixture(); f.burger.click(); f.media.matches = true;
  f.media.dispatchEvent({type: 'change', matches: true});
  assert.equal(f.document.activeElement, f.desktopLink); assert.equal(f.drawer.inert, true);
  f.burger.click(); assert.equal(f.phone.classList.contains('menu-open'), false);
});
test('anchor navigation still closes the menu and scrolls to the requested section', () => {
  const f = fixture(); f.burger.click(); f.link.click();
  assert.equal(f.drawer.inert, true); assert.equal(f.content.inert, false);
  assert.equal(f.content.scrolled.block, 'start');
  f.desktopLink.focus(); f.desktopLink.click();
  assert.equal(f.document.activeElement, f.desktopLink);
  f.content.scrolled = null; f.brand.click();
  assert.equal(f.content.scrolled.block, 'start');
});
