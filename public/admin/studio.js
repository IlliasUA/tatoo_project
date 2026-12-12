(() => {
  'use strict';
  globalThis.AlinaAdminStudio = { create({ request, onUnauthorized }) {
    const $ = id => document.getElementById(id);
    if (!$('studio-list')) return { setAuthenticated() {}, load() {} };
    let active = false, epoch = 0, items = [], busy = false, replaceId = null;
    const make = (tag, text, cls) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el; };
    const say = text => { $('studio-status').textContent = text; };
    function fail(error) { if (error.status === 401) { onUnauthorized(); return; } say(error.message || 'Connexion interrompue. Réessayez.'); }
    function render() {
      $('studio-add').disabled = busy || !active || items.length >= 30;
      $('studio-list').replaceChildren(...items.map((video, index) => {
        const row = make('div', undefined, 'media-order-row'); row.dataset.mediaId = String(video.id);
        const handle = make('button', '↕', 'media-drag-handle'); handle.type = 'button'; handle.disabled = busy;
        handle.setAttribute('aria-label', `Maintenir et déplacer la vidéo nº ${index + 1}`);
        handle.addEventListener('keydown', event => { if (!busy && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); move(index, index + (event.key === 'ArrowUp' ? -1 : 1)); } });
        const preview = make('div', undefined, 'media-order-preview');
        const image = make('img'); image.src = `/${video.poster}`; image.alt = ''; image.loading = 'lazy';
        const number = make('span', String(index + 1), 'media-order-number'); number.setAttribute('data-no-i18n', ''); preview.append(image, number);
        const title = make('strong', `Vidéo nº ${index + 1}`, 'media-order-title');
        const actions = make('div', undefined, 'media-controls');
        const replace = make('button', 'Remplacer', 'text-button'); replace.type = 'button'; replace.disabled = busy;
        replace.addEventListener('click', () => { replaceId = video.id; $('studio-upload').click(); });
        const remove = make('button', 'Supprimer', 'text-button'); remove.type = 'button'; remove.disabled = busy;
        remove.addEventListener('click', () => destroy(video));
        actions.append(replace, remove); row.append(handle, preview, title, actions); return row;
      }));
    }
    async function load() {
      if (!active || busy) return;
      const version = epoch; say('Chargement…');
      try { const result = await request('studio/videos'); if (!active || version !== epoch) return; items = result.items; say(''); render(); }
      catch (error) { if (active && version === epoch) fail(error); }
    }
    async function move(from, to) {
      if (busy || to < 0 || to >= items.length) return;
      const reordered = [...items], [video] = reordered.splice(from, 1); reordered.splice(to, 0, video);
      return saveOrder(reordered.map(item => item.id));
    }
    async function saveOrder(ids) {
      if (busy) return;
      busy = true; render(); say('Enregistrement…'); const version = epoch;
      try { const result = await request('studio/videos/order', { ids }, 'PUT'); if (active && version === epoch) { items = result.items; say('Ordre enregistré.'); } }
      catch (error) { if (active && version === epoch) fail(error); }
      finally { busy = false; if (active) render(); }
    }
    globalThis.AlinaAdminMediaOrder?.attach($('studio-list'), {
      busy: () => busy || !active,
      onDrop: ids => saveOrder(ids.map(Number)),
      onCancel: render,
      relabel: rows => rows.forEach((row, index) => {
        row.querySelector('.media-order-number').textContent = String(index + 1);
        row.querySelector('.media-order-title').textContent = `Vidéo nº ${index + 1}`;
        row.querySelector('.media-drag-handle').setAttribute('aria-label', `Maintenir et déplacer la vidéo nº ${index + 1}`);
      }),
    });
    async function destroy(video) {
      if (busy || !confirm('Supprimer cette mini-vidéo ?')) return;
      busy = true; render(); const version = epoch;
      try { await request(`studio/videos/${video.id}`, { confirmation: String(video.id) }, 'DELETE'); if (active && version === epoch) { items = items.filter(item => item.id !== video.id); say('Vidéo supprimée.'); } }
      catch (error) { if (active && version === epoch) fail(error); }
      finally { busy = false; if (active) render(); }
    }
    $('studio-add').addEventListener('click', () => { if (!busy) { replaceId = null; $('studio-upload').click(); } });
    $('studio-upload').addEventListener('change', async () => {
      const file = $('studio-upload').files?.[0], target = replaceId;
      $('studio-upload').value = ''; replaceId = null;
      if (!file || busy || !active) return;
      if (!/\.(mp4|mov)$/i.test(file.name) || file.size > 20 * 1024 ** 2) { say('Choisissez une vidéo MP4 ou MOV de 20 Mo maximum.'); return; }
      const data = new FormData(); data.set('video', file); data.set('uploadId', crypto.randomUUID()); if (target) data.set('replaceId', String(target));
      busy = true; render(); say('Conversion et enregistrement…'); const version = epoch;
      try { const result = await request('studio/videos', data); if (!active || version !== epoch) return;
        if (target) items = items.map(item => item.id === target ? result.item : item); else items.push(result.item);
        say(target ? 'Vidéo remplacée.' : 'Vidéo ajoutée.');
      } catch (error) { if (active && version === epoch) fail(error); }
      finally { busy = false; if (active) render(); }
    });
    return { load, setAuthenticated(value) { active = value; epoch++; if (!value) { items = []; say(''); render(); } } };
  } };
})();
