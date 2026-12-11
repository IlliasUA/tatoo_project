(() => {
  'use strict';
  let timer, busy = false, navigating = false;
  async function check() {
    clearTimeout(timer);
    if (document.visibilityState === 'hidden' || busy || navigating) return;
    busy = true;
    try {
      const response = await fetch('/api/site/status', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
      if (response.ok) {
        const state = await response.json();
        if (typeof state.maintenance === 'boolean' && state.maintenance !== document.body.hasAttribute('data-maintenance-page')) {
          navigating = true; location.reload(); return;
        }
      }
    } catch { /* A temporary network error must not trigger a reload loop. */ }
    finally { busy = false; if (!navigating && document.visibilityState !== 'hidden') timer = setTimeout(check, 30000); }
  }
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  check();
})();
