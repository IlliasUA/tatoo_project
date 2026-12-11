(() => {
  'use strict';
  const panel = document.getElementById('portfolio');
  if (!panel) return;
  const grid = panel.querySelector('.gallery-grid');
  const allPage = panel.dataset.portfolioMode === 'all';
  const fallbackCards = [...grid.querySelectorAll('.gallery-card')];
  let cards = fallbackCards;
  let catalogue = null;
  const wide = matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)');
  const viewport = panel.querySelector('.portfolio-strip-viewport');
  let stripDrag = null, suppressOpenUntil = 0;
  function updateStripMotion() {
    const paused = stripDrag || panel.classList.contains('is-viewing') || grid.contains(document.activeElement);
    grid.style.animationPlayState = paused ? 'paused' : 'running';
  }
  function moveStripBy(distance) {
    const animation = grid.getAnimations?.()[0];
    if (animation) {
      const duration = Number(animation.effect.getComputedTiming().duration);
      if (!Number.isFinite(duration) || duration <= 0) return;
      const time = Number(animation.currentTime || 0) + distance / 24 * 1000;
      animation.currentTime = ((time % duration) + duration) % duration;
    } else if (viewport) {
      viewport.scrollLeft += distance;
    }
  }
  if (viewport && !allPage) {
    const controls = document.createElement('div');
    controls.className = 'portfolio-strip-controls';
    for (const [direction, label, glyph] of [[-1, 'Images précédentes', '‹'], [1, 'Images suivantes', '›']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute(direction < 0 ? 'data-strip-prev' : 'data-strip-next', '');
      button.setAttribute('aria-label', label);
      button.textContent = glyph;
      button.addEventListener('click', () => moveStripBy(direction * ((cards[0]?.getBoundingClientRect().width || 240) + 24)));
      controls.append(button);
    }
    viewport.append(controls);
    grid.addEventListener('focusin', updateStripMotion);
    grid.addEventListener('focusout', () => queueMicrotask(updateStripMotion));
    viewport.addEventListener('pointerdown', event => {
      if (!wide.matches || event.target.closest('.portfolio-strip-controls') || (event.pointerType === 'mouse' && event.button !== 0)) return;
      stripDrag = {id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, moved: false};
      updateStripMotion();
    });
    viewport.addEventListener('pointermove', event => {
      if (!stripDrag || stripDrag.id !== event.pointerId) return;
      const dx = event.clientX - stripDrag.x, dy = event.clientY - stripDrag.y;
      if (!stripDrag.moved && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) { stripDrag = null; updateStripMotion(); return; }
      if (!stripDrag.moved && Math.abs(dx) < 8) return;
      stripDrag.moved = true;
      viewport.setPointerCapture(event.pointerId);
      panel.classList.add('is-strip-dragging');
      moveStripBy(stripDrag.lastX - event.clientX);
      stripDrag.lastX = event.clientX;
    });
    function finishStripDrag(event) {
      if (!stripDrag || stripDrag.id !== event.pointerId) return;
      if (stripDrag.moved) suppressOpenUntil = performance.now() + 350;
      stripDrag = null;
      panel.classList.remove('is-strip-dragging');
      updateStripMotion();
    }
    viewport.addEventListener('pointerup', finishStripDrag);
    viewport.addEventListener('pointercancel', finishStripDrag);
    viewport.addEventListener('lostpointercapture', finishStripDrag);
    viewport.addEventListener('wheel', event => {
      if (!wide.matches || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      moveStripBy(event.deltaX);
    }, {passive: false});
    grid.addEventListener('dragstart', event => event.preventDefault());
  }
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
  function measureStrip() {
    const group = grid.querySelector('.portfolio-strip-group');
    if (group) grid.style.setProperty('--portfolio-duration', `${Math.max(1, group.scrollWidth / 24)}s`);
  }
  function renderGallery() {
    stripDrag = null;
    const items = catalogue?.filter(item => allPage || item.pinned);
    cards = items ? items.map(makeCard) : fallbackCards.map(card => card.cloneNode(true));
    grid.replaceChildren();
    panel.classList.toggle('has-moving-strip', wide.matches && !allPage && cards.length > 1);
    if (wide.matches && !allPage && cards.length > 1) {
      const group = document.createElement('div');
      group.className = 'portfolio-strip-group';
      cards.forEach(card => {
        card.querySelector('img').loading = 'eager';
        group.append(card);
      });
      const copy = group.cloneNode(true);
      copy.dataset.portfolioClone = 'true';
      copy.setAttribute('aria-hidden', 'true');
      copy.querySelectorAll('button').forEach(button => { button.tabIndex = -1; });
      grid.append(group, copy);
    } else {
      grid.append(...cards);
    }
    window.AlinaDeferredImages?.watchWithin(grid, panel);
    updateStripMotion();
    requestAnimationFrame(measureStrip);
  }
  wide.addEventListener('change', renderGallery);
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
      renderGallery();
    })
    .catch(() => console.warn('Portfolio temporarily unavailable.'));
  window.addEventListener('resize', () => requestAnimationFrame(measureStrip), {passive: true});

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
    if (performance.now() < suppressOpenUntil) return;
    const card = event.target.closest('.gallery-card');
    if (!card || !grid.contains(card)) return;
    const thumbnail = card.querySelector('img');
    const sourceOf = photo => new URL(photo.dataset.deferSrc || photo.src, location.href).href;
    opener = card.closest('[data-portfolio-clone]') ? panel.querySelector('h2') : card;
    if (opener.tagName === 'H2') opener.tabIndex = -1;
    panel.classList.add('is-viewing');
    currentImage = Math.max(0, cards.findIndex(item => sourceOf(item.querySelector('img')) === sourceOf(thumbnail)));
    document.documentElement.classList.add('portfolio-viewer-open');
    document.body.classList.add('portfolio-viewer-open');
    phone.classList.add('portfolio-viewer-open');
    viewer.showModal();
    updateStripMotion();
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
    updateStripMotion();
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
    if (wide.matches && pointers.has(event.pointerId) && pointers.size === 1 && swipeOrigin && !multiTouch && zoom === 1) {
      const dx = event.clientX - swipeOrigin.x, dy = event.clientY - swipeOrigin.y;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) showImage(currentImage + (dx < 0 ? 1 : -1));
    }
    releasePointer(event);
  });
  stage.addEventListener('pointercancel', releasePointer);
  stage.addEventListener('lostpointercapture', releasePointer);
  window.addEventListener('resize', () => { if (viewer.open) { fitViewerFrame(); render(); } }, {passive: true});
})();
