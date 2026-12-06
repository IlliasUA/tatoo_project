const test = require('node:test');
const assert = require('node:assert/strict');
const phone = require('../public/js/contact-phone.js');

function fixture() {
  class Element {
    value = ''; textContent = ''; events = {}; children = []; validity = '';
    addEventListener(name, fn) { this.events[name] = fn; }
    fire(name) { this.events[name]?.(); }
    replaceChildren(...children) { this.children = children; }
    setCustomValidity(message) { this.validity = message; }
  }
  const country = new Element(), code = new Element(), number = new Element();
  const full = new Element(), icon = new Element();
  country.value = 'FR'; code.value = '+33';
  const doc = new Element();
  doc.documentElement = { lang: 'fr' };
  doc.createElement = () => new Element();
  const form = {
    ownerDocument: doc,
    querySelector: key => ({
      '[data-phone-country]': country, '[data-phone-code]': code,
      '[data-phone-number]': number, '[data-phone-full]': full, '[data-phone-flag]': icon,
    })[key],
  };
  const control = phone.bind(form);
  return { country, code, number, full, icon, doc, control };
}

test('default is France, its flag and +33; an empty number is not accepted', () => {
  const f = fixture();
  assert.equal(f.country.value, 'FR'); assert.equal(f.code.value, '+33');
  assert.equal(f.icon.textContent, '🇫🇷'); assert.equal(f.control.validate(), false);
  assert.equal(f.full.value, '');
  assert(f.country.children.length > 200);
});
test('silent international autofill synchronizes country, prefix and canonical number without an input event', () => {
  const f = fixture();
  f.number.value = '+447400123456'; f.control.sync();
  assert.equal(f.code.value, '+44'); assert.equal(f.country.value, 'GB');
  assert.equal(f.number.value, '7400123456'); assert.equal(f.full.value, '+447400123456');
  assert.equal(f.number.validity, '');
});
test('selecting a flag updates the code and normalizes national trunk prefixes', () => {
  const f = fixture(); f.country.value = 'GB'; f.country.fire('change');
  assert.equal(f.code.value, '+44'); assert.equal(f.icon.textContent, '🇬🇧');
  f.number.value = '07123 456789'; f.number.fire('input');
  assert.equal(f.full.value, '+447123456789');
});
test('manual calling codes update flags; unknown or incomplete codes cannot submit', () => {
  const f = fixture(); f.code.value = '380'; f.code.fire('input');
  assert.equal(f.code.value, '+380'); assert.equal(f.icon.textContent, '🇺🇦');
  f.number.value = '0671234567'; f.number.fire('input');
  assert.equal(f.full.value, '+380671234567');
  f.code.value = '+999'; f.code.fire('input');
  assert.equal(f.icon.textContent, '🌐'); assert(f.code.validity);
  assert.equal(f.full.value, ''); assert.equal(f.control.validate(), false);
});
test('French numbers work with or without the national initial zero', () => {
  for (const value of ['06 12 34 56 78', '612345678']) {
    assert.equal(phone.parse(value, '+33', 'FR').number, '+33612345678');
  }
  for (const value of ['', '123', 'call 0612345678', '061234567899999999']) {
    assert.equal(phone.parse(value, '+33', 'FR'), undefined);
  }
});
test('a pasted international number updates country and both parts without duplicating code', () => {
  for (const value of ['+44 7123 456789', '0044 7123 456789']) {
    const f = fixture(); f.number.value = value; f.number.fire('input');
    assert.equal(f.code.value, '+44'); assert.equal(f.number.value, '7123456789');
    assert.equal(f.icon.textContent, '🇬🇧'); assert.equal(f.full.value, '+447123456789');
  }
});
test('shared calling codes preserve an explicitly selected country', () => {
  assert.equal(phone.countryForCode('+1', 'CA'), 'CA');
  assert.equal(phone.countryForCode('+1', 'FR'), 'US');
  assert.equal(phone.countryForCode('+7', 'KZ'), 'KZ');
  assert.equal(phone.countryForCode('+358', 'FR'), 'FI');
  assert.equal(phone.countryForCode('+358', 'AX'), 'AX');
});
test('language changes keep user input; resetting restores France', () => {
  const f = fixture(); f.country.value = 'UA'; f.country.fire('change');
  f.number.value = '0671234567'; f.number.fire('input');
  f.doc.documentElement.lang = 'ru'; f.doc.fire('alina:languagechange');
  assert.equal(f.full.value, '+380671234567'); assert.equal(f.country.value, 'UA');
  assert(f.country.children.some(option => option.textContent.includes('Украина')));
  f.control.reset();
  assert.equal(f.code.value, '+33'); assert.equal(f.icon.textContent, '🇫🇷');
  assert.equal(f.number.value, ''); assert.equal(f.full.value, '');
});
