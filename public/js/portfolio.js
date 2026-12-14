(() => {
  'use strict';
  const panel = document.getElementById('portfolio');
  if (!panel) return;
  const grid = panel.querySelector('.gallery-grid');
  const allPage = panel.dataset.portfolioMode === 'all';
  const fallbackCards = [...grid.querySelectorAll('.gallery-card')];
  let cards = fallbackCards;
  let catalogue = null;
  let cataloguePending = allPage;
  const wide = matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)');
  function revealCard(card) {
    if (!allPage) { card.classList.add('is-revealed'); return; }
    const photo = card.querySelector('img');
    const reveal = () => requestAnimationFrame(() => {
      if (card.isConnected) card.classList.add('is-revealed');
    });
    if (!photo) { reveal(); return; }
    photo.loading = 'eager';
    if (typeof photo.decode === 'function') {
      photo.decode().catch(() => {}).then(reveal);
    } else if (photo.complete) {
      reveal();
    } else {
      photo.addEventListener('load', reveal, { once: true });
      photo.addEventListener('error', reveal, { once: true });
    }
  }
  const revealObserver = 'IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches
    ? new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          if (cataloguePending) return;
          revealObserver.unobserve(entry.target);
          revealCard(entry.target);
        });
      }, { root: document.getElementById('phone'), threshold: 0.08 })
    : null;
  if (revealObserver) panel.classList.add('gallery-reveal-enabled');
  function makeCard(item) {
    const card = document.createElement('button');
    card.className = 'gallery-card';
    card.type = 'button';
    card.dataset.galleryId = String(item.id);
    const photo = document.createElement('img');
    if (!allPage && window.AlinaDeferredImages) photo.setAttribute('data-defer-src', item.src);
    else photo.src = item.src;
    photo.alt = item.alt || 'Tatouage réalisé par Alina';
    photo.width = item.width || 676;
    photo.height = item.height || 1194;
    photo.loading = 'lazy';
    photo.decoding = 'async';
    card.append(photo);
    return card;
  }
  function renderGallery() {
    const revealedIndexes = new Set(allPage ? [] : cards.flatMap((card, index) => card.classList.contains('is-revealed') ? [index] : []));
    revealObserver?.disconnect();
    const items = catalogue?.filter(item => allPage || item.pinned);
    if (items && !allPage) items.sort((a, b) => (a.homePosition ?? 999) - (b.homePosition ?? 999));
    cards = items
      ? (allPage ? items : items.slice(0, 9)).map(makeCard)
      : (allPage ? fallbackCards : fallbackCards.slice(0, 9)).map(card => card.cloneNode(true));
    cards.forEach((card, index) => {
      if (revealedIndexes.has(index)) card.classList.add('is-revealed');
    });
    grid.replaceChildren(...cards);
    window.AlinaDeferredImages?.watchWithin(grid, panel);
    cards.forEach(card => {
      if (!card.classList.contains('is-revealed')) revealObserver?.observe(card);
    });
  }
  renderGallery();
  window.AlinaPortfolioReady = fetch(panel.dataset.portfolioSource || '/api/gallery', {cache: 'no-store'})
    .then(response => { if (!response.ok) throw new Error('Portfolio unavailable'); return response.json(); })
    .then(items => {
      if (!Array.isArray(items)) throw new Error('Invalid portfolio catalogue');
      catalogue = items.filter(item => {
        if (!item || typeof item.src !== 'string' || item.published === false) return false;
        const url = new URL(item.src, location.href);
        return url.origin === location.origin && (/^(images|uploads)\//.test(item.src) || /^api\/gallery\/images\/[\da-f-]+\.webp$/i.test(item.src)) && !item.src.includes('..');
      });
      cataloguePending = false;
      renderGallery();
    })
    .catch(() => {
      cataloguePending = false;
      if (allPage) renderGallery();
      console.warn('Portfolio temporarily unavailable.');
    });

  const viewer = document.getElementById('portfolio-viewer');
  const stage = viewer.querySelector('.portfolio-viewer-stage');
  const image = viewer.querySelector('.portfolio-viewer-image');
  const close = viewer.querySelector('.portfolio-close');
  const zoomIn = viewer.querySelector('[data-zoom-in]');
  const zoomOut = viewer.querySelector('[data-zoom-out]');
  const reset = viewer.querySelector('[data-zoom-reset]');
  const value = viewer.querySelector('.portfolio-zoom-value');
  const phone = document.getElementById('phone');
  const pointers = new Map();
  const frame = viewer.querySelector('.portfolio-viewer-frame');
  let currentImage = 0, swipeOrigin = null, multiTouch = false;
  let zoom = 1, panX = 0, panY = 0, opener = null;
  function fitViewerFrame(source = image) {
    if (!wide.matches) { frame.style.width = ''; frame.style.height = ''; return; }
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    if (!width || !height) return;
    const fit = Math.min(560 / width, (window.innerWidth - 24) / width, Math.min(window.innerHeight * .85, 820) / height);
    frame.style.width = `${width * fit}px`;
    frame.style.height = `${height * fit}px`;
  }
  function showImage(index) {
    if (!cards.length) return;
    currentImage = (index + cards.length) % cards.length;
    const thumbnail = cards[currentImage].querySelector('img');
    window.AlinaDeferredImages?.loadWithin(cards[currentImage]);
    globalThis.AlinaAnalytics?.track('gallery_open', { photo: cards[currentImage].dataset.galleryId });
    image.src = thumbnail.currentSrc || thumbnail.src;
    image.alt = thumbnail.alt;
    fitViewerFrame(thumbnail);
    pointers.clear(); swipeOrigin = null; multiTouch = false;
    resetZoom();
  }
  function render() {
    const rect = stage.getBoundingClientRect();
    const fit = Math.min(rect.width / (image.naturalWidth || rect.width), rect.height / (image.naturalHeight || rect.height));
    const limitX = Math.max(0, ((image.naturalWidth || rect.width) * fit * zoom - rect.width) / 2);
    const limitY = Math.max(0, ((image.naturalHeight || rect.height) * fit * zoom - rect.height) / 2);
    panX = Math.max(-limitX, Math.min(limitX, panX));
    panY = Math.max(-limitY, Math.min(limitY, panY));
    image.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`;
    value.textContent = `${Math.round(zoom * 100)}%`;
    zoomOut.disabled = zoom <= 1;
    zoomIn.disabled = zoom >= 4;
    stage.classList.toggle('is-zoomed', zoom > 1);
  }
  function setZoom(nextZoom, x = 0, y = 0) {
    const next = Math.max(1, Math.min(4, nextZoom));
    const ratio = next / zoom;
    panX = x - (x - panX) * ratio;
    panY = y - (y - panY) * ratio;
    zoom = next;
    render();
  }
  function resetZoom() { zoom = 1; panX = 0; panY = 0; render(); }
  grid.addEventListener('click', event => {
    const card = event.target.closest('.gallery-card');
    if (!card || !grid.contains(card)) return;
    opener = card;
    panel.classList.add('is-viewing');
    currentImage = Math.max(0, cards.indexOf(card));
    document.documentElement.classList.add('portfolio-viewer-open');
    document.body.classList.add('portfolio-viewer-open');
    phone.classList.add('portfolio-viewer-open');
    viewer.showModal();
    showImage(currentImage);
    close.focus({preventScroll: true});
  });
  close.addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => { if (event.target === viewer) viewer.close(); });
  viewer.addEventListener('close', () => {
    document.documentElement.classList.remove('portfolio-viewer-open');
    document.body.classList.remove('portfolio-viewer-open');
    phone.classList.remove('portfolio-viewer-open');
    pointers.clear();
    panel.classList.remove('is-viewing');
    const target = opener?.isConnected ? opener : cards[0];
    target?.focus({preventScroll: true});
    image.removeAttribute('src');
  });
  zoomIn.addEventListener('click', () => setZoom(zoom + .25));
  zoomOut.addEventListener('click', () => setZoom(zoom - .25));
  reset.addEventListener('click', resetZoom);
  image.addEventListener('load', () => { fitViewerFrame(); render(); });
  viewer.querySelector('[data-image-prev]').addEventListener('click', () => showImage(currentImage - 1));
  viewer.querySelector('[data-image-next]').addEventListener('click', () => showImage(currentImage + 1));
  viewer.addEventListener('keydown', event => {
    if (!wide.matches || zoom !== 1 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); showImage(currentImage + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  stage.addEventListener('wheel', event => {
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    setZoom(zoom * Math.exp(-event.deltaY * .002), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
  }, {passive: false});
  stage.addEventListener('dblclick', event => {
    const rect = stage.getBoundingClientRect();
    setZoom(zoom > 1 ? 1 : 2, event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
  });
  stage.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
    if (pointers.size === 1) { swipeOrigin = {x: event.clientX, y: event.clientY}; multiTouch = false; }
    else multiTouch = true;
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const before = [...pointers.values()];
    const old = pointers.get(event.pointerId);
    pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
    const after = [...pointers.values()];
    if (before.length === 2) {
      const distance = pair => Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
      const rect = stage.getBoundingClientRect();
      const x = (before[0].x + before[1].x) / 2;
      const y = (before[0].y + before[1].y) / 2;
      setZoom(zoom * distance(after) / Math.max(1, distance(before)), x - rect.left - rect.width / 2, y - rect.top - rect.height / 2);
      panX += (after[0].x + after[1].x) / 2 - x;
      panY += (after[0].y + after[1].y) / 2 - y;
      render();
    } else if (before.length === 1 && zoom > 1) {
      panX += event.clientX - old.x;
      panY += event.clientY - old.y;
      render();
    }
  });
  const releasePointer = event => pointers.delete(event.pointerId);
  stage.addEventListener('pointerup', event => {
    if (pointers.has(event.pointerId) && pointers.size === 1 && swipeOrigin && !multiTouch && zoom === 1) {
      const dx = event.clientX - swipeOrigin.x, dy = event.clientY - swipeOrigin.y;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) showImage(currentImage + (dx < 0 ? 1 : -1));
    }
    releasePointer(event);
  });
  stage.addEventListener('pointercancel', releasePointer);
  stage.addEventListener('lostpointercapture', releasePointer);
  window.addEventListener('resize', () => { if (viewer.open) { fitViewerFrame(); render(); } }, {passive: true});
})();
