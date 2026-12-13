const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

function fixture({ turnstile = false, telephone = false } = {}) {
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
    getAttribute(key) { return this.attributes[key] || null; }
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
  const validValues = { contactMethod: 'email', privacyAccepted: 'on', instagram: '', phoneCode: '+33', phoneNumber: '612345678', name: 'Test', email: 'client@example.com', phone: '+33612345678', topic: 'tattoo', message: 'Une idée de tatouage floral', website: '' };
  form.values = { ...validValues };
  const errorNodes = new Map();
  const fields = ['name', 'contactMethod', 'email', 'phoneCode', 'phoneNumber', 'instagram', 'topic', 'message', 'privacyAccepted'].map(name => {
    const field = new Element(); field.name = name; field.required = !['instagram', 'phoneCode', 'phoneNumber'].includes(name);
    field.maxLength = name === 'name' ? 100 : ['email', 'instagram'].includes(name) ? 254 : name === 'message' ? 5000 : -1;
    const node = new Element(); node.id = `contact-error-${name}`; node.hidden = true; errorNodes.set(name, node);
    field.minLength = name === 'name' ? 2 : name === 'message' ? 10 : -1;
    Object.defineProperty(field, 'value', { get: () => form.values[name], set: value => { form.values[name] = value; } });
    field.setCustomValidity = message => { field.error = message; };
    field.checkValidity = () => field.validity.valid;
    Object.defineProperty(field, 'validationMessage', { get: () => field.error || '' });
    Object.defineProperty(field, 'validity', { get: () => ({
      customError: Boolean(field.error),
      valueMissing: field.required && !field.value,
      typeMismatch: name === 'email' && Boolean(field.value) && !/^[^@ ]+@[^@ ]+$/.test(field.value),
      valid: !field.error && (!field.required || Boolean(field.value)) && (name !== 'email' || /^[^@ ]+@[^@ ]+$/.test(field.value)),
    }) });
    return field;
  });
  form.elements = Object.fromEntries(fields.map(field => [field.name, field]));
  const imageError = new Element(); imageError.id = 'contact-error-images'; imageError.hidden = true; errorNodes.set('images', imageError);
  fileInput.setAttribute('aria-describedby', 'contact-images-help');
  const originalQuery = form.querySelector;
  form.querySelector = query => {
    const name = query.match(/^\[data-contact-error="([^"]+)"\]$/)?.[1];
    return name ? errorNodes.get(name) : originalQuery(query);
  };
  form.querySelectorAll = query => query === '[data-contact-channel]' ? [] : query === 'input, textarea, select' ? [...fields, fileInput] : fields;
  form.reportValidity = () => fields.every(field => field.checkValidity());
  form.reset = () => { form.resets = (form.resets || 0) + 1; form.values = Object.fromEntries(Object.keys(validValues).map(key => [key, ''])); };
  const fill = () => { form.values = { ...validValues }; form.fire('change'); };

  let enabled = true, transport = async () => ({ ok: true, json: async () => ({}) });
  const requests = [];
  const fetch = async (url, options) => {
    if (url.endsWith('/config')) return { ok: true, json: async () => ({ enabled, turnstile: { required: turnstile, siteKey: turnstile ? 'public-key' : null } }) };
    requests.push({ headers: options.headers, ...Object.fromEntries(options.body), images: options.body.getAll('images') }); return transport();
  };
  class FormData extends Map {
    constructor(element) { super(Object.entries(element.values).filter(([name]) => !fields.find(field => field.name === name)?.disabled)); }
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
  const i18n = { translate: text => text };
  const autofillTimers = new Map(); let timerId = 0;
  const AlinaPhone = telephone ? { bind: () => ({reset() {}, validate() {
    const code = fields.find(field => field.name === 'phoneCode'), number = fields.find(field => field.name === 'phoneNumber');
    code.setCustomValidity(/^\+\d{1,3}$/.test(code.value) ? '' : 'Choisissez un indicatif de pays valide.');
    number.setCustomValidity(!number.value || /^\d{6,14}$/.test(number.value) ? '' : 'Indiquez un numéro de téléphone complet.');
  }}) } : undefined;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/contact-form.js'), 'utf8'), {
    document, crypto: { randomUUID }, fetch, AbortSignal, FormData, AlinaTurnstile, AlinaPhone, AlinaI18n: i18n,
    setInterval: callback => { autofillTimers.set(++timerId, callback); return timerId; },
    clearInterval: id => autofillTimers.delete(id),
  });
  return { trigger, headerTrigger, dialog, form, submit, close, status, phone, document, requests, fileInput, fileList, successDialog, successClose, fill, fields, errorNodes, i18n, autofillTimers,
    tickAutofill() { for (const callback of autofillTimers.values()) callback(); },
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
test('submit enables only after every required field and the chosen contact are valid', async () => {
  const f = fixture({ telephone: true });
  await f.trigger.fire('click');
  assert.equal(f.submit.disabled, true);
  f.fill();
  assert.equal(f.submit.disabled, false);
  for (const name of ['name', 'email', 'topic', 'message', 'privacyAccepted']) {
    const saved = f.form.values[name];
    f.form.values[name] = '';
    await f.form.fire('input');
    assert.equal(f.submit.disabled, true, name);
    f.form.values[name] = saved;
    await f.form.fire('input');
    assert.equal(f.submit.disabled, false, name);
  }
  f.form.values.email = 'client@example';
  await f.form.fire('input');
  assert.equal(f.submit.disabled, true);
  f.form.values.email = 'client@example.com';
  f.form.values.contactMethod = 'whatsapp';
  await f.form.fire('change');
  assert.equal(f.submit.disabled, false);
  f.form.values.phoneNumber = '';
  await f.form.fire('input');
  assert.equal(f.submit.disabled, true);
  f.form.values.phoneNumber = '612345678';
  await f.form.fire('input');
  assert.equal(f.submit.disabled, false);
  f.form.values.contactMethod = 'instagram';
  await f.form.fire('change');
  assert.equal(f.submit.disabled, true);
  f.form.values.instagram = '@client_test';
  await f.form.fire('input');
  assert.equal(f.submit.disabled, false);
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
  assert.equal(f.requests[0].contactMethod, 'email');
  assert.equal(f.requests[0].instagram, undefined);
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
  assert.equal(f.form.values.message, ''); assert.equal(f.form.values.instagram, '');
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
test('submission shows linked field errors and focuses the first invalid field without native popups', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.form.reportValidity = () => { throw new Error('Native validation popup must not be used'); };
  f.form.values.name = ''; f.form.values.email = 'broken'; f.form.values.message = 'short';
  const name = f.fields.find(field => field.name === 'name'), email = f.fields.find(field => field.name === 'email');
  email.setAttribute('aria-describedby', 'existing-help');
  await f.form.fire('submit');
  assert.equal(f.form.noValidate, true); assert.equal(f.requests.length, 0);
  assert.equal(f.document.activeElement, name);
  assert.equal(f.errorNodes.get('name').hidden, false);
  assert.match(f.errorNodes.get('message').textContent, /10/);
  assert.match(f.errorNodes.get('email').textContent, /e-mail valide/);
  assert.equal(name.attributes['aria-describedby'], 'contact-error-name');
  assert.equal(email.attributes['aria-describedby'], 'existing-help contact-error-email');
  f.form.values.email = 'client@example.com'; await f.form.fire('input', {target: email});
  assert.equal(f.errorNodes.get('email').hidden, true);
  assert.equal(email.attributes['aria-describedby'], 'existing-help');
  await f.close.fire('click');
  assert.ok([...f.errorNodes.values()].every(node => node.hidden));
});
test('email without a complete domain gets an inline error and an invalid state even if native validation accepts it', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  const email = f.fields.find(field => field.name === 'email');
  f.form.values.email = 'client@example';
  assert.equal(email.validity.typeMismatch, false);
  await f.form.fire('focusout', {target: email});
  assert.equal(email.attributes['aria-invalid'], 'true');
  assert.equal(f.errorNodes.get('email').hidden, false);
  assert.match(f.errorNodes.get('email').textContent, /e-mail valide/);
  await f.form.fire('submit');
  assert.equal(f.requests.length, 0); assert.equal(f.document.activeElement, email);
  f.form.values.email = 'client@example.com'; await f.form.fire('input', {target: email});
  await f.form.fire('focusout', {target: email});
  assert.equal(email.attributes['aria-invalid'], 'false');
  assert.equal(f.errorNodes.get('email').hidden, true);
  await f.form.fire('submit'); assert.equal(f.requests.length, 1);
});
test('valid nonempty input is green immediately and resetting clears it', async () => {
  const f = fixture({telephone: true}); await f.trigger.fire('click'); f.fill();
  const email = f.fields.find(field => field.name === 'email');
  const code = f.fields.find(field => field.name === 'phoneCode');
  const instagram = f.fields.find(field => field.name === 'instagram');
  assert.equal(code.attributes['data-valid'], 'true');
  await f.form.fire('focusout', {target: instagram});
  assert.equal(instagram.attributes['data-valid'], undefined);
  f.form.values.email = 'bad'; await f.form.fire('input', {target: email}); await f.form.fire('focusout', {target: email});
  assert.equal(email.attributes['aria-invalid'], 'true');
  assert.equal(email.attributes['data-valid'], undefined);
  f.form.values.email = 'client@example.com'; await f.form.fire('input', {target: email});
  assert.equal(email.attributes['data-valid'], 'true');
  await f.form.fire('focusout', {target: email});
  assert.equal(email.attributes['aria-invalid'], 'false');
  assert.equal(email.attributes['data-valid'], 'true');
  await f.form.fire('input', {target: email});
  assert.equal(email.attributes['data-valid'], 'true');
  await f.form.fire('focusout', {target: code});
  assert.equal(code.attributes['data-valid'], 'true');
  await f.close.fire('click');
  assert.ok(f.fields.every(field => field.attributes['data-valid'] === undefined));
});
test('silent autofill marks all valid filled controls without clicking or changing focus', async () => {
  const f = fixture({telephone: true}); await f.trigger.fire('click'); f.fill();
  const email = f.fields.find(field => field.name === 'email'); f.document.activeElement = email;
  f.tickAutofill();
  for (const field of f.fields) {
    assert.equal(field.attributes['data-valid'], field.value ? 'true' : undefined, field.name);
  }
  assert.equal(f.document.activeElement, email);
  await f.close.fire('click'); assert.equal(f.autofillTimers.size, 0);
  assert.ok(f.fields.every(field => field.attributes['data-valid'] === undefined));
});
test('silent autofill does not mark malformed email or a short message as valid', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.form.values.email = 'client@example'; f.form.values.message = 'short';
  f.tickAutofill();
  for (const name of ['email', 'message']) {
    const field = f.fields.find(item => item.name === name);
    assert.equal(field.attributes['data-valid'], undefined);
    assert.equal(f.errorNodes.get(name).hidden, true);
  }
  assert.equal(f.fields.find(field => field.name === 'name').attributes['data-valid'], 'true');
});
test('autofill replaces a stale error with valid styling and unchanged values do not repeat validation', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill(); f.form.values.email = 'bad';
  await f.form.fire('submit');
  const field = f.fields.find(item => item.name === 'email');
  assert.equal(field.attributes['aria-invalid'], 'true');
  f.form.values.email = 'client@example.com'; f.tickAutofill();
  assert.equal(field.attributes['data-valid'], 'true'); assert.equal(f.errorNodes.get('email').hidden, true);
  let changes = 0;
  field.setCustomValidity = () => { changes++; };
  for (let i = 0; i < 10; i++) f.tickAutofill();
  assert.equal(changes, 0);
});
test('autofill detection preserves an unchanged failed request identifier for a retry', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.setTransport(async () => { throw new Error('Temporary network failure'); });
  await f.form.fire('submit'); f.tickAutofill();
  f.setTransport(async () => ({ok: true, json: async () => ({})}));
  await f.form.fire('submit');
  assert.equal(f.requests[0].requestId, f.requests[1].requestId);
});
test('optional Instagram is accepted empty and receives a field error when too long', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  const field = f.fields.find(item => item.name === 'instagram');
  f.form.values.instagram = 'x'.repeat(255); await f.form.fire('submit');
  assert.equal(f.document.activeElement, field); assert.equal(f.requests.length, 0);
  assert.match(f.errorNodes.get('instagram').textContent, /254/);
  f.form.values.instagram = ''; await f.form.fire('input', {target: field});
  await f.form.fire('submit'); assert.equal(f.requests.length, 1);
});
test('calling code and national phone errors are linked to their own controls', async () => {
  const f = fixture({telephone: true}); await f.trigger.fire('click'); f.fill();
  f.form.values.phoneCode = 'wrong'; f.form.values.phoneNumber = 'abc';
  await f.form.fire('submit');
  const code = f.fields.find(field => field.name === 'phoneCode');
  assert.equal(f.document.activeElement, code);
  assert.equal(code.attributes['aria-describedby'], 'contact-error-phoneCode');
  assert.match(f.errorNodes.get('phoneCode').textContent, /indicatif/);
  assert.match(f.errorNodes.get('phoneNumber').textContent, /téléphone/);
  assert.equal(f.requests.length, 0);
});
test('server field errors persist until editing and preserve entered text and selected images', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.fileInput.files = [photo()]; await f.fileInput.fire('change');
  f.setTransport(async () => ({ok: false, status: 422, json: async () => ({errors: [{field: 'email', rule: 'email', message: 'Internal validation details'}]})}));
  await f.form.fire('submit');
  const email = f.fields.find(field => field.name === 'email');
  assert.equal(f.document.activeElement, email);
  assert.match(f.errorNodes.get('email').textContent, /e-mail valide/);
  assert.equal(f.form.values.message, 'Une idée de tatouage floral');
  assert.equal(f.fileList.children.length, 1);
  await f.form.fire('focusout', {target: email}); await f.form.fire('submit');
  assert.equal(f.requests.length, 1);
  f.form.values.email = 'updated@example.com'; await f.form.fire('input', {target: email});
  f.setTransport(async () => ({ok: true, json: async () => ({})}));
  await f.form.fire('submit'); assert.equal(f.requests.length, 2);
});
test('field errors update when switching between Russian, English and French', async () => {
  const context = {window: {}};
  for (const lang of ['ru', 'en']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, `../public/js/locales/${lang}.js`), 'utf8'), context);
  const f = fixture(); await f.trigger.fire('click'); f.fill(); f.form.values.email = 'bad';
  const email = f.fields.find(field => field.name === 'email');
  for (const [dictionary, expected] of [[context.window.AlinaRussian, /почты/], [context.window.AlinaEnglish, /valid email/], [{}, /e-mail valide/]]) {
    f.i18n.translate = text => dictionary[text] || text;
    await f.form.fire('focusout', {target: email}); await f.document.fire('alina:languagechange');
    assert.match(f.errorNodes.get('email').textContent, expected);
  }
});
test('upload errors appear beside the file control without losing its help description', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  f.fileInput.files = [photo('bad.gif', 100, 'image/gif')]; await f.fileInput.fire('change');
  assert.equal(f.errorNodes.get('images').hidden, false);
  assert.equal(f.fileInput.attributes['aria-describedby'], 'contact-images-help contact-error-images');
  f.fileInput.files = [photo()]; await f.fileInput.fire('change');
  assert.equal(f.errorNodes.get('images').hidden, true);
  assert.equal(f.fileInput.attributes['aria-describedby'], 'contact-images-help');
});
test('typing a message does not invoke native validation; errors are checked after leaving the field', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  const field = f.fields.find(item => item.name === 'message');
  let checks = 0, updates = 0;
  const check = field.checkValidity, set = field.setCustomValidity;
  field.checkValidity = () => { checks++; return check(); };
  field.setCustomValidity = value => { updates++; set(value); };
  f.form.values.message = 'short';
  await f.form.fire('input', { target: field });
  assert.equal(checks, 0); assert.equal(updates, 0);
  assert.equal(field.attributes['aria-invalid'], undefined);
  await f.form.fire('focusout', { target: field });
  assert.equal(checks, 0); assert.equal(updates, 1);
  assert.equal(field.attributes['aria-invalid'], 'true');
  assert.match(field.error, /10/);
  // The first edit clears the old custom error, further keystrokes leave native UI alone.
  f.form.values.message = 'Un nouveau projet floral';
  await f.form.fire('input', { target: field });
  await f.form.fire('input', { target: field });
  assert.equal(checks, 0); assert.equal(updates, 2);
  assert.equal(field.error, '');
  assert.equal(field.attributes['aria-invalid'], 'false');
  assert.equal(field.attributes['data-valid'], 'true');
  await f.form.fire('focusout', { target: field });
  assert.equal(field.attributes['aria-invalid'], 'false');
  await f.form.fire('submit');
  assert.equal(f.requests.length, 1);
});
test('a short message remains blocked on submit even without leaving the field first', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  const field = f.fields.find(item => item.name === 'message');
  f.form.values.message = 'short';
  await f.form.fire('input', { target: field });
  await f.form.fire('submit');
  assert.equal(f.requests.length, 0);
  f.form.values.message = 'Un message suffisamment long';
  await f.form.fire('input', { target: field });
  await f.form.fire('submit');
  assert.equal(f.requests.length, 1);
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
test('sending locks all editable controls after taking the payload and restores them on network failure', async () => {
  const f = fixture({ telephone: true }); await f.trigger.fire('click'); f.fill();
  const instagram = f.fields.find(field => field.name === 'instagram');
  instagram.disabled = true;
  let fail;
  f.setTransport(() => new Promise((_resolve, reject) => { fail = reject; }));
  const pending = f.form.fire('submit');
  assert(f.fields.every(field => field.disabled));
  assert.equal(f.fileInput.disabled, true);
  assert.equal(f.requests[0].message, 'Une idée de tatouage floral');
  assert.equal(f.requests[0].email, 'client@example.com');
  fail(new Error('Connexion interrompue')); await pending;
  assert(f.fields.filter(field => field !== instagram).every(field => field.disabled === false));
  assert.equal(instagram.disabled, true);
  assert.equal(f.fileInput.disabled, false);
  assert.equal(f.form.values.message, f.requests[0].message);
  f.setTransport(async () => ({ ok: false, status: 503, json: async () => ({}) }));
  await f.form.fire('submit');
  assert.equal(f.requests[0].requestId, f.requests[1].requestId);
  f.form.values.message = 'Un autre projet après la fin de la requête.';
  await f.form.fire('input'); await f.form.fire('submit');
  assert.notEqual(f.requests[1].requestId, f.requests[2].requestId);
});
test('server validation restores fields before focusing the invalid control', async () => {
  const f = fixture(); await f.trigger.fire('click'); f.fill();
  const email = f.fields.find(field => field.name === 'email');
  email.focus = () => { assert.equal(email.disabled, false); f.document.activeElement = email; };
  f.setTransport(async () => ({ ok: false, status: 422, json: async () => ({ errors: [{ field: 'email' }] }) }));
  await f.form.fire('submit');
  assert.equal(f.document.activeElement, email);
  assert(f.fields.every(field => field.disabled === false));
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
test('storage exhaustion preserves the message and images and offers safe direct contact links', async () => {
  const f = fixture({ turnstile: true }); await f.trigger.fire('click'); f.fill(); f.passSecurity();
  f.fileInput.files = [photo()]; await f.fileInput.fire('change');
  f.setTransport(async () => ({ ok: false, status: 507, json: async () => ({}) }));
  await f.form.fire('submit');
  assert.match(f.status.textContent, /stockage/);
  const links = f.status.children.filter(item => typeof item !== 'string');
  assert.deepEqual(links.map(link => link.textContent), ['WhatsApp', 'Instagram']);
  assert.match(links[0].href, /^https:\/\/api.whatsapp.com\/send/);
  assert.equal(links[1].href, 'https://www.instagram.com/alynaa_beauty/');
  assert.ok(links.every(link => link.rel === 'noopener noreferrer'));
  f.passSecurity(); assert.match(f.status.textContent, /stockage/);
  assert.equal(f.form.values.message, 'Une idée de tatouage floral');
  assert.equal(f.fileList.children.length, 1);
  assert.equal(f.dialog.open, true); assert.equal(f.successDialog.open, undefined);
});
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
    assert.match(html, /src="js\/contact-form\.js\?v=20" defer/);
  }
});
