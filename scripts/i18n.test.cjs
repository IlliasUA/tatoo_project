const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');

// A small DOM fixture: no browser is launched by these tests.
function fixture({ stored = null, search = '', blockedStorage = false } = {}) {
  class Element {
    nodeType = 1;
    childNodes = [];
    attributes = {};
    dataset = {};
    constructor(tag, ...children) { this.tag = tag; children.forEach(child => this.append(child)); }
    append(child) { this.childNodes.push(child); child.parentElement = this; }
    matches(selectors) {
      return selectors.split(',').some(raw => {
        const selector = raw.trim();
        if (selector === 'meta[name="description"]') return this.tag === 'meta' && this.attributes.name === 'description';
        if (selector.startsWith('.')) return (this.attributes.class || '').split(' ').includes(selector.slice(1));
        if (selector.startsWith('#')) return this.attributes.id === selector.slice(1);
        if (selector.startsWith('[')) return this.hasAttribute(selector.slice(1, -1));
        return this.tag === selector;
      });
    }
    closest(selectors) { return this.matches(selectors) ? this : this.parentElement?.closest(selectors); }
    hasAttribute(key) { return Object.hasOwn(this.attributes, key); }
    getAttribute(key) { return this.attributes[key] ?? null; }
    setAttribute(key, value) { this.attributes[key] = value; }
  }
  const text = value => ({ nodeType: 3, nodeValue: value });
  const heading = text('  Votre idée\n');
  const anchor = text('suis tatoueuse à Montpellier.');
  const inline = new Element('span', anchor);
  const input = new Element('input'); input.value = 'Текст пользователя';
  const paragraph = new Element('p', text('Je m’appelle Alina. Originaire d’Ukraine, je '), inline, input);
  const image = new Element('img'); image.setAttribute('alt', 'Tatouage réalisé par Alina — réalisation 2');
  const review = new Element('figure', text('Votre idée')); review.setAttribute('class', 'review-card');
  const reviewImage = new Element('img'); reviewImage.setAttribute('alt', 'Mathis — original review'); review.append(reviewImage);
  const brandText = text('TATTOO ARTIST');
  const brand = new Element('span', brandText); brand.setAttribute('data-no-i18n', '');
  const title = text('Alina Tattoo Artist');
  const meta = new Element('meta'); meta.setAttribute('name', 'description');
  meta.setAttribute('content', 'Découvrez toutes les réalisations de tatouage d’Alina à Montpellier.');
  const body = new Element('body', brand, new Element('h1', heading), paragraph, image, review);
  const html = new Element('html', new Element('head', new Element('title', title), meta), body);
  const all = () => {
    const list = []; const visit = node => { if (node.nodeType === 1) { list.push(node); node.childNodes.forEach(visit); } };
    visit(html); return list;
  };
  const events = {};
  const document = {
    documentElement: html,
    addEventListener(type, callback) { (events[type] ||= []).push(callback); },
    dispatchEvent(event) { for (const callback of events[event.type] || []) callback(event); },
    getElementById(id) { return all().find(node => node.attributes.id === id); },
    querySelector(selector) { return all().find(node => node.matches(selector)); },
    querySelectorAll(selector) { return all().filter(node => node.matches(selector)); }
  };
  const storage = new Map(stored ? [['alina-language', stored]] : []);
  const storageAPI = {
    getItem(key) { if (blockedStorage) throw Error('denied'); return storage.get(key) || null; },
    setItem(key, value) { if (blockedStorage) throw Error('denied'); storage.set(key, value); }
  };
  let mutation;
  const window = { addEventListener() {}, dispatchEvent() {} };
  const history = { replaceState(state, _, url) { this.url = String(url); } };
  const context = { window, document, history, location: { href: `http://localhost/${search}`, search },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 }, URL, URLSearchParams,
    localStorage: storageAPI, sessionStorage: storageAPI,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    requestAnimationFrame(callback) { callback(); },
    MutationObserver: class { constructor(callback) { mutation = callback; } observe() {} disconnect() {} }
  };
  vm.createContext(context);
  for (const file of ['public/js/locales/ru.js', 'public/js/locales/en.js', 'public/js/i18n.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
  document.dispatchEvent({ type: 'DOMContentLoaded' });
  return { api: window.AlinaI18n, html, heading, paragraph, inline, anchor, input, image, body,
    review, reviewImage, brandText, title, meta, storage, history, text, Element, document,
    mutate: changes => mutation(changes) };
}

test('FR → RUS → FR preserves inline anchors, inputs, whitespace, titles and descriptions', () => {
  const f = fixture();
  f.api.setLanguage('RUS');
  assert.equal(f.html.lang, 'ru');
  assert.equal(f.heading.nodeValue, '  Ваша идея\n');
  assert.equal(f.anchor.nodeValue, 'работаю тату-мастером в Монпелье.');
  assert.equal(f.paragraph.childNodes[1], f.inline);
  assert.equal(f.input.value, 'Текст пользователя');
  assert.equal(f.title.nodeValue, 'Алина — тату-мастер');
  assert.equal(f.meta.getAttribute('content'), 'Все работы тату-мастера Алины в Монпелье.');
  f.api.setLanguage('FR');
  assert.equal(f.heading.nodeValue, '  Votre idée\n');
  assert.equal(f.anchor.nodeValue, 'suis tatoueuse à Montpellier.');
  assert.equal(f.image.getAttribute('alt'), 'Tatouage réalisé par Alina — réalisation 2');
  assert.equal(f.title.nodeValue, 'Alina Tattoo Artist');
});

test('language persists on another page, and explicit URL language takes precedence', () => {
  const first = fixture(); first.api.setLanguage('RUS');
  const next = fixture({ stored: first.storage.get('alina-language') });
  assert.equal(next.html.lang, 'ru');
  const linked = fixture({ stored: 'FR', search: '?lang=ru' });
  assert.equal(linked.html.lang, 'ru');
  linked.api.setLanguage('FR');
  assert.match(linked.history.url, /lang=fr/);
});

test('blocked storage and invalid language selections remain usable', () => {
  const f = fixture({ blockedStorage: true });
  f.api.setLanguage('RUS'); assert.equal(f.heading.nodeValue.trim(), 'Ваша идея');
  f.api.setLanguage('invalid'); assert.equal(f.html.lang, 'fr');
});

test('new gallery images, copied viewer captions and asynchronous form messages follow the language', () => {
  const f = fixture({ stored: 'RUS' });
  const image = new f.Element('img'); image.setAttribute('alt', 'Tatouage réalisé par Alina — réalisation 15');
  f.body.append(image);
  const status = f.text('Envoi de votre demande…'); f.body.append(status);
  f.mutate([{ type: 'childList', addedNodes: [image, status] }]);
  assert.equal(image.getAttribute('alt'), 'Татуировка Алины — работа 15');
  assert.equal(status.nodeValue, 'Отправляем вашу заявку…');
  const copy = new f.Element('img'); copy.setAttribute('alt', image.getAttribute('alt')); f.body.append(copy);
  f.api.setLanguage('FR');
  assert.equal(copy.getAttribute('alt'), 'Tatouage réalisé par Alina — réalisation 15');
  assert.equal(status.nodeValue, 'Envoi de votre demande…');
});

test('reviews and brand labels remain in their original language in every edition', () => {
  const f = fixture({ stored: 'RUS' });
  for (const language of ['ENG', 'RUS', 'FR']) {
    f.api.setLanguage(language);
    assert.equal(f.review.childNodes[0].nodeValue, 'Votre idée');
    assert.equal(f.reviewImage.getAttribute('alt'), 'Mathis — original review');
    assert.equal(f.brandText.nodeValue, 'TATTOO ARTIST');
  }
});

test('dynamic accessible labels and attachment units are translated', () => {
  const { api } = fixture({ stored: 'RUS' });
  assert.equal(api.translate('Retirer sketch.png'), 'Удалить sketch.png');
  assert.equal(api.translate('sketch.png (1.5 Mo)'), 'sketch.png (1,5 МБ)');
  assert.match(api.translate('RÉALISME — touchez ou faites glisser la carte pour revenir à la description'), /^РЕАЛИЗМ —.*вернуться к описанию$/);
  assert.equal(api.translate('Avis 2 sur 3 — Mathis'), 'Отзыв 2 из 3 — Mathis');
});

test('all five pages load both dictionaries before the engine and include language styles', () => {
  for (const name of ['index', 'formation', 'maquillage-permanent', 'portfolio', 'mentions-legales']) {
    const html = fs.readFileSync(path.join(root, `public/${name}.html`), 'utf8');
    assert(html.indexOf('js/locales/ru.js') < html.indexOf('js/i18n.js'), name);
    assert(html.indexOf('js/locales/en.js') > 0 && html.indexOf('js/locales/en.js') < html.indexOf('js/i18n.js'), name);
    assert.match(html, /src="js\/locales\/ru\.js\?v=\d+" defer/);
    assert.match(html, /src="js\/i18n\.js\?v=\d+" defer/);
    assert.match(html, /href="css\/i18n\.css\?v=\d+"/);
    assert.match(html, /data-lang="RUS"/);
  }
});

test('FR → ENG → RUS → ENG → FR preserves the source and the nested biography anchor', () => {
  const f = fixture();
  for (const language of ['ENG', 'RUS', 'ENG']) {
    f.api.setLanguage(language);
    assert.equal(f.heading.nodeValue.trim(), language === 'ENG' ? 'Your idea' : 'Ваша идея');
    assert.equal(f.paragraph.childNodes[1], f.inline);
    assert.equal(f.input.value, 'Текст пользователя');
  }
  assert.equal(f.html.lang, 'en');
  assert.equal(f.anchor.nodeValue, 'am a tattoo artist based in Montpellier.');
  assert.equal(f.title.nodeValue, 'Alina Tattoo Artist');
  assert.equal(f.meta.getAttribute('content'), 'Explore all of Alina’s tattoo work in Montpellier.');
  assert.equal(f.image.getAttribute('alt'), 'Tattoo by Alina — work 2');
  f.api.setLanguage('FR');
  assert.equal(f.heading.nodeValue, '  Votre idée\n');
  assert.equal(f.anchor.nodeValue, 'suis tatoueuse à Montpellier.');
  assert.equal(f.image.getAttribute('alt'), 'Tatouage réalisé par Alina — réalisation 2');
});

test('English selection persists, including a direct ?lang=en link with storage blocked', () => {
  const f = fixture(); f.api.setLanguage('ENG');
  assert.equal(fixture({ stored: f.storage.get('alina-language') }).heading.nodeValue.trim(), 'Your idea');
  const direct = fixture({ stored: 'RUS', search: '?lang=en', blockedStorage: true });
  assert.equal(direct.html.lang, 'en');
  assert.equal(direct.heading.nodeValue.trim(), 'Your idea');
});

test('English dynamic form messages and copied gallery captions switch directly to Russian and French', () => {
  const f = fixture({ stored: 'ENG' });
  const status = f.text('Vérification de la disponibilité…'); f.body.append(status);
  f.mutate([{ type: 'childList', addedNodes: [status] }]);
  assert.equal(status.nodeValue, 'Checking availability…');
  const image = new f.Element('img'); image.setAttribute('alt', 'Tattoo by Alina — work 15'); f.body.append(image);
  f.api.setLanguage('RUS');
  assert.equal(image.getAttribute('alt'), 'Татуировка Алины — работа 15');
  assert.equal(status.nodeValue, 'Проверяем доступность формы…');
  f.api.setLanguage('FR');
  assert.equal(image.getAttribute('alt'), 'Tatouage réalisé par Alina — réalisation 15');
  assert.equal(status.nodeValue, 'Vérification de la disponibilité…');
});

test('English includes all source phrases covered by Russian', () => {
  const context = { window: {} }; vm.createContext(context);
  for (const file of ['ru.js', 'en.js']) vm.runInContext(fs.readFileSync(path.join(root, 'public/js/locales', file), 'utf8'), context);
  assert.deepEqual(Object.keys(context.window.AlinaEnglish).sort(), Object.keys(context.window.AlinaRussian).sort());
  assert(Object.values(context.window.AlinaEnglish).every(value => typeof value === 'string' && value.trim()));
});

test('English dynamic labels and units use English without losing original filenames', () => {
  const { api } = fixture({ stored: 'ENG' });
  assert.equal(api.translate('Retirer sketch.png'), 'Remove sketch.png');
  assert.equal(api.translate('sketch.png (1.5 Mo)'), 'sketch.png (1.5 MB)');
  assert.equal(api.translate('Avis 2 sur 3 — Mathis'), 'Review 2 of 3 — Mathis');
  assert.match(api.translate('PROJETS UNIQUES — touchez ou faites glisser la carte pour revenir à la description'), /^UNIQUE DESIGNS —.*return to the description$/);
});
