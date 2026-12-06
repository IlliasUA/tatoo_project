const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/js/analytics-consent.js'), 'utf8');
const key = 'alina-analytics-consent-v3';
const now = 1800000000000;
const lifetime = 180 * 24 * 60 * 60 * 1000;
const record = (analytics, timestamp = now - 1000) => JSON.stringify({ version: 3, analytics, timestamp });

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
  const choices = [];
  const window = {
    AlinaAnalytics: { setConsent: value => choices.push(value) },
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
    choices, get reloads() { return reloads; },
    storageEvent() { windowEvents.storage({ key }); },
    visible() { documentEvents.visibilitychange(); },
  };
}


test('no collection before consent; acceptance starts first-party tracking without a third-party SDK', () => {
  const f = fixture(); assert(f.dialog.open); assert.deepEqual(f.choices, []);
  f.accept.click(); assert.deepEqual(f.choices, [true]); assert.equal(f.scripts.length, 0); assert.equal(f.window.clarity, undefined);
  assert.equal(JSON.parse(f.storage.get(key)).version, 3);
});
test('refusal, close and Escape stop tracking and remember refusal', () => {
  for (const action of ['refuse', 'close', 'escape']) {
    const f = fixture(); if (action === 'escape') f.dialog.events.cancel({ preventDefault() {} }); else f[action].click();
    assert.equal(f.choices.at(-1), false); assert(!f.dialog.open); assert.equal(JSON.parse(f.storage.get(key)).analytics, 'denied');
  }
});
test('withdrawal and cross-tab refusal stop collection immediately without reloading', () => {
  const f = fixture({ stored: record('granted') }); assert.equal(f.choices.at(-1), true);
  f.opener.click(); f.refuse.click(); assert.equal(f.choices.at(-1), false); assert.equal(f.reloads, 0);
  f.jar.set('alina_analytics_consent', encodeURIComponent(record('granted', now))); f.storage.set(key, record('granted', now)); f.storageEvent(); assert.equal(f.choices.at(-1), true);
  f.storage.set(key, record('denied', now)); f.storageEvent(); assert.equal(f.choices.at(-1), false);
});
test('old consent versions, expired, malformed and future choices require a fresh decision', () => {
  for (const stored of [record('granted', now - lifetime), '{bad', 'null', record('granted', now+1), JSON.stringify({version:2,analytics:'granted',timestamp:now})]) {
    const f = fixture({ stored }); assert(f.dialog.open); assert(!f.choices.includes(true));
  }
});
test('newer cookie wins; refusal wins timestamp ties', () => {
  const f = fixture({ stored: record('granted', now-2), cookieRecord: record('denied', now-1) }); assert.equal(f.choices.at(-1), false);
  const tie = fixture({ stored: record('granted'), cookieRecord: record('denied') }); assert.equal(tie.choices.at(-1), false);
});
test('preferences work when storage or cookies are blocked', () => {
  for (const options of [{ blockedStorage:true }, { blockedCookies:true }, {blockedStorage:true,blockedCookies:true}]) {
    const f=fixture(options); f.accept.click(); assert.equal(f.choices.at(-1),true); assert(!f.dialog.open);
  }
});
test('all public pages load first-party tracking and consent in order; no external analytics tag', () => {
  for (const page of ['index','portfolio','formation','maquillage-permanent','mentions-legales']) {
    const html = fs.readFileSync(path.join(__dirname, `../public/${page}.html`),'utf8');
    assert(html.indexOf('site-analytics.js') < html.indexOf('analytics-consent.js'));
    assert.match(html,/data-privacy-open/); assert(!/<script[^>]+src="https:\/\/[^\"]*clarity\.ms/.test(html));
  }
  for (const page of ['index','reset-password']) assert(!fs.readFileSync(path.join(__dirname,`../public/admin/${page}.html`),'utf8').includes('site-analytics.js'));
});
test('new consent text is translated in Russian and English', () => {
  const context={window:{}}; for(const lang of ['ru','en']) vm.runInNewContext(fs.readFileSync(path.join(__dirname,`../public/js/locales/${lang}.js`),'utf8'),context);
  const block=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8').match(/<dialog class="privacy-dialog"[\s\S]*?<\/dialog>/)[0];
  for(const item of block.matchAll(/>([^<>]+)</g)) { const text=item[1].replace(/\s+/g,' ').trim(); if(!text || text==='×')continue; assert(context.window.AlinaRussian[text],text); assert(context.window.AlinaEnglish[text],text); }
});
