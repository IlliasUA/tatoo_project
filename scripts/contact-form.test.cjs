const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

function fixture() {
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
  const submit = new Element(), close = new Element(), status = new Element(), phone = new Element();
  const fileInput = new Element(), fileList = new Element();
  fileInput.files = [];
  const document = new Element(); document.documentElement = new Element(); document.body = new Element();
  document.createElement = () => new Element();
  document.querySelector = () => trigger; document.getElementById = id => id === 'phone' ? phone : dialog;
  document.querySelectorAll = () => [headerTrigger, trigger];
  dialog.querySelector = key => ({ form, '[role="status"]': status, '[data-contact-close]': close })[key];
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; return dialog.fire('close'); };
  form.querySelector = query => ({ '[type="submit"]': submit, '[type="file"]': fileInput, '[data-contact-files]': fileList })[query]; form.reportValidity = () => true;
  form.values = { name: 'Test', email: 'client@example.com', phone: '', topic: 'tattoo', message: 'Une idée de tatouage floral', website: '' };
  form.reset = () => { form.resets = (form.resets || 0) + 1; };
  let enabled = true, transport = async () => ({ ok: true, json: async () => ({}) });
  const requests = [];
  const fetch = async (url, options) => {
    if (url.endsWith('/config')) return { ok: true, json: async () => ({ enabled }) };
    requests.push({ ...Object.fromEntries(options.body), images: options.body.getAll('images') }); return transport();
  };
  class FormData extends Map {
    constructor(element) { super(Object.entries(element.values)); }
    append(key, value) { const list = this.getAll(key); this.set(key, [...list, value]); }
    getAll(key) { const value = this.get(key); return value === undefined ? [] : Array.isArray(value) ? value : [value]; }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/contact-form.js'), 'utf8'), {
    document, crypto: { randomUUID }, fetch, AbortSignal, FormData,
  });
  return { trigger, headerTrigger, dialog, form, submit, close, status, phone, document, requests, fileInput, fileList,
    setEnabled(value) { enabled = value; }, setTransport(value) { transport = value; } };
}

test('opening and closing restores scroll and keyboard focus', async () => {
  const f = fixture(); await f.trigger.fire('click');
  assert.equal(f.dialog.open, true); assert.equal(f.submit.disabled, false);
  assert(f.phone.classes.has('contact-form-open'));
  await f.close.fire('click');
  assert.equal(f.dialog.open, false); assert.equal(f.document.activeElement, f.trigger);
  assert(!f.phone.classes.has('contact-form-open'));
});
test('header and contact-section icons open the same form and restore focus to the clicked icon', async () => {
  const f = fixture();
  await f.headerTrigger.fire('click');
  assert.equal(f.dialog.open, true);
  await f.close.fire('click');
  assert.equal(f.document.activeElement, f.headerTrigger);
  await f.trigger.fire('click');
  assert.equal(f.dialog.open, true);
  await f.close.fire('click');
  assert.equal(f.document.activeElement, f.trigger);
});
test('unconfigured delivery disables submission without pretending success', async () => {
  const f = fixture(); f.setEnabled(false); await f.trigger.fire('click');
  assert.equal(f.submit.disabled, true); assert.match(f.status.textContent, /WhatsApp/);
  await f.form.fire('submit'); assert.equal(f.requests.length, 0);
});
test('double-click submits once; success resets the form', async () => {
  const f = fixture(); await f.trigger.fire('click');
  let finish;
  f.setTransport(() => new Promise(resolve => { finish = resolve; }));
  const pending = f.form.fire('submit'); await f.form.fire('submit');
  assert.equal(f.requests.length, 1); assert.equal(f.submit.disabled, true);
  finish({ ok: true, json: async () => ({}) }); await pending;
  assert.equal(f.form.resets, 1); assert.match(f.status.textContent, /enregistrée/);
  await f.dialog.close(); await f.trigger.fire('click'); assert.equal(f.submit.disabled, false);
});
test('a failed network retry preserves the request identifier and form contents', async () => {
  const f = fixture(); await f.trigger.fire('click');
  f.setTransport(async () => { throw new Error('Connexion interrompue'); });
  await f.form.fire('submit'); assert.equal(f.form.resets, undefined);
  f.setTransport(async () => ({ ok: true, json: async () => ({}) }));
  await f.form.fire('submit');
  assert.equal(f.requests[0].requestId, f.requests[1].requestId);
});
test('editing a failed submission creates a fresh identifier', async () => {
  const f = fixture(); await f.trigger.fire('click');
  f.setTransport(async () => ({ ok: false, status: 422, json: async () => ({}) }));
  await f.form.fire('submit'); assert.equal(f.form.resets, undefined);
  await f.form.fire('input'); await f.form.fire('submit');
  assert.notEqual(f.requests[0].requestId, f.requests[1].requestId);
  assert.match(f.status.textContent, /Vérifiez/);
});

const photo = (name = 'reference.jpg', size = 1024, type = 'image/jpeg') => ({ name, size, type, lastModified: 1 });
test('selected images are sent as multipart fields and can be removed', async () => {
  const f = fixture(); await f.trigger.fire('click');
  f.fileInput.files = [photo(), photo('sketch.png', 2048, 'image/png')];
  await f.fileInput.fire('change'); assert.equal(f.fileList.children.length, 2);
  await f.fileList.children[0].children[1].fire('click');
  assert.equal(f.fileList.children.length, 1);
  await f.form.fire('submit');
  assert.equal(f.requests[0].images.length, 1);
  assert.equal(f.requests[0].images[0].name, 'sketch.png');
  assert.equal(f.fileList.children.length, 0);
});
test('too many, too large and unsupported images are rejected before sending', async () => {
  const f = fixture(); await f.trigger.fire('click');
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
    assert.match(html, /src="js\/contact-form\.js\?v=3" defer/);
  }
});
