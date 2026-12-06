(() => {
  'use strict';
  const topics = { tattoo: 'Tatouage', permanent: 'Maquillage permanent', formation: 'Formation', other: 'Autre' };
  const states = { new: 'Nouvelle', in_progress: 'En cours', closed: 'Clôturée' };
  const mailStates = { pending: 'En attente', sending: 'En cours d’envoi', sent: 'Transmise au service d’envoi', failed: 'Nouvelle tentative prévue', needs_attention: 'À vérifier' };
  const date = value => value ? new Date(value).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const errorLabel = code => {
    if (!code) return '—';
    if (/^provider_http_\d{3}$/.test(code)) return `Service d’envoi : HTTP ${code.slice(-3)}`;
    return { attachment_unavailable: 'Image de référence indisponible', worker_interrupted: 'Envoi interrompu', provider_unreachable: 'Service d’envoi indisponible', provider_invalid_response: 'Réponse du service illisible', provider_timeout: 'Délai du service d’envoi dépassé', delivery_state_unavailable: 'État de livraison indisponible' }[code] || 'Erreur technique d’envoi';
  };
  globalThis.AlinaAdminRequests = { create({ request, onUnauthorized }) {
    const $ = id => document.getElementById(id);
    const workspace = $('requests-workspace'), cards = document.querySelector('#dashboard > .sections');
    const listView = $('requests-list-view'), detailView = $('request-detail-view'), filters = $('requests-filters');
    const dialog = $('delete-request-dialog');
    let active = false, page = 1, pages = 1, generation = 0, current = null, deleting = false;
    function node(tag, text, className) { const result = document.createElement(tag); if (text !== undefined) result.textContent = text; if (className) result.className = className; return result; }
    function status(text, error = false) { $('requests-status').textContent = text; $('requests-status').dataset.error = String(error); }
    function clear() {
      generation++; current = null; $('requests-list').replaceChildren(); $('request-detail').replaceChildren();
      if (dialog.open) dialog.close(); $('delete-description').textContent = '';
    }
    function fail(error) {
      if (error.status === 401) { clear(); onUnauthorized(); }
      else status(error.message || 'Connexion interrompue. Réessayez.', true);
    }
    function setBusy(value) {
      filters.querySelectorAll('input, select, button').forEach(field => { field.disabled = value; });
      $('previous-page').disabled = value || page <= 1; $('next-page').disabled = value || page >= pages;
      listView.setAttribute('aria-busy', String(value));
    }
    async function load() {
      if (!active) return;
      const version = ++generation; status('Chargement…'); setBusy(true);
      const query = new URLSearchParams(new FormData(filters)); query.set('page', String(page));
      try {
        const result = await request(`requests?${query}`); if (!active || version !== generation) return;
        page = result.page; pages = result.pages;
        const selected = $('filter-status').value;
        $('filter-status').replaceChildren(new Option('Tous les états', ''), ...result.statuses.map(value => new Option(states[value] || value, value)));
        $('filter-status').value = selected;
        $('requests-count').textContent = `${result.total} demande${result.total === 1 ? '' : 's'}`;
        $('page-label').textContent = `${page} / ${pages}`;
        $('requests-list').replaceChildren(...result.items.map(item => {
          const card = node('article', undefined, 'request-card');
          const heading = node('h3', item.name);
          const button = node('button', 'Voir la demande', 'secondary'); button.type = 'button';
          button.addEventListener('click', () => show(item.id));
          card.append(heading, node('p', `${topics[item.topic] || item.topic} · ${date(item.created_at)}`), node('p', states[item.status] || item.status, 'badge'), node('p', mailStates[item.notification_status] || 'État inconnu'), button);
          return card;
        }));
        status(result.items.length ? '' : 'Aucune demande pour ces filtres.');
      } catch (error) { if (version === generation) fail(error); }
      finally { if (version === generation) setBusy(false); }
    }
    async function show(id) {
      const version = ++generation; current = null; $('request-detail').replaceChildren(); status('Chargement de la demande…');
      listView.hidden = true; detailView.hidden = false; $('delete-request').disabled = true;
      try {
        const item = await request(`requests/${encodeURIComponent(id)}`); if (!active || version !== generation) return;
        current = item;
        const title = node('h3', item.name); title.id = 'request-detail-title'; title.tabIndex = -1;
        const fields = node('dl', undefined, 'request-fields');
        const add = (label, value) => fields.append(node('dt', label), node('dd', value || '—'));
        add('Reçue le (heure de Paris)', date(item.created_at)); add('Sujet', topics[item.topic] || item.topic);
        add('État', states[item.status] || item.status); add('E-mail', item.email); add('Téléphone', item.phone); add('Instagram', item.instagram);
        add('Notification e-mail', mailStates[item.notification_status] || 'État inconnu'); add('Tentatives', String(item.notification_attempts));
        if (item.notification_status === 'sent') add('Transmise le', date(item.notified_at));
        if (item.notification_error_code) add('Dernier problème', errorLabel(item.notification_error_code));
        if (item.notification_next_attempt_at) add('Prochaine tentative', date(item.notification_next_attempt_at));
        if (item.notification_stop_reason) add('Arrêt automatique', item.notification_stop_reason === 'attempts_exhausted' ? 'Nombre maximal de tentatives atteint' : 'Délai de nouvelles tentatives dépassé');
        const message = node('p', item.message, 'request-message');
        const images = node('div', undefined, 'request-images');
        item.attachments.forEach((file, index) => {
          const link = node('a'); link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
          link.setAttribute('aria-label', `Ouvrir l’image de référence ${index + 1}`);
          const image = node('img'); image.src = file.url; image.alt = `Image de référence ${index + 1}`; image.loading = 'lazy';
          link.append(image); images.append(link);
        });
        $('request-detail').append(title, fields, node('h4', 'Message'), message, node('h4', 'Images de référence'), item.attachments.length ? images : node('p', 'Aucune image jointe.'), node('p', '« Transmise » signifie que le service d’envoi a accepté l’e-mail, sans confirmer sa réception dans la boîte du destinataire.', 'help'));
        $('delete-request').disabled = item.notification_status === 'sending';
        status(item.notification_status === 'sending' ? 'Suppression indisponible pendant l’envoi de l’e-mail.' : ''); title.focus();
      } catch (error) { if (version === generation) fail(error); }
    }
    $('open-requests').addEventListener('click', () => {
      if (!active) return; cards.hidden = true; workspace.hidden = false; listView.hidden = false; detailView.hidden = true;
      $('requests-heading').focus(); load();
    });
    $('close-requests').addEventListener('click', () => { clear(); workspace.hidden = true; cards.hidden = false; $('open-requests').focus(); });
    $('back-to-requests').addEventListener('click', () => { current = null; $('request-detail').replaceChildren(); detailView.hidden = true; listView.hidden = false; load(); $('requests-heading').focus(); });
    filters.addEventListener('submit', event => { event.preventDefault(); page = 1; load(); });
    $('reset-filters').addEventListener('click', () => { filters.reset(); page = 1; load(); });
    $('previous-page').addEventListener('click', () => { if (page > 1) { page--; load(); } });
    $('next-page').addEventListener('click', () => { if (page < pages) { page++; load(); } });
    $('delete-request').addEventListener('click', () => {
      if (!current || deleting) return;
      $('delete-description').textContent = `${current.name} — ${date(current.created_at)}`; dialog.showModal(); $('cancel-delete').focus();
    });
    $('cancel-delete').addEventListener('click', () => { if (!deleting) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (deleting) event.preventDefault(); });
    $('confirm-delete').addEventListener('click', async () => {
      if (!current || deleting) return; deleting = true;
      const id = current.id, version = generation;
      $('confirm-delete').disabled = true; $('cancel-delete').disabled = true;
      try {
        const result = await request(`requests/${encodeURIComponent(id)}`, { confirmation: id }, 'DELETE');
        if (!active || version !== generation) return;
        dialog.close(); $('delete-description').textContent = ''; current = null; $('request-detail').replaceChildren();
        detailView.hidden = true; listView.hidden = false; page = 1; await load();
        status(result.pendingFiles ? 'Demande supprimée. La suppression des images sera réessayée automatiquement.' : 'Demande et images supprimées.'); $('requests-heading').focus();
      } catch (error) { if (version === generation) { dialog.close(); fail(error); } }
      finally { deleting = false; $('confirm-delete').disabled = false; $('cancel-delete').disabled = false; }
    });
    return { setAuthenticated(value) { active = value; if (!value) { clear(); workspace.hidden = true; cards.hidden = false; status(''); } } };
  } };
})();
