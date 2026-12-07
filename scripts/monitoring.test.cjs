const { test } = require('node:test');
const assert = require('node:assert/strict');

test('monitor requires three failed checks, ignores isolated success, recovers after two successes', async () => {
  const { probeTransition } = await import('../monitoring/core.mjs');
  let s = probeTransition(null, false);
  assert.equal(s.status, 'up');
  s = probeTransition(s, true);
  s = probeTransition(s, false);
  s = probeTransition(s, false);
  assert.equal(s.status, 'up');
  s = probeTransition(s, false);
  assert.equal(s.status, 'down'); assert.equal(s.changed, true);
  s = probeTransition(s, false); assert.equal(s.changed, false);
  s = probeTransition(s, true); assert.equal(s.status, 'down');
  s = probeTransition(s, true); assert.equal(s.status, 'up'); assert.equal(s.changed, true);
});
test('disk thresholds have hysteresis to avoid repeated alerts near a boundary', async () => {
  const { diskLevel } = await import('../monitoring/core.mjs');
  assert.equal(diskLevel(79.9), 'ok');
  assert.equal(diskLevel(80), 'warning');
  assert.equal(diskLevel(90), 'critical');
  assert.equal(diskLevel(89, 'critical'), 'critical');
  assert.equal(diskLevel(84.9, 'critical'), 'warning');
  assert.equal(diskLevel(76, 'warning'), 'warning');
  assert.equal(diskLevel(74.9, 'warning'), 'ok');
});
test('disk reports reject inconsistent sizes, unexpected fields and non-finite numbers', async () => {
  const { validateDisk } = await import('../monitoring/core.mjs');
  const valid = {totalBytes: 1000, freeBytes: 200, usedPercent: 80};
  assert.equal(validateDisk(valid), true);
  for (const invalid of [null, [], {...valid, freeBytes: -1}, {...valid, freeBytes: 1001},
    {...valid, usedPercent: NaN}, {...valid, usedPercent: 50}, {...valid, secret:'x'}]) {
    assert.equal(validateDisk(invalid), false);
  }
});

// Exercise the real monitor methods with SQLite. Only the Cloudflare base-class
// constructor is substituted; HTTP calls use a stub and never reach Telegram.
async function monitorFixture(chats = '1') {
  const { DatabaseSync } = require('node:sqlite');
  const { readFileSync } = require('node:fs');
  const { pathToFileURL } = require('node:url');
  const path = require('node:path');
  const source = readFileSync(path.join(__dirname, '../monitoring/worker.mjs'), 'utf8')
    .replace("import { DurableObject } from 'cloudflare:workers';", 'class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }')
    .replace("'./core.mjs'", JSON.stringify(pathToFileURL(path.join(__dirname, '../monitoring/core.mjs')).href));
  const { SiteMonitor } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const db = new DatabaseSync(':memory:');
  const sql = { exec(query, ...args) {
    const rows = db.prepare(query).all(...args);
    return { toArray: () => rows, one: () => { assert.equal(rows.length, 1); return rows[0]; } };
  } };
  const ctx = { storage: { sql } };
  const env = { TELEGRAM_CHAT_IDS: chats, TELEGRAM_BOT_TOKEN: '000:fake-test-token' };
  return { instance: new SiteMonitor(ctx, env), restart: () => new SiteMonitor(ctx, env), db };
}

test('monitor state and failed deliveries survive object recreation; recipients retry independently', async t => {
  const f = await monitorFixture('1,2');
  const originalFetch = global.fetch;
  const originalNow = Date.now;
  let now = 1800000000000;
  Date.now = () => now;
  t.after(() => { global.fetch = originalFetch; Date.now = originalNow; f.db.close(); });
  for (let i = 0; i < 3; i++) {
    await f.instance.recordProbe(false, Math.floor(now / 60000)); now += 60000;
  }
  assert.equal((await f.instance.status()).probe.status, 'down');
  const called = [];
  global.fetch = async (_url, init) => {
    const chat = JSON.parse(init.body).chat_id; called.push(chat);
    return Response.json(chat === '1' ? {ok: true} : {ok: false, error_code: 429, parameters: {retry_after: 300}}, {status: chat === '1' ? 200 : 429});
  };
  await f.instance.flush();
  assert.deepEqual(called.sort(), ['1','2']);
  const next = f.restart();
  assert.equal((await next.status()).probe.status, 'down');
  assert.equal((await next.status()).pending, 1);
  called.length = 0;
  await next.flush(); assert.equal(called.length, 0);
  now += 300000;
  global.fetch = async (_url, init) => { called.push(JSON.parse(init.body).chat_id); return Response.json({ok:true}); };
  await next.flush();
  assert.deepEqual(called, ['2']);
  assert.equal((await next.status()).pending, 0);
});

test('overlapping flushes lease deliveries before HTTP and never send one row twice', async t => {
  const f = await monitorFixture('1,2');
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; f.db.close(); });
  await f.instance.test();
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  global.fetch = async (_url, init) => { calls.push(JSON.parse(init.body).chat_id); await gate; return Response.json({ok:true}); };
  const first = f.instance.flush();
  const second = f.instance.flush();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(calls.sort(), ['1','2']);
  assert.equal((await f.instance.status()).pending, 0);
});

test('disk alarms, stale reporter and recovery queue one transition each', async t => {
  const f = await monitorFixture();
  const originalNow = Date.now;
  let now = 1800000000000;
  Date.now = () => now;
  t.after(() => { Date.now = originalNow; f.db.close(); });
  const data = percent => ({totalBytes:1000, freeBytes:1000 - percent * 10, usedPercent:percent});
  await f.instance.reportDisk(data(80));
  assert.equal((await f.instance.status()).pending, 1);
  now += 300000;
  await f.instance.reportDisk(data(81));
  assert.equal((await f.instance.status()).pending, 1);
  now += 300000;
  await f.instance.reportDisk(data(91));
  assert.equal((await f.instance.status()).pending, 2);
  now += 21 * 60000;
  await f.instance.recordProbe(true, Math.floor(now / 60000));
  assert.equal((await f.instance.status()).diskReportMissing, true);
  assert.equal((await f.instance.status()).pending, 3);
  now += 60000;
  await f.instance.recordProbe(true, Math.floor(now / 60000));
  assert.equal((await f.instance.status()).pending, 3);
  await f.instance.reportDisk(data(50));
  assert.equal((await f.instance.status()).diskReportMissing, false);
  assert.equal((await f.instance.status()).pending, 5);
});
