(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./vendor/libphonenumber-min.js'));
  } else {
    root.AlinaPhone = factory(root.libphonenumber);
  }
})(globalThis, function (lib) {
  'use strict';
  const countries = lib.getCountries();
  const flag = country => country ? [...country].map(char => String.fromCodePoint(127397 + char.charCodeAt(0))).join('') : '🌐';
  const callingCode = country => `+${lib.getCountryCallingCode(country)}`;
  const cleanCode = value => `+${String(value).replace(/^00/, '').replace(/\D/g, '')}`;
  // Main regions for shared prefixes, from the bundled libphonenumber metadata.
  const sharedDefaults = { '1': 'US', '7': 'RU', '39': 'IT', '44': 'GB', '47': 'NO', '61': 'AU', '212': 'MA', '262': 'RE', '290': 'SH', '358': 'FI', '590': 'GP', '599': 'CW' };
  function countryForCode(value, current) {
    const matches = countries.filter(country => callingCode(country) === cleanCode(value));
    // Shared codes cannot uniquely identify a country; preserve an explicit selection.
    return matches.includes(current) ? current : sharedDefaults[cleanCode(value).slice(1)] || matches[0] || '';
  }
  function parse(number, code, country) {
    if (!number.trim() || !countryForCode(code, country)) return undefined;
    const national = number.trim();
    if (!/^[\d\s()+.\-]+$/.test(national)) return undefined;
    const selected = countryForCode(code, country);
    const value = /^\+|^00/.test(national) ? national.replace(/^00/, '+') : national;
    const parsed = lib.parsePhoneNumberFromString(value, { defaultCountry: selected, extract: false });
    return parsed && parsed.countryCallingCode === cleanCode(code).slice(1) && parsed.isPossible() ? parsed : undefined;
  }
  function bind(form) {
    const country = form.querySelector('[data-phone-country]');
    const code = form.querySelector('[data-phone-code]');
    const number = form.querySelector('[data-phone-number]');
    const full = form.querySelector('[data-phone-full]');
    const icon = form.querySelector('[data-phone-flag]');
    if (!country || !code || !number || !full || !icon) return null;
    const doc = form.ownerDocument;
    const lang = () => doc.documentElement.lang || 'fr';
    const errors = {
      fr: ['Choisissez un indicatif de pays valide.', 'Indiquez un numéro de téléphone complet.'],
      ru: ['Выберите или введите действующий код страны.', 'Введите полный номер телефона.'],
      en: ['Choose or enter a valid country calling code.', 'Enter a complete phone number.'],
    };
    let names;
    const paint = () => {
      icon.textContent = flag(country.value);
      icon.title = country.value ? names.of(country.value) : '';
    };
    const populate = () => {
      const selected = country.value || 'FR';
      names = new Intl.DisplayNames([lang()], { type: 'region' });
      const options = [...countries].sort((a, b) => names.of(a).localeCompare(names.of(b), lang())).map(region => {
        const option = doc.createElement('option');
        option.value = region;
        option.textContent = `${flag(region)} ${names.of(region)} ${callingCode(region)}`;
        return option;
      });
      const unknown = doc.createElement('option'); unknown.value = ''; unknown.textContent = '—'; unknown.disabled = true; unknown.hidden = true;
      country.replaceChildren(unknown, ...options);
      country.value = countryForCode(code.value, selected);
      paint();
    };
    const validate = () => {
      const messages = errors[lang()] || errors.fr;
      const selected = countryForCode(code.value, country.value);
      code.setCustomValidity(selected ? '' : messages[0]);
      const parsed = selected ? parse(number.value, code.value, selected) : undefined;
      number.setCustomValidity(number.value.trim() && !parsed ? messages[1] : '');
      full.value = parsed ? parsed.number : '';
      return Boolean(parsed);
    };
    code.addEventListener('input', () => {
      code.value = cleanCode(code.value);
      country.value = countryForCode(code.value, country.value);
      paint(); validate();
    });
    country.addEventListener('change', () => {
      if (country.value) code.value = callingCode(country.value);
      paint(); validate();
    });
    const sync = () => {
      // Pasting a complete international number updates both controls, without duplicating its prefix.
      if (/^(\+|00)/.test(number.value.trim())) {
        const parsed = lib.parsePhoneNumberFromString(number.value.trim().replace(/^00/, '+'), { extract: false });
        if (parsed && !parsed.isNonGeographic()) {
          code.value = `+${parsed.countryCallingCode}`;
          country.value = parsed.country || countryForCode(code.value, country.value);
          number.value = parsed.nationalNumber;
          paint();
        }
      }
      validate();
    };
    number.addEventListener('input', sync);
    const reset = () => {
      country.value = 'FR'; code.value = '+33'; number.value = ''; full.value = '';
      code.setCustomValidity(''); number.setCustomValidity(''); paint();
    };
    populate(); reset();
    doc.addEventListener('alina:languagechange', () => { populate(); validate(); });
    return { validate, reset, sync };
  }
  return { bind, parse, countryForCode, flag };
});
