const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/js/analytics-consent.js'), 'utf8');
const key = 'alina-analytics-consent-v1';
const now = 1800000000000;
const lifetime = 180 * 24 * 60 * 60 * 1000;
const record = (analytics, timestamp = now - 1000) => JSON.stringify({ version: 1, analytics, timestamp });

function fixture({ enabled = true, hostname = 'alina-storonina.fr', protocol = 'https:', stored = null, cookieRecord = null, blockedStorage = false, blockedCookies = false, projectId = 'project12345', projects = null } = {}) {
  const storage = new Map(stored ? [[key, stored]] : []);
  const jar = new Map(cookieRecord ? [['alina_analytics_consent', encodeURIComponent(cookieRecord)]] : []);
  const scripts = [], cookieWrites = [], windowEvents = {}, documentEvents = {};
  let reloads = 0;
  class Element {
    events = {}; dataset = {}; open = false;
    addEventListener(name, fn) { this.events[name] = fn; }
    click() { this.events.click?.(); }
    show() { this.open = true; this.nonmodal = true; }
    close() { this.open = false; this.events.close?.(); }
    focus() { document.activeElement = this; }
    remove() { this.removed = true; }
  }
  const dialog = new Element(), opener = new Element(), close = new Element(), state = new Element(), policy = new Element();
  const accept = new Element(), refuse = new Element();
  accept.dataset.analyticsChoice = 'granted'; refuse.dataset.analyticsChoice = 'denied';
  dialog.querySelector = query => query === '[data-privacy-close]' ? close : state;
  dialog.querySelectorAll = query => query === '[data-analytics-choice]' ? [refuse, accept] : [policy];
  const document = {
    activeElement: opener, visibilityState: 'visible',
    getElementById: () => dialog, querySelector: () => opener,
    addEventListener: (name, fn) => { documentEvents[name] = fn; },
    createElement: () => new Element(), head: { append: script => scripts.push(script) },
  };
  Object.defineProperty(document, 'cookie', {
    get() { if (blockedCookies) throw new Error('blocked'); return [...jar].map(([name, value]) => `${name}=${value}`).join('; '); },
    set(value) {
      if (blockedCookies) throw new Error('blocked');
      cookieWrites.push(value);
      const first = value.split(';')[0], separator = first.indexOf('=');
      const name = first.slice(0, separator), content = first.slice(separator + 1);
      if (/Max-Age=0(?:;|$)/.test(value)) jar.delete(name); else jar.set(name, content);
    },
  });
  const window = {
    AlinaAnalyticsConfig: { enabled, projects: projects || { [hostname]: projectId } },
    addEventListener: (name, fn) => { windowEvents[name] = fn; },
  };
  const context = {
    window, document,
    location: { hostname, protocol, reload: () => { reloads++; } },
    Date: class extends Date { static now() { return now; } },
    localStorage: {
      getItem: name => { if (blockedStorage) throw new Error('blocked'); return storage.get(name) || null; },
      setItem: (name, value) => { if (blockedStorage) throw new Error('blocked'); storage.set(name, value); },
    },
  };
  vm.runInNewContext(source, context);
  return { window, document, dialog, opener, close, accept, refuse, state, policy, storage, jar, scripts, cookieWrites,
    get reloads() { return reloads; },
    storageEvent() { windowEvents.storage({ key }); },
    visible() { documentEvents.visibilitychange(); },
  };
}

test('no Clarity script or global is created before consent', () => {
  const f = fixture();
  assert.equal(f.dialog.open, true); assert.equal(f.scripts.length, 0);
  assert.equal(f.window.clarity, undefined);
});
test('explicit acceptance queues analytics-only ConsentV2 before loading exactly one SDK', () => {
  const f = fixture(); f.accept.click();
  assert.equal(f.dialog.open, false); assert.equal(f.scripts.length, 1);
  assert.equal(f.scripts[0].src, 'https://www.clarity.ms/tag/project12345');
  const consent = f.window.clarity.q[0];
  assert.equal(consent[0], 'consentv2');
  assert.equal(consent[1].ad_Storage, 'denied'); assert.equal(consent[1].analytics_Storage, 'granted');
  f.opener.click(); f.accept.click(); assert.equal(f.scripts.length, 1);
  assert.equal(JSON.parse(f.storage.get(key)).analytics, 'granted');
  assert(f.cookieWrites.some(value => value.includes('Max-Age=15552000') && value.includes('; Secure')));
});
test('refusal and dismissing the initial dialog never load Clarity', () => {
  for (const action of ['refuse', 'close', 'escape']) {
    const f = fixture();
    if (action === 'escape') f.dialog.events.cancel({ preventDefault() {} }); else f[action].click();
    assert.equal(f.scripts.length, 0); assert.equal(f.dialog.open, false);
    assert.equal(JSON.parse(f.storage.get(key)).analytics, 'denied');
  }
});
test('remembered refusal is respected; the controls can reopen preferences', () => {
  const f = fixture({ stored: record('denied') });
  assert.equal(f.dialog.open, false); assert.equal(f.scripts.length, 0);
  f.opener.click(); assert.equal(f.dialog.open, true); f.accept.click();
  assert.equal(f.scripts.length, 1);
});
test('remembered agreement works only for an explicitly enabled HTTPS host with a valid project ID', () => {
  const allowed = fixture({ stored: record('granted') }); assert.equal(allowed.scripts.length, 1);
  for (const settings of [
    { enabled: false }, { projectId: '' }, { projectId: '../invalid?id=x' },
    { hostname: 'preview.example.com', projects: { 'alina-storonina.fr': 'project12345' } },
    { protocol: 'http:' }, { hostname: 'localhost' }, { hostname: '127.0.0.1' }, { hostname: '[::1]' },
  ]) {
    const f = fixture({ stored: record('granted'), ...settings });
    assert.equal(f.scripts.length, 0); assert.equal(f.dialog.open, false);
    f.opener.click(); f.accept.click(); assert.equal(f.scripts.length, 0);
  }
});
test('expired, malformed, future and unsupported-version records never grant consent', () => {
  for (const stored of [record('granted', now - lifetime), '{bad', 'null', record('granted', now + 1), '{"version":2,"analytics":"granted"}']) {
    const f = fixture({ stored }); assert.equal(f.scripts.length, 0); assert.equal(f.dialog.open, true);
  }
});
test('withdrawal denies consent, clears first-party Clarity cookies and reloads with the loader blocked', () => {
  const f = fixture({ stored: record('granted') });
  f.jar.set('_clck', 'old-id'); f.jar.set('_clsk', 'old-session');
  f.opener.click(); f.refuse.click();
  assert.equal(f.reloads, 1); assert.equal(f.scripts[0].removed, true);
  assert.equal(f.jar.has('_clck'), false); assert.equal(f.jar.has('_clsk'), false);
  const consent = f.window.clarity.q.at(-1);
  assert.equal(consent[1].analytics_Storage, 'denied'); assert.equal(consent[1].ad_Storage, 'denied');
  const next = fixture({ stored: f.storage.get(key) }); assert.equal(next.scripts.length, 0);
});
test('closing existing preferences preserves agreement; selecting policy is not agreement', () => {
  const f = fixture({ stored: record('granted') }); f.opener.click(); f.close.click();
  assert.equal(f.reloads, 0); assert.equal(JSON.parse(f.storage.get(key)).analytics, 'granted');
  const fresh = fixture(); fresh.policy.click(); assert.equal(fresh.scripts.length, 0);
});
test('blocked storage never becomes implicit consent; a newer fallback refusal overrides stale agreement', () => {
  const blocked = fixture({ blockedStorage: true, blockedCookies: true });
  assert.equal(blocked.scripts.length, 0); blocked.refuse.click(); assert.equal(blocked.scripts.length, 0);
  const fallback = fixture({ blockedStorage: true, cookieRecord: record('granted') });
  assert.equal(fallback.scripts.length, 1);
  const refused = fixture({ stored: record('granted', now - 2000), cookieRecord: record('denied', now - 1000) });
  assert.equal(refused.scripts.length, 0);
});
test('withdrawal in another tab stops the loaded document and no new SDK loads on visibility changes', () => {
  const f = fixture({ stored: record('granted') });
  f.storage.set(key, record('denied', now)); f.storageEvent();
  assert.equal(f.reloads, 1); f.visible(); assert.equal(f.scripts.length, 1);
});
test('SDK load errors do not break preferences or silently change the choice', () => {
  const f = fixture(); f.accept.click(); f.scripts[0].onerror();
  assert.equal(JSON.parse(f.storage.get(key)).analytics, 'granted');
  f.opener.click(); f.accept.click(); assert.equal(f.scripts.length, 2);
});
test('all pages have consent controls and explicit form and attachment masking, without an eager Clarity tag', () => {
  for (const page of ['index', 'portfolio', 'formation', 'maquillage-permanent', 'mentions-legales']) {
    const html = fs.readFileSync(path.join(__dirname, `../public/${page}.html`), 'utf8');
    assert.match(html, /data-privacy-open/); assert.match(html, /id="privacy-dialog"/);
    assert.match(html, /<dialog[^>]*data-clarity-mask="True"[^>]*id="contact-dialog"/);
    assert.match(html, /data-contact-files data-clarity-mask="True"/);
    assert(!/<script[^>]+src="https:\/\/[^\"]*clarity\.ms/.test(html));
    for (const field of html.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)) assert.match(field[0], /data-clarity-mask="True"/);
  }
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/analytics-config.js'), 'utf8'), context);
  assert.equal(context.window.AlinaAnalyticsConfig.enabled, false);
  assert(Object.values(context.window.AlinaAnalyticsConfig.projects).every(id => id === ''));
});

test('all consent dialog text is translated in Russian and English', () => {
  const context = { window: {} };
  for (const lang of ['ru', 'en']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, `../public/js/locales/${lang}.js`), 'utf8'), context);
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const block = html.match(/<dialog class="privacy-dialog"[\s\S]*?<\/dialog>/)[0];
  for (const item of block.matchAll(/>([^<>]+)</g)) {
    const text = item[1].replace(/\s+/g, ' ').trim();
    if (!text || text === '×') continue;
    assert(context.window.AlinaRussian[text], `Missing RU translation: ${text}`);
    assert(context.window.AlinaEnglish[text], `Missing EN translation: ${text}`);
  }
});

test('first visit opens a nonmodal banner even when analytics is disabled locally', () => {
  const f = fixture({ enabled: false, hostname: '127.0.0.1', protocol: 'http:' });
  assert.equal(f.dialog.open, true);
  assert.equal(f.dialog.nonmodal, true);
  assert.equal(f.document.activeElement, f.opener);
  assert.equal(f.scripts.length, 0);
  f.dialog.events.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(f.dialog.open, false);
  assert.equal(JSON.parse(f.storage.get(key)).analytics, 'denied');
  const returning = fixture({ enabled: false, stored: record('denied') });
  assert.equal(returning.dialog.open, false);
});
