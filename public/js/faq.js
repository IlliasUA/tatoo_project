(() => {
  'use strict';
  const list = document.querySelector('.faq-list');
  if (!list) return;
  const wide = matchMedia('(min-width: 768px) and (min-height: 601px), (min-width: 1101px)');
  const entries = [...list.querySelectorAll('[data-faq-item]')].map(item => ({
    item,
    button: item.querySelector('button[aria-controls]'),
    answer: item.querySelector('.faq-answer')
  }));
  function setOpen(entry, open) {
    entry.button.setAttribute('aria-expanded', String(open));
    entry.answer.setAttribute('aria-hidden', String(!open));
    entry.answer.inert = !open;
    entry.item.classList.toggle('is-open', open);
  }
  for (const entry of entries) {
    const text = document.createElement('span');
    text.className = 'faq-static-question';
    text.id = `${entry.button.id}-text`;
    text.textContent = entry.button.textContent;
    entry.button.parentElement.append(text);
    entry.staticLabel = text;
    entry.button.addEventListener('click', () => {
      if (wide.matches) return;
      const opening = entry.button.getAttribute('aria-expanded') !== 'true';
      for (const other of entries) setOpen(other, other === entry && opening);
    });
  }
  function syncLayout() {
    for (const entry of entries) {
      setOpen(entry, wide.matches);
      entry.answer.setAttribute('aria-labelledby', wide.matches ? entry.staticLabel.id : entry.button.id);
    }
  }
  wide.addEventListener('change', syncLayout);
  syncLayout();
})();
