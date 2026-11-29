(() => {
  'use strict';
  const dictionaries = { FR: {}, RUS: window.AlinaRussian, ENG: window.AlinaEnglish };
  const storageKey = 'alina-language';
  const normalize = text => text.replace(/\s+/g, ' ').trim();
  const originals = new Map(Object.values(dictionaries).flatMap(dictionary =>
    Object.entries(dictionary).map(([source, translation]) => [translation, source])));
  const sourceKeys = new Set(Object.values(dictionaries).flatMap(dictionary => Object.keys(dictionary)));
  const textSources = new WeakMap();
  const attributeSources = new WeakMap();
  const attributes = ['aria-label', 'aria-roledescription', 'alt', 'title', 'placeholder'];
  let language = 'FR';
  let observer;
  let initialized = false;

  function translate(text) {
    if (language === 'FR') return text;
    const dictionary = dictionaries[language];
    const english = language === 'ENG';
    const source = normalize(text);
    if (Object.hasOwn(dictionary, source)) return dictionary[source];
    let match = source.match(/^Tatouage réalisé par Alina — réalisation (\d+)$/);
    if (match) return english ? `Tattoo by Alina — work ${match[1]}` : `Татуировка Алины — работа ${match[1]}`;
    match = source.match(/^Avis (\d+) sur (\d+) — (.+)$/);
    if (match) return english ? `Review ${match[1]} of ${match[2]} — ${match[3]}` : `Отзыв ${match[1]} из ${match[2]} — ${match[3]}`;
    match = source.match(/^Retirer (.+)$/);
    if (match) return english ? `Remove ${match[1]}` : `Удалить ${match[1]}`;
    match = source.match(/^(.+) \(([\d.]+) Mo\)$/);
    if (match) return english ? `${match[1]} (${match[2]} MB)` : `${match[1]} (${match[2].replace('.', ',')} МБ)`;
    match = source.match(/^(.+) — (faites glisser la carte vers la gauche ou la droite pour voir un exemple|touchez ou faites glisser la carte pour (?:voir un exemple|voir le verso|revenir à la description))$/);
    if (match) {
      if (english) {
        const action = source.endsWith('revenir à la description') ? 'return to the description' : 'see an example';
        return `${dictionary[match[1]] || match[1]} — tap or swipe the card to ${action}`;
      }
      const action = source.endsWith('revenir à la description') ? 'вернуться к описанию' : 'посмотреть пример';
      return `${dictionary[match[1]] || match[1]} — нажмите или проведите по карточке, чтобы ${action}`;
    }
    return text;
  }

  function withWhitespace(value, content) {
    return `${value.match(/^\s*/)[0]}${content}${value.match(/\s*$/)[0]}`;
  }

  function sourceValue(value, record) {
    if (record && value === record.translated) return record.source;
    const normalized = normalize(value);
    if (sourceKeys.has(normalized)) return value;
    const original = originals.get(normalized);
    if (original) return withWhitespace(value, original);
    // Dynamically copied labels need a canonical source even without a source record.
    let match = normalized.match(/^(?:Татуировка Алины — работа|Tattoo by Alina — work) (\d+)$/);
    if (match) return `Tatouage réalisé par Alina — réalisation ${match[1]}`;
    match = normalized.match(/^(?:Отзыв (\d+) из (\d+)|Review (\d+) of (\d+)) — (.+)$/);
    if (match) return `Avis ${match[1] || match[3]} sur ${match[2] || match[4]} — ${match[5]}`;
    match = normalized.match(/^(?:Удалить|Remove) (.+)$/);
    if (match) return `Retirer ${match[1]}`;
    match = normalized.match(/^(.+) \(([\d.,]+) (?:МБ|MB)\)$/);
    if (match) return `${match[1]} (${match[2].replace(',', '.')} Mo)`;
    return value;
  }

  function localized(value, record) {
    const source = sourceValue(value, record);
    const translated = translate(source);
    return translated === source ? source : withWhitespace(source, translated);
  }

  function translateNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.parentElement?.closest('script, style, svg, textarea, .review-card, [data-no-i18n], .language-menu, #currentLanguage')) return;
      const current = node.nodeValue;
      const result = localized(current, textSources.get(node));
      if (result !== current) {
        textSources.set(node, { source: sourceValue(current, textSources.get(node)), translated: result });
        node.nodeValue = result;
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches('script, style, svg, textarea, .review-card, [data-no-i18n]')) return;
    const records = attributeSources.get(node) || {};
    for (const attribute of attributes) {
      if (!node.hasAttribute(attribute)) continue;
      const current = node.getAttribute(attribute);
      const result = localized(current, records[attribute]);
      if (result !== current) {
        records[attribute] = { source: sourceValue(current, records[attribute]), translated: result };
        node.setAttribute(attribute, result);
      }
    }
    // Meta descriptions need translation as well as visible text.
    if (node.matches('meta[name="description"]')) {
      const current = node.getAttribute('content');
      const result = localized(current, records.content);
      if (result !== current) {
        records.content = { source: sourceValue(current, records.content), translated: result };
        node.setAttribute('content', result);
      }
    }
    attributeSources.set(node, records);
    for (const child of node.childNodes) translateNode(child);
  }

  function observe() {
    observer?.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: [...attributes, 'content']
    });
  }

  function refresh() {
    observer?.disconnect();
    translateNode(document.documentElement);
    const indicator = document.getElementById('currentLanguage');
    if (indicator) indicator.textContent = language;
    document.querySelectorAll('[data-lang]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.lang === language));
    });
    observe();
  }

  function setLanguage(code) {
    language = ['FR', 'ENG', 'RUS'].includes(code) ? code : 'FR';
    try { localStorage.setItem(storageKey, language); } catch {
      try { sessionStorage.setItem(storageKey, language); } catch {}
    }
    if (!initialized) return;
    // Keep an explicitly shared ?lang=ru link consistent after a manual switch.
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', { FR: 'fr', ENG: 'en', RUS: 'ru' }[language]);
      history.replaceState(history.state, '', url);
    }
    observer?.disconnect();
    // Service pages use the same dictionaries for their marked headings and labels.
    document.dispatchEvent(new CustomEvent('alina:languagechange', { detail: { language } }));
    document.documentElement.lang = { FR: 'fr', ENG: 'en', RUS: 'ru' }[language];
    refresh();
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  function savedLanguage() {
    try { return localStorage.getItem(storageKey) || sessionStorage.getItem(storageKey) || 'FR'; }
    catch { try { return sessionStorage.getItem(storageKey) || 'FR'; } catch { return 'FR'; } }
  }

  window.AlinaI18n = { translate, refresh, setLanguage, get language() { return language; } };
  document.addEventListener('DOMContentLoaded', () => {
    observer = new MutationObserver(mutations => {
      observer.disconnect();
      for (const mutation of mutations) {
        if (mutation.type === 'childList') mutation.addedNodes.forEach(translateNode);
        else translateNode(mutation.target);
      }
      observe();
    });
    initialized = true;
    const requested = new URLSearchParams(location.search).get('lang');
    setLanguage(({ ru: 'RUS', fr: 'FR', en: 'ENG' })[requested] || savedLanguage());
    document.addEventListener('click', event => {
      const button = event.target.closest('[data-lang]');
      if (button) setLanguage(button.dataset.lang);
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) setLanguage(savedLanguage());
    });
  }, { once: true });
})();
