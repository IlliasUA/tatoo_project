(() => {
  'use strict';
  const dictionary = window.AlinaAdminLocales || {};
  const key = 'alina-admin-language';
  const labels = { fr: 'fr-FR', en: 'en-GB', ru: 'ru-RU' };
  let language = 'fr', observer;
  try { language = localStorage.getItem(key) || sessionStorage.getItem(key) || 'fr'; } catch { try { language = sessionStorage.getItem(key) || 'fr'; } catch {} }
  if (!Object.hasOwn(labels, language)) language = 'fr';
  const textSources = new WeakMap(), attributeSources = new WeakMap();
  const attributes = ['aria-label', 'alt', 'title', 'placeholder'];
  const normalize = value => value.replace(/\s+/g, ' ').trim();
  function translate(value) {
    if (language === 'fr') return value;
    const source = normalize(value), en = language === 'en';
    if (dictionary[source]?.[language]) return dictionary[source][language];
    let match = source.match(/^N[º°] (\d+) sur (?:l’accueil|la page d’accueil)$/);
    if (match) return en ? `No. ${match[1]} on the homepage` : `№ ${match[1]} на главной`;
    match = source.match(/^(Photo|Vidéo) nº (\d+)$/);
    if (match) return en ? `${match[1] === 'Photo' ? 'Photo' : 'Video'} no. ${match[2]}` : `${match[1] === 'Photo' ? 'Фото' : 'Ролик'} № ${match[2]}`;
    match = source.match(/^Tatouage réalisé par Alina — réalisation (\d+)$/);
    if (match) return en ? `Tattoo by Alina — work ${match[1]}` : `Татуировка Алины — работа ${match[1]}`;
    match = source.match(/^Référence (\d+)$/);
    if (match) return en ? `Reference ${match[1]}` : `Пример ${match[1]}`;
    match = source.match(/^(\d+) consultation\(s\)$/);
    if (match) return en ? `${match[1]} ${match[1] === '1' ? 'view' : 'views'}` : `Просмотры: ${match[1]}`;
    match = source.match(/^(\d+) ouvertures · (\d+) envois confirmés sur le site$/);
    if (match) return en ? `Opens: ${match[1]} · confirmed submissions: ${match[2]}` : `Открытия: ${match[1]} · успешные отправки: ${match[2]}`;
    match = source.match(/^Uniques par (jour|mois) · le total de la période est dédupliqué\.$/);
    if (match) return en ? `Unique per ${match[1] === 'jour' ? 'day' : 'month'} · the period total is counted separately.` : `Уникальные за ${match[1] === 'jour' ? 'день' : 'месяц'} · итог за период считается отдельно.`;
    match = source.match(/^Visites par (jour|mois)\.$/);
    if (match) return en ? `Visits per ${match[1] === 'jour' ? 'day' : 'month'}.` : `Визиты по ${match[1] === 'jour' ? 'дням' : 'месяцам'}.`;
    if (source.startsWith('Données de test · ')) return (en ? 'Test data · ' : 'Тестовые данные · ') + translate(source.slice('Données de test · '.length));
    match = source.match(/^(.+) Nouvelle tentative : (.+) à (.+)\.$/);
    if (match) return translate(match[1]) + (en ? ` Next attempt: ${match[2]} at ${match[3]}.` : ` Следующая попытка: ${match[2]} в ${match[3]}.`);
    match = source.match(/^(Visites|Visiteurs uniques) · (.*)$/);
    if (match) return `${translate(match[1])} · ${translate(match[2])}`;
    match = source.match(/^(.+) · (\d+) (visite\(s\)|visiteur\(s\) unique\(s\))$/);
    if (match) return en ? `${match[1]} · ${match[2]} ${match[3] === 'visite(s)' ? 'visits' : 'unique visitors'}` : `${match[1]} · ${match[3] === 'visite(s)' ? 'Визиты' : 'Уникальные'}: ${match[2]}`;
    return value;
  }
  function localized(value, record) {
    const source = record && value === record.translated ? record.source : value;
    const result = translate(source);
    return { source, translated: result === source ? source : `${source.match(/^\s*/)[0]}${result}${source.match(/\s*$/)[0]}` };
  }
  function excluded(node) { return node?.closest?.('script,style,svg,textarea,[data-no-i18n]'); }
  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (excluded(node.parentElement)) return;
      const record = localized(node.nodeValue, textSources.get(node)); textSources.set(node, record);
      if (node.nodeValue !== record.translated) node.nodeValue = record.translated;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || excluded(node)) return;
    const records = attributeSources.get(node) || {};
    for (const attribute of attributes) if (node.hasAttribute(attribute)) {
      const record = localized(node.getAttribute(attribute), records[attribute]); records[attribute] = record;
      if (node.getAttribute(attribute) !== record.translated) node.setAttribute(attribute, record.translated);
    }
    attributeSources.set(node, records);
    for (const child of node.childNodes) walk(child);
  }
  function formatDate(value) { return new Date(value).toLocaleDateString(labels[language], { timeZone: 'Europe/Paris', day: '2-digit', month: 'short', year: 'numeric' }); }
  function formatTime(value) { return new Date(value).toLocaleTimeString(labels[language], { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }); }
  function refresh() {
    observer?.disconnect();
    walk(document.documentElement);
    for (const node of document.querySelectorAll('[data-admin-date]')) node.textContent = formatDate(node.dataset.adminDate);
    for (const node of document.querySelectorAll('[data-admin-time]')) node.textContent = formatTime(node.dataset.adminTime);
    for (const node of document.querySelectorAll('[data-admin-datetime]')) node.textContent = `${formatDate(node.dataset.adminDatetime)} · ${formatTime(node.dataset.adminDatetime)}`;
    for (const select of document.querySelectorAll('[data-admin-language]')) select.value = language;
    observer?.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes });
  }
  function setLanguage(value) {
    if (!Object.hasOwn(labels, value)) return;
    language = value;
    try { localStorage.setItem(key, value); } catch { try { sessionStorage.setItem(key, value); } catch {} }
    observer?.disconnect();
    document.documentElement.lang = value;
    document.dispatchEvent(new CustomEvent('alina:adminlanguagechange', { detail: { language: value } }));
    refresh();
  }
  window.AlinaAdminI18n = { translate, refresh, setLanguage, formatDate, formatTime, get language() { return language; } };
  document.addEventListener('DOMContentLoaded', () => {
    observer = new MutationObserver(() => refresh());
    for (const select of document.querySelectorAll('[data-admin-language]')) select.addEventListener('change', () => setLanguage(select.value));
    window.addEventListener('storage', event => { if (event.key === key || event.key === null) {
      let value = 'fr'; try { value = localStorage.getItem(key) || 'fr'; } catch {} setLanguage(value);
    } });
    setLanguage(language);
  }, { once: true });
})();
