(() => {
  const slideshow = document.querySelector('.hero-slideshow');
  if (!slideshow) return;
  const photos = [...slideshow.querySelectorAll('img')];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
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
        try {
          await photo.decode();
          return true;
        } catch {
          return false;
        }
      })());
    }
    return loaded.get(photo);
  };

  const show = (photo) => {
    for (const item of photos) {
      item.classList.toggle('is-leaving', false);
      item.classList.toggle('is-current', item === photo);
    }
    current = photo;
    slideshow.classList.add('is-ready');
  };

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

  (async () => {
    for (const photo of photos) {
      if (!await load(photo)) continue;
      show(photo);
      schedule();
      break;
    }
  })();
})();
