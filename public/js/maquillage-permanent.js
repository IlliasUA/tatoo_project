(() => {
  'use strict';
  const phone = document.getElementById('phone');
  const header = document.querySelector('.site-header');
  const content = document.querySelector('.pm-content');
  const drawer = document.getElementById('service-menu');
  const burger = document.getElementById('burger');
  const close = document.getElementById('close');
  const veil = document.getElementById('veil');
  const returnKey = 'alina-maquillage-return';
  const restoreKey = 'alina-maquillage-restore';
  const home = location.protocol === 'file:' ? 'index.html' : './';
  const heroCopy = document.querySelector('.hero-copy');
  const slideshow = document.querySelector('.hero-slideshow');
  const photos = [...slideshow.querySelectorAll('img')];
  const language = document.getElementById('language');
  const languageTrigger = document.getElementById('languageTrigger');
  const languageMenu = document.getElementById('language-menu');
  const languageButtons = [...languageMenu.querySelectorAll('[data-lang]')];
  const translations = {
    FR: {
      lang: 'fr', title: 'Maquillage permanent à Montpellier — Alina',
      description: 'Découvrez le maquillage permanent des sourcils et des lèvres proposé par Alina à Montpellier et ses réalisations sur Instagram.',
      eyebrow: 'MAQUILLAGE PERMANENT', headline: 'Un regard qui vous ressemble',
      intro: 'Envie de redéfinir vos sourcils ou de mettre vos lèvres en valeur ? Découvrez mes réalisations et échangeons sur vos envies.',
      returnToSite: 'Retour au site', navHome: 'Accueil', navAbout: 'À propos',
      navWork: 'Portfolio', navPermanent: 'Maquillage permanent',
      navFormation: 'Formation', navContact: 'Contact', contactArtist: 'CONTACTER L’ARTISTE',
      brandAria: 'Alina Tattoo Artist — accueil', chooseLanguage: 'Choisir la langue',
      openMenu: 'Ouvrir le menu', closeMenu: 'Fermer le menu', mainMenu: 'Menu principal',
      contactAlina: 'Contacter Alina', instagram: 'Ouvrir le profil Instagram d’Alina',
      whatsapp: 'Ouvrir une conversation WhatsApp avec Alina'
    },
    ENG: {
      lang: 'en', title: 'Permanent makeup in Montpellier — Alina',
      description: 'Discover permanent eyebrow and lip makeup by Alina in Montpellier and her work on Instagram.',
      eyebrow: 'PERMANENT MAKEUP', headline: 'A look that feels like you',
      intro: 'Would you like to redefine your brows or enhance your lips? Explore my work and let’s talk about your ideas.',
      returnToSite: 'Back to the website', navHome: 'Home', navAbout: 'About',
      navWork: 'Portfolio', navPermanent: 'Permanent makeup',
      navFormation: 'Training', navContact: 'Contact', contactArtist: 'CONTACT THE ARTIST',
      brandAria: 'Alina Tattoo Artist — home', chooseLanguage: 'Choose your language',
      openMenu: 'Open menu', closeMenu: 'Close menu', mainMenu: 'Main menu',
      contactAlina: 'Contact Alina', instagram: 'Open Alina’s Instagram profile',
      whatsapp: 'Open a WhatsApp conversation with Alina'
    },
    RUS: {
      lang: 'ru', title: 'Перманентный макияж в Монпелье — Алина',
      description: 'Перманентный макияж бровей и губ от Алины в Монпелье и её работы в Instagram.',
      eyebrow: 'ПЕРМАНЕНТНЫЙ МАКИЯЖ', headline: 'Взгляд, в котором вы узнаёте себя',
      intro: 'Хотите подчеркнуть форму бровей или красоту губ? Посмотрите мои работы и давайте обсудим ваши пожелания.',
      returnToSite: 'Вернуться на сайт', navHome: 'Главная', navAbout: 'О мастере',
      navWork: 'Портфолио', navPermanent: 'Перманентный макияж',
      navFormation: 'Обучение', navContact: 'Контакты', contactArtist: 'СВЯЗАТЬСЯ С МАСТЕРОМ',
      brandAria: 'Alina Tattoo Artist — главная', chooseLanguage: 'Выбрать язык',
      openMenu: 'Открыть меню', closeMenu: 'Закрыть меню', mainMenu: 'Основное меню',
      contactAlina: 'Связаться с Алиной', instagram: 'Открыть профиль Алины в Instagram',
      whatsapp: 'Открыть чат с Алиной в WhatsApp'
    }
  };
  Promise.all(photos.map(photo => photo.decode()))
    .then(() => slideshow.classList.add('is-ready'))
    .catch(() => {
      const availablePhoto = photos.find(photo => photo.complete && photo.naturalWidth);
      if (availablePhoto) availablePhoto.style.opacity = '1';
    });

  function measureHeroCopy() {
    phone.style.setProperty('--hero-copy-height', `${heroCopy.offsetHeight}px`);
  }
  measureHeroCopy();
  window.addEventListener('resize', measureHeroCopy, {passive: true});
  window.addEventListener('load', measureHeroCopy, {once: true});

  function setLanguageMenu(open) {
    language.classList.toggle('open', open);
    languageTrigger.setAttribute('aria-expanded', String(open));
    languageMenu.inert = !open;
  }
  function setLanguage(code) {
    const selected = Object.hasOwn(translations, code) ? code : 'FR';
    const dictionary = selected === 'RUS' ? window.AlinaRussian : window.AlinaEnglish;
    const copy = selected === 'FR' ? translations.FR
      : Object.fromEntries(Object.entries(translations.FR).map(([key, source]) =>
        [key, dictionary[source] || translations[selected][key]]));
    document.documentElement.lang = copy.lang;
    document.title = copy.title;
    document.querySelector('meta[name="description"]').setAttribute('content', copy.description);
    document.getElementById('currentLanguage').textContent = selected;
    for (const node of document.querySelectorAll('[data-i18n]')) {
      node.textContent = copy[node.dataset.i18n];
    }
    for (const node of document.querySelectorAll('[data-i18n-aria]')) {
      node.setAttribute('aria-label', copy[node.dataset.i18nAria]);
    }
    for (const button of languageButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.lang === selected));
    }
    setLanguageMenu(false);
    measureHeroCopy();
  }
  languageTrigger.addEventListener('click', () => {
    setLanguageMenu(!language.classList.contains('open'));
  });
  languageTrigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    setLanguageMenu(true);
    languageButtons[event.key === 'ArrowDown' ? 0 : languageButtons.length - 1].focus();
  });
  languageButtons.forEach((button,index) => {
    button.addEventListener('click', () => {
      setLanguage(button.dataset.lang);
      languageTrigger.focus({preventScroll: true});
    });
    button.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + languageButtons.length) % languageButtons.length;
      languageButtons[next].focus();
    });
  });
  document.addEventListener('click', event => {
    if (!language.contains(event.target)) setLanguageMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && language.classList.contains('open')) {
      event.preventDefault();
      setLanguageMenu(false);
      languageTrigger.focus({preventScroll: true});
    }
  });
  language.addEventListener('focusout', event => {
    if (!language.contains(event.relatedTarget)) setLanguageMenu(false);
  });
  setLanguage('FR');
  document.addEventListener('alina:languagechange', event => setLanguage(event.detail.language));

  for (const link of document.querySelectorAll('[data-site-anchor]')) {
    link.href = `${home}#${link.dataset.siteAnchor}`;
  }
  for (const link of document.querySelectorAll('[data-return-to-service]')) {
    link.href = `${home}#maquillage-permanent-card`;
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem(returnKey));
        if (!saved || typeof saved.url !== 'string') return;
        const url = new URL(saved.url);
        const allowedPaths = [new URL(home, location.href).pathname];
        if (location.protocol !== 'file:') allowedPaths.push(new URL('index.html',location.href).pathname);
        if (url.origin !== location.origin || !allowedPaths.includes(url.pathname)) return;
        sessionStorage.setItem(restoreKey, '1');
        event.preventDefault();
        const referrer = document.referrer ? new URL(document.referrer) : null;
        if (history.length > 1 && referrer && referrer.origin === url.origin &&
            referrer.pathname === url.pathname && referrer.search === url.search) {
          history.back();
        } else {
          location.assign(url.href);
        }
      } catch {
        // Normal links remain available when browser storage is unavailable.
      }
    });
  }

  const desktopMenu = matchMedia('(min-width: 1200px)');
  function setMenu(open, restoreFocus = true) {
    if (open && desktopMenu.matches) return;
    if (open) setLanguageMenu(false);
    phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
    veil.hidden = !open;
    drawer.inert = !open;
    content.inert = open;
    drawer.setAttribute('aria-hidden', String(!open));
    burger.setAttribute('aria-expanded', String(open));
    phone.classList.toggle('menu-open', open);
    document.documentElement.classList.toggle('menu-locked', open);
    document.body.classList.toggle('menu-locked', open);
    if (open) close.focus({preventScroll: true});
    else if (restoreFocus) burger.focus({preventScroll: true});
  }
  desktopMenu.addEventListener('change', event => {
    if (event.matches && phone.classList.contains('menu-open')) {
      setMenu(false, false);
      document.querySelector('.desktop-nav a[aria-current="page"]').focus({preventScroll: true});
    }
  });
  burger.addEventListener('click', () => setMenu(true));
  close.addEventListener('click', () => setMenu(false));
  veil.addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', event => {
    if (!phone.classList.contains('menu-open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setMenu(false);
    }
    if (event.key === 'Tab') {
      const stops = [...drawer.querySelectorAll('a[href], button:not([disabled])')];
      const first = stops[0], last = stops[stops.length-1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    }
  });
  window.addEventListener('resize', () => {
    requestAnimationFrame(() => {
      if (phone.classList.contains('menu-open')) {
        phone.style.setProperty('--menu-scroll-top', `${phone.scrollTop}px`);
      }
    });
  }, {passive: true});
  function blockScroll(event) {
    if (!phone.classList.contains('menu-open')) return;
    if (drawer.contains(event.target)) return;
    event.preventDefault();
  }
  document.addEventListener('touchmove', blockScroll, {passive: false});
  document.addEventListener('wheel', blockScroll, {passive: false});
  for (const link of document.querySelectorAll('.drawer a[aria-current="page"], .desktop-nav a[aria-current="page"]')) {
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (phone.classList.contains('menu-open')) setMenu(false);
      phone.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    });
  }
  // Close before navigation so returning through browser history stays usable.
  for (const link of drawer.querySelectorAll('[data-site-anchor]')) {
    link.addEventListener('click', () => setMenu(false));
  }
  phone.addEventListener('scroll', () => header.classList.toggle('is-scrolled', phone.scrollTop > 8), {passive: true});
})();
