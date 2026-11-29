(() => {
  'use strict';
  const triggers = [...document.querySelectorAll('[data-contact-form]')];
  const dialog = document.getElementById('contact-dialog');
  if (!triggers.length || !dialog || typeof dialog.showModal !== 'function') return;
  let activeTrigger = triggers[0];
  const form = dialog.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const status = dialog.querySelector('[role="status"]');
  const phone = document.getElementById('phone');
  const fileInput = form.querySelector('[type="file"]');
  const fileList = form.querySelector('[data-contact-files]');
  let selectedFiles = [];
  const MAX_BYTES = 5 * 1024 * 1024;
  let enabled = false, busy = false, sent = false, requestId = crypto.randomUUID();
  const lock = value => {
    document.documentElement.classList.toggle('contact-form-open', value);
    document.body.classList.toggle('contact-form-open', value);
    phone?.classList.toggle('contact-form-open', value);
  };
  const message = (text, error = false) => {
    status.textContent = text; status.dataset.error = String(error);
  };
  const renderFiles = () => {
    if (!fileList) return;
    fileList.replaceChildren();
    selectedFiles.forEach((file, index) => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(1)} Mo)`;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = '×';
      remove.setAttribute('aria-label', `Retirer ${file.name}`);
      remove.disabled = busy;
      remove.addEventListener('click', () => {
        if (busy) return;
        selectedFiles.splice(index, 1); requestId = crypto.randomUUID(); renderFiles();
      });
      item.append(name, remove); fileList.append(item);
    });
  };
  fileInput?.addEventListener('change', () => {
    const added = Array.from(fileInput.files || []);
    fileInput.value = '';
    if (busy) return;
    const unique = [...selectedFiles];
    for (const file of added) {
      if (!unique.some(existing => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified)) unique.push(file);
    }
    if (unique.length > 3) return message('Vous pouvez joindre 3 images maximum.', true);
    if (unique.some(file => !/\.(jpe?g|png|webp)$/i.test(file.name) || (file.type && !['image/jpeg','image/png','image/webp'].includes(file.type)))) return message('Formats acceptés : JPG, PNG et WebP.', true);
    if (unique.some(file => !file.size || file.size > MAX_BYTES)) return message('Chaque image doit peser au maximum 5 Mo et ne doit pas être vide.', true);
    if (unique.reduce((sum, file) => sum + file.size, 0) > 3 * MAX_BYTES) return message('15 Mo maximum au total.', true);
    selectedFiles = unique; requestId = crypto.randomUUID(); renderFiles(); message('');
  });
  for (const trigger of triggers) trigger.addEventListener('click', async event => {
    event.preventDefault();
    activeTrigger = trigger;
    if (sent) { form.reset(); selectedFiles = []; renderFiles(); sent = false; requestId = crypto.randomUUID(); }
    dialog.showModal(); lock(true);
    if (busy) return;
    submit.disabled = true;
    message('Vérification de la disponibilité…');
    try {
      const response = await fetch('/api/contact/config', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const config = await response.json();
      enabled = config.enabled === true;
      submit.disabled = !enabled;
      message(enabled ? '' : 'Le formulaire sera disponible prochainement. Vous pouvez contacter Alina sur WhatsApp ou Instagram.');
    } catch {
      enabled = false;
      message('Le formulaire est temporairement indisponible. Vous pouvez contacter Alina sur WhatsApp ou Instagram.', true);
    }
  });
  dialog.querySelector('[data-contact-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { lock(false); activeTrigger.focus({ preventScroll: true }); });
  form.addEventListener('input', () => { if (!busy) requestId = crypto.randomUUID(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!enabled || busy || !form.reportValidity()) return;
    busy = true; submit.disabled = true; submit.setAttribute('aria-busy', 'true');
    message('Envoi de votre demande…');
    const data = new FormData(form);
    data.delete('images');
    data.set('requestId', requestId);
    selectedFiles.forEach(file => data.append('images', file));
    if (fileInput) fileInput.disabled = true;
    renderFiles();
    try {
      const response = await fetch('/api/contact', {
        method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: data, signal: AbortSignal.timeout(selectedFiles.length ? 60000 : 20000),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 413) throw new Error('Les fichiers sont trop volumineux (15 Mo maximum au total).');
        if (response.status === 422) throw new Error(result.message && !result.errors ? result.message : 'Vérifiez vos coordonnées, votre message et vos images.');
        throw new Error(result.message || 'Envoi impossible. Veuillez réessayer.');
      }
      sent = true; form.reset(); selectedFiles = []; renderFiles();
      message('Votre demande a bien été enregistrée. Alina vous répondra par e-mail.');
    } catch (error) {
      message(error.name === 'TimeoutError' ? 'La réponse tarde à arriver. Réessayez sans modifier votre message pour éviter un doublon.' : error.message || 'Connexion interrompue. Veuillez réessayer.', true);
    } finally {
      busy = false; submit.disabled = sent || !enabled; submit.removeAttribute('aria-busy');
      if (fileInput) fileInput.disabled = false; renderFiles();
    }
  });
})();
