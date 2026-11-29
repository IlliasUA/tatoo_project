(() => {
  'use strict';
  const phone = document.getElementById('phone');
  const header = document.querySelector('.site-header');
  const home = location.protocol === 'file:' ? 'index.html' : './';
  document.querySelectorAll('[data-site-anchor]').forEach(link => {
    link.href = `${home}#${link.dataset.siteAnchor}`;
  });
  const language = document.getElementById('language');
  const trigger = document.getElementById('languageTrigger');
  const menu = language.querySelector('.language-menu');
  const choices = [...menu.querySelectorAll('[data-lang]')];
  function setOpen(open) {
    language.classList.toggle('open', open);
    trigger.setAttribute('aria-expanded', String(open));
    menu.inert = !open;
  }
  setOpen(false);
  trigger.addEventListener('click', () => setOpen(!language.classList.contains('open')));
  choices.forEach((button, i) => {
    button.addEventListener('click', () => {
      document.getElementById('currentLanguage').textContent = button.dataset.lang;
      choices.forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
      setOpen(false);
      trigger.focus({preventScroll: true});
    });
    button.addEventListener('keydown', event => {
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      choices[(i + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus();
    });
  });
  trigger.addEventListener('keydown', event => {
    if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault(); setOpen(true); choices[event.key === 'ArrowDown' ? 0 : choices.length - 1].focus();
  });
  document.addEventListener('click', event => { if (!language.contains(event.target)) setOpen(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && language.classList.contains('open')) { setOpen(false); trigger.focus({preventScroll: true}); }
  });
  const wideLayout = matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)');
  const drawer = document.getElementById('service-menu');
  const burger = document.getElementById('burger');
  const closeMenu = document.getElementById('close');
  const veil = document.getElementById('veil');
  const content = document.querySelector('[data-service-content]');
  function setMenu(open, restoreFocus = true) {
    open = open && !wideLayout.matches;
    if (open) setOpen(false);
    phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
    veil.hidden = !open;
    drawer.inert = !open;
    content.inert = open;
    drawer.setAttribute('aria-hidden', String(!open));
    burger.setAttribute('aria-expanded', String(open));
    phone.classList.toggle('menu-open', open);
    document.documentElement.classList.toggle('menu-locked', open);
    document.body.classList.toggle('menu-locked', open);
    if (open) closeMenu.focus({preventScroll: true});
    else if (restoreFocus) burger.focus({preventScroll: true});
  }
  burger.addEventListener('click', () => setMenu(true));
  closeMenu.addEventListener('click', () => setMenu(false));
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
  const blockPageScroll = event => {
    if (phone.classList.contains('menu-open') && !drawer.contains(event.target)) event.preventDefault();
  };
  document.addEventListener('touchmove', blockPageScroll, {passive: false});
  document.addEventListener('wheel', blockPageScroll, {passive: false});
  wideLayout.addEventListener('change', event => { if (event.matches) setMenu(false, false); });
  window.addEventListener('resize', () => requestAnimationFrame(() => {
    if (phone.classList.contains('menu-open')) phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
  }), {passive: true});
  phone.addEventListener('scroll', () => header.classList.toggle('is-scrolled', phone.scrollTop > 8), {passive: true});
})();
