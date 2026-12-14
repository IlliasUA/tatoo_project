(() => {
  'use strict';
  const sections = new Set(['about', 'portfolio', 'contact']);
  const legalSections = new Set(['home', 'about', 'portfolio', 'avis', 'tatouage-process', 'faq', 'other-services', 'contact', 'formation-card', 'maquillage-permanent-card']);
  const serviceCards = new Set(['formation-card', 'maquillage-permanent-card']);
  const id = location.hash.slice(1);
  if (!legalSections.has(id)) return;
  try {
    const source = new URL(document.referrer);
    const services = ['formation', 'maquillage-permanent', 'formation.html', 'maquillage-permanent.html']
      .map(page => new URL(page, location.href).pathname);
    const legal = ['mentions-legales', 'mentions-legales.html'].map(page => new URL(page, location.href).pathname);
    const portfolio = ['portfolio', 'portfolio.html'].map(page => new URL(page, location.href).pathname);
    const navigation = performance.getEntriesByType('navigation')[0];
    const allowed = legal.includes(source.pathname) ||
      (services.includes(source.pathname) && (id === 'home' || sections.has(id) || serviceCards.has(id))) ||
      (portfolio.includes(source.pathname) && (id === 'home' || sections.has(id)));
    if (source.origin !== location.origin || !allowed ||
        (navigation && navigation.type !== 'navigate')) return;
  } catch { return; }

  const root = document.documentElement;
  let savedScrollTop = null;
  if (serviceCards.has(id)) {
    try {
      const saved = JSON.parse(sessionStorage.getItem('alina-maquillage-return'));
      const previous = new URL(saved.url);
      if (previous.origin === location.origin && previous.pathname === location.pathname &&
          previous.search === location.search && Number.isFinite(saved.scrollTop)) {
        savedScrollTop = saved.scrollTop;
      }
    } catch { /* The destination card remains available without saved history. */ }
  }
  root.classList.add('section-pending');
  root.dataset.sectionLoader = 'pending';
  const spinner = setTimeout(() => root.classList.add('section-loading'), 120);
  let finished = false;
  const images = new Map();
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  let settle;
  const ready = new Promise(resolve => { settle = resolve; });
  window.AlinaSectionLoader = { section: id, ready };

  function align() {
    const target = document.getElementById(id);
    document.dispatchEvent(new CustomEvent('alina:section-layout'));
    if (savedScrollTop !== null) document.getElementById('phone').scrollTop = savedScrollTop;
    else target?.scrollIntoView({ block: 'start', behavior: 'instant' });
    document.dispatchEvent(new CustomEvent('alina:section-layout'));
  }
  function release(result) {
    if (finished) return;
    finished = true;
    clearTimeout(spinner); clearTimeout(deadline);
    align();
    root.classList.remove('section-pending', 'section-loading');
    root.dataset.sectionLoader = result;
    document.getElementById('alina-mobile-concept')?.removeAttribute('aria-busy');
    settle(result);
  }
  // A broken image or unavailable API must never leave the site behind a loader.
  const deadline = setTimeout(() => release('timeout'), 7000);
  window.addEventListener('pagehide', () => release('cancelled'), { once: true });

  function decode(url) {
    if (!url) return Promise.resolve();
    const absolute = new URL(url, document.baseURI).href;
    if (!images.has(absolute)) {
      const image = new Image();
      const loaded = new Promise(resolve => {
        image.onload = image.onerror = resolve;
      });
      image.decoding = 'async'; image.src = absolute;
      images.set(absolute, (typeof image.decode === 'function' ? image.decode() : loaded).catch(() => {}));
    }
    return images.get(absolute);
  }
  function mediaWithin(target) {
    const selector = 'img,svg image,[data-defer-src],[data-defer-href],[data-defer-background]';
    const nodes = new Set(target.querySelectorAll(selector));
    if (id === 'home') {
      const current = document.querySelector?.('.hero-slideshow img.is-current') || document.querySelector?.('.hero-slideshow img[src]');
      if (current) nodes.add(current);
    }
    const viewport = document.getElementById('phone')?.getBoundingClientRect();
    const header = document.querySelector?.('.site-header')?.getBoundingClientRect();
    const contentTop = Math.max(viewport?.top || 0, header?.bottom || 0);
    if (viewport) for (const node of document.querySelectorAll(selector)) {
      if (node.closest('.hero-slideshow,.drawer,dialog,noscript,[hidden]')) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height && rect.bottom > contentTop && rect.top < viewport.bottom &&
          rect.right > viewport.left && rect.left < viewport.right) nodes.add(node);
    }
    return nodes;
  }
  async function prepare() {
    if (finished) return;
    try {
      const target = document.getElementById(id);
      if (!target) { release('missing'); return; }
      document.getElementById('alina-mobile-concept')?.setAttribute('aria-busy', 'true');
      // Lower sections depend on the gallery's height; Home only needs its first photo.
      if (id === 'home' && window.AlinaHeroReady) await window.AlinaHeroReady;
      if (!['home', 'about'].includes(id) && window.AlinaPortfolioReady) await window.AlinaPortfolioReady;
      if (finished) return;
      if (document.fonts?.ready) await document.fonts.ready;
      if (finished) return;
      align();
      // Recheck after layout: artwork may be positioned outside its section element.
      for (let pass = 0; pass < 2; pass++) {
        const tasks = [];
        for (const node of mediaWithin(target)) {
          const background = node.getAttribute('data-defer-background');
          window.AlinaDeferredImages?.loadWithin(node);
          const url = node.getAttribute('src') || node.getAttribute('href') ||
            node.getAttribute('data-defer-src') || node.getAttribute('data-defer-href');
          tasks.push(decode(url), decode(background));
        }
        await Promise.all(tasks);
        if (finished) return;
        await frame(); align();
      }
      await frame();
      release('ready');
    } catch { release('error'); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', prepare, { once: true });
  else prepare();
})();
