
  const phone = document.getElementById('phone');
  const heroSlideshow = document.querySelector('.hero-slideshow');
  Promise.all([...heroSlideshow.querySelectorAll('img')].map((photo) => photo.decode()))
    .then(() => heroSlideshow.classList.add('is-ready'))
    .catch((error) => console.error('Unable to load the hero photographs', error));
  const burger = document.getElementById('burger');
  const close = document.getElementById('close');
  const veil = document.getElementById('veil');
  const language = document.getElementById('language');
  const languageTrigger = document.getElementById('languageTrigger');
  const siteHeader = document.querySelector('.site-header');
  const heroCopy = document.querySelector('.hero-copy');
  const heroComposition = document.querySelector('.hero-botanical-composition');
  const aboutPanel = document.getElementById('about');
  const botanicalAnchor = document.getElementById('botanical-anchor');
  const botanicalLines = heroComposition?.querySelector('.hero-botanical-canvas');
  if (heroComposition && aboutPanel) aboutPanel.prepend(heroComposition);
  const roseComposition = document.querySelector('.rose-composition');
  const galleryPanel = document.getElementById('portfolio');
  const galleryTitle = document.getElementById('gallery-title');
  const pawComposition = document.querySelector('.paw-composition');
  const formationCard = document.getElementById('formation-card');
  const contactPanel = document.getElementById('contact');
  const contactTitle = document.getElementById('contact-title');
  const birdComposition = document.querySelector('.bird-composition');
  let birdScrollReference = 0;
  const servicesPanel = document.getElementById('other-services');
  const servicesTitle = document.getElementById('other-services-title');
  const faqCharacter = document.querySelector('.faq-character');
  let characterScrollReference = 0;
  const lowerArtworkLayer = document.createElement('div');
  lowerArtworkLayer.className = 'lower-artwork-layer';
  lowerArtworkLayer.setAttribute('aria-hidden', 'true');
  phone.append(lowerArtworkLayer);
  for (const artwork of [pawComposition, birdComposition]) {
    if (artwork) lowerArtworkLayer.append(artwork);
  }
  let pawMotionBounds = null;
  let birdMotionBounds = null;

  function boundedArtworkOffset(offset, bounds) {
    return bounds ? Math.max(bounds.min - bounds.base, Math.min(bounds.max - bounds.base, offset)) : offset;
  }

  const heroVideo = document.querySelector('.hero-video');

  if (heroVideo) {
    heroVideo.pause();
    heroVideo.remove();
  }

  let headerScrollFrame = null;
  const scrollCompositions = [
    { element: heroComposition, section: aboutPanel, reference: 0 },
    { element: document.querySelector('.bust-composition'), section: document.getElementById('tatouage-process'), reference: 0 },
    { element: roseComposition, section: galleryPanel, reference: 0 },
    { element: pawComposition, section: contactPanel, reference: 0 }
  ].filter(item => item.element && item.section);
  const reducedBotanicalMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function measureHeroCopy() {
    if (!heroCopy) return;
    phone.style.setProperty('--hero-copy-height', `${heroCopy.offsetHeight}px`);
  }

  // Anchor decorative artwork to the layout with FAQ answers collapsed.
  // This also preserves those anchors on a real resize while an answer is open.
  function faqExpansionBefore(element) {
    let height = 0;
    for (const answer of document.querySelectorAll('.faq-answer')) {
      if (answer.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) {
        height += answer.getBoundingClientRect().height;
      }
    }
    return height;
  }

  function alignBotanicalComposition() {
    const character = faqCharacter;
    const wideArtwork = window.matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)').matches;
    const characterParent = wideArtwork ? lowerArtworkLayer : document.getElementById('faq-title');
    if (character && characterParent && character.parentElement !== characterParent) {
      characterParent.append(character);
    }
    if (character && wideArtwork && servicesPanel && servicesTitle) {
      const titleRect = servicesTitle.getBoundingClientRect();
      const firstCard = servicesPanel.querySelector('.service-card').getBoundingClientRect();
      const phoneOrigin = phone.getBoundingClientRect().top + phone.clientTop;
      const expansion = faqExpansionBefore(servicesPanel);
      characterScrollReference = phone.scrollTop + servicesPanel.getBoundingClientRect().top - phoneOrigin - expansion - siteHeader.offsetHeight;
      character.style.setProperty('--faq-art-top', `${phone.scrollTop + (titleRect.top + firstCard.top) / 2 - phoneOrigin - expansion}px`);
    }
    const anchorLine = botanicalAnchor?.getClientRects()[0];
    if (wideArtwork && heroComposition && aboutPanel) {
      // Start beside the section heading, independently of canvas loading and text wrapping.
      const heading = aboutPanel.querySelector('#about-title');
      const headingTop = heading.getBoundingClientRect().top -
        aboutPanel.getBoundingClientRect().top - aboutPanel.clientTop;
      heroComposition.style.setProperty('--botanical-top', `${Math.max(0, headingTop - 24)}px`);
    } else if (anchorLine && botanicalLines && heroComposition && botanicalLines.getClientRects().length) {
      // Restore the mobile anchor at the first biography line, using the visible canvas.
      // Recalculate after resizing so tablet/desktop geometry is never reused on mobile.
      const botanicalAnchorInset = botanicalLines.getBoundingClientRect().top -
        heroComposition.getBoundingClientRect().top;
      const localAnchor = anchorLine.top - aboutPanel.getBoundingClientRect().top - aboutPanel.clientTop;
      heroComposition.style.setProperty('--botanical-top', `${localAnchor - botanicalAnchorInset}px`);
    }
    if (roseComposition && galleryPanel && galleryTitle) {
      const titleBottom = galleryTitle.getBoundingClientRect().bottom -
        galleryPanel.getBoundingClientRect().top - galleryPanel.clientTop;
      roseComposition.style.setProperty('--roses-top', `${titleBottom + 8}px`);
      roseComposition.classList.add('is-positioned');
    }
    const phoneOrigin = phone.getBoundingClientRect().top + phone.clientTop;
    const collapsedCoordinate = (element, edge = 'top') =>
      phone.scrollTop + element.getBoundingClientRect()[edge] - phoneOrigin - faqExpansionBefore(element);
    const footer = document.querySelector('.legal-footer');
    const contentEnd = collapsedCoordinate(footer || contactPanel, 'bottom');
    lowerArtworkLayer.style.setProperty('--lower-artwork-height', `${Math.max(0, contentEnd)}px`);

    if (pawComposition && formationCard && contactPanel && contactTitle) {
      const midpoint = (formationCard.getBoundingClientRect().bottom - faqExpansionBefore(formationCard) +
        contactTitle.getBoundingClientRect().top - faqExpansionBefore(contactTitle)) / 2;
      const localTop = phone.scrollTop + midpoint - phone.getBoundingClientRect().top -
        phone.clientTop - pawComposition.offsetHeight / 2;
      const pawImage = pawComposition.querySelector('img');
      const pawImageHeight = pawImage?.naturalWidth
        ? Math.min(pawComposition.clientHeight,
          pawComposition.clientWidth * pawImage.naturalHeight / pawImage.naturalWidth)
        : pawComposition.clientHeight;
      const preferredTop = localTop + 48 + pawImageHeight * 5 / 3;
      const min = Math.max(0, collapsedCoordinate(contactPanel) - pawComposition.offsetHeight * .25);
      const max = Math.max(min, contentEnd - pawComposition.offsetHeight - 12);
      const motionRoom = Math.min(pawComposition.offsetHeight * .3, (max - min) / 2);
      const base = Math.max(min, Math.min(max - motionRoom, preferredTop));
      pawMotionBounds = {min, max, base, shift: pawImageHeight / 2};
      pawComposition.style.setProperty('--paw-top', `${base}px`);
      pawComposition.classList.add('is-positioned');
    }
    if (birdComposition && servicesPanel && servicesTitle) {
      const titleTop = phone.scrollTop + servicesTitle.getBoundingClientRect().top -
        phone.getBoundingClientRect().top - phone.clientTop - faqExpansionBefore(servicesTitle);
      // Keep a stable anchor in the collapsed layout; only the scroll offset is animated.
      const faqPanel = document.getElementById('faq');
      const faqTop = faqPanel
        ? phone.scrollTop + faqPanel.getBoundingClientRect().top - phone.getBoundingClientRect().top - phone.clientTop
        : titleTop;
      birdScrollReference = faqTop;
      const restingOffset = reducedBotanicalMotion.matches ? 0 : (faqTop - titleTop) * .2;
      const min = Math.max(0, faqTop - birdComposition.offsetHeight / 2);
      const max = Math.max(min, Math.min(contentEnd, collapsedCoordinate(servicesPanel, 'bottom')) - birdComposition.offsetHeight);
      const base = Math.max(min, Math.min(max, titleTop - birdComposition.offsetHeight / 6 + restingOffset));
      birdMotionBounds = {min, max, base};
      birdComposition.style.setProperty('--bird-top', `${base}px`);
      birdComposition.classList.add('is-positioned');
    }
    const phoneTop = phone.getBoundingClientRect().top + phone.clientTop;
    for (const item of scrollCompositions) {
      // Stable section coordinate with all FAQ expansion excluded, like the bird anchor.
      item.reference = phone.scrollTop + item.section.getBoundingClientRect().top -
        phoneTop - siteHeader.offsetHeight - faqExpansionBefore(item.section);
    }
  }

  function updateSmartHeader() {
    headerScrollFrame = null;
    const currentScroll = Math.max(phone.scrollTop, 0);
    if (faqCharacter && faqCharacter.parentElement === lowerArtworkLayer) {
      const offset = reducedBotanicalMotion.matches ? 0 : (currentScroll - characterScrollReference) * .2;
      faqCharacter.style.setProperty('--character-scroll-offset', `${offset}px`);
    }
    siteHeader.classList.toggle('is-scrolled', currentScroll > 8);
    if (birdComposition) {
      // No scrollHeight, answer height, easing tail or native timeline progress here.
      const birdOffset = reducedBotanicalMotion.matches ? 0 : (currentScroll - birdScrollReference) * .2;
      birdComposition.style.setProperty('--bird-scroll-offset', `${boundedArtworkOffset(birdOffset, birdMotionBounds)}px`);
    }
    // Every silhouette uses the same pixel-based scroll motion as the bird.
    // No page-height range, end-of-timeline clamp or trailing animation frames.
    for (const item of scrollCompositions) {
      const offset = reducedBotanicalMotion.matches ? 0 : (currentScroll - item.reference) * .2;
      if (item.element === heroComposition || item.element === roseComposition) {
        // Update only the composite transform, not an inherited variable across SVG descendants.
        item.element.style.transform = `translate3d(0, ${offset}px, 0)`;
      } else {
        // Paw motion stays linear like the other silhouettes. Its clipping layer
        // contains overflow without freezing the transform at the page boundary.
        const artworkOffset = item.element === pawComposition
          ? offset + (pawMotionBounds?.shift || 0)
          : offset;
        item.element.style.setProperty('--botanical-scroll-offset', `${artworkOffset}px`);
      }
    }
  }
  reducedBotanicalMotion.addEventListener('change', updateSmartHeader);

  phone.addEventListener('scroll', () => {
    if (headerScrollFrame !== null) return;
    headerScrollFrame = requestAnimationFrame(updateSmartHeader);
  }, { passive: true });
  let artworkLayoutFrame = null;
  let artworkLayoutTimer = null;
  function scheduleArtworkLayout() {
    if (artworkLayoutFrame !== null) cancelAnimationFrame(artworkLayoutFrame);
    clearTimeout(artworkLayoutTimer);
    artworkLayoutFrame = requestAnimationFrame(() => {
      measureHeroCopy();
      artworkLayoutFrame = requestAnimationFrame(() => {
        artworkLayoutFrame = null;
        if (phone.classList.contains('menu-open')) {
          phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
        }
        alignBotanicalComposition();
        updateSmartHeader();
      });
    });
    // A final pass after mobile viewport and orientation media-query changes settle.
    artworkLayoutTimer = setTimeout(() => {
      measureHeroCopy();
      alignBotanicalComposition();
      updateSmartHeader();
    }, 180);
  }
  window.addEventListener('resize', scheduleArtworkLayout, {passive: true});
  window.visualViewport?.addEventListener('resize', scheduleArtworkLayout, {passive: true});
  window.screen?.orientation?.addEventListener('change', scheduleArtworkLayout);
  if (document.fonts?.ready) document.fonts.ready.then(scheduleArtworkLayout);
  measureHeroCopy();
  alignBotanicalComposition();
  updateSmartHeader();
  window.addEventListener('load', scheduleArtworkLayout, {once: true});

  const serviceReturnKey = 'alina-maquillage-return';
  const serviceRestoreKey = 'alina-maquillage-restore';
  document.querySelectorAll('#maquillage-permanent-link, #formation-link, .drawer nav a[href="maquillage-permanent.html"], .drawer nav a[href="formation.html"], .desktop-nav a[href="maquillage-permanent.html"], .desktop-nav a[href="formation.html"]').forEach(link => link.addEventListener('click', () => {
    try {
      sessionStorage.setItem(serviceReturnKey, JSON.stringify({
        url: location.href,
        scrollTop: phone.scrollTop
      }));
    } catch { /* The link also works without session storage. */ }
  }));
  window.addEventListener('pageshow', event => {
    try {
      const backNavigation = event.persisted ||
        performance.getEntriesByType('navigation')[0]?.type === 'back_forward';
      if (!backNavigation && sessionStorage.getItem(serviceRestoreKey) !== '1') return;
      const saved = JSON.parse(sessionStorage.getItem(serviceReturnKey));
      if (!saved || saved.url !== location.href || !Number.isFinite(saved.scrollTop)) return;
      sessionStorage.removeItem(serviceReturnKey);
      sessionStorage.removeItem(serviceRestoreKey);
      requestAnimationFrame(() => {
        const previousBehavior = phone.style.scrollBehavior;
        const previousSnap = phone.style.scrollSnapType;
        phone.style.scrollBehavior = 'auto';
        phone.style.scrollSnapType = 'none';
        phone.scrollTop = saved.scrollTop;
        alignBotanicalComposition();
        updateSmartHeader();
        requestAnimationFrame(() => {
          phone.style.scrollBehavior = previousBehavior;
          phone.style.scrollSnapType = previousSnap;
        });
      });
    } catch { /* Native history restoration remains available. */ }
  });

  function setMenu(open) {
    if (open) {
      // Absolute layers use the scroll container's content coordinates.
      phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
    }
    phone.classList.toggle('menu-open', open);
    document.documentElement.classList.toggle('menu-locked', open);
    document.body.classList.toggle('menu-locked', open);
    burger.setAttribute('aria-expanded', String(open));
    updateSmartHeader();
  }
  function preventMenuScroll(event) {
    if (!phone.classList.contains('menu-open')) return;
    const landscape = window.matchMedia('(orientation: landscape) and (max-height: 600px) and (max-width: 1100px)').matches;
    const wideLayout = window.matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)').matches;
    if ((landscape || wideLayout) && event.target.closest?.('.drawer')) return;
    event.preventDefault();
  }
  document.addEventListener('touchmove', preventMenuScroll, { passive: false });
  document.addEventListener('wheel', preventMenuScroll, { passive: false });
  window.matchMedia('(min-width: 1200px)').addEventListener('change', event => {
    if (event.matches && phone.classList.contains('menu-open')) setMenu(false);
  });
  burger.addEventListener('click', () => setMenu(true));
  close.addEventListener('click', () => setMenu(false));
  veil.addEventListener('click', () => setMenu(false));
  document.querySelectorAll('.drawer nav a, .desktop-nav a').forEach((link) => {
    link.addEventListener('click', (event) => {
      setMenu(false);
      if (!link.getAttribute('href')?.startsWith('#')) return;
      const target = document.getElementById(link.hash.slice(1));
      if (target) {
        event.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });
  document.querySelectorAll('.drawer-reserve').forEach((link) => {
    link.addEventListener('click', () => setMenu(false));
  });

  languageTrigger.addEventListener('click', () => {
    const open = language.classList.toggle('open');
    languageTrigger.setAttribute('aria-expanded', String(open));
  });
  document.querySelectorAll('[data-lang]').forEach((button) => {
    button.addEventListener('click', () => {
      document.getElementById('currentLanguage').textContent = button.dataset.lang;
      language.classList.remove('open');
      languageTrigger.setAttribute('aria-expanded', 'false');
    });
  });

  const design = { darkness: 48, textPosition: 54 };
  function renderDesign() {
    phone.style.setProperty('--shade', design.darkness / 100);
    phone.style.setProperty('--copy-y', design.textPosition + '%');
    phone.style.setProperty('--copy-position', design.textPosition / 100);
    measureHeroCopy();
  }
  renderDesign();

  if (globalThis.Tweak) {
    const tweak = new Tweak({ container: phone, onChange: renderDesign });
    tweak.addSlider(design, 'darkness', { label: 'Video darkness', min: 25, max: 80, unit: '%', reference: '--shade' });
    tweak.addSlider(design, 'textPosition', { label: 'Text position', min: 42, max: 66, unit: '%', reference: '--copy-y' });
  }

  document.querySelectorAll('.style-card-inner').forEach((inner) => {
    if (inner.querySelector('.style-card-edge')) return;

    // Four narrow side planes form the thickness without opaque full-card slices.
    const edges = document.createDocumentFragment();
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const edge = document.createElement('span');
      edge.className = `style-card-edge style-card-edge--${side}`;
      edge.setAttribute('aria-hidden', 'true');
      edges.appendChild(edge);
    }
    inner.prepend(edges);
  });

  document.querySelectorAll('[data-flip-card]').forEach((card) => {
    const inner = card.querySelector('.style-card-inner');
    const front = card.querySelector('.style-card-front');
    const back = card.querySelector('.style-card-back');
    const cardName = card.querySelector('h3')?.textContent.trim() || 'STYLE';
    const cardStyle = card.dataset.style;
    const hasBackImage = Boolean(back.querySelector('img'));

    if (!front.querySelector('.style-card-interaction-hint')) {
      const interactionHint = document.createElement('span');
      interactionHint.className = 'style-card-interaction-hint';
      interactionHint.textContent = 'Touchez ou glissez pour découvrir';
      interactionHint.setAttribute('aria-hidden', 'true');
      front.append(interactionHint);
    }
    card.setAttribute('aria-label', `${cardName} — touchez ou faites glisser la carte pour ${hasBackImage ? 'voir un exemple' : 'voir le verso'}`);

    if (cardStyle === 'fine-line') {
      const sourceImage = back.querySelector('img');
      if (sourceImage) {
        sourceImage.src = 'images/fine-line-card-source.png';
        sourceImage.removeAttribute('srcset');
        sourceImage.decoding = 'async';
      }
    }

    if (cardStyle === 'black-grey' && !front.querySelector('.style-card-silhouette--black-grey')) {
      const silhouette = document.createElement('img');
      silhouette.className = 'style-card-silhouette--black-grey';
      silhouette.src = 'images/black-grey-tattoo-silhouette.png';
      silhouette.alt = '';
      silhouette.decoding = 'async';
      silhouette.setAttribute('aria-hidden', 'true');
      front.prepend(silhouette);
    }

    if (cardStyle === 'unique' && !front.querySelector('.style-card-silhouette--unique')) {
      const silhouette = document.createElement('img');
      silhouette.className = 'style-card-silhouette--unique';
      silhouette.src = 'images/unique-tattoo-silhouette.png';
      silhouette.alt = '';
      silhouette.decoding = 'async';
      silhouette.setAttribute('aria-hidden', 'true');
      front.prepend(silhouette);
    }

    if (cardStyle === 'fine-line' && !back.querySelector('.style-card-focus-image--fine-line')) {
      const sourceImage = back.querySelector('img');
      if (sourceImage) {
        const focusImage = sourceImage.cloneNode(false);
        focusImage.className = 'style-card-focus-image--fine-line';
        focusImage.alt = '';
        focusImage.decoding = 'async';
        focusImage.setAttribute('aria-hidden', 'true');
        back.append(focusImage);
      }
    }

    if (cardStyle === 'unique' && !back.querySelector('.style-card-focus-image--unique')) {
      const sourceImage = back.querySelector('img');
      if (sourceImage) {
        const focusImage = sourceImage.cloneNode(false);
        focusImage.className = 'style-card-focus-image--unique';
        focusImage.alt = '';
        focusImage.decoding = 'async';
        focusImage.setAttribute('aria-hidden', 'true');
        back.append(focusImage);
      }
    }

    let activePointer = null;
    let startX = 0;
    let startY = 0;
    let turnIndex = 0;
    let dragStartAngle = 0;
    let stackPriorityTimer = null;
    let suppressClickUntil = 0;

    function claimStackPriority() {
      document.querySelectorAll('[data-flip-card].is-stack-priority').forEach((otherCard) => {
        if (otherCard !== card) otherCard.classList.remove('is-stack-priority');
      });
      window.clearTimeout(stackPriorityTimer);
      card.classList.add('is-stack-priority');
    }

    function releaseStackPriorityAfterTurn() {
      window.clearTimeout(stackPriorityTimer);
      stackPriorityTimer = window.setTimeout(() => {
        if (activePointer === null) card.classList.remove('is-stack-priority');
      }, 950);
    }

    function setCardTurn(nextTurnIndex) {
      const changedSide = nextTurnIndex !== turnIndex;
      turnIndex = nextTurnIndex;
      const flipped = Math.abs(turnIndex % 2) === 1;
      inner.style.setProperty('--card-turn', `${turnIndex * -180}deg`);
      card.classList.toggle('is-flipped', flipped);
      card.setAttribute('aria-pressed', String(flipped));
      front.setAttribute('aria-hidden', String(flipped));
      back.setAttribute('aria-hidden', String(!flipped));
      card.setAttribute(
        'aria-label',
        flipped
          ? `${cardName} — touchez ou faites glisser la carte pour revenir à la description`
          : `${cardName} — touchez ou faites glisser la carte pour ${hasBackImage ? 'voir un exemple' : 'voir le verso'}`
      );
      if (changedSide) card.closest('.about-style-icons')?.classList.add('has-card-interaction');
    }

    card.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      claimStackPriority();
      activePointer = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      dragStartAngle = turnIndex * -180;
      card.classList.add('is-dragging');
      try { card.setPointerCapture(event.pointerId); } catch (_) {}
    });

    card.addEventListener('pointermove', (event) => {
      if (event.pointerId !== activePointer) return;
      const deltaX = event.clientX - startX;
      const deltaY = event.clientY - startY;
      if (Math.abs(deltaY) > Math.abs(deltaX) * 1.25) return;

      const width = Math.max(card.clientWidth, 1);
      const turn = Math.max(-180, Math.min(180, (deltaX / width) * 190));
      const angle = dragStartAngle + turn;
      inner.style.transform = `rotateY(${angle}deg)`;
    });

    function finishSwipe(event, cancelled = false) {
      if (event.pointerId !== activePointer) return;
      const deltaX = event.clientX - startX;
      const deltaY = event.clientY - startY;
      const threshold = Math.max(46, card.clientWidth * .18);
      const horizontalSwipe = Math.abs(deltaX) > Math.abs(deltaY) * 1.15;
      const tap = !cancelled && Math.hypot(deltaX, deltaY) <= 12;
      let nextTurnIndex = turnIndex;

      if (tap) {
        nextTurnIndex += 1;
      } else if (!cancelled && horizontalSwipe && Math.abs(deltaX) >= threshold) {
        nextTurnIndex += deltaX < 0 ? 1 : -1;
      }

      if (nextTurnIndex !== turnIndex) {
        suppressClickUntil = performance.now() + 450;
      }

      activePointer = null;
      card.classList.remove('is-dragging');
      setCardTurn(nextTurnIndex);
      requestAnimationFrame(() => inner.style.removeProperty('transform'));
      releaseStackPriorityAfterTurn();
    }

    card.addEventListener('pointerup', (event) => finishSwipe(event));
    card.addEventListener('pointercancel', (event) => finishSwipe(event, true));
    card.addEventListener('click', () => {
      if (performance.now() < suppressClickUntil) return;
      claimStackPriority();
      setCardTurn(turnIndex + 1);
      releaseStackPriorityAfterTurn();
    });
    card.addEventListener('dragstart', (event) => event.preventDefault());
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      claimStackPriority();
      setCardTurn(turnIndex + 1);
      releaseStackPriorityAfterTurn();
    });
  });
