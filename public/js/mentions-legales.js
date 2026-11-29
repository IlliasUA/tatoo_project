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
  document.querySelectorAll('[data-site-anchor]').forEach(link => {
    link.href = `${home}#${link.dataset.siteAnchor}`;
  });
  function setMenu(open, restoreFocus = true) {
    if (open && desktop.matches) return;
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
