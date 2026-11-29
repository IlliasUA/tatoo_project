(() => {
  'use strict';
  const list = document.querySelector('.faq-list');
  if (!list) return;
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
    setOpen(entry, false);
    entry.button.addEventListener('click', () => {
      const opening = entry.button.getAttribute('aria-expanded') !== 'true';
      for (const other of entries) setOpen(other, other === entry && opening);
    });
  }
})();
