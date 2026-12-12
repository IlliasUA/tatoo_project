const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('holding a handle reorders rows and saves once on release', () => {
  const events = {};
  const rows = [1, 2, 3].map(id => ({
    dataset: { mediaId: String(id) },
    classList: { add() {}, remove() {} },
    getBoundingClientRect() { return { top: list.children.indexOf(this) * 100, height: 100 }; },
    closest(selector) { return selector === '[data-media-id]' ? this : null; },
    get nextElementSibling() { return list.children[list.children.indexOf(this) + 1] || null; },
  }));
  const list = {
    children: [...rows],
    addEventListener(name, callback) { events[name] = callback; },
    contains(node) { return this.children.includes(node) || node.row && this.children.includes(node.row); },
    setPointerCapture(id) { assert.equal(id, 7); },
    insertBefore(row, next) {
      this.children.splice(this.children.indexOf(row), 1);
      this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, row);
    },
  };
  const handle = { row: rows[0], closest(selector) { return selector === '.media-drag-handle' ? this : selector === '[data-media-id]' ? this.row : null; } };
  let hovered = rows[2], saves = [], relabels = 0;
  const context = { document: { elementFromPoint() { return hovered; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/admin/media-order.js'), 'utf8'), context);
  context.AlinaAdminMediaOrder.attach(list, {
    busy: () => false,
    onDrop(ids) { saves.push(Array.from(ids)); },
    onCancel() { throw new Error('Unexpected cancel'); },
    relabel() { relabels++; },
  });
  const event = (clientY, target = handle) => ({ pointerId: 7, button: 0, clientX: 20, clientY, target, preventDefault() {} });
  events.pointerdown(event(20));
  events.pointermove(event(220));
  assert.deepEqual(list.children.map(row => row.dataset.mediaId), ['2', '1', '3']);
  events.pointermove(event(280));
  assert.deepEqual(list.children.map(row => row.dataset.mediaId), ['2', '3', '1']);
  events.pointerup(event(280));
  events.lostpointercapture(event(280));
  assert.deepEqual(saves, [['2', '3', '1']]);
  assert.equal(relabels, 2);
});
