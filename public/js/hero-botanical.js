
  (() => {
    const composition = document.querySelector('.hero-botanical-composition');
    if (!composition) return;

    const originalImage = composition.querySelector('.hero-botanical-original');
    const baseCanvas = composition.querySelector('.hero-botanical-canvas');

    const cleanTransparentEdges = (context, width, height) => {
      const frame = context.getImageData(0, 0, width, height);
      const pixels = frame.data;

      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset + 3] >= 16) continue;
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
        pixels[offset + 3] = 0;
      }

      context.putImageData(frame, 0, 0);
    };

    const renderBotanicalComposition = () => {
      if (!originalImage?.naturalWidth || !baseCanvas) return false;

      const width = originalImage.naturalWidth;
      const height = originalImage.naturalHeight;
      baseCanvas.width = width;
      baseCanvas.height = height;
      baseCanvas.style.aspectRatio = `${width} / ${height}`;

      const context = baseCanvas.getContext('2d', { willReadFrequently: true });
      context.clearRect(0, 0, width, height);
      context.drawImage(originalImage, 0, 0, width, height);
      cleanTransparentEdges(context, width, height);
      return true;
    };

    const showBotanicalArtwork = () => {
      if (!originalImage?.naturalWidth) return;
      originalImage.style.display = 'none';

      try {
        if (renderBotanicalComposition() && baseCanvas) {
          baseCanvas.style.display = 'block';
        }
      } catch (error) {
        showFallbackArtwork();
      }
    };

    const showFallbackArtwork = () => {
      if (originalImage?.naturalWidth) {
        originalImage.style.display = 'block';
        originalImage.style.opacity = '.92';
      }
      if (baseCanvas) baseCanvas.style.display = 'none';
    };

    if (originalImage?.complete) {
      originalImage.naturalWidth ? showBotanicalArtwork() : showFallbackArtwork();
    } else {
      originalImage?.addEventListener('load', showBotanicalArtwork, { once: true });
      originalImage?.addEventListener('error', showFallbackArtwork, { once: true });
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const drawLines = [...composition.querySelectorAll('#botanical .draw-line, #orbits .draw-line, #stars .draw-line')];
    const detailDots = [...composition.querySelectorAll('#botanical .detail-dot, #orbits .detail-dot, #stars .detail-dot')];
    const detailArt = composition.querySelector('.detail-art');
    const vectorOverlay = composition.querySelector('#vector-overlay');
    const botanical = composition.querySelector('#botanical');
    const orbits = composition.querySelector('#orbits');
    const stars = composition.querySelector('#stars');
    let revealTimeline;

    const primeLine = (line) => {
      const length = Math.max(1, line.getTotalLength());
      gsap.set(line, {
        strokeDasharray: length,
        strokeDashoffset: length,
        opacity: 1
      });
    };

    const resetArtwork = () => {
      drawLines.forEach(primeLine);
      gsap.set(detailDots, { opacity: 0, scale: 0, transformOrigin: 'center' });
      if (detailArt) gsap.set(detailArt, { opacity: .84 });
      gsap.set([botanical, orbits, stars], { opacity: 1 });
      gsap.set(vectorOverlay, { opacity: 1 });
    };

    const drawGroup = (timeline, selector, position, duration, stagger) => {
      const lines = [...composition.querySelectorAll(`${selector} .draw-line`)];
      timeline.to(lines, {
        strokeDashoffset: 0,
        duration,
        ease: 'sine.inOut',
        stagger: { each: stagger, from: 'start' }
      }, position);
    };

    const showStatic = () => {
      drawLines.forEach((line) => {
        line.style.strokeDasharray = 'none';
        line.style.strokeDashoffset = '0';
      });
      if (!window.gsap) return;
      gsap.set(detailDots, { opacity: .9, scale: 1 });
      if (detailArt) gsap.set(detailArt, { opacity: .84 });
      gsap.set(vectorOverlay, { opacity: 1 });
    };

    const playReveal = () => {
      if (!window.gsap) {
        if (detailArt) detailArt.style.opacity = '.84';
        if (vectorOverlay) vectorOverlay.style.opacity = '1';
        return;
      }

      revealTimeline?.kill();
      resetArtwork();

      revealTimeline = gsap.timeline({
        defaults: { overwrite: 'auto' }
      });

      drawGroup(revealTimeline, '#flowers', 0, .62, .045);
      drawGroup(revealTimeline, '#leaves', .34, .54, .028);
      drawGroup(revealTimeline, '#orbits', .72, .76, .09);
      drawGroup(revealTimeline, '#stars', 1.08, .46, .04);

      revealTimeline.to(detailDots, {
        opacity: .9,
        scale: 1,
        duration: .35,
        ease: 'sine.out',
        stagger: .025
      }, .92);

      const naturalDuration = revealTimeline.duration();
      if (naturalDuration > 0) {
        revealTimeline.timeScale(naturalDuration / 5);
      }
    };

    const boot = () => {
      if (reducedMotion) {
        showStatic();
        return;
      }
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        playReveal();
      }, { root: phone });
      observer.observe(composition);
    };

    if (!reducedMotion && window.gsap) resetArtwork();

    if (document.readyState === 'complete') {
      requestAnimationFrame(boot);
    } else {
      window.addEventListener('load', boot, { once: true });
    }
  })();
