(() => {
  'use strict';
  let loading;
  function load() {
    if (globalThis.turnstile) return Promise.resolve(globalThis.turnstile);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => { clearTimeout(timer); script.remove(); loading = null; reject(new Error('Turnstile unavailable')); };
      const timer = setTimeout(fail, 15000);
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = () => {
        if (!globalThis.turnstile) return fail();
        clearTimeout(timer); resolve(globalThis.turnstile);
      };
      script.onerror = fail;
      document.head.append(script);
    });
    return loading;
  }
  function create(container, notify) {
    let widget = null, response = '', required = false, active = false, generation = 0;
    const close = () => {
      active = false; generation++; response = ''; required = false;
      if (widget !== null) globalThis.turnstile?.remove(widget);
      widget = null; container.hidden = true;
    };
    const open = async config => {
      close(); active = true; required = config.required === true;
      if (!required) return notify({ ready: true, message: '' });
      const current = generation;
      container.hidden = false;
      notify({ ready: false, message: 'Vérification de sécurité…' });
      try {
        if (!config.siteKey) throw new Error('Missing site key');
        const api = await load();
        if (!active || current !== generation) return;
        const valid = () => active && current === generation;
        widget = api.render(container, {
          sitekey: config.siteKey, theme: config.theme || 'dark', size: 'flexible', action: config.action || 'contact',
          language: document.documentElement.lang || 'fr', 'response-field': false,
          callback: token => {
            if (!valid()) return;
            response = token;
            notify({ ready: Boolean(token), message: '' });
          },
          'expired-callback': () => {
            if (!valid()) return;
            response = '';
            notify({ ready: false, message: 'La vérification a expiré. Veuillez la recommencer.' });
            api.reset(widget);
          },
          'error-callback': () => {
            if (!valid()) return true;
            response = '';
            notify({ ready: false, error: true, message: 'La vérification de sécurité est indisponible. Réessayez plus tard.' });
            return true;
          },
        });
      } catch {
        if (active && current === generation) notify({ ready: false, error: true, message: 'La vérification de sécurité est indisponible. Réessayez plus tard.' });
      }
    };
    const refresh = () => {
      if (!active || !required || widget === null) return;
      response = '';
      notify({ ready: false, message: 'Vérification de sécurité…' });
      globalThis.turnstile.reset(widget);
    };
    return { open, close, refresh, ready: () => !required || Boolean(response), token: () => response };
  }
  globalThis.AlinaTurnstile = { create };
})();
