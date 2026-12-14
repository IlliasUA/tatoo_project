(() => {
  'use strict';
  const section = document.getElementById('avis');
  if (!section) return;
  const viewport = section.querySelector('.reviews-viewport');
  const track = section.querySelector('.reviews-track');
  const originals = [...track.children];
  const status = section.querySelector('[role="status"]');
  const landscapeLayout = matchMedia('(orientation: landscape) and (max-height: 600px) and (max-width: 1100px), (min-width: 768px) and (min-height: 601px), (min-width: 1101px)');
  const count = originals.length;
  if (count < 2) return;
  // Full copies on both sides keep both neighboring previews present at the seam.
  const clone = card => {
    const copy = card.cloneNode(true);
    copy.setAttribute('data-review-clone', 'true');
    return copy;
  };
  track.prepend(...originals.map(clone));
  track.append(...originals.map(clone));
  const slides = [...track.children];
  let active = count;
  let busy = false;
  let ready = false;
  let timer;
  let pointer = null;
  const current = () => active % count;

  function render() {
    if (landscapeLayout.matches) {
      track.style.transform = 'none';
      for (const slide of slides) {
        slide.classList.remove('is-current', 'is-prev', 'is-next');
        slide.setAttribute('aria-hidden', String(!originals.includes(slide)));
      }
      status.textContent = '';
      return;
    }
    const card = slides[active];
    const x = viewport.clientWidth / 2 - card.offsetLeft - card.offsetWidth / 2;
    track.style.transform = `translate3d(${x}px, 0, 0)`;
    slides.forEach((slide, i) => {
      slide.classList.toggle('is-current', i === active);
      slide.classList.toggle('is-prev', i === active - 1);
      slide.classList.toggle('is-next', i === active + 1);
      slide.setAttribute('aria-hidden', String(i !== active || i < count || i >= count * 2));
    });
  }
  function settle() {
    clearTimeout(timer);
    // Rebase the identical copies with ALL transitions disabled, including card scale/brightness.
    track.classList.add('is-resetting');
    active = count + current();
    render();
    void track.offsetWidth;
    track.classList.remove('is-resetting');
    busy = false;
  }
  function move(direction) {
    if (landscapeLayout.matches || busy || !ready) return;
    busy = true;
    active += direction;
    render();
    status.textContent = `Avis ${current() + 1} sur ${count} — ${originals[current()].dataset.author}`;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) settle();
    else timer = setTimeout(settle, 500);
  }
  track.addEventListener('transitionend', event => {
    if (event.target === track && event.propertyName === 'transform') settle();
  });
  viewport.addEventListener('keydown', event => {
    if (landscapeLayout.matches) return;
    if (!['ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  });
  viewport.addEventListener('pointerdown', event => {
    if (landscapeLayout.matches) return;
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    pointer = {id: event.pointerId, x: event.clientX, y: event.clientY,
      index: slides.indexOf(event.target?.closest?.('.review-card'))};
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointerup', event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    const clicked = pointer.index;
    pointer = null;
    if (Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(dy) * 1.2) move(dx < 0 ? 1 : -1);
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && clicked >= 0) move(clicked < active ? -1 : 1);
  });
  viewport.addEventListener('pointercancel', () => { pointer = null; });
  viewport.addEventListener('dragstart', event => event.preventDefault());
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(settle).observe(viewport);
  else window.addEventListener('resize', settle, {passive: true});
  function syncLayout() {
    pointer = null;
    viewport.setAttribute('tabindex', landscapeLayout.matches ? '-1' : '0');
    viewport.setAttribute('aria-label', landscapeLayout.matches
      ? 'Trois avis clients'
      : 'Avis clients — touchez pour afficher l’avis suivant, faites glisser ou utilisez les touches gauche et droite');
    if (landscapeLayout.matches) viewport.removeAttribute('aria-roledescription');
    else viewport.setAttribute('aria-roledescription', 'carrousel');
    settle();
  }
  landscapeLayout.addEventListener('change', syncLayout);
  syncLayout();
  // Deferred images have no src yet here. Wait for their load before decoding
  // so the carousel never advances into an empty copy on the first visit.
  const sourceReady = img => new Promise(resolve => {
    if (img.getAttribute('src') && img.complete) { resolve(); return; }
    const done = () => {
      img.removeEventListener('load', done);
      img.removeEventListener('error', done);
      resolve();
    };
    img.addEventListener('load', done);
    img.addEventListener('error', done);
  });
  Promise.allSettled(originals.map(async card => {
    const img = card.querySelector('img');
    await sourceReady(img);
    if (typeof img.decode === 'function') await img.decode();
  })).then(() => { ready = true; });
})();
