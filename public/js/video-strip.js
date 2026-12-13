(async () => {
  'use strict';
  const section = document.querySelector('.film-strip');
  if (!section || !('IntersectionObserver' in window)) return;

  const track = section.querySelector('.film-strip-track');
  const viewport = section.querySelector('.film-strip-viewport');
  const group = track.querySelector('.film-strip-group');
  try {
    const response = await fetch('/api/studio/videos', { cache: 'no-store' });
    if (!response.ok) throw new Error('Video catalogue unavailable');
    const items = await response.json();
    if (!Array.isArray(items)) throw new Error('Invalid video catalogue');
    const cards = items.filter(item => item && typeof item.src === 'string' && typeof item.poster === 'string' &&
      /^(videos\/studio\/[\w-]+\.mp4|api\/studio\/media\/[\da-f-]+\.mp4)$/i.test(item.src) &&
      /^(videos\/studio\/[\w-]+\.jpg|api\/studio\/media\/[\da-f-]+\.jpg)$/i.test(item.poster)).map(item => {
      const card = document.createElement('div'); card.className = 'film-strip-card';
      const poster = document.createElement('img'); poster.src = `/${item.poster}`;
      poster.alt = ''; poster.decoding = 'async';
      const video = document.createElement('video'); video.muted = true; video.defaultMuted = true;
      video.loop = true; video.playsInline = true; video.preload = 'none';
      const source = document.createElement('source'); source.src = `/${item.src}`; source.type = 'video/mp4';
      video.append(source); card.append(poster, video); return card;
    });
    group.replaceChildren(...cards);
  } catch { /* The strip stays hidden if its catalogue cannot be loaded. */ }
  if (!group.children.length) { section.hidden = true; return; }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  if (!reducedMotion.matches) section.classList.add('film-reveal-enabled');
  section.hidden = false;
  const copy = group.cloneNode(true);
  copy.setAttribute('aria-hidden', 'true');
  track.append(copy);

  const root = document.getElementById('phone');
  if (!reducedMotion.matches) {
    const revealObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-revealed');
        revealObserver.unobserve(entry.target);
      });
    }, { root, threshold: 0.08 });
    track.querySelectorAll('.film-strip-card').forEach(card => revealObserver.observe(card));
  }
  const videos = [...track.querySelectorAll('video')];
  const playPending = new WeakSet();
  let sectionVisible = false;
  let playbackTimer = null;
  let exitTimer = null;

  videos.forEach(video => {
    // Cloning a media element need not copy its runtime muted state.
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    const card = video.closest('.film-strip-card');
    const showFrame = () => card.classList.add('has-frame');
    if (typeof video.requestVideoFrameCallback === 'function') {
      let framePending = false;
      const awaitFrame = () => {
        if (framePending) return;
        framePending = true;
        video.requestVideoFrameCallback(() => { framePending = false; showFrame(); });
      };
      awaitFrame();
      video.addEventListener('emptied', () => { card.classList.remove('has-frame'); awaitFrame(); });
    } else {
      video.addEventListener('loadeddata', showFrame);
      if (video.readyState >= 2) showFrame();
      video.addEventListener('emptied', () => card.classList.remove('has-frame'));
    }
    video.addEventListener('error', () => card.classList.remove('has-frame'));
  });

  function play(video) {
    if (!video.paused || playPending.has(video)) return;
    playPending.add(video);
    Promise.resolve(video.play()).catch(() => {}).finally(() => playPending.delete(video));
  }

  function updatePlayback() {
    const active = sectionVisible && !document.hidden && !reducedMotion.matches;
    section.classList.toggle('is-active', active);
    if (!active) {
      videos.forEach(video => video.pause());
      return;
    }

    const windowRect = viewport.getBoundingClientRect();
    const exitDistance = windowRect.width;
    videos.forEach(video => {
      const rect = video.getBoundingClientRect();
      const nearby = rect.right > windowRect.left - 100 && rect.left < windowRect.right + 100;
      const farAway = rect.right < windowRect.left - exitDistance || rect.left > windowRect.right + exitDistance;
      if (nearby) play(video);
      else if (farAway && !video.paused) video.pause();
    });
  }

  function syncPlayback() {
    const active = sectionVisible && !document.hidden && !reducedMotion.matches;
    if (active && !playbackTimer) playbackTimer = setInterval(updatePlayback, 500);
    if (!active && playbackTimer) {
      clearInterval(playbackTimer);
      playbackTimer = null;
    }
    updatePlayback();
  }

  new IntersectionObserver(entries => {
    if (entries[0].isIntersecting) {
      clearTimeout(exitTimer);
      exitTimer = null;
      if (!sectionVisible) {
        sectionVisible = true;
        syncPlayback();
      }
    } else if (sectionVisible && !exitTimer) {
      // Ignore a brief loss of intersection while the strip settles into view.
      exitTimer = setTimeout(() => {
        exitTimer = null;
        sectionVisible = false;
        syncPlayback();
      }, 300);
    }
  }, { root, threshold: 0.01 }).observe(section);

  document.addEventListener('visibilitychange', syncPlayback);
  reducedMotion.addEventListener('change', syncPlayback);
})();
