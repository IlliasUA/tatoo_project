(() => {
  'use strict';
  const phone = document.getElementById('phone');
  const drawer = document.getElementById('service-menu');
  const burger = document.getElementById('burger');
  const close = document.getElementById('close');
  const veil = document.getElementById('veil');
  const content = document.querySelector('.legal-content');
  const header = document.querySelector('.site-header');
  const desktop = matchMedia('(min-width: 1200px)');
  const home = location.protocol === 'file:' ? 'index.html' : './';
  const language = document.getElementById('language');
  const languageTrigger = document.getElementById('languageTrigger');
  const languageMenu = language.querySelector('.language-menu');
  const choices = [...languageMenu.querySelectorAll('[data-lang]')];
  function setLanguageMenu(open) {
    language.classList.toggle('open', open);
    languageTrigger.setAttribute('aria-expanded', String(open));
    languageMenu.inert = !open;
  }
  languageTrigger.addEventListener('click', () => setLanguageMenu(!language.classList.contains('open')));
  choices.forEach((button, index) => {
    button.addEventListener('click', () => {
      setLanguageMenu(false);
      languageTrigger.focus({ preventScroll: true });
    });
    button.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      choices[(index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus();
    });
  });
  languageTrigger.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    setLanguageMenu(true);
    choices[event.key === 'ArrowDown' ? 0 : choices.length - 1].focus();
  });
  document.addEventListener('click', event => { if (!language.contains(event.target)) setLanguageMenu(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && language.classList.contains('open')) {
      setLanguageMenu(false);
      languageTrigger.focus({ preventScroll: true });
    }
  });
  document.querySelectorAll('[data-site-anchor]').forEach(link => {
    link.href = `${home}#${link.dataset.siteAnchor}`;
  });
  function setMenu(open, restoreFocus = true) {
    if (open && desktop.matches) return;
    if (open) setLanguageMenu(false);
    phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
    veil.hidden = !open;
    drawer.inert = !open;
    content.inert = open;
    drawer.setAttribute('aria-hidden', String(!open));
    burger.setAttribute('aria-expanded', String(open));
    phone.classList.toggle('menu-open', open);
    document.documentElement.classList.toggle('menu-locked', open);
    document.body.classList.toggle('menu-locked', open);
    if (open) close.focus({preventScroll: true});
    else if (restoreFocus) burger.focus({preventScroll: true});
  }
  desktop.addEventListener('change', event => {
    if (event.matches && phone.classList.contains('menu-open')) {
      setMenu(false, false);
      document.querySelector('.desktop-nav a').focus({preventScroll: true});
    }
  });
  burger.addEventListener('click', () => setMenu(true));
  close.addEventListener('click', () => setMenu(false));
  veil.addEventListener('click', () => setMenu(false));
  drawer.querySelectorAll('a').forEach(link => link.addEventListener('click', () => setMenu(false)));
  document.addEventListener('keydown', event => {
    if (!phone.classList.contains('menu-open')) return;
    if (event.key === 'Escape') { event.preventDefault(); setMenu(false); }
    if (event.key !== 'Tab') return;
    const stops = [...drawer.querySelectorAll('a[href], button:not([disabled])')];
    const first = stops[0], last = stops[stops.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  function blockScroll(event) {
    if (!phone.classList.contains('menu-open')) return;
    if (drawer.contains(event.target)) return;
    event.preventDefault();
  }
  document.addEventListener('touchmove', blockScroll, {passive: false});
  document.addEventListener('wheel', blockScroll, {passive: false});
  window.addEventListener('resize', () => requestAnimationFrame(() => {
    if (phone.classList.contains('menu-open')) phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
  }), {passive: true});
  phone.addEventListener('scroll', () => header.classList.toggle('is-scrolled', phone.scrollTop > 8), {passive: true});
})();
