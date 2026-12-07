const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(transport, captchaApi) {
  const nodes = new Map();
  let now = Date.now(), timerId = 0; const timers = new Map();
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: false, disabled: false, value: '', dataset: {}, attributes: {}, handlers: {},
      addEventListener(event, callback) { this.handlers[event] = callback; },
      setAttribute(key, value) { this.attributes[key] = value; },
      removeAttribute(key) { delete this.attributes[key]; },
      focus() { this.focused = true; },
      fire(event, value = {}) { return this.handlers[event]?.({ preventDefault() {}, ...value }); },
    });
    return nodes.get(id);
  }
  const form = element('login-form');
  form.elements = [element('email'), element('password'), element('login-submit')];
  form.elements.email = element('email'); form.elements.password = element('password');
  form.reportValidity = () => true;
  form.reset = () => { element('email').value = ''; element('password').value = ''; };
  const recovery = element('forgot-form');
  recovery.elements = { email: element('recovery-email') }; recovery.reportValidity = () => true;
  const requests = [];
  const document = { documentElement: { dataset: { theme: 'light' } }, getElementById: element, addEventListener() {} };
  const window = element('window');
  const fetch = async (url, options) => {
    requests.push({ url, ...options });
    const body = await (transport ? transport(url, options) : Promise.resolve(
      url.endsWith('/login') ? { user: { name: 'Alina' }, csrfToken: 'rotated-token' } :
      { user: null, csrfToken: 'guest-token' }
    ));
    return { ok: !body.status, status: body.status || 200, json: async () => body };
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/admin.js'), 'utf8'), {
    document, window, fetch, AbortSignal, AlinaTurnstile: captchaApi,
    Date: class extends Date { static now() { return now; } },
    setTimeout(fn) { const id=++timerId; timers.set(id,fn); return id; }, clearTimeout(id) { timers.delete(id); },
  });
  return { element, form, requests, window, advance(ms) { now += ms; const pending=[...timers.values()]; timers.clear(); pending.forEach(fn=>fn()); } };
}

test('admin login sends the session CSRF token and locks controls against double submit', async () => {
  let finish;
  const f = fixture(url => url.endsWith('/session') ? { user: null, csrfToken: 'guest-token' } :
    new Promise(resolve => { finish = resolve; }));
  await flush();
  f.element('email').value = 'admin@example.com'; f.element('password').value = 'private-password';
  const pending = f.form.fire('submit'); await f.form.fire('submit');
  assert.equal(f.requests.filter(item => item.url.endsWith('/login')).length, 1);
  assert(f.form.elements.every(field => field.disabled));
  const sent = f.requests.at(-1);
  assert.equal(sent.headers['X-Admin-CSRF'], 'guest-token');
  assert.equal(sent.credentials, 'same-origin'); assert.equal(sent.cache, 'no-store');
  assert.equal(JSON.parse(sent.body).password, 'private-password');
  finish({ user: { name: 'Alina' }, csrfToken: 'rotated-token' }); await pending;
  assert.equal(f.element('password').value, '');
  assert.equal(f.element('dashboard').hidden, false);
  assert.equal(f.element('dashboard-title').focused, true);
  assert(f.form.elements.every(field => !field.disabled));
});

test('failed login clears the password, retains the email and restores controls', async () => {
  const f = fixture(url => url.endsWith('/session') ? { user: null, csrfToken: 'guest-token' } :
    { status: 401, message: 'E-mail ou mot de passe incorrect.' });
  await flush();
  f.element('email').value = 'admin@example.com'; f.element('password').value = 'wrong';
  await f.form.fire('submit');
  assert.equal(f.element('password').value, '');
  assert.equal(f.element('email').value, 'admin@example.com');
  assert.equal(f.element('status').dataset.error, 'true');
  assert.equal(f.element('login-submit').disabled, false);
});

test('unavailable bootstrap prevents login and offers retry', async () => {
  const f = fixture(() => { throw new Error('Offline'); }); await flush();
  assert.equal(f.element('login-submit').disabled, true);
  assert.equal(f.element('retry').hidden, false);
  await f.form.fire('submit'); assert.equal(f.requests.length, 1);
});

test('logout uses the new CSRF token and clears the private view', async () => {
  const f = fixture(); await flush(); await f.form.fire('submit');
  await f.element('logout').fire('click');
  assert.equal(f.requests.find(item => item.url.endsWith('/logout')).headers['X-Admin-CSRF'], 'rotated-token');
  assert.equal(f.element('dashboard').hidden, true);
  assert.equal(f.element('email').focused, true);
  assert.equal(f.element('login-submit').disabled, false);
  assert.equal(f.element('forgot-submit').disabled, false);
  // Password-manager autofill may set values without dispatching input/change events.
  f.element('email').value = 'admin@example.com'; f.element('password').value = 'filled-by-manager';
  await f.form.fire('submit');
  assert.equal(f.requests.filter(item => item.url.endsWith('/login')).length, 2);
  assert.equal(f.requests.at(-1).headers['X-Admin-CSRF'], 'guest-token');
  assert.equal(f.element('dashboard').hidden, false);
});


test('admin CAPTCHA gates submission, uses login action and resets after a failed attempt', async () => {
  let notify, ready = false, config, refreshed = 0;
  const f = fixture(url => url.endsWith('/session') ? { user: null, csrfToken: 'guest-token', turnstile: { required: true, siteKey: 'key' } } : { status: 401, message: 'Incorrect' }, {
    create(container, callback) { notify = callback; return {
      open(value) { config = value; }, ready: () => ready, token: () => 'verified-token',
      refresh() { refreshed++; ready = false; notify({ ready: false, message: 'Vérification…' }); }, close() {},
    }; },
  });
  await flush(); assert.equal(config.action, 'admin_login'); assert(f.element('login-submit').disabled);
  await f.form.fire('submit'); assert.equal(f.requests.length, 1);
  ready = true; notify({ ready: true }); assert(!f.element('login-submit').disabled);
  await f.form.fire('submit'); assert.equal(JSON.parse(f.requests.at(-1).body).turnstileToken, 'verified-token');
  assert.equal(refreshed, 1); assert(f.element('login-submit').disabled);
  assert.equal(f.element('status').textContent, 'Incorrect');
});

test('forgot password switches action and keeps generic success visible after CAPTCHA refresh', async () => {
  let notify, action;
  const f = fixture(url => url.endsWith('/session') ? { user: null, csrfToken: 'guest-token', turnstile: { required: true, siteKey: 'key' } } : { message: 'Si cette adresse correspond à un compte…' }, {
    create(container, callback) { notify = callback; return {
      open(config) { action = config.action; }, ready: () => true, token: () => 'forgot-token', close() {},
      refresh() { notify({ ready: false, message: 'Vérification…' }); },
    }; },
  });
  await flush(); f.element('email').value = 'admin@example.com';
  await f.element('forgot-toggle').fire('click');
  assert.equal(action, 'admin_forgot'); assert(f.form.hidden); assert(!f.element('forgot-form').hidden);
  await f.element('forgot-form').fire('submit');
  assert(f.requests.at(-1).url.endsWith('/forgot-password'));
  assert.equal(JSON.parse(f.requests.at(-1).body).email, 'admin@example.com');
  assert.equal(f.element('status').textContent, 'Si cette adresse correspond à un compte…');
});


test('password visibility toggles without modifying the password', async () => {
  const f=fixture(); await flush();
  f.element('password').type='password'; f.element('password').value='secret-value';
  f.element('password-toggle').fire('click');
  assert.equal(f.element('password').type,'text');
  assert.equal(f.element('password').value,'secret-value');
  assert.equal(f.element('password-toggle').attributes['aria-label'],'Masquer le mot de passe');
  f.element('password-toggle').fire('click');
  assert.equal(f.element('password').type,'password');
  assert.equal(f.element('password-toggle').attributes['aria-pressed'],'false');
});
test('successful recovery has a sixty-second resend pause and bypassing disabled button sends no request', async () => {
  const f=fixture(url=>url.endsWith('/session')?{user:null,csrfToken:'token'}:{message:'Si cette adresse correspond à un compte administrateur, un lien de réinitialisation vous sera envoyé.'});
  await flush(); f.element('email').value='admin@example.com'; f.element('forgot-toggle').fire('click');
  await f.element('forgot-form').fire('submit');
  assert.equal(f.element('forgot-submit').disabled,true);
  assert.equal(f.element('recovery-wait').hidden,false);
  assert.equal(f.element('status').dataset.success,'true');
  const count=f.requests.length; await f.element('forgot-form').fire('submit'); assert.equal(f.requests.length,count);
  f.advance(59000); assert.equal(f.element('forgot-submit').disabled,true);
  assert.equal(f.element('recovery-seconds').textContent,'1');
  f.advance(1000); assert.equal(f.element('forgot-submit').disabled,false);
  assert.equal(f.element('recovery-wait').hidden,true);
  await f.element('forgot-form').fire('submit'); assert.equal(f.requests.length,count+1);
});
test('failed recovery does not claim an email was sent or start a success countdown', async () => {
  const f=fixture(url=>url.endsWith('/session')?{user:null,csrfToken:'token'}:{status:503,message:'La récupération est temporairement indisponible.'});
  await flush(); f.element('forgot-toggle').fire('click'); await f.element('forgot-form').fire('submit');
  assert.equal(f.element('status').dataset.error,'true');
  assert.equal(f.element('status').dataset.success,'false');
  assert.equal(f.element('forgot-submit').disabled,false);
});


test('logout keeps login disabled if the new guest session cannot be obtained', async () => {
  let sessions = 0;
  const f = fixture(url => url.endsWith('/session')
    ? (++sessions === 1 ? { user: null, csrfToken: 'guest-token' } : { status: 503 })
    : url.endsWith('/login') ? { user: { name: 'Alina' }, csrfToken: 'rotated-token' } : {});
  await flush(); await f.form.fire('submit'); await f.element('logout').fire('click');
  assert.equal(f.element('login-submit').disabled, true);
  assert.equal(f.element('forgot-submit').disabled, true);
  assert.equal(f.element('retry').hidden, false);
  const count = f.requests.length; await f.form.fire('submit'); assert.equal(f.requests.length, count);
});

test('login is persistent by default and the session-only checkbox opts out', async () => {
  const normal = fixture(); await flush();
  await normal.form.fire('submit');
  assert.equal(JSON.parse(normal.requests.find(r => r.url.endsWith('/login')).body).sessionOnly, false);
  const temporary = fixture(); await flush();
  temporary.element('session-only').checked = true;
  await temporary.form.fire('submit');
  assert.equal(JSON.parse(temporary.requests.find(r => r.url.endsWith('/login')).body).sessionOnly, true);
});
