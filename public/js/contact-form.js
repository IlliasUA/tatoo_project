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
  const validationFields = [...form.querySelectorAll('[required], [name="email"], [name="phoneCode"], [name="phoneNumber"], [name="instagram"]')];
  const contactMethod = form.elements.contactMethod;
  const channelFields = {
    email: form.elements.email,
    whatsapp: form.elements.phoneNumber,
    instagram: form.elements.instagram,
  };
  const errorNodes = new Map(validationFields.map(field =>
    [field, form.querySelector(`[data-contact-error="${field.name}"]`)]));
  if (fileInput) errorNodes.set(fileInput, form.querySelector('[data-contact-error="images"]'));
  const serverErrors = new Map();
  let selectedFiles = [], turnstileSiteKey = '';
  const MAX_BYTES = 5 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
  let enabled = false, busy = false, turnstileRequired = false, version = 0, requestId = crypto.randomUUID();
  const translate = text => globalThis.AlinaI18n?.translate(text) || text;
  const textFieldNames = ['name', 'email', 'topic', 'message', 'instagram'];
  const syncContactMethod = () => {
    const method = contactMethod.value;
    for (const wrapper of form.querySelectorAll('[data-contact-channel]')) {
      const selected = wrapper.dataset.contactChannel === method;
      wrapper.hidden = !selected;
      for (const field of wrapper.querySelectorAll('input, select')) {
        if (field.type !== 'hidden') field.disabled = !selected;
      }
    }
    form.elements.email.required = method === 'email';
    form.elements.instagram.required = method === 'instagram';
    form.elements.phoneCode.required = method === 'whatsapp';
    form.elements.phoneNumber.required = method === 'whatsapp';
    for (const field of Object.values(channelFields)) {
      if (field !== channelFields[method]) {
        field.setCustomValidity('');
        paintError(field, '');
      }
    }
  };
  const textError = field => {
    const value = field.value.trim();
    return !value && field.required ? 'Veuillez remplir ce champ.' :
      value && field.minLength > 0 && value.length < field.minLength ?
        `Veuillez saisir au moins ${field.minLength} caractères.` :
      field.maxLength > 0 && value.length > field.maxLength ?
        `Veuillez saisir au maximum ${field.maxLength} caractères.` :
      value && field.name === 'email' && (field.validity.typeMismatch || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value)) ?
        'Indiquez une adresse e-mail valide.' : '';
  };
  const validateText = field => {
    if (textFieldNames.includes(field.name)) field.setCustomValidity(translate(textError(field)));
  };
  const paintError = (field, text, checked = false) => {
    const node = errorNodes.get(field);
    field.setAttribute('aria-invalid', String(Boolean(text)));
    if (checked && !text && field.value?.trim() && field.validity.valid) field.setAttribute('data-valid', 'true');
    else field.removeAttribute('data-valid');
    if (!node) return;
    node.textContent = text; node.hidden = !text;
    const descriptions = new Set((field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    if (text) descriptions.add(node.id); else descriptions.delete(node.id);
    if (descriptions.size) field.setAttribute('aria-describedby', [...descriptions].join(' '));
    else field.removeAttribute('aria-describedby');
  };
  const fieldMessage = field => {
    if (field.validity.valid) return '';
    if (field.validity.valueMissing) return translate('Veuillez remplir ce champ.');
    if (field.name === 'email' && field.validity.typeMismatch) return translate('Indiquez une adresse e-mail valide.');
    return field.validationMessage || translate('Vérifiez ce champ.');
  };
  const validateField = field => {
    validateText(field);
    if (['phoneCode', 'phoneNumber'].includes(field.name)) telephone?.validate();
    if (serverErrors.has(field)) field.setCustomValidity(translate(serverErrors.get(field)));
    paintError(field, fieldMessage(field), true);
    updateSubmit();
  };
  const phoneCountry = form.querySelector('[data-phone-country]');
  const lastValues = new Map();
  let autofillTimer;
  let lastCountry = '';
  const syncFilledFields = () => {
    const changed = new Set(validationFields.filter(field => lastValues.get(field) !== field.value));
    const phoneChanged = [...changed].some(field => ['phoneCode', 'phoneNumber'].includes(field.name)) ||
      (phoneCountry?.value || '') !== lastCountry;
    if (phoneChanged) {
      if (telephone?.sync) telephone.sync(); else telephone?.validate();
      for (const field of validationFields) {
        if (['phoneCode', 'phoneNumber'].includes(field.name)) changed.add(field);
      }
      lastCountry = phoneCountry?.value || '';
    }
    if (changed.size && !busy) requestId = crypto.randomUUID();
    for (const field of changed) {
      lastValues.set(field, field.value);
      serverErrors.delete(field);
      if (textFieldNames.includes(field.name) && field.validity.customError) field.setCustomValidity('');
      if (errorNodes.get(field)?.hidden === false) paintError(field, '');
      field.removeAttribute('aria-invalid');
      const valid = Boolean(field.value.trim()) && field.validity.valid &&
        (!textFieldNames.includes(field.name) || !textError(field));
      if (valid) {
        field.setAttribute('data-valid', 'true'); field.setAttribute('aria-invalid', 'false');
      } else field.removeAttribute('data-valid');
    }
    updateSubmit();
  };
  const watchAutofill = () => {
    clearInterval(autofillTimer);
    // Some browsers/password managers change values without firing input/change.
    // Read values only while the dialog is visible; update only changed fields.
    autofillTimer = setInterval(() => {
      if (dialog.open && !busy && document.visibilityState !== 'hidden') syncFilledFields();
    }, 200);
    syncFilledFields();
  };
  const lock = value => {
    document.documentElement.classList.toggle('contact-form-open', value);
    document.body.classList.toggle('contact-form-open', value);
    phone?.classList.toggle('contact-form-open', value);
  };
  const message = (text, error = false) => {
    status.textContent = text; status.dataset.error = String(error);
  };
  let storageBlocked = false;
  const storageMessage = () => {
    message(translate('Le stockage est temporairement indisponible. Contactez Alina directement :'), true);
    for (const [label, href] of [
      ['WhatsApp', 'https://api.whatsapp.com/send/?phone=33781689669&text&type=phone_number&app_absent=0'],
      ['Instagram', 'https://www.instagram.com/alynaa_beauty/'],
    ]) {
      const link = document.createElement('a');
      link.textContent = label; link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      status.append(' ', link);
    }
  };
  const security = globalThis.AlinaTurnstile?.create(form.querySelector('[data-contact-turnstile]'), state => {
    updateSubmit();
    if (dialog.open && !busy && !storageBlocked) message(state.message, state.error === true);
  });
  const updateSubmit = () => {
    if (contactMethod.value === 'whatsapp') telephone?.validate();
    const requiredComplete = ['email', 'whatsapp', 'instagram'].includes(contactMethod.value) &&
      validationFields.every(field => field.disabled || (field.validity.valid &&
        (!textFieldNames.includes(field.name) || !textError(field))));
    submit.disabled = busy || !enabled || !requiredComplete || (turnstileRequired && !security?.ready());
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
    clearInterval(autofillTimer);
    security?.close(); turnstileRequired = false; enabled = false;
    form.reset(); telephone?.reset(); selectedFiles = []; renderFiles();
    syncContactMethod();
    serverErrors.clear();
    for (const field of validationFields) {
      field.setCustomValidity(''); paintError(field, ''); field.removeAttribute('aria-invalid');
      lastValues.set(field, field.value);
    }
    lastCountry = phoneCountry?.value || '';
    if (fileInput) { paintError(fileInput, ''); fileInput.removeAttribute('aria-invalid'); }
    storageBlocked = false; message(''); requestId = crypto.randomUUID();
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
    const reject = text => { paintError(fileInput, translate(text)); message(text, true); };
    if (unique.length > 3) return reject('Vous pouvez joindre 3 images maximum.');
    if (unique.some(file => !/\.(jpe?g|png|webp)$/i.test(file.name) || (file.type && !['image/jpeg','image/png','image/webp'].includes(file.type)))) return reject('Formats acceptés : JPG, PNG et WebP.');
    if (unique.some(file => !file.size || file.size > MAX_BYTES)) return reject('Chaque image doit peser au maximum 5 Mo et ne doit pas être vide.');
    if (unique.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) return reject('10 Mo maximum au total.');
    paintError(fileInput, '');
    selectedFiles = unique; requestId = crypto.randomUUID(); renderFiles(); message('');
  });
  for (const trigger of triggers) trigger.addEventListener('click', async event => {
    event.preventDefault();
    activeTrigger = trigger;
    if (dialog.open) return;
    const openedVersion = ++version;
    reset();
    dialog.showModal(); lock(true); watchAutofill();
    globalThis.AlinaAnalytics?.track('form_open');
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
  form.addEventListener('input', () => {
    if (!busy) requestId = crypto.randomUUID();
    syncFilledFields();
  });
  form.addEventListener('focusout', event => {
    const field = event.target;
    if (validationFields.includes(field)) validateField(field);
  });
  form.addEventListener('change', () => {
    syncContactMethod();
    syncFilledFields();
    updateSubmit();
  });
  document.addEventListener('alina:languagechange', () => {
    for (const field of validationFields) {
      if (field.getAttribute('aria-invalid') === 'true') validateField(field);
    }
    updateSubmit();
    if (dialog.open && turnstileRequired && !busy) security?.open({ required: true, siteKey: turnstileSiteKey });
  });
  form.addEventListener('invalid', event => event.target.setAttribute('aria-invalid', 'true'), true);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!enabled || busy) return;
    if (turnstileRequired && !security?.ready()) return message('Veuillez terminer la vérification de sécurité.', true);
    syncFilledFields();
    for (const field of validationFields) validateText(field);
    if (contactMethod.value === 'whatsapp') telephone?.validate();
    for (const [field, text] of serverErrors) field.setCustomValidity(translate(text));
    for (const field of validationFields) paintError(field, fieldMessage(field), true);
    const firstInvalid = validationFields.find(field => !field.validity.valid);
    if (firstInvalid) {
      message(translate('Veuillez corriger les champs indiqués.'), true);
      firstInvalid.focus();
      return;
    }
    const sendingVersion = version;
    busy = true; submit.disabled = true; submit.setAttribute('aria-busy', 'true');
    message('Envoi de votre demande…');
    const data = new FormData(form);
    data.delete('images'); data.delete('cf-turnstile-response');
    data.delete('phoneCode'); data.delete('phoneNumber');
    for (const method of ['email', 'whatsapp', 'instagram']) {
      if (contactMethod.value !== method) data.delete(method === 'whatsapp' ? 'phone' : method);
    }
    data.set('requestId', requestId);
    selectedFiles.forEach(file => data.append('images', file));
    // Snapshot the payload before disabling controls: disabled fields are excluded from FormData.
    const sendingFields = [...form.querySelectorAll('input, textarea, select')]
      .map(field => ({ field, disabled: Boolean(field.disabled) }));
    const restoreSendingFields = () => {
      for (const { field, disabled } of sendingFields) field.disabled = disabled;
    };
    for (const { field } of sendingFields) field.disabled = true;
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
      restoreSendingFields();
      if (!response.ok) {
        if (response.status === 507) {
          storageBlocked = true;
          throw Object.assign(new Error('Storage unavailable'), { code: 'E_CONTACT_STORAGE' });
        }
        if (response.status === 413) throw new Error('Les fichiers sont trop volumineux (10 Mo maximum au total).');
        if (response.status === 422) {
          const invalidNames = new Set(Array.isArray(result.errors) ? result.errors.map(error => error.field === 'phone' ? 'phoneNumber' : error.field) : []);
          for (const field of validationFields) {
            if (!invalidNames.has(field.name)) continue;
            const text = field.name === 'email' ? 'Indiquez une adresse e-mail valide.' :
              ['phoneCode', 'phoneNumber'].includes(field.name) ? 'Indiquez un numéro de téléphone complet.' : 'Vérifiez ce champ.';
            serverErrors.set(field, text);
            field.setCustomValidity(translate(text)); paintError(field, translate(text));
          }
          validationFields.find(field => invalidNames.has(field.name))?.focus();
          throw new Error(result.message && !result.errors ? result.message : 'Vérifiez vos coordonnées, votre message et vos images.');
        }
        throw new Error(result.message || 'Envoi impossible. Veuillez réessayer.');
      }
      if (version === sendingVersion && dialog.open) dialog.close();
      globalThis.AlinaAnalytics?.track('form_submit', { id: requestId });
      successDialog.showModal(); lock(true);
    } catch (error) {
      if (error.code === 'E_CONTACT_STORAGE') storageMessage();
      else message(error.name === 'TimeoutError' ? 'La réponse tarde à arriver. Réessayez sans modifier votre message pour éviter un doublon.' : error.message || 'Connexion interrompue. Veuillez réessayer.', true);
    } finally {
      restoreSendingFields();
      if (dialog.open && version === sendingVersion) security?.refresh();
      busy = false;
      updateSubmit(); submit.removeAttribute('aria-busy');
      renderFiles();
    }
  });
  // Keep native validation as a fallback if this script fails to initialize.
  form.noValidate = true;
})();
