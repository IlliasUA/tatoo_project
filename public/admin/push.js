(() => {
  'use strict';
  window.AlinaAdminPush = { create({ request }) {
    const panel = document.getElementById('push-settings');
    const enable = document.getElementById('push-enable');
    const disable = document.getElementById('push-disable');
    const test = document.getElementById('push-test');
    const status = document.getElementById('push-status');
    let active = false, epoch = 0, registration = null, config = null, subscription = null, busy = false;
    let operation = Promise.resolve();
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = () => navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
    const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    function render(message) {
      panel.hidden = !active;
      status.textContent = message;
      const available = active && supported() && (!ios || standalone());
      enable.hidden = !available || Boolean(subscription);
      enable.textContent = registration && config?.enabled ? 'Activer les notifications' : 'Réessayer';
      enable.disabled = busy || globalThis.Notification?.permission === 'denied';
      disable.hidden = test.hidden = !available || !subscription;
      disable.disabled = test.disabled = busy;
    }
    function idleMessage() {
      if (subscription) return 'Les notifications sont activées sur cet appareil.';
      if (Notification.permission === 'denied') return 'Notifications bloquées. Autorisez-les dans les réglages de cet appareil.';
      return 'Recevez une notification lorsqu’une nouvelle demande arrive.';
    }
    const decodeKey = key => {
      const encoded = key.replace(/-/g, '+').replace(/_/g, '/');
      return Uint8Array.from(atob(encoded + '='.repeat((4 - encoded.length % 4) % 4)), c => c.charCodeAt(0));
    };
    async function prepare() {
      if (!supported()) { render('Les notifications ne sont pas disponibles sur ce navigateur.'); return; }
      if (ios && !standalone()) { render('Sur iPhone : ajoutez cette page à l’écran d’accueil, puis ouvrez son icône pour activer les notifications.'); return; }
      const version = epoch;
      busy = true; render('Préparation des notifications…');
      try {
        config = await request('push/config');
        if (!active || version !== epoch) return;
        if (!config.enabled) { render('Les notifications ne sont pas encore configurées.'); enable.hidden = true; return; }
        registration = await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/', updateViaCache: 'none' });
        let timer;
        try {
          await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Worker timeout')), 15000); })]);
        } finally { clearTimeout(timer); }
        if (!active || version !== epoch) return;
        subscription = await registration.pushManager.getSubscription();
        if (subscription) await request('push/subscribe', { subscription: subscription.toJSON() });
        if (active && version === epoch) render(idleMessage());
      } catch { if (active && version === epoch) render('Impossible de préparer les notifications. Réessayez.'); }
      finally { busy = false; if (active && version === epoch) { enable.disabled = Notification.permission === 'denied'; disable.disabled = test.disabled = false; } }
    }
    enable.addEventListener('click', () => {
      if (!active || busy) return;
      if (!registration || !config?.enabled) { operation = prepare(); return; }
      const version = epoch;
      busy = true;
      // Subscribe directly inside the tap handler: iPhone requires this user gesture.
      let pending;
      try { pending = registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(config.publicKey) }); }
      catch { busy = false; render('Impossible d’activer les notifications. Réessayez.'); return; }
      render('Activation des notifications…');
      operation = (async () => {
        try {
          subscription = await pending;
          if (!active || version !== epoch) { await subscription.unsubscribe(); subscription = null; return; }
          await request('push/subscribe', { subscription: subscription.toJSON() });
          if (active && version === epoch) render(idleMessage());
        } catch {
          if (subscription) { try { await subscription.unsubscribe(); } catch { /* Retry can clean up this subscription. */ } }
          subscription = null;
          if (active && version === epoch) render(Notification.permission === 'denied' ? 'Notifications bloquées. Autorisez-les dans les réglages de cet appareil.' : 'Impossible d’activer les notifications. Réessayez.');
        } finally { busy = false; if (active && version === epoch) { enable.disabled = Notification.permission === 'denied'; disable.disabled = test.disabled = false; } }
      })();
    });
    disable.addEventListener('click', () => {
      if (!active || busy || !subscription) return;
      busy = true; render('Désactivation des notifications…');
      operation = (async () => {
        try {
          await request('push/unsubscribe', { endpoint: subscription.endpoint });
          await subscription.unsubscribe(); subscription = null;
          render('Les notifications sont désactivées sur cet appareil.');
        } catch { render('Impossible de désactiver les notifications. Réessayez.'); }
        finally { busy = false; enable.disabled = false; disable.disabled = test.disabled = false; }
      })();
    });
    test.addEventListener('click', () => {
      if (!active || busy || !subscription) return;
      busy = true; render('Envoi du test…');
      operation = request('push/test', { endpoint: subscription.endpoint }).then(() => render('Notification de test en attente. Elle arrivera dans quelques instants.'))
        .catch(() => render('Impossible d’envoyer le test. Réessayez.'))
        .finally(() => { busy = false; disable.disabled = test.disabled = false; });
    });
    return {
      setAuthenticated(value) { if (active === value) return; active = value; epoch++; panel.hidden = !active; if (active) operation = prepare(); },
      async endpointForLogout() {
        await operation;
        if (!subscription && 'serviceWorker' in navigator) {
          try { registration ||= await navigator.serviceWorker.getRegistration('/admin/'); subscription = await registration?.pushManager.getSubscription(); } catch { /* Continue normal logout. */ }
        }
        return subscription?.endpoint || null;
      },
      async clearAfterLogout() { if (subscription) { try { await subscription.unsubscribe(); } catch { /* Server has already removed it. */ } } subscription = null; },
    };
  } };
})();
