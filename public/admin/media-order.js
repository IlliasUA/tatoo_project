(() => {
  'use strict';
  globalThis.AlinaAdminMediaOrder = { attach(list, { busy, onDrop, onCancel, relabel }) {
    let drag = null;
    const ids = () => Array.from(list.children).map(row => row.dataset.mediaId);
    list.addEventListener('pointerdown', event => {
      const handle = event.target.closest('.media-drag-handle');
      if (!handle || !list.contains(handle) || event.button > 0 || busy()) return;
      const row = handle.closest('[data-media-id]');
      if (!row) return;
      drag = { pointerId: event.pointerId, row, startY: event.clientY, initial: ids(), moved: false };
      list.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    list.addEventListener('pointermove', event => {
      if (!drag || drag.pointerId !== event.pointerId || busy()) return;
      if (!drag.moved && Math.abs(event.clientY - drag.startY) < 6) return;
      drag.moved = true;
      drag.row.classList.add('is-dragging');
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-media-id]');
      if (!target || target === drag.row || !list.contains(target)) return;
      const middle = target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
      const before = event.clientY < middle;
      const next = before ? target : target.nextElementSibling;
      if (next !== drag.row) list.insertBefore(drag.row, next);
      relabel(Array.from(list.children));
      event.preventDefault();
    });
    const finish = (event, cancelled) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const current = drag; drag = null;
      current.row.classList.remove('is-dragging');
      if (cancelled || busy()) { onCancel(); return; }
      const next = ids();
      if (next.some((id, index) => id !== current.initial[index])) onDrop(next);
    };
    list.addEventListener('pointerup', event => finish(event, false));
    list.addEventListener('pointercancel', event => finish(event, true));
    list.addEventListener('lostpointercapture', event => finish(event, true));
  } };
})();
