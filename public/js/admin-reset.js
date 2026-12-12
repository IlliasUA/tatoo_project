(() => {
  'use strict';
  // Fragment never reaches the server or HTTP logs. Keep it only in this page's memory.
  let token = new URLSearchParams(location.hash.slice(1)).get('token') || '';
  history.replaceState(null, '', location.pathname);
  const form = document.getElementById('reset-form');
  const button = document.getElementById('reset-submit');
  const status = document.getElementById('reset-status');
  const themeButton = document.getElementById('reset-theme');
  for (const toggle of form.querySelectorAll('.password-toggle')) {
    const input = document.getElementById(toggle.getAttribute('aria-controls'));
    toggle.addEventListener('click', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(visible));
      toggle.setAttribute('aria-label', visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      toggle.querySelector('use').setAttribute('href', visible ? '#eye' : '#eye-off');
    });
  }
  let csrf = '', busy = false, required = true, captchaConfig = null;
  function theme(value) {
    document.documentElement.dataset.theme = value;
    themeButton.textContent = value === 'light' ? '☀' : '☾';
    try { localStorage.setItem('alina-admin-preferred-theme', value); } catch { /* Optional preference */ }
  }
  let preferred = 'light';
  try { preferred = localStorage.getItem('alina-admin-preferred-theme') || 'light'; } catch { /* Default */ }
  theme(preferred === 'site' ? 'site' : 'light');
  themeButton.addEventListener('click', () => theme(document.documentElement.dataset.theme === 'light' ? 'site' : 'light'));
  const captcha = globalThis.AlinaTurnstile?.create(document.getElementById('reset-turnstile'), state => {
    button.disabled = busy || !csrf || !token || !state.ready;
    document.getElementById('reset-security-status').textContent = state.message || '';
  });
  async function request(path, data) {
    let response;
    try { response = await fetch(`/api/admin/${path}`, {
      method: data ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15000),
      headers: data ? { 'Content-Type': 'application/json', 'X-Admin-CSRF': csrf } : {},
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    } catch { throw new Error('Connexion interrompue. Réessayez.'); }
    let result;
    try { result = await response.json(); } catch { throw new Error('Le serveur est indisponible.'); }
    if (!response.ok) throw Object.assign(new Error(result.message || 'Le serveur est indisponible.'), { status: response.status });
    return result;
  }
  if (!/^[a-f0-9]{64}$/.test(token)) {
    token = ''; form.hidden = true; status.textContent = 'Ce lien est invalide. Demandez un nouveau lien de réinitialisation.';
    return;
  }
  request('session').then(session => {
    csrf = session.csrfToken; required = session.turnstile.required; captchaConfig = session.turnstile;
    captcha?.open({ ...session.turnstile, action: 'admin_reset', theme: document.documentElement.dataset.theme === 'site' ? 'dark' : 'light' });
    button.disabled = required && !captcha?.ready();
  }).catch(() => { status.textContent = 'Connexion impossible. Rouvrez le lien reçu par e-mail pour réessayer.'; });
  document.addEventListener?.('alina:adminlanguagechange', () => { if (captchaConfig && token && !busy) captcha?.open({ ...captchaConfig, action: 'admin_reset', theme: document.documentElement.dataset.theme === 'site' ? 'dark' : 'light' }); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !csrf || !token || (required && !captcha?.ready()) || !form.reportValidity()) return;
    if (form.elements.password.value !== form.elements.passwordConfirmation.value) {
      status.textContent = 'Les deux mots de passe doivent être identiques.'; return;
    }
    const data = { token, password: form.elements.password.value, passwordConfirmation: form.elements.passwordConfirmation.value, turnstileToken: captcha?.token() };
    busy = true; for (const field of form.elements) field.disabled = true;
    try {
      const result = await request('reset-password', data);
      token = ''; csrf = ''; form.reset(); form.hidden = true; captcha?.close(); status.textContent = result.message;
    } catch (error) {
      if (error.status === 403) { csrf = ''; status.textContent = 'Session expirée. Rouvrez le lien reçu par e-mail pour réessayer.'; }
      else status.textContent = error.message || 'Réessayez plus tard.';
    }
    finally {
      busy = false; for (const field of form.elements) field.disabled = false;
      captcha?.refresh(); button.disabled = !token || !csrf || (required && !captcha?.ready());
    }
  });
})();
