(() => {
  'use strict';
  const selector = '[data-defer-src], [data-defer-href], [data-defer-background]';
  const groups = new Map(), watched = new WeakSet(), visible = new Set(), activated = new WeakSet();
  let ready = false, startQueued = false;

  function load(image) {
    const src = image.getAttribute('data-defer-src');
    const href = image.getAttribute('data-defer-href');
    const background = image.getAttribute('data-defer-background');
    if ((src || href) && image.getAttribute('data-defer-reveal') === 'fade') {
      image.addEventListener('load', () => {
        // Commit the transparent state even when the image comes from cache.
        image.getBoundingClientRect?.();
        requestAnimationFrame(() => {
          if (image.isConnected) image.classList.add('is-revealed');
        });
      }, { once: true });
    }
    if (src) {
      image.loading = 'eager';
      image.setAttribute('src', src);
      image.removeAttribute('data-defer-src');
    }
    if (href) {
      image.setAttribute('href', href);
      image.removeAttribute('data-defer-href');
    }
    if (background) {
      image.style.setProperty(image.getAttribute('data-defer-property'), `url("${new URL(background, document.baseURI).href}")`);
      image.removeAttribute('data-defer-background');
    }
  }
  function activate(anchor) {
    activated.add(anchor);
    for (const image of groups.get(anchor) || []) if (image.isConnected) load(image);
    groups.delete(anchor); visible.delete(anchor); observer?.unobserve(anchor);
  }
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        visible.add(entry.target);
        if (ready) activate(entry.target);
      } else visible.delete(entry.target);
    }
  }, { rootMargin: '250px 0px' });

  function watchWithin(root, section) {
    const images = [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)];
    for (const image of images) {
      if (watched.has(image)) continue;
      watched.add(image);
      if (image.getAttribute('data-defer-on') === 'menu') continue;
      const anchor = section || document.querySelector(image.getAttribute('data-defer-section') || '#about') || image;
      if (activated.has(anchor)) { load(image); continue; }
      if (!groups.has(anchor)) {
        groups.set(anchor, new Set()); observer?.observe(anchor);
      }
      groups.get(anchor).add(image);
      if (ready && !observer) activate(anchor);
    }
  }
  function loadWithin(root) {
    const images = [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)];
    for (const image of images) load(image);
  }
  function start() {
    if (ready) return;
    ready = true;
    // Warm the next section and menu after the first hero frame has painted.
    // These images otherwise wait until scrolling or opening the drawer.
    for (const image of document.querySelectorAll('.about-photo img[data-defer-src], .drawer-portrait[data-defer-src]')) {
      if (image.closest('.about-photo')) image.fetchPriority = 'high';
      image.decoding = 'async';
      load(image);
    }
    for (const anchor of observer ? [...visible] : [...groups.keys()]) activate(anchor);
  }
  function queueStart() {
    if (startQueued) return;
    startQueued = true;
    // Let the first photograph paint before competing downloads are started.
    requestAnimationFrame(() => requestAnimationFrame(start));
  }
  window.AlinaDeferredImages = { watchWithin, loadWithin };
  watchWithin(document);
  const hero = document.querySelector('.hero-slideshow img[src]');
  if (hero?.complete && hero.naturalWidth) queueStart();
  else hero?.addEventListener('load', queueStart, { once: true });
  window.addEventListener('load', queueStart, { once: true });
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType === 1) watchWithin(node);
      }
    }).observe(document.getElementById('phone'), { childList: true, subtree: true });
  }
})();
