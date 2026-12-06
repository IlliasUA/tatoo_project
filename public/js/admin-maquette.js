(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const themeKey = 'alina-admin-preview-theme';
  function setTheme(theme) {
    const site = theme === 'site';
    document.documentElement.dataset.theme = site ? 'site' : 'light';
    $('theme-toggle').setAttribute('aria-pressed', String(site));
    const label = site ? 'Utiliser le fond clair' : 'Utiliser le fond du site';
    $('theme-toggle').setAttribute('aria-label', label); $('theme-toggle').title = label;
    $('theme-icon').setAttribute('href', site ? '#moon' : '#sun');
    try { localStorage.setItem(themeKey, site ? 'site' : 'light'); } catch { /* Optional display preference. */ }
  }
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem(themeKey) || 'light'; } catch { /* Default light background. */ }
  setTheme(savedTheme);
  $('theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'site' ? 'light' : 'site'));
  function tab(name) {
    document.querySelectorAll('[data-tab]').forEach(button => { if (button.dataset.tab === name) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
    document.querySelectorAll('[data-panel]').forEach(panel => { panel.hidden = panel.id !== name; });
    if (name === 'messages') { $('message-detail').hidden = true; $('message-list').hidden = false; }
  }
  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => tab(button.dataset.tab)));
  document.querySelectorAll('[data-period]').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('[data-period]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    $('chart-period').textContent = button.dataset.period;
  }));
  const examples = [
    { name: 'Exemple · Camille', topic: 'Projet de tatouage', text: 'Bonjour Alina, j’aimerais imaginer un tatouage floral pour mon avant-bras. Est-ce possible d’en discuter ensemble ?', sent: true, date: '04 déc. 2026', received: '14:27', time: '14:28' },
    { name: 'Exemple · Alex', topic: 'Une question sur la formation', text: 'Bonjour, je souhaite en savoir plus sur votre formation personnalisée et les prochaines disponibilités.', sent: false, date: '04 déc. 2026', received: '11:42', time: '11:42' },
    { name: 'Exemple · Léa', topic: 'Maquillage permanent', text: 'Bonjour Alina, je voudrais quelques renseignements sur le maquillage permanent des sourcils.', sent: true, date: '03 déc. 2026', received: '18:04', time: '18:05' },
  ];
  const make = (tag, text, className) => { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; };
  const render = (filter = 'all') => {
    $('message-list').replaceChildren(...examples.filter(item => filter === 'all' || (filter === 'sent' ? item.sent : !item.sent)).map(item => {
      const row = make('button', null, 'message-row'); row.type = 'button';
      const summary = make('span', null, 'message-summary'); summary.append(make('span', item.name, 'message-name'), make('span', item.topic, 'message-topic'), make('span', item.text, 'message-snippet'));
      const right = make('span', null, 'message-right'); right.append(make('span', item.sent ? 'Envoyé' : 'Non envoyé', `status-pill${item.sent ? '' : ' failed'}`), make('span', item.date, 'message-date'), make('span', item.time, 'message-time'));
      row.append(summary, right); row.addEventListener('click', () => {
        $('detail-name').textContent = item.name; $('detail-topic').textContent = item.topic; $('detail-text').textContent = item.text;
        $('detail-badge').textContent = item.sent ? 'Envoyé' : 'Non envoyé'; $('detail-badge').className = `status-pill${item.sent ? '' : ' failed'}`;
        $('detail-received').textContent = `${item.date} · ${item.received}`;
        $('message-detail').hidden = false; $('message-list').hidden = true; $('detail-name').focus();
      }); return row;
    }));
  };
  document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('[data-filter]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    $('message-detail').hidden = true; $('message-list').hidden = false; render(button.dataset.filter);
  }));
  $('back-messages').addEventListener('click', () => { $('message-detail').hidden = true; $('message-list').hidden = false; });
  let toastTimer;
  function toast(text, tone = 'neutral') { clearTimeout(toastTimer); $('toast').textContent = text; $('toast').dataset.tone = tone; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500); }
  $('demo-delete').addEventListener('click', () => toast('Maquette : aucun message supprimé.'));
  $('exit-preview').addEventListener('click', () => { location.href = '/admin/'; });
  const files = ['reel-preview-01.webp', 'reel-preview-02.webp', 'reel-preview-03.webp', 'reel-preview-04.jpg', 'reel-preview-05.webp', 'reel-preview-06.jpg'];
  // Only this preview's in-memory state changes. The website catalogue is never written.
  let photos = files.map((filename, index) => ({ id: index + 1, src: `/images/${filename}`, home: true, local: false }));
  let nextPhotoId = photos.length + 1, selectedPhotoId = null;
  const photoButtons = new Map();
  const selectedPhoto = () => photos.find(photo => photo.id === selectedPhotoId);
  const locationLabel = photo => photo.home ? 'Sur l’accueil' : 'Galerie uniquement';
  function showPlacement() {
    const photo = selectedPhoto(); if (!photo) return;
    $('selected-photo').src = photo.src; $('selected-photo').hidden = false;
    $('photo-location').textContent = photo.home ? 'Visible sur la page d’accueil' : 'Visible uniquement dans la galerie';
    $('photo-location').className = `location-label${photo.home ? ' on-home' : ''}`;
    $('toggle-home-photo').textContent = photo.home ? 'Retirer de l’accueil' : 'Afficher sur l’accueil';
    $('photo-actions').hidden = false; $('photo-placement').hidden = false; $('photo-delete-confirm').hidden = true;
  }
  function renderGallery() {
    photoButtons.clear();
    $('gallery-grid').replaceChildren(...photos.map((photo, index) => {
      const card = make('button', null, 'photo-card'); card.type = 'button';
      card.setAttribute('aria-label', `Photographie ${index + 1} — ${locationLabel(photo)}`);
      const image = make('img'); image.src = photo.src; image.alt = `Réalisation d’Alina ${index + 1}`; image.loading = 'lazy';
      const badge = make('small', locationLabel(photo), `photo-badge${photo.home ? ' on-home' : ''}`);
      const dots = make('span', '···'); dots.setAttribute('aria-hidden', 'true'); card.append(image, badge, dots);
      card.addEventListener('click', () => { selectedPhotoId = photo.id; showPlacement(); $('photo-dialog').showModal(); });
      photoButtons.set(photo.id, card); return card;
    }));
  }
  $('close-photo').addEventListener('click', () => $('photo-dialog').close());
  $('photo-dialog').addEventListener('close', () => {
    $('selected-photo').removeAttribute('src');
    (photoButtons.get(selectedPhotoId) || $('add-photo')).focus();
  });
  $('toggle-home-photo').addEventListener('click', () => {
    const photo = selectedPhoto(); if (!photo) return;
    photo.home = !photo.home; showPlacement(); renderGallery();
    toast(photo.home ? 'Ajoutée à l’accueil dans la maquette.' : 'Retirée de l’accueil. Conservée dans la galerie de la maquette.');
  });
  $('delete-photo').addEventListener('click', () => {
    const photo = selectedPhoto(); if (!photo) return;
    $('photo-actions').hidden = true; $('photo-placement').hidden = true;
    $('photo-delete-description').textContent = photo.home ? 'Supprimer cette photo de la galerie et de l’accueil ?' : 'Supprimer cette photo de la galerie ?';
    $('photo-delete-confirm').hidden = false; $('cancel-photo-delete').focus();
  });
  $('cancel-photo-delete').addEventListener('click', () => { showPlacement(); $('delete-photo').focus(); });
  $('confirm-photo-delete').addEventListener('click', () => {
    const photo = selectedPhoto(); if (!photo) return;
    photos = photos.filter(item => item.id !== photo.id); renderGallery(); $('photo-dialog').close();
    if (photo.local) URL.revokeObjectURL(photo.src);
    toast('Photo supprimée de la galerie.', 'deleted');
  });
  $('add-photo').addEventListener('click', () => $('photo-upload').click());
  $('photo-upload').addEventListener('change', async () => {
    const file = $('photo-upload').files?.[0]; $('photo-upload').value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 ** 2) {
      toast('Choisissez une photo JPG, PNG ou WebP de moins de 20 Mo.'); return;
    }
    const src = URL.createObjectURL(file);
    try { const image = new Image(); image.src = src; await image.decode(); }
    catch { URL.revokeObjectURL(src); toast('Cette photo ne peut pas être ouverte.'); return; }
    const photo = { id: nextPhotoId++, src, home: false, local: true }; photos.unshift(photo); renderGallery();
    toast('Photo ajoutée à la galerie.', 'success');
  });
  renderGallery();
  render();
})();
