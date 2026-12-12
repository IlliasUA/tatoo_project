(() => {
  'use strict';
  const form = document.getElementById('login-form');
  const login = document.getElementById('login-panel');
  const dashboard = document.getElementById('dashboard');
  const submit = document.getElementById('login-submit');
  const logout = document.getElementById('logout');
  const status = document.getElementById('status');
  const retry = document.getElementById('retry');
  const forgot = document.getElementById('forgot-form');
  const forgotSubmit = document.getElementById('forgot-submit');
  const forgotToggle = document.getElementById('forgot-toggle');
  const passwordToggle = document.getElementById('password-toggle');
  const recoveryWait = document.getElementById('recovery-wait');
  let retryAt = 0, recoveryTimer = null;
  const captchaContainer = document.getElementById('admin-turnstile');
  let csrf = '', busy = false, recovering = false, captchaConfig = { required: false };
  const captcha = captchaContainer && globalThis.AlinaTurnstile?.create(captchaContainer, state => {
    updateButtons();
    document.getElementById('admin-security-status').textContent = state.message || '';
  });
  function captchaReady() { return !captchaConfig.required || Boolean(captcha?.ready()); }
  function updateButtons() {
    submit.disabled = busy || !csrf || !captchaReady();
    if (forgotSubmit) forgotSubmit.disabled = submit.disabled || Date.now() < retryAt;
  }
  function setPasswordVisible(visible) {
    form.elements.password.type = visible ? 'text' : 'password';
    passwordToggle?.setAttribute('aria-pressed', String(visible));
    passwordToggle?.setAttribute('aria-label', visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
    document.getElementById('password-visibility-icon')?.setAttribute('href', visible ? '#eye-off' : '#eye');
  }
  passwordToggle?.addEventListener('click', () => setPasswordVisible(form.elements.password.type !== 'text'));
  function updateRecoveryWait() {
    clearTimeout(recoveryTimer);
    const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    if (recoveryWait) recoveryWait.hidden = seconds === 0;
    document.getElementById('recovery-seconds').textContent = String(seconds);
    updateButtons();
    if (seconds) recoveryTimer = setTimeout(updateRecoveryWait, 1000);
  }
  function openCaptcha() {
    captcha?.open({ ...captchaConfig, action: recovering ? 'admin_forgot' : 'admin_login', theme: document.documentElement.dataset?.theme === 'site' ? 'dark' : 'light' });
    updateButtons();
  }
  const requestsPanel = globalThis.AlinaAdminWorkspace?.create({ request, onUnauthorized: () => { csrf = ''; showUser(null); initialize(true); } });
  const pushPanel = globalThis.AlinaAdminPush?.create({ request });
  function message(text, error = false) { status.textContent = text; status.dataset.error = String(error); status.dataset.success = 'false'; }
  function showUser(user, focus = false) {
    login.hidden = Boolean(user); dashboard.hidden = !user;
    requestsPanel?.setAuthenticated(Boolean(user));
    pushPanel?.setAuthenticated(Boolean(user));
    if (user) { captcha?.close(); clearTimeout(recoveryTimer); }
    const name = user ? user.name.trim() : '';
    document.getElementById('welcome').textContent = user ? `Bienvenue, ${name.charAt(0).toLocaleUpperCase('fr-FR')}${name.slice(1)}` : '';
    if (focus) document.getElementById(user ? 'dashboard-title' : 'email').focus();
  }
  async function request(path, data, method) {
    const multipart = typeof FormData !== 'undefined' && data instanceof FormData;
    let response;
    try { response = await fetch(`/api/admin/${path}`, {
      method: method || (data ? 'POST' : 'GET'), credentials: 'same-origin', cache: 'no-store',
      signal: AbortSignal.timeout(multipart ? 120000 : 15000),
      headers: data ? { ...(!multipart ? { 'Content-Type': 'application/json' } : {}), 'X-Admin-CSRF': csrf } : {},
      ...(data ? { body: multipart ? data : JSON.stringify(data) } : {}),
    });
    } catch { throw new Error('Connexion interrompue. Réessayez.'); }
    let result;
    try { result = await response.json(); } catch { throw new Error(response.status === 413 ? 'La photo dépasse la taille maximale de 20 Mo.' : 'Le serveur est indisponible. Réessayez.'); }
    if (!response.ok) throw Object.assign(new Error(result.message || 'Connexion impossible.'), { status: response.status });
    return result;
  }
  async function initialize(focus = false) {
    retry.hidden = true;
    try {
      const session = await request('session'); csrf = session.csrfToken;
      captchaConfig = session.turnstile || { required: false };
      showUser(session.user, focus); message('');
      if (!session.user) openCaptcha();
      updateButtons();
    } catch { csrf = ''; showUser(null); submit.disabled = true; retry.hidden = false; message('Connexion au serveur impossible. Réessayez.', true); }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (busy || !csrf || !captchaReady() || !form.reportValidity()) return;
    busy = true; submit.disabled = true; form.setAttribute('aria-busy', 'true');
    const email = form.elements.email.value; const password = form.elements.password.value;
    const sessionOnly = Boolean(document.getElementById('session-only')?.checked);
    for (const field of form.elements) field.disabled = true;
    message('Connexion en cours…');
    try {
      const session = await request('login', { email, password, sessionOnly, turnstileToken: captcha?.token() }); csrf = session.csrfToken;
      form.reset(); setPasswordVisible(false); showUser(session.user, true); message('');
    } catch (error) {
      if (error.status === 403) { await initialize(); }
      form.elements.password.value = ''; message(error.message || 'Connexion interrompue. Réessayez.', true);
    } finally {
      busy = false; for (const field of form.elements) field.disabled = false;
      if (dashboard.hidden) captcha?.refresh();
      updateButtons(); form.removeAttribute('aria-busy');
    }
  });
  logout.addEventListener('click', async () => {
    if (busy) return; busy = true; logout.disabled = true;
    try { const pushEndpoint = await pushPanel?.endpointForLogout(); await request('logout', { pushEndpoint }); await pushPanel?.clearAfterLogout(); csrf = ''; showUser(null); message('Vous êtes déconnecté.'); await initialize(true); }
    catch { message('La déconnexion n’a pas été confirmée. Réessayez avant de quitter cet appareil.', true); }
    finally { busy = false; logout.disabled = false; updateButtons(); }
  });
  retry.addEventListener('click', () => initialize(true));
  document.addEventListener('alina:adminlanguagechange', () => { if (!login.hidden && !busy && csrf) openCaptcha(); });
  forgotToggle?.addEventListener('click', () => {
    if (busy) return;
    recovering = !recovering; forgot.hidden = !recovering; form.hidden = recovering;
    forgotToggle.textContent = recovering ? '← Revenir à la connexion' : 'Mot de passe oublié ?';
    if (recovering) { forgot.elements.email.value = form.elements.email.value; forgot.elements.email.focus(); }
    message(''); setPasswordVisible(false); openCaptcha(); updateRecoveryWait();
  });
  forgot?.addEventListener('submit', async event => {
    event.preventDefault(); if (busy || Date.now() < retryAt || !csrf || !captchaReady() || !forgot.reportValidity()) return;
    const email = forgot.elements.email.value;
    busy = true; updateButtons(); forgotToggle.disabled = true;
    forgot.setAttribute('aria-busy', 'true'); forgot.elements.email.disabled = true;
    try { const result = await request('forgot-password', { email, turnstileToken: captcha?.token() }); message(result.message); status.dataset.success = 'true'; retryAt = Date.now() + 60000; forgotSubmit.textContent = 'Renvoyer le lien'; updateRecoveryWait(); }
    catch (error) { if (error.status === 403) await initialize(); message(error.message || 'Réessayez plus tard.', true); }
    finally {
      busy = false; forgotToggle.disabled = false; forgot.elements.email.disabled = false;
      forgot.removeAttribute('aria-busy'); captcha?.refresh(); updateButtons();
    }
  });
  // Recheck authentication after returning to a cached tab; never keep private UI after expiry.
  window.addEventListener('pageshow', event => { if (event.persisted) { dashboard.hidden = true; requestsPanel?.setAuthenticated(false); initialize(); } });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') requestsPanel?.setAuthenticated(false);
    if (document.visibilityState === 'visible' && !busy) { dashboard.hidden = true; initialize(); }
  });
  initialize();
})();
