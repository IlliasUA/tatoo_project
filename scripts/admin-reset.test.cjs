const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(token, failure = false) {
  const nodes = new Map(), calls = [], storage = new Map(); let removed, config;
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, { hidden: false, disabled: false, value: '', handlers: {},
      addEventListener(event, callback) { this.handlers[event] = callback; } });
    return nodes.get(id);
  };
  const form = element('reset-form');
  const toggles = ['new-password', 'confirm-password'].map(id => ({
    handlers: {}, attributes: { 'aria-controls': id, 'aria-pressed': 'false', 'aria-label': 'Afficher le mot de passe' },
    icon: { href: '#eye-off', setAttribute(name, value) { this[name] = value; } },
    addEventListener(event, callback) { this.handlers[event] = callback; },
    getAttribute(name) { return this.attributes[name]; },
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelector() { return this.icon; },
  }));
  form.querySelectorAll = () => toggles;
  element('new-password').type = element('confirm-password').type = 'password';
  form.elements = [element('new-password'), element('confirm-password'), element('reset-submit')];
  form.elements.password = form.elements[0]; form.elements.passwordConfirmation = form.elements[1];
  form.reportValidity = () => true; form.reset = () => { form.elements.password.value = ''; form.elements.passwordConfirmation.value = ''; };
  const document = { documentElement: { dataset: {} }, getElementById: element };
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../public/js/admin-reset.js'), 'utf8'), {
    document, location: { hash: '#token=' + token, pathname: '/admin/reset-password.html' },
    history: { replaceState(a, b, value) { removed = value; } },
    URLSearchParams, AbortSignal, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    AlinaTurnstile: { create(container, notify) { return {
      open(value) { config = value; notify({ ready: true }); }, ready: () => true,
      token: () => 'reset-captcha', close() {}, refresh() { notify({ ready: true, message: '' }); },
    }; } },
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      return { ok: !failure || url.endsWith('/session'), status: 400,
        json: async () => url.endsWith('/session') ? { csrfToken: 'csrf', turnstile: { required: true, siteKey: 'key' } } : { message: failure ? 'Ce lien a expiré.' : 'Mot de passe modifié.' } };
    },
  });
  return { element, form, toggles, calls, document, storage, removed: () => removed, config: () => config,
    submit: () => form.handlers.submit({ preventDefault() {} }) };
}
test('each reset password can be shown and hidden independently', () => {
  const f = fixture('a'.repeat(64));
  f.toggles[0].handlers.click();
  assert.equal(f.element('new-password').type, 'text');
  assert.equal(f.element('confirm-password').type, 'password');
  assert.equal(f.toggles[0].attributes['aria-pressed'], 'true');
  assert.equal(f.toggles[0].icon.href, '#eye');
  f.toggles[0].handlers.click();
  assert.equal(f.element('new-password').type, 'password');
  assert.equal(f.toggles[0].icon.href, '#eye-off');
});
test('invalid reset links never enable submission or load a session', async () => {
  const f = fixture('bad'); await flush(); assert(f.form.hidden); assert.equal(f.calls.length, 0);
  assert.equal(f.removed(), '/admin/reset-password.html');
});
test('reset keeps token out of URL and storage, checks confirmation and clears secrets on success', async () => {
  const token = 'a'.repeat(64), f = fixture(token); await flush();
  assert.equal(f.document.documentElement.dataset.theme, 'light'); assert.equal(f.config().action, 'admin_reset');
  assert.equal(f.removed(), '/admin/reset-password.html');
  assert(!JSON.stringify([...f.storage]).includes(token));
  f.form.elements.password.value = 'new-password-long-enough'; f.form.elements.passwordConfirmation.value = 'mismatch';
  await f.submit(); assert.equal(f.calls.length, 1);
  f.form.elements.passwordConfirmation.value = f.form.elements.password.value;
  await f.submit(); const sent = f.calls[1];
  assert.equal(sent.headers['X-Admin-CSRF'], 'csrf'); assert.equal(JSON.parse(sent.body).token, token);
  assert.equal(JSON.parse(sent.body).turnstileToken, 'reset-captcha'); assert(f.form.hidden);
  assert.equal(f.form.elements.password.value, ''); assert.equal(f.element('reset-status').textContent, 'Mot de passe modifié.');
  await f.submit(); assert.equal(f.calls.length, 2);
});
test('CAPTCHA refresh preserves an expired-link error message', async () => {
  const f = fixture('a'.repeat(64), true); await flush();
  f.form.elements.password.value = f.form.elements.passwordConfirmation.value = 'new-password-long-enough';
  await f.submit(); assert.equal(f.element('reset-status').textContent, 'Ce lien a expiré.'); assert(!f.form.hidden);
});
