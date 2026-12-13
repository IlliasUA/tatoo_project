import { DurableObject } from 'cloudflare:workers';
import { probeTransition, diskLevel, validateDisk } from './core.mjs';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (body, status = 200) => Response.json(body, { status, headers });

async function authorized(request, token) {
  if (!token || token.length < 32) return false;
  const provided = request.headers.get('Authorization') || '';
  const encoder = new TextEncoder();
  const hashes = await Promise.all([provided, `Bearer ${token}`].map(
    value => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  return crypto.subtle.timingSafeEqual(hashes[0], hashes[1]);
}

async function limitedText(response, limit) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0, text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.byteLength;
      if (length > limit) throw new Error('body_limit');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); }
}

async function probe(env) {
  // Fixed paths, no credentials or user-controlled fetch destinations.
  const origin = new URL(env.SITE_ORIGIN);
  if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('origin');
  const results = await Promise.all(['/admin/', '/api/admin/session'].map(async path => {
    try {
      const response = await fetch(new URL(path, origin.origin), {
        redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'Alina-Independent-Monitor/1.0' },
        cf: { cacheTtl: 0, cacheEverything: false },
      });
      if (response.status !== 200) { await response.body?.cancel(); return false; }
      const text = await limitedText(response, path === '/admin/' ? 131072 : 16384);
      if (path === '/admin/') return text.includes('admin-workspace.js') && text.includes('<html');
      const body = JSON.parse(text);
      return body.user === null && typeof body.csrfToken === 'string' && body.csrfToken.length >= 32;
    } catch { return false; }
  }));
  return results.every(Boolean);
}

export class SiteMonitor extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS outbox (
      id TEXT PRIMARY KEY, chat TEXT NOT NULL, text TEXT NOT NULL,
      due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`);
  }
  read(key, fallback = null) {
    const rows = this.sql.exec('SELECT value FROM state WHERE key = ?', key).toArray();
    return rows.length ? JSON.parse(rows[0].value) : fallback;
  }
  write(key, value) {
    this.sql.exec('INSERT OR REPLACE INTO state (key, value) VALUES (?, ?)', key, JSON.stringify(value));
  }
  enqueue(text, now) {
    const chats = [...new Set((this.env.TELEGRAM_CHAT_IDS || '').split(',').map(s => s.trim()))];
    if (!chats.length || chats.length > 10 || chats.some(s => !/^-?\d+$/.test(s))) throw new Error('chats');
    const prefix = 'Alina · продакшен · внешний монитор\n';
    const timestamp = new Date(now).toISOString();
    for (const chat of chats) this.sql.exec(
      'INSERT INTO outbox (id, chat, text, due, created) VALUES (?, ?, ?, ?, ?)',
      crypto.randomUUID(), chat, `${prefix}${text}\n${timestamp}`, now, now);
  }
  async recordProbe(ok, slot) {
    const now = Date.now();
    const old = this.read('probe', {});
    // Cron retries/manual checks within the same minute do not accelerate the threshold.
    if (!old.slot || slot > old.slot) {
      const next = probeTransition(old, ok);
      if (next.changed) this.enqueue(next.status === 'down'
        ? '🔴 Сайт недоступен: три проверки подряд не прошли. Проверьте HTTPS, nginx и backend.'
        : '🟢 Доступность сайта восстановлена: две успешные проверки подряд.', now);
      const reminder = next.status === 'down' && now - (old.notifiedAt || 0) >= 12 * 3600000;
      if (reminder && !next.changed) this.enqueue('🔴 Напоминание: сайт по-прежнему недоступен.', now);
      this.write('probe', { ...next, slot, checkedAt: now,
        notifiedAt: next.changed || reminder ? now : old.notifiedAt || 0 });
    }
    this.checkHeartbeat(now);
    return this.status();
  }
  async reportDisk(data) {
    const now = Date.now(), old = this.read('disk', { level: 'ok' });
    // A report token cannot be used to flood Telegram by rapidly alternating samples.
    if (old.receivedAt && now - old.receivedAt < 240000) return { accepted: false, retryAfter: 240 };
    const level = diskLevel(data.usedPercent, old.level);
    const changed = level !== old.level;
    const reminder = level !== 'ok' && now - (old.notifiedAt || 0) >= 12 * 3600000;
    if (changed || reminder) {
      const label = { ok: '🟢 Заполнение диска вернулось в норму', warning: '🟠 Мало места на диске', critical: '🔴 Критическое заполнение диска' }[level];
      this.enqueue(`${label}: занято ${data.usedPercent.toFixed(1)}%, свободно ${(data.freeBytes / 1024 ** 3).toFixed(1)} ГиБ.`, now);
    }
    this.write('disk', { ...data, level, receivedAt: now,
      notifiedAt: changed || reminder ? now : old.notifiedAt || 0 });
    this.checkHeartbeat(now);
    return { accepted: true };
  }
  checkHeartbeat(now) {
    const started = this.read('started', now);
    this.write('started', started);
    const disk = this.read('disk');
    const stale = now - (disk?.receivedAt || started) > 20 * 60000;
    const old = this.read('stale', false);
    if (stale !== old) {
      this.enqueue(stale ? '🟠 Более 20 минут нет отчёта о диске. Возможны сбой cron, сети или отключение сервера.'
        : '🟢 Отчёты о состоянии диска снова поступают.', now);
      this.write('stale', stale);
    }
  }
  async test() {
    const now = Date.now();
    if (now - this.read('testAt', 0) < 60000) return { queued: false };
    this.enqueue('✅ Проверка связи: независимый монитор доступности и диска настроен.', now);
    this.write('testAt', now);
    return { queued: true };
  }
  async flush() {
    const now = Date.now();
    this.sql.exec('DELETE FROM outbox WHERE created < ?', now - 7 * 86400000);
    const rows = this.sql.exec('SELECT * FROM outbox WHERE due <= ? ORDER BY created, id LIMIT 10', now).toArray();
    for (const row of rows) {
      // Persist a lease before network I/O; other cron invocations skip this delivery.
      const claimed = this.sql.exec('UPDATE outbox SET due = ?, attempts = attempts + 1 WHERE id = ? AND due <= ? RETURNING id', now + 120000, row.id, now).toArray();
      if (!claimed.length) continue;
      try {
        const response = await fetch(`https://api.telegram.org/bot${this.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: row.chat, text: row.text, disable_web_page_preview: true }),
        });
        this.write('delivery', { checkedAt: Date.now(), httpStatus: response.status, ok: false, code: 'reading_response' });
        const result = JSON.parse(await limitedText(response, 16384));
        this.write('delivery', { checkedAt: Date.now(), httpStatus: response.status, ok: result.ok === true, providerCode: Number(result.error_code) || null });
        if (response.ok && result.ok) this.sql.exec('DELETE FROM outbox WHERE id = ?', row.id);
        else {
          const retry = Math.max(60, Math.min(86400, Number(result.parameters?.retry_after) || 60));
          this.sql.exec('UPDATE outbox SET due = ? WHERE id = ?', now + retry * 1000, row.id);
        }
      } catch {
        const last = this.read('delivery');
        this.write('delivery', { checkedAt: Date.now(), httpStatus: last?.code === 'reading_response' ? last.httpStatus : null, ok: false, code: last?.code === 'reading_response' ? 'invalid_response' : 'network' });
        this.sql.exec('UPDATE outbox SET due = ? WHERE id = ?', now + Math.min(3600000, 60000 * 2 ** Math.min(row.attempts, 6)), row.id);
        console.warn(JSON.stringify({ event: 'monitor_delivery_retry' }));
      }
    }
    return { pending: this.sql.exec('SELECT COUNT(*) AS n FROM outbox').one().n };
  }
  async status() {
    return { delivery: this.read('delivery'), probe: this.read('probe'), disk: this.read('disk'), diskReportMissing: this.read('stale', false),
      pending: this.sql.exec('SELECT COUNT(*) AS n FROM outbox').one().n };
  }
}

export default {
  async fetch(request, env) {
    try {
      const path = new URL(request.url).pathname;
      const disk = path === '/disk' && request.method === 'POST';
      if (!await authorized(request, disk ? env.REPORT_TOKEN : env.ADMIN_TOKEN)) return json({ error: 'unauthorized' }, 401);
      const monitor = env.MONITOR.getByName('alina-preprod');
      if (disk) {
        const data = JSON.parse(await limitedText(request, 1024));
        if (!validateDisk(data)) return json({ error: 'invalid_report' }, 400);
        const result = await monitor.reportDisk(data);
        return json(result, result.accepted ? 200 : 429);
      }
      if (path === '/status' && request.method === 'GET') return json(await monitor.status());
      if (path === '/test' && request.method === 'POST') { const result = await monitor.test(); await monitor.flush(); return json(result); }
      if (path === '/check' && request.method === 'POST') {
        await monitor.recordProbe(await probe(env), Math.floor(Date.now() / 60000));
        await monitor.flush(); return json(await monitor.status());
      }
      return json({ error: 'not_found' }, 404);
    } catch {
      console.error(JSON.stringify({ event: 'monitor_request_failed' }));
      return json({ error: 'monitor_failed' }, 500);
    }
  },
  async scheduled(_controller, env) {
    const monitor = env.MONITOR.getByName('alina-preprod');
    await monitor.recordProbe(await probe(env), Math.floor(Date.now() / 60000));
    await monitor.flush();
    console.log(JSON.stringify({ event: 'monitor_check_completed' }));
  },
};
