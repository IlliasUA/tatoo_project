(() => {
  'use strict';
  const dialog = document.getElementById('privacy-dialog');
  const opener = document.querySelector('[data-privacy-open]');
  if (!dialog || !opener || typeof dialog.show !== 'function') return;
  const storageKey = 'alina-analytics-consent-v3';
  const cookieName = 'alina_analytics_consent';
  const lifetime = 180 * 24 * 60 * 60 * 1000;
  let previousFocus;
  const valid = raw => {
    try {
      const value = JSON.parse(raw);
      if (value.version !== 3 || !['granted', 'denied'].includes(value.analytics) ||
          !Number.isFinite(value.timestamp) || value.timestamp > Date.now() ||
          Date.now() - value.timestamp >= lifetime) return null;
      return value;
    } catch { return null; }
  };
  const read = () => {
    const records = [];
    try { records.push(valid(localStorage.getItem(storageKey))); } catch {}
    try {
      const raw = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`));
      if (raw) records.push(valid(decodeURIComponent(raw.slice(cookieName.length + 1))));
    } catch {}
    // A cookie can be newer if localStorage writes were blocked. Refusal wins a timestamp tie.
    return records.filter(Boolean).sort((a, b) => b.timestamp - a.timestamp || (a.analytics === 'denied' ? -1 : 1))[0] || null;
  };
  let decision = read();
  const persist = analytics => {
    decision = { version: 3, analytics, timestamp: Date.now() };
    const raw = JSON.stringify(decision);
    try { localStorage.setItem(storageKey, raw); } catch {}
    try {
      document.cookie = `${cookieName}=${encodeURIComponent(raw)}; Path=/; Max-Age=${lifetime / 1000}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    } catch {}
  };
  const start = () => window.AlinaAnalytics?.setConsent(decision?.analytics === 'granted');
  const revoke = () => window.AlinaAnalytics?.setConsent(false);
  const open = (automatic = false) => {
    if (dialog.open) return;
    previousFocus = document.activeElement;
    dialog.show();
    // An automatic banner must not take keyboard focus away from the page.
    if (automatic) previousFocus?.focus({ preventScroll: true });
  };
  const choose = analytics => {
    persist(analytics);
    dialog.close();
    if (analytics === 'granted') start(); else revoke();
  };
  const dismiss = () => {
    if (!decision) choose('denied'); else dialog.close();
  };
  opener.addEventListener('click', () => open());
  for (const link of dialog.querySelectorAll('[data-privacy-policy]')) link.addEventListener('click', () => dialog.close());
  for (const button of dialog.querySelectorAll('[data-analytics-choice]')) {
    button.addEventListener('click', () => choose(button.dataset.analyticsChoice));
  }
  dialog.querySelector('[data-privacy-close]').addEventListener('click', dismiss);
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener('close', () => previousFocus?.focus({ preventScroll: true }));
  const synchronize = () => {
    const latest = read();
    decision = latest;
    if (latest?.analytics === 'granted') start();
    else {
      revoke();
      if (!latest) open(true);
    }
  };
  window.addEventListener('storage', event => { if (event.key === storageKey || event.key === null) synchronize(); });
  window.addEventListener('pageshow', event => { if (event.persisted) synchronize(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') synchronize(); });
  if (decision?.analytics === 'denied') revoke();
  if (decision?.analytics === 'granted') start();
  else if (!decision) open(true);
})();
