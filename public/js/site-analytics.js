(() => {
  'use strict';
  const page = ({ '/': 'home', '/index.html': 'home', '/portfolio': 'portfolio', '/portfolio.html': 'portfolio', '/maquillage-permanent': 'permanent', '/maquillage-permanent.html': 'permanent', '/formation': 'formation', '/formation.html': 'formation', '/mentions-legales': 'legal', '/mentions-legales.html': 'legal' })[location.pathname];
  if (!page) return;
  let consent = false, config = null, queue = [], timer, starting = false, viewed = false;
  let forgetting = Promise.resolve();
  function forgetVisitor() {
    forgetting = fetch('/api/analytics/forget', { method: 'POST', credentials: 'same-origin', keepalive: true, signal: AbortSignal.timeout(8000) }).catch(() => {});
  }
  const sessionKey = 'alina-analytics-visit-v2';
  function source() {
    // Never transmit a referrer URL or arbitrary UTM value.
    let candidate = new URLSearchParams(location.search).get('utm_source')?.toLowerCase();
    const known = ['instagram', 'facebook', 'google', 'bing'];
    if (known.includes(candidate)) return candidate;
    try {
      const host = new URL(document.referrer).hostname.toLowerCase();
      if (host === location.hostname) return 'direct';
      for (const name of known) if (host === `${name}.com` || host.endsWith(`.${name}.com`) || (name === 'google' && /^([a-z]+\.)?google\.[a-z.]+$/.test(host))) return name;
      return 'other';
    } catch { return 'direct'; }
  }
  function allowed() { return consent && config?.enabled === true && document.visibilityState !== 'prerender'; }
  function flush() {
    clearTimeout(timer); timer = null;
    if (!allowed()) { queue = []; return; }
    const events = queue.splice(0, 10); if (!events.length) return;
    // keepalive allows navigation to Instagram/WhatsApp without blocking it.
    fetch('/api/analytics/events', { method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }), signal: AbortSignal.timeout(8000),
    }).catch(() => { /* Statistics never interrupt the site; no background retries after consent withdrawal. */ });
    if (queue.length) timer = setTimeout(flush, 1000);
  }
  function track(event, extra = {}) {
    if (!allowed()) return;
    const item = { id: extra.id || crypto.randomUUID(), event, page };
    if (event === 'visit') item.source = source();
    if (event === 'gallery_open') item.photo = Number(extra.photo);
    queue.push(item); if (queue.length >= 10) flush(); else if (!timer) timer = setTimeout(flush, 1000);
  }
  function visit() {
    const now = Date.now(); let value;
    try { value = JSON.parse(sessionStorage.getItem(sessionKey)); } catch { /* Optional visit continuity */ }
    if (!value || typeof value.id !== 'string' || !Number.isFinite(value.last) || now < value.last || now - value.last >= 1800000) value = { id: crypto.randomUUID(), last: now };
    value.last = now;
    try { sessionStorage.setItem(sessionKey, JSON.stringify(value)); } catch { /* Each page becomes a separate visit when storage is blocked. */ }
    track('visit', { id: value.id });
    if (!viewed) { track('page_view'); viewed = true; }
  }
  async function start() {
    if (!consent || starting) return;
    starting = true;
    try {
      await forgetting;
      if (!consent) return;
      const response = await fetch('/api/analytics/config', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      config = response.ok ? await response.json() : null;
      if (!consent) { forgetVisitor(); return; }
      if (allowed()) visit();
    } catch { config = null; } finally { starting = false; }
  }
  function setConsent(value) {
    const changed = consent !== value; consent = value;
    if (!consent) { forgetVisitor(); clearTimeout(timer); timer = null; queue = []; config = null; viewed = false; try { sessionStorage.removeItem(sessionKey); } catch {} }
    else if (changed) start();
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]'); if (!link || !allowed()) return;
    try {
      const url = new URL(link.href, location.href), host = url.hostname.toLowerCase();
      if (host === 'instagram.com' || host.endsWith('.instagram.com')) track('instagram_click');
      else if (host === 'wa.me' || host === 'whatsapp.com' || host.endsWith('.whatsapp.com') || url.protocol === 'whatsapp:') track('whatsapp_click');
      else return;
      flush();
    } catch { /* Ignore malformed links. */ }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else if (allowed()) visit(); });
  window.addEventListener('pageshow', event => { if (event.persisted && consent) { viewed = false; start(); } });
  window.AlinaAnalytics = { track, setConsent };
})();
