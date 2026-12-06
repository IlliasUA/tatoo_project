(() => {
  'use strict';
  const phone = document.getElementById('phone');
  const drawer = phone?.querySelector('.drawer');
  const burger = document.getElementById('burger');
  const close = document.getElementById('close');
  const veil = document.getElementById('veil');
  if (!drawer || !burger || !close || !veil) return;
  const desktop = matchMedia('(min-width: 1200px)');
  const background = new Map();
  const isOpen = () => phone.classList.contains('menu-open');
  function lockBackground() {
    // Hide siblings at each level, preserving existing inert states.
    // The veil remains clickable to dismiss the menu.
    for (let branch = drawer; branch && branch !== document.body; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling === branch || sibling === veil || background.has(sibling)) continue;
        background.set(sibling, sibling.inert);
        sibling.inert = true;
      }
    }
  }
  function setMenu(open, restoreFocus = true) {
    if (open && desktop.matches) return;
    const wasOpen = isOpen();
    if (open) {
      globalThis.AlinaDeferredImages?.loadWithin(drawer);
      phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
      document.getElementById('language')?.classList.remove('open');
      document.getElementById('languageTrigger')?.setAttribute('aria-expanded', 'false');
      drawer.inert = false;
      drawer.setAttribute('aria-hidden', 'false');
    } else {
      for (const [element, inert] of background) element.inert = inert;
      background.clear();
    }
    phone.classList.toggle('menu-open', open);
    document.documentElement.classList.toggle('menu-locked', open);
    document.body.classList.toggle('menu-locked', open);
    burger.setAttribute('aria-expanded', String(open));
    if (open) {
      close.focus({ preventScroll: true });
      lockBackground();
    } else {
      if (wasOpen) {
        const target = restoreFocus ? burger : document.querySelector('.desktop-nav a');
        target?.focus({ preventScroll: true });
      }
      drawer.inert = true;
      drawer.setAttribute('aria-hidden', 'true');
    }
    document.dispatchEvent(new CustomEvent('alina:menu-change'));
  }
  function preventMenuScroll(event) {
    if (!isOpen()) return;
    const landscape = matchMedia('(orientation: landscape) and (max-height: 600px) and (max-width: 1100px)').matches;
    const wide = matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)').matches;
    if ((landscape || wide) && event.target.closest?.('.drawer')) return;
    event.preventDefault();
  }
  document.addEventListener('touchmove', preventMenuScroll, { passive: false });
  document.addEventListener('wheel', preventMenuScroll, { passive: false });
  burger.addEventListener('click', () => setMenu(true));
  close.addEventListener('click', () => setMenu(false));
  veil.addEventListener('click', () => setMenu(false));
  desktop.addEventListener('change', event => {
    if (!event.matches || !isOpen()) return;
    setMenu(false, false);
  });
  document.addEventListener('keydown', event => {
    if (!isOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault(); setMenu(false);
    } else if (event.key === 'Tab') {
      const stops = [...drawer.querySelectorAll('a[href], button:not([disabled])')]
        .filter(element => !element.closest('[inert], [hidden]') && element.getClientRects().length);
      const first = stops[0] || close, last = stops[stops.length - 1] || close;
      if (!drawer.contains(document.activeElement)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    }
  });
  document.addEventListener('focusin', event => {
    if (isOpen() && !drawer.contains(event.target)) close.focus({ preventScroll: true });
  });
  document.querySelectorAll('.drawer nav a, .desktop-nav a, .site-header .brand').forEach(link => {
    link.addEventListener('click', event => {
      setMenu(false);
      if (!link.getAttribute('href')?.startsWith('#')) return;
      const target = document.getElementById(link.hash.slice(1));
      if (target) {
        event.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });
  document.querySelectorAll('.drawer-reserve').forEach(link => {
    link.addEventListener('click', () => setMenu(false));
  });
  setMenu(false, false);
})();
