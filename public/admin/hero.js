(() => {
  'use strict';
  globalThis.AlinaAdminHero = { create({ request, onUnauthorized, onLibrary, onStudio }) {
    const $ = id => document.getElementById(id);
    if (!$('hero-editor')) return { setAuthenticated() {} };
    const make = (tag, text, cls) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el; };
    let active = false, epoch = 0, loaded = false, busy = false, dirty = false, revision = 0;
    let items = [], library = [], selected = 0, pendingUpload = null, drag = null;
    const selectedPhoto = () => items[selected];
    const key = item => item.id ? `slide-${item.id}` : `gallery-${item.galleryId}`;
    const say = text => { $('hero-status').textContent = text; };
    function controls() {
      $('hero-reload').disabled = !active || busy;
      $('hero-save').disabled = !active || !loaded || !dirty || busy;
      for (const id of ['hero-upload-button', 'hero-reset-crop', 'hero-crop-x', 'hero-crop-y']) $(id).disabled = !active || busy || !loaded;
      $('hero-list').querySelectorAll('button').forEach(button => { button.disabled = busy; });
      $('hero-library').querySelectorAll('button').forEach(button => { button.disabled = busy; });
    }
    function changed() { dirty = true; say('Modifications non enregistrées.'); controls(); }
    function fail(error) {
      if (error.status === 401) { onUnauthorized(); return; }
      say(error.message || 'Connexion interrompue. Réessayez.');
    }
    function preview() {
      const photo = selectedPhoto(), image = $('hero-preview-image'), desktop = $('hero-device').value === 'desktop';
      $('hero-preview').dataset.device = desktop ? 'desktop' : 'mobile';
      if (!photo) { image.removeAttribute('src'); return; }
      if (image.getAttribute('src') !== photo.src) image.src = photo.src;
      const x = photo[desktop ? 'desktopX' : 'mobileX'], y = photo[desktop ? 'desktopY' : 'mobileY'];
      image.style.objectPosition = `${x}% ${y}%`;
      $('hero-crop-x').value = x; $('hero-crop-y').value = y;
    }
    function render() {
      $('hero-list').replaceChildren(...items.map((photo, index) => {
        const card = make('article', undefined, 'hero-slide'); card.dataset.heroKey = key(photo);
        const handle = make('button', '↕', 'hero-drag-handle'); handle.type = 'button'; handle.setAttribute('aria-label', 'Déplacer la photo');
        const choose = make('button', undefined, 'hero-choose'); choose.type = 'button'; choose.setAttribute('aria-pressed', String(index === selected));
        const image = make('img'); image.src = photo.src; image.alt = ''; image.draggable = false; image.loading = 'lazy';
        const number = make('span', String(index + 1)); number.setAttribute('data-no-i18n', ''); choose.append(image, number);
        choose.addEventListener('click', () => { selected = index; render(); });
        const actions = make('div', undefined, 'hero-slide-actions');
        const remove = make('button', 'Retirer', 'text-button'); remove.type = 'button';
        remove.addEventListener('click', () => {
          if (busy) return;
          if (items.length <= 1) { say('Gardez au moins une photo.'); return; }
          items.splice(index, 1); selected = Math.min(selected, items.length - 1); changed(); render();
        });
        actions.append(remove); card.append(handle, choose, actions); return card;
      }));
      preview(); controls();
    }
    function move(from, to) {
      if (busy || from === to || to < 0 || to >= items.length) return;
      const selection = key(selectedPhoto());
      const [photo] = items.splice(from, 1); items.splice(to, 0, photo);
      selected = items.findIndex(item => key(item) === selection); changed(); render();
    }
    function add(photo) {
      if (busy) return;
      if (items.length >= 24) { say('Le diaporama contient déjà 24 photos.'); return; }
      if (items.some(item => item.galleryId === photo.id)) { say('Cette photo est déjà dans le diaporama.'); return; }
      items.push({ galleryId: photo.id, src: photo.src.startsWith('/') ? photo.src : `/${photo.src}`, width: photo.width, height: photo.height, mobileX: 50, mobileY: 50, desktopX: 50, desktopY: 43 });
      selected = items.length - 1; changed(); render();
    }
    function renderLibrary() {
      $('hero-library').replaceChildren(...library.map(photo => {
        const button = make('button', undefined, 'photo-card'); button.type = 'button'; button.setAttribute('aria-label', 'Ajouter au diaporama');
        const image = make('img'); image.src = photo.src.startsWith('/') ? photo.src : `/${photo.src}`; image.alt = ''; image.loading = 'lazy';
        button.append(image); button.addEventListener('click', () => add(photo)); return button;
      })); controls();
    }
    async function load() {
      if (!active || busy) return;
      const version = ++epoch; busy = true; say('Chargement…'); controls();
      try {
        const [config, catalogue] = await Promise.all([request('hero'), request('gallery')]);
        if (!active || version !== epoch) return;
        items = config.items; revision = config.revision; library = catalogue.items; selected = 0; dirty = false; loaded = true;
        say(''); render(); renderLibrary();
      } catch (error) { if (active && version === epoch) fail(error); }
      finally { if (version === epoch) { busy = false; controls(); } }
    }
    function show(section) {
      $('hero-editor').hidden = section !== 'hero';
      $('gallery-library').hidden = section !== 'library';
      $('studio-editor').hidden = section !== 'studio';
      for (const name of ['library', 'hero', 'studio'])
        $(`gallery-${name}-tab`).setAttribute('aria-pressed', String(section === name));
      if (section === 'hero' && !loaded) load();
      else if (section === 'library' && active) onLibrary();
      else if (section === 'studio' && active) onStudio();
    }
    $('gallery-hero-tab').addEventListener('click', () => show('hero'));
    $('gallery-library-tab').addEventListener('click', () => show('library'));
    $('gallery-studio-tab').addEventListener('click', () => show('studio'));
    $('hero-reload').addEventListener('click', () => { if (!dirty || confirm(globalThis.AlinaAdminI18n?.translate('Abandonner les modifications non enregistrées ?') || 'Abandonner les modifications non enregistrées ?')) load(); });
    $('hero-device').addEventListener('change', preview);
    for (const [id, axis] of [['hero-crop-x', 'X'], ['hero-crop-y', 'Y']]) $(id).addEventListener('input', () => {
      if (!selectedPhoto() || busy) return;
      selectedPhoto()[($('hero-device').value === 'desktop' ? 'desktop' : 'mobile') + axis] = Number($(id).value); changed(); preview();
    });
    $('hero-reset-crop').addEventListener('click', () => {
      if (!selectedPhoto() || busy) return;
      const mode = $('hero-device').value; selectedPhoto()[mode + 'X'] = 50; selectedPhoto()[mode + 'Y'] = mode === 'desktop' ? 43 : 50; changed(); preview();
    });
    const list = $('hero-list');
    list.addEventListener('pointerdown', event => {
      if (busy || event.button > 0 || !event.target.closest('.hero-drag-handle')) return;
      const card = event.target.closest('[data-hero-key]'); if (!card) return;
      drag = { id: event.pointerId, key: card.dataset.heroKey, y: event.clientY };
      list.setPointerCapture(event.pointerId); event.preventDefault();
    });
    list.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId || Math.abs(event.clientY - drag.y) < 6) return;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-hero-key]');
      if (!target || !list.contains(target)) return;
      move(items.findIndex(item => key(item) === drag.key), items.findIndex(item => key(item) === target.dataset.heroKey));
      drag.y = event.clientY;
    });
    const finish = event => { if (drag?.id === event.pointerId) drag = null; };
    list.addEventListener('pointerup', finish); list.addEventListener('pointercancel', finish); list.addEventListener('lostpointercapture', finish);
    $('hero-save').addEventListener('click', async () => {
      if (!active || !dirty || busy) return;
      const version = epoch; busy = true; say('Enregistrement…'); controls();
      try {
        const result = await request('hero', { revision, items: items.map(photo => ({ ...(photo.id ? { id: photo.id } : { galleryId: photo.galleryId }), mobileX: photo.mobileX, mobileY: photo.mobileY, desktopX: photo.desktopX, desktopY: photo.desktopY })) }, 'PUT');
        if (!active || version !== epoch) return;
        items = result.items; revision = result.revision; dirty = false; selected = Math.min(selected, items.length - 1); say('Diaporama enregistré.'); render();
      } catch (error) { if (active && version === epoch) fail(error); }
      finally { if (version === epoch) { busy = false; controls(); } }
    });
    async function sendUpload() {
      if (!active || !pendingUpload || busy) return;
      const version = epoch; busy = true; say('Ajout en cours…'); controls();
      const data = new FormData(); data.set('photo', pendingUpload.file); data.set('uploadId', pendingUpload.id);
      try {
        const result = await request('gallery', data);
        if (!active || version !== epoch) return;
        library = [result.item, ...library.filter(photo => photo.id !== result.item.id)]; pendingUpload = null;
        busy = false; add(result.item); renderLibrary();
      } catch (error) {
        if (active && version === epoch) { fail(error); if (pendingUpload) { const retry = make('button', 'Réessayer', 'text-button'); retry.type = 'button'; retry.addEventListener('click', sendUpload); $('hero-status').append(' ', retry); } }
      } finally { if (version === epoch) { busy = false; controls(); } }
    }
    $('hero-upload-button').addEventListener('click', () => { if (!busy && loaded) $('hero-upload').click(); });
    $('hero-upload').addEventListener('change', () => {
      const file = $('hero-upload').files?.[0]; $('hero-upload').value = '';
      if (!file || busy || !active) return;
      if (items.length >= 24) { say('Le diaporama contient déjà 24 photos.'); return; }
      if (!(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.type) || ((!file.type || file.type === 'application/octet-stream') && /\.hei[cf]$/i.test(file.name))) || file.size > 20 * 1024 ** 2) { say('Utilisez une photo JPG, PNG, WebP ou HEIC de 20 Mo maximum.'); return; }
      pendingUpload = { file, id: crypto.randomUUID() }; sendUpload();
    });
    window.addEventListener('beforeunload', event => { if (active && dirty) { event.preventDefault(); event.returnValue = ''; } });
    return { setAuthenticated(value) {
      active = value;
      if (!value) {
        epoch++; busy = false; loaded = false; dirty = false; revision = 0; items = []; library = []; pendingUpload = null; drag = null; selected = 0;
        list.replaceChildren(); $('hero-library').replaceChildren(); $('hero-preview-image').removeAttribute('src'); $('hero-upload').value = ''; say(''); show('library'); controls();
      } else if (!$('hero-editor').hidden && !loaded) load();
    } };
  } };
})();
