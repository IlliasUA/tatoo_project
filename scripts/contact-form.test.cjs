const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

function fixture({ turnstile = false } = {}) {
  class Element {
    constructor() {
      this.events = {}; this.dataset = {}; this.attributes = {}; this.children = [];
      this.classes = new Set();
      this.classList = { toggle: (key, on) => on ? this.classes.add(key) : this.classes.delete(key) };
    }
    addEventListener(name, handler) { (this.events[name] ||= []).push(handler); }
    async fire(name, event = {}) {
      event.preventDefault ||= () => {}; event.target ||= this;
      await Promise.all((this.events[name] || []).map(handler => handler(event)));
    }
    setAttribute(key, value) { this.attributes[key] = value; }
    removeAttribute(key) { delete this.attributes[key]; }
    focus() { document.activeElement = this; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
  }
  const trigger = new Element(), headerTrigger = new Element(), dialog = new Element(), form = new Element();
  const successDialog = new Element(), successClose = new Element();
  const submit = new Element(), close = new Element(), status = new Element(), phone = new Element();
  const fileInput = new Element(), fileList = new Element();
  fileInput.files = [];
  const document = new Element(); document.documentElement = new Element(); document.body = new Element();
  document.createElement = () => new Element();
  document.querySelector = () => trigger; document.getElementById = id => id === 'phone' ? phone : id === 'contact-success-dialog' ? successDialog : dialog;
  document.querySelectorAll = () => [headerTrigger, trigger];
  dialog.querySelector = key => ({ form, '[role="status"]': status, '[data-contact-close]': close })[key];
  for (const modal of [dialog, successDialog]) {
    modal.showModal = () => { modal.open = true; };
    modal.close = () => { if (!modal.open) return; modal.open = false; return modal.fire('close'); };
  }
  dialog.getBoundingClientRect = () => ({ left: 100, top: 50, right: 660, bottom: 750 });
  successDialog.querySelector = () => successClose;
  form.querySelector = query => ({ '[type="submit"]': submit, '[type="file"]': fileInput, '[data-contact-files]': fileList })[query];
  const validValues = { name: 'Test', email: 'client@example.com', phone: '+33612345678', topic: 'tattoo', message: 'Une idée de tatouage floral', website: '' };
  form.values = { ...validValues };
  const fields = ['name', 'email', 'topic', 'message'].map(name => {
    const field = new Element(); field.name = name;
    field.minLength = name === 'name' ? 2 : name === 'message' ? 10 : -1;
    Object.defineProperty(field, 'value', { get: () => form.values[name], set: value => { form.values[name] = value; } });
    field.setCustomValidity = message => { field.error = message; };
    field.checkValidity = () => !field.error && Boolean(field.value) && (name !== 'email' || /^[^@ ]+@[^@ ]+\.[^@ ]+$/.test(field.value));
    return field;
  });
  form.querySelectorAll = () => fields;
  form.reportValidity = () => fields.every(field => field.checkValidity());
  form.reset = () => { form.resets = (form.resets || 0) + 1; form.values = Object.fromEntries(Object.keys(validValues).map(key => [key, ''])); };
  const fill = () => { form.values = { ...validValues }; };

  let enabled = true, transport = async () => ({ ok: true, json: async () => ({}) });
  const requests = [];
  const fetch = async (url, options) => {
    if (url.endsWith('/config')) return { ok: true, json: async () => ({ enabled, turnstile: { required: turnstile, siteKey: turnstile ? 'public-key' : null } }) };
    requests.push({ headers: options.headers, ...Object.fromEntries(options.body), images: options.body.getAll('images') }); return transport();
  };
  class FormData extends Map {
    constructor(element) { super(Object.entries(element.values)); }
    append(key, value) { const list = this.getAll(key); this.set(key, [...list, value]); }
    getAll(key) { const value = this.get(key); return value === undefined ? [] : Array.isArray(value) ? value : [value]; }
  }
  let securityReady = false, notifySecurity;
  const security = {
    ready: () => securityReady, token: () => securityReady ? 'signed-token' : '',
    open: async () => { securityReady = false; notifySecurity({ message: 'Vérification de sécurité…' }); },
    close: () => { securityReady = false; },
    refresh: () => { securityReady = false; notifySecurity({ message: 'Vérification de sécurité…' }); },
  };
  const AlinaTurnstile = turnstile ? { create: (_container, notify) => { notifySecurity = notify; return security; } } : undefined;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/contact-form.js'), 'utf8'), {
    document, crypto: { randomUUID }, fetch, AbortSignal, FormData, AlinaTurnstile,
  });
  return { trigger, headerTrigger, dialog, form, submit, close, status, phone, document, requests, fileInput, fileList, successDialog, successClose, fill, fields,
    passSecurity() { securityReady = true; notifySecurity({ message: '' }); },
    setEnabled(value) { enabled = value; }, setTransport(value) { transport = value; } };
}

test('opening and closing restores scroll and keyboard focus', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  assert.equal(f.dialog.open, true); assert.equal(f.submit.disabled, false);
  assert(f.phone.classes.has('contact-form-open'));
  await f.close.fire('click');
  assert.equal(f.dialog.open, false); assert.equal(f.document.activeElement, f.trigger);
  assert(!f.phone.classes.has('contact-form-open'));
});
test('repeated clicks on dialog whitespace and fields keep the form open', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.form.values.instagram = '@client_test';
  for (let i = 0; i < 3; i++) {
    await f.dialog.fire('click');
    await f.dialog.fire('click', { target: f.form });
    assert.equal(f.dialog.open, true);
    assert.equal(f.form.values.instagram, '@client_test');
    assert(f.phone.classes.has('contact-form-open'));
  }
  await f.form.fire('submit');
  assert.equal(f.requests[0].instagram, '@client_test');
  await f.close.fire('click');
  assert.equal(f.dialog.open, false);
});
test('only a press and click outside the form closes it and resets data', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  await f.dialog.fire('pointerdown', { clientX: 120, clientY: 70 });
  await f.dialog.fire('click', { clientX: 120, clientY: 70 });
  assert.equal(f.dialog.open, true);
  // Dragging from inside to outside must not accidentally close the form.
  await f.dialog.fire('pointerdown', { clientX: 120, clientY: 70 });
  await f.dialog.fire('click', { clientX: 20, clientY: 70 });
  assert.equal(f.dialog.open, true);
  await f.dialog.fire('pointerdown', { clientX: 20, clientY: 70 });
  await f.dialog.fire('click', { clientX: 20, clientY: 70 });
  assert.equal(f.dialog.open, false); assert.equal(f.form.values.name, '');
  assert.equal(f.document.activeElement, f.trigger);
});
test('header and contact-section icons open the same form and restore focus to the clicked icon', async () => {
  const f = fixture();
  await f.headerTrigger.fire('click');
  assert.equal(f.dialog.open, true);
  await f.close.fire('click');
  assert.equal(f.document.activeElement, f.headerTrigger);
  await f.trigger.fire('click'); f.fill();
  assert.equal(f.dialog.open, true);
  await f.close.fire('click');
  assert.equal(f.document.activeElement, f.trigger);
});
test('closing clears unsent data and attachments before the next opening', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.form.values.instagram = '@test';
  f.fileInput.files = [{ name: 'reference.jpg', size: 1024, type: 'image/jpeg', lastModified: 1 }];
  await f.fileInput.fire('change');
  assert.equal(f.fileList.children.length, 1);
  await f.close.fire('click');
  await f.trigger.fire('click');
  assert.equal(f.form.values.name, ''); assert.equal(f.form.values.email, '');
  assert.equal(f.form.values.message, ''); assert.equal(f.form.values.instagram, undefined);
  assert.equal(f.fileList.children.length, 0); assert.equal(f.status.textContent, '');
});
test('missing, whitespace-only and short required fields or an invalid email cannot submit', async () => {
  const f = fixture(); await f.trigger.fire('click');
  for (const [field, value] of [['name', '  '], ['name', 'A'], ['email', 'invalid'], ['topic', ''], ['message', '         '], ['message', 'short']]) {
    f.fill(); f.form.values[field] = value;
    await f.form.fire('submit'); assert.equal(f.requests.length, 0);
  }
  f.fill(); await f.form.fire('submit'); assert.equal(f.requests.length, 1);
  assert.equal(f.successDialog.open, true);
});
test('Turnstile is required before submit, its token is sent in a header and renewed for retries', async () => {
  const f = fixture({ turnstile: true }); await f.trigger.fire('click'); f.fill();
  assert.equal(f.submit.disabled, true);
  await f.form.fire('submit'); assert.equal(f.requests.length, 0);
  f.passSecurity(); assert.equal(f.submit.disabled, false);
  f.setTransport(async () => ({ ok: false, status: 403, json: async () => ({ message: 'Veuillez recommencer la vérification de sécurité.' }) }));
  await f.form.fire('submit');
  assert.equal(f.requests[0].headers['X-Turnstile-Token'], 'signed-token');
  assert.equal(f.submit.disabled, true); assert.equal(f.dialog.open, true);
  await f.form.fire('submit'); assert.equal(f.requests.length, 1);
  f.passSecurity();
  f.setTransport(async () => ({ ok: true, json: async () => ({}) }));
  await f.form.fire('submit');
  assert.equal(f.requests[0].requestId, f.requests[1].requestId);
  assert.equal(f.successDialog.open, true);
});
test('unconfigured delivery disables submission without pretending success', async () => {
  const f = fixture(); f.setEnabled(false); await f.trigger.fire('click'); f.fill();
  assert.equal(f.submit.disabled, true); assert.match(f.status.textContent, /WhatsApp/);
  await f.form.fire('submit'); assert.equal(f.requests.length, 0);
});
test('double-click submits once; success resets the form', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  let finish;
  f.setTransport(() => new Promise(resolve => { finish = resolve; }));
  const pending = f.form.fire('submit'); await f.form.fire('submit');
  assert.equal(f.requests.length, 1); assert.equal(f.submit.disabled, true);
  finish({ ok: true, json: async () => ({}) }); await pending;
  assert.equal(f.form.resets, 2);
  assert.equal(f.dialog.open, false); assert.equal(f.successDialog.open, true);
  assert(f.phone.classes.has('contact-form-open'));
  await f.successClose.fire('click');
  assert(!f.phone.classes.has('contact-form-open'));
  assert.equal(f.document.activeElement, f.trigger);
  await f.dialog.close(); await f.trigger.fire('click'); f.fill(); assert.equal(f.submit.disabled, false);
});
test('a failed network retry preserves the request identifier and form contents', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.setTransport(async () => { throw new Error('Connexion interrompue'); });
  await f.form.fire('submit'); assert.equal(f.form.resets, 1);
  f.setTransport(async () => ({ ok: true, json: async () => ({}) }));
  await f.form.fire('submit');
  assert.equal(f.requests[0].requestId, f.requests[1].requestId);
});
test('editing a failed submission creates a fresh identifier', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.setTransport(async () => ({ ok: false, status: 422, json: async () => ({}) }));
  await f.form.fire('submit'); assert.equal(f.form.resets, 1);
  await f.form.fire('input'); await f.form.fire('submit');
  assert.notEqual(f.requests[0].requestId, f.requests[1].requestId);
  assert.match(f.status.textContent, /Vérifiez/);
});

const photo = (name = 'reference.jpg', size = 1024, type = 'image/jpeg') => ({ name, size, type, lastModified: 1 });
test('selected images are sent as multipart fields and can be removed', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.fileInput.files = [photo(), photo('sketch.png', 2048, 'image/png')];
  await f.fileInput.fire('change'); assert.equal(f.fileList.children.length, 2);
  await f.fileList.children[0].children[1].fire('click');
  assert.equal(f.fileList.children.length, 1);
  await f.form.fire('submit');
  assert.equal(f.requests[0].images.length, 1);
  assert.equal(f.requests[0].images[0].name, 'sketch.png');
  assert.equal(f.fileList.children.length, 0);
});
test('three images may total exactly 10 MiB but not one byte more', async () => {
  for (const extra of [0, 1]) {
    const f = fixture(); await f.trigger.fire('click'); f.fill();
    f.fileInput.files = [photo('1.jpg', 4 * 1024 * 1024), photo('2.jpg', 3 * 1024 * 1024), photo('3.jpg', 3 * 1024 * 1024 + extra)];
    await f.fileInput.fire('change');
    assert.equal(f.fileList.children.length, extra ? 0 : 3);
    if (extra) assert.match(f.status.textContent, /10 Mo/);
  }
});
test('too many, too large and unsupported images are rejected before sending', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  for (const [files, text] of [
    [[photo('1.jpg'), photo('2.jpg'), photo('3.jpg'), photo('4.jpg')], /3 images/],
    [[photo('large.jpg', 5 * 1024 * 1024 + 1)], /5 Mo/],
    [[photo('vector.svg', 1024, 'image/svg+xml')], /Formats/],
  ]) {
    f.fileInput.files = files; await f.fileInput.fire('change');
    assert.match(f.status.textContent, text); assert.equal(f.fileList.children.length, 0);
  }
});

test('each page has a header form trigger, one dialog and the shared form assets', () => {
  for (const name of ['index', 'portfolio', 'formation', 'maquillage-permanent', 'mentions-legales']) {
    const html = fs.readFileSync(path.join(__dirname, `../public/${name}.html`), 'utf8');
    const header = html.match(/<header\b[\s\S]*?<\/header>/)[0];
    assert.match(header, /data-contact-form/);
    assert.match(header, /aria-controls="contact-dialog"/);
    assert.equal((html.match(/id="contact-dialog"/g) || []).length, 1, name);
    assert.match(html, /href="css\/contact-form\.css\?v=\d+"/);
    assert.match(html, /src="js\/contact-form\.js\?v=10" defer/);
  }
});
