const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function fixture() {
  const scripts = [], states = [], rendered = [], removed = [], refreshed = [];
  const container = { hidden: true };
  const api = {
    render(element, options) { rendered.push({ element, options }); return String(rendered.length); },
    remove(id) { removed.push(id); }, reset(id) { refreshed.push(id); },
  };
  const context = {
    document: {
      documentElement: { lang: 'fr' },
      createElement: () => ({ remove() {} }),
      head: { append: script => scripts.push(script) },
    },
    setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/contact-turnstile.js'), 'utf8'), context);
  const control = context.AlinaTurnstile.create(container, state => states.push(state));
  const config = { required: true, siteKey: 'public-key-test' };
  async function open() {
    const pending = control.open(config);
    if (!context.turnstile) { context.turnstile = api; scripts.at(-1).onload(); }
    await pending;
    return rendered.at(-1).options;
  }
  return { context, scripts, states, rendered, removed, refreshed, container, api, control, config, open };
}

test('disabled Turnstile loads no external script or widget', async () => {
  const f = fixture(); await f.control.open({ required: false });
  assert.equal(f.scripts.length, 0); assert.equal(f.container.hidden, true);
  assert.equal(f.control.ready(), true);
});
test('required verification loads the official API and remains blocked until its callback', async () => {
  const f = fixture(); const options = await f.open();
  assert.equal(f.scripts[0].src, 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
  assert.equal(options.action, 'contact'); assert.equal(options['response-field'], false);
  assert.equal(f.control.ready(), false);
  options.callback('signed-token');
  assert.equal(f.control.token(), 'signed-token'); assert.equal(f.control.ready(), true);
});
test('expiry and retry clear a token; closing removes the widget and ignores late callbacks', async () => {
  const f = fixture(); const options = await f.open(); options.callback('old-token');
  options['expired-callback']();
  assert.equal(f.control.token(), ''); assert.equal(f.control.ready(), false);
  assert.equal(f.refreshed.length, 1);
  options.callback('fresh-token'); f.control.refresh();
  assert.equal(f.control.token(), ''); assert.equal(f.refreshed.length, 2);
  f.control.close(); options.callback('late-token');
  assert.equal(f.control.token(), ''); assert.equal(f.container.hidden, true);
  assert.equal(f.removed.length, 1);
});
test('load failures keep required verification blocked, with a retry on reopening', async () => {
  const f = fixture(); const pending = f.control.open(f.config);
  f.scripts[0].onerror(); await pending;
  assert.equal(f.control.ready(), false); assert.equal(f.states.at(-1).error, true);
  await f.open(); assert.equal(f.scripts.length, 2);
});
test('closing while the script loads prevents late widget rendering', async () => {
  const f = fixture(); const pending = f.control.open(f.config);
  f.control.close(); f.context.turnstile = f.api; f.scripts[0].onload(); await pending;
  assert.equal(f.rendered.length, 0); assert.equal(f.container.hidden, true);
});
test('widget errors clear prior success and reopening uses the selected site language', async () => {
  const f = fixture(); const options = await f.open(); options.callback('signed-token');
  options['error-callback']();
  assert.equal(f.control.ready(), false); assert.equal(f.control.token(), '');
  f.context.document.documentElement.lang = 'ru';
  const localized = await f.open(); assert.equal(localized.language, 'ru');
  assert.equal(f.scripts.length, 1);
});
