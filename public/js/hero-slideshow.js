(() => {
  const slideshow = document.querySelector('.hero-slideshow');
  if (!slideshow) return;
  let photos = [...slideshow.querySelectorAll('img')];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const first = photos[0];
  const fallback = () => {
    if (first?.dataset.heroFallback) { first.src = first.dataset.heroFallback; delete first.dataset.heroFallback; }
  };
  first?.addEventListener?.('error', fallback, { once: true });
  if (first?.complete && !first.naturalWidth) fallback();
  const loaded = new Map();
  let current = null;
  let timer;
  let generation = 0;

  const load = (photo) => {
    if (!loaded.has(photo)) {
      loaded.set(photo, (async () => {
        if (photo.dataset.src) {
          photo.src = photo.dataset.src;
          photo.removeAttribute('data-src');
        }
        const attemptedSrc = photo.src;
        try {
          await photo.decode();
          return true;
        } catch {
          if (photo.dataset.heroFallback) {
            photo.src = photo.dataset.heroFallback;
            delete photo.dataset.heroFallback;
            try { await photo.decode(); return true; } catch {}
          }
          // The first image's error listener may already have switched to its fallback.
          if (photo === first && photo.src !== attemptedSrc) {
            try { await photo.decode(); return true; } catch {}
          }
          return false;
        }
      })());
    }
    return loaded.get(photo);
  };

  const show = (photo) => {
    if (!current) document.documentElement?.classList.add('hero-initial-frame-ready');
    for (const item of photos) {
      item.classList.toggle('is-leaving', false);
      item.classList.toggle('is-current', item === photo);
    }
    current = photo;
    slideshow.classList.add('is-ready');
  };

  // Decode the high-priority first request while the slideshow catalogue loads.
  const firstReady = first ? load(first).then(ready => {
    if (ready) show(first);
    return ready;
  }) : Promise.resolve(false);

  const nextAvailable = async () => {
    const index = photos.indexOf(current);
    for (let offset = 1; offset < photos.length; offset++) {
      const photo = photos[(index + offset) % photos.length];
      if (await load(photo)) return photo;
    }
    return null;
  };

  const schedule = () => {
    if (motion.matches || !current) return;
    const version = generation;
    // Load only the next usable photograph while the current one stays visible.
    const upcoming = nextAvailable();
    timer = setTimeout(async () => {
      const photo = await upcoming;
      if (version !== generation || !photo) return;
      current.classList.toggle('is-leaving', true);
      timer = setTimeout(() => {
        if (version !== generation) return;
        show(photo);
        schedule();
      }, 750);
    }, 5250);
  };

  motion.addEventListener('change', () => {
    generation++;
    clearTimeout(timer);
    current?.classList.toggle('is-leaving', false);
    schedule();
  });

  window.AlinaHeroReady = (async () => {
    if (typeof fetch === 'function') {
      try {
        const response = await fetch('/api/hero', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('Hero unavailable');
        const data = await response.json();
        if (!Array.isArray(data.items) || !data.items.length || data.items.length > 24) throw new Error('Hero unavailable');
        for (const item of data.items) {
          if (!/^\/(?:images\/[a-zA-Z0-9._/-]+|api\/gallery\/images\/[a-f0-9-]+\.webp)$/.test(item.src) ||
              !['mobileX', 'mobileY', 'desktopX', 'desktopY'].every(key => typeof item[key] === 'number' && item[key] >= 0 && item[key] <= 100)) throw new Error('Invalid hero');
        }
        photos = data.items.map((item, index) => {
          const photo = index ? document.createElement('img') : photos[0];
          if (index) photo.dataset.src = item.src;
          photo.width = item.width; photo.height = item.height; photo.alt = ''; photo.decoding = 'async';
          photo.style.setProperty('--hero-mobile-position', `${item.mobileX}% ${item.mobileY}%`);
          photo.style.setProperty('--hero-desktop-position', `${item.desktopX}% ${item.desktopY}%`);
          return photo;
        });
        slideshow.replaceChildren(...photos);
      } catch { /* The HTML photos remain the offline/service-error fallback. */ }
    }
    if (await firstReady) { schedule(); return; }
    for (const photo of photos.slice(1)) {
      if (!await load(photo)) continue;
      show(photo);
      schedule();
      break;
    }
  })();
})();
