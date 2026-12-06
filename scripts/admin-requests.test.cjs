const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(transport) {
  class Element {
    constructor() { this.children = []; this.events = {}; this.hidden = false; this.value = ''; this.dataset = {}; this.attributes = {}; }
    set innerHTML(_) { throw new Error('Untrusted HTML must not be inserted'); }
    addEventListener(name, callback) { this.events[name] = callback; }
    fire(name, event = {}) { return this.events[name]?.({ preventDefault() {}, ...event }); }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    setAttribute(name, value) { this.attributes[name] = value; }
    focus() { this.focused = true; }
    querySelectorAll() { return []; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    reset() {}
  }
  const elements = new Map();
  const $ = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const requests = [];
  const item = { id: 'opaque-request-id', name: '<img src=x onerror=alert(1)>', email: 'client@example.com', phone: '+33612345678', message: '<script>private-message</script>', topic: 'tattoo', status: 'new', notification_status: 'sent', notification_attempts: 1, created_at: '2026-12-04T10:00:00Z', attachments: [{ id: 'image-id', url: '/api/admin/requests/opaque-request-id/attachments/image-id' }] };
  const request = async (url, body, method) => {
    requests.push({ url, body, method });
    if (transport) return transport(url, body, method, item);
    if (method === 'DELETE') return { deleted: true, pendingFiles: 0 };
    return url.includes('?') ? { items: [item], total: 1, page: 1, pages: 1, statuses: ['new'] } : item;
  };
  const context = { document: { getElementById: $, querySelector: () => $('cards'), createElement: () => new Element() }, URLSearchParams, FormData: class extends Map { constructor() { super(); } }, Option: class extends Element { constructor(text, value) { super(); this.textContent = text; this.value = value; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/admin-requests.js'), 'utf8'), context);
  let expired = false;
  const panel = context.AlinaAdminRequests.create({ request, onUnauthorized() { expired = true; panel.setAuthenticated(false); } });
  panel.setAuthenticated(true);
  return { $, requests, item, panel, get expired() { return expired; } };
}

async function openDetail(f) {
  f.$('open-requests').fire('click'); await flush();
  f.$('requests-list').children[0].children.at(-1).fire('click'); await flush();
}

test('request cards and details render personal text without interpreting HTML', async () => {
  const f = fixture(); await openDetail(f);
  assert.equal(f.$('request-detail').children[0].textContent, f.item.name);
  assert.equal(f.$('request-detail').children[3].textContent, f.item.message);
  assert.equal(f.$('request-detail').children[0].focused, true);
  f.panel.setAuthenticated(false);
  assert.equal(f.$('request-detail').children.length, 0);
  assert.equal(f.$('requests-list').children.length, 0);
  assert.equal(f.$('requests-workspace').hidden, true);
});

test('deletion requires opening and confirming the dialog and sends DELETE with the selected id', async () => {
  const f = fixture(); await openDetail(f);
  f.$('delete-request').fire('click');
  assert.equal(f.requests.filter(item => item.method === 'DELETE').length, 0);
  assert.equal(f.$('delete-request-dialog').open, true);
  assert.equal(f.$('cancel-delete').focused, true);
  f.$('cancel-delete').fire('click'); assert.equal(f.requests.length, 2);
  f.$('delete-request').fire('click'); await f.$('confirm-delete').fire('click');
  const sent = f.requests.find(item => item.method === 'DELETE');
  assert.equal(sent.body.confirmation, f.item.id);
  assert.equal(f.$('delete-request-dialog').open, false);
  assert.match(f.$('requests-status').textContent, /supprim/);
});

test('a late detail response cannot put private data back after logout', async () => {
  let finish;
  const f = fixture((url, _body, _method, item) => url.includes('?') ?
    { items: [item], total: 1, page: 1, pages: 1, statuses: ['new'] } :
    new Promise(resolve => { finish = () => resolve(item); }));
  f.$('open-requests').fire('click'); await flush();
  f.$('requests-list').children[0].children.at(-1).fire('click');
  f.panel.setAuthenticated(false); finish(); await flush();
  assert.equal(f.$('request-detail').children.length, 0);
});

test('session expiry clears request views instead of keeping personal data visible', async () => {
  const f = fixture(() => { throw Object.assign(new Error('Expired'), { status: 401 }); });
  f.$('open-requests').fire('click'); await flush();
  assert.equal(f.expired, true);
  assert.equal(f.$('requests-workspace').hidden, true);
});
