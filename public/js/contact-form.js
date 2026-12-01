(() => {
  'use strict';
  const triggers = [...document.querySelectorAll('[data-contact-form]')];
  const dialog = document.getElementById('contact-dialog');
  const successDialog = document.getElementById('contact-success-dialog');
  if (!triggers.length || !dialog || typeof dialog.showModal !== 'function') return;
  let activeTrigger = triggers[0];
  const form = dialog.querySelector('form');
  const telephone = globalThis.AlinaPhone?.bind(form);
  const submit = form.querySelector('[type="submit"]');
  const status = dialog.querySelector('[role="status"]');
  const phone = document.getElementById('phone');
  const fileInput = form.querySelector('[type="file"]');
  const fileList = form.querySelector('[data-contact-files]');
  const requiredFields = [...form.querySelectorAll('[required]')];
  let selectedFiles = [], turnstileSiteKey = '';
  const MAX_BYTES = 5 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
  let enabled = false, busy = false, turnstileRequired = false, version = 0, requestId = crypto.randomUUID();
  const translate = text => globalThis.AlinaI18n?.translate(text) || text;
  const validateText = field => {
    if (!['name', 'email', 'topic', 'message'].includes(field.name)) return;
    const value = field.value.trim();
    field.setCustomValidity(!value ? translate('Veuillez remplir ce champ.') :
      field.minLength > 0 && value.length < field.minLength ?
        translate(`Veuillez saisir au moins ${field.minLength} caractères.`) : '');
  };
  const lock = value => {
    document.documentElement.classList.toggle('contact-form-open', value);
    document.body.classList.toggle('contact-form-open', value);
    phone?.classList.toggle('contact-form-open', value);
  };
  const message = (text, error = false) => {
    status.textContent = text; status.dataset.error = String(error);
  };
  const security = globalThis.AlinaTurnstile?.create(form.querySelector('[data-contact-turnstile]'), state => {
    updateSubmit();
    if (dialog.open && !busy) message(state.message, state.error === true);
  });
  const updateSubmit = () => {
    submit.disabled = busy || !enabled || (turnstileRequired && !security?.ready());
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
      remove.setAttribute('aria-label', 'Retirer l’image');
      remove.disabled = busy;
      remove.addEventListener('click', () => {
        if (busy) return;
        selectedFiles.splice(index, 1); requestId = crypto.randomUUID(); renderFiles();
      });
      item.append(name, remove); fileList.append(item);
    });
  };
  const reset = () => {
    security?.close(); turnstileRequired = false; enabled = false;
    form.reset(); telephone?.reset(); selectedFiles = []; renderFiles();
    for (const field of requiredFields) {
      field.setCustomValidity(''); field.removeAttribute('aria-invalid');
    }
    message(''); requestId = crypto.randomUUID();
  };
  const restore = () => {
    const open = dialog.open || successDialog?.open;
    lock(Boolean(open));
    if (!open) activeTrigger.focus({ preventScroll: true });
  };
  successDialog?.querySelector('[data-contact-success-close]').addEventListener('click', () => successDialog.close());
  successDialog?.addEventListener('close', restore);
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
    if (unique.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) return message('10 Mo maximum au total.', true);
    selectedFiles = unique; requestId = crypto.randomUUID(); renderFiles(); message('');
  });
  for (const trigger of triggers) trigger.addEventListener('click', async event => {
    event.preventDefault();
    activeTrigger = trigger;
    if (dialog.open) return;
    const openedVersion = ++version;
    reset();
    dialog.showModal(); lock(true);
    submit.disabled = true;
    if (busy) { message('Envoi de votre demande…'); return; }
    message('Vérification de la disponibilité…');
    try {
      const response = await fetch('/api/contact/config', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const config = await response.json();
      if (openedVersion !== version || !dialog.open) return;
      enabled = config.enabled === true;
      turnstileRequired = config.turnstile?.required === true;
      turnstileSiteKey = config.turnstile?.siteKey || '';
      updateSubmit();
      message(enabled ? '' : 'Le formulaire sera disponible prochainement. Vous pouvez contacter Alina sur WhatsApp ou Instagram.');
      if (enabled) {
        if (turnstileRequired && !security) throw new Error('Turnstile unavailable');
        await security?.open(config.turnstile || { required: false });
        updateSubmit();
      }
    } catch {
      if (openedVersion !== version || !dialog.open) return;
      enabled = false; updateSubmit();
      message('Le formulaire est temporairement indisponible. Vous pouvez contacter Alina sur WhatsApp ou Instagram.', true);
    }
  });
  dialog.querySelector('[data-contact-close]').addEventListener('click', () => dialog.close());
  // Backdrop events target the dialog too; check coordinates to preserve clicks inside its padding.
  const outside = event => {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom);
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
  dialog.addEventListener('pointercancel', () => { pressedOutside = false; });
  dialog.addEventListener('click', event => {
    if (pressedOutside && outside(event)) dialog.close();
    pressedOutside = false;
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) { ++version; reset(); }
    restore();
  });
  form.addEventListener('input', event => {
    if (!busy) requestId = crypto.randomUUID();
    if (requiredFields.includes(event.target)) {
      validateText(event.target);
      event.target.setAttribute('aria-invalid', String(!event.target.checkValidity()));
    }
  });
  document.addEventListener('alina:languagechange', () => {
    if (dialog.open && turnstileRequired && !busy) security?.open({ required: true, siteKey: turnstileSiteKey });
  });
  form.addEventListener('invalid', event => event.target.setAttribute('aria-invalid', 'true'), true);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!enabled || busy) return;
    if (turnstileRequired && !security?.ready()) return message('Veuillez terminer la vérification de sécurité.', true);
    for (const field of requiredFields) validateText(field);
    telephone?.validate();
    if (!form.reportValidity()) return;
    const sendingVersion = version;
    busy = true; submit.disabled = true; submit.setAttribute('aria-busy', 'true');
    message('Envoi de votre demande…');
    const data = new FormData(form);
    data.delete('images'); data.delete('cf-turnstile-response');
    data.delete('phoneCode'); data.delete('phoneNumber');
    data.set('requestId', requestId);
    selectedFiles.forEach(file => data.append('images', file));
    if (fileInput) fileInput.disabled = true;
    renderFiles();
    try {
      const response = await fetch('/api/contact', {
        method: 'POST', headers: {
          'X-Requested-With': 'XMLHttpRequest',
          ...(turnstileRequired ? { 'X-Turnstile-Token': security.token() } : {}),
        },
        body: data, signal: AbortSignal.timeout(selectedFiles.length ? 60000 : 20000),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 413) throw new Error('Les fichiers sont trop volumineux (10 Mo maximum au total).');
        if (response.status === 422) throw new Error(result.message && !result.errors ? result.message : 'Vérifiez vos coordonnées, votre message et vos images.');
        throw new Error(result.message || 'Envoi impossible. Veuillez réessayer.');
      }
      if (version === sendingVersion && dialog.open) dialog.close();
      successDialog.showModal(); lock(true);
    } catch (error) {
      message(error.name === 'TimeoutError' ? 'La réponse tarde à arriver. Réessayez sans modifier votre message pour éviter un doublon.' : error.message || 'Connexion interrompue. Veuillez réessayer.', true);
    } finally {
      if (dialog.open && version === sendingVersion) security?.refresh();
      busy = false;
      updateSubmit(); submit.removeAttribute('aria-busy');
      if (fileInput) fileInput.disabled = false; renderFiles();
    }
  });
})();
