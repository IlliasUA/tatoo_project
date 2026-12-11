(() => {
  'use strict';
  globalThis.AlinaAdminMaintenance = { create({ request, onUnauthorized, onSettings }) {
    const $ = id => document.getElementById(id);
    const dialog = $('maintenance-dialog');
    if (!dialog) return { setAuthenticated() {}, refresh() {} };
    let active = false, epoch = 0, state = null, busy = false, timer, desired;
    function controls() {
      $('maintenance-toggle').disabled = !active || busy || !state;
      $('maintenance-refresh').disabled = !active || busy;
      $('maintenance-confirm').disabled = busy;
      $('maintenance-cancel').disabled = busy;
    }
    function render() {
      $('maintenance-state').textContent = state ? (state.enabled ? 'Site temporairement fermé' : 'Site ouvert aux visiteurs') : 'État du site indisponible';
      $('maintenance-state').dataset.closed = String(Boolean(state?.enabled));
      $('maintenance-toggle').textContent = state?.enabled ? 'Ouvrir le site' : 'Fermer le site temporairement';
      $('maintenance-banner').hidden = !active || !state?.enabled;
      controls();
    }
    function failure(error) {
      if (error.status === 401) { onUnauthorized(); return; }
      $('maintenance-status').textContent = error.message || 'État du site indisponible. Réessayez.';
    }
    async function refresh() {
      clearTimeout(timer);
      if (!active || busy) return;
      const version = epoch;
      busy = true; controls();
      try {
        const result = await request('maintenance');
        if (!active || version !== epoch) return;
        if (typeof result.maintenance?.enabled !== 'boolean') throw new Error('État du site indisponible. Réessayez.');
        state = result.maintenance; $('maintenance-status').textContent = ''; render();
      } catch (error) {
        if (active && version === epoch) { state = null; render(); failure(error); }
      } finally {
        if (version === epoch) { busy = false; controls(); if (active) timer = setTimeout(refresh, 30000); }
      }
    }
    $('maintenance-toggle').addEventListener('click', () => {
      if (!active || busy || !state) return;
      desired = !state.enabled;
      $('maintenance-dialog-title').textContent = desired ? 'Fermer temporairement le site ?' : 'Rouvrir le site aux visiteurs ?';
      $('maintenance-dialog-text').textContent = desired ? 'Les visiteurs verront une page de maintenance et les nouvelles demandes seront suspendues. Vous pourrez continuer à modifier le site dans l’administration.' : 'Le contenu du site sera de nouveau visible et les visiteurs pourront envoyer leurs demandes.';
      $('maintenance-confirm').textContent = desired ? 'Confirmer la fermeture' : 'Confirmer l’ouverture';
      dialog.showModal(); $('maintenance-cancel').focus();
    });
    $('maintenance-confirm').addEventListener('click', async () => {
      if (!active || busy || !dialog.open || typeof desired !== 'boolean') return;
      const version = epoch;
      busy = true; clearTimeout(timer); controls(); $('maintenance-status').textContent = 'Modification en cours…';
      try {
        const result = await request('maintenance', { enabled: desired, confirmation: desired ? 'close-site' : 'open-site' }, 'PUT');
        if (!active || version !== epoch) return;
        if (typeof result.maintenance?.enabled !== 'boolean') throw new Error('Modification impossible. L’état du site doit être vérifié.');
        state = result.maintenance; render(); $('maintenance-status').textContent = state.enabled ? 'Le site est en maintenance. L’administration reste accessible.' : 'Le site est de nouveau ouvert.';
      } catch (error) {
        if (active && version === epoch) { state = null; render(); failure(error); }
      } finally {
        if (version === epoch) { busy = false; dialog.close(); controls(); if (active) timer = setTimeout(refresh, 30000); }
      }
    });
    $('maintenance-cancel').addEventListener('click', () => { if (!busy) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    $('maintenance-refresh').addEventListener('click', refresh);
    $('maintenance-manage').addEventListener('click', onSettings);
    return { refresh, setAuthenticated(value) {
      active = value;
      if (!value) {
        epoch++; clearTimeout(timer); busy = false; state = null; desired = undefined;
        if (dialog.open) dialog.close(); $('maintenance-status').textContent = ''; render();
      } else refresh();
    } };
  } };
})();
