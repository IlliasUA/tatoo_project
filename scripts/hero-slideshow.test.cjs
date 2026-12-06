const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/js/hero-slideshow.js'), 'utf8');

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function fixture({ reduced = false } = {}) {
  const classes = () => {
    const values = new Set();
    return { add: value => values.add(value), toggle: (value, on) => on ? values.add(value) : values.delete(value), contains: value => values.has(value) };
  };
  const photos = Array.from({ length: 4 }, (_, i) => {
    let resolve, reject;
    const pending = new Promise((yes, no) => { resolve = yes; reject = no; });
    return {
      dataset: i ? { src: `${i}.webp` } : {}, src: i ? '' : '0.webp', classList: classes(), calls: 0,
      removeAttribute(name) { if (name === 'data-src') delete this.dataset.src; },
      decode() { this.calls++; return pending; }, resolve, reject,
    };
  });
  const slideshow = { querySelectorAll: () => photos, classList: classes() };
  const timers = new Map(); let counter = 0, change;
  const motion = { matches: reduced, addEventListener: (_, handler) => { change = handler; } };
  vm.runInNewContext(source, {
    document: { querySelector: () => slideshow }, window: { matchMedia: () => motion },
    setTimeout: (callback, delay) => { assert([5250, 750].includes(delay)); timers.set(++counter, callback); return counter; },
    clearTimeout: id => timers.delete(id),
  });
  return {
    photos, slideshow, timers,
    async tick() { const [id, callback] = timers.entries().next().value; timers.delete(id); callback(); await flush(); },
    async reduce(value) { motion.matches = value; change(); await flush(); },
  };
}

test('first photo displays without waiting for later photos; only one successor is prefetched', async () => {
  const f = fixture();
  assert.deepEqual(f.photos.map(p => p.calls), [1, 0, 0, 0]);
  f.photos[0].resolve(); await flush();
  assert(f.photos[0].classList.contains('is-current'));
  assert(f.slideshow.classList.contains('is-ready'));
  assert.deepEqual(f.photos.map(p => p.calls), [1, 1, 0, 0]);
  assert.equal(f.photos[2].src, '');
});

test('slow successor leaves the current photo visible until ready', async () => {
  const f = fixture(); f.photos[0].resolve(); await flush(); await f.tick();
  assert(f.photos[0].classList.contains('is-current'));
  f.photos[1].resolve(); await flush();
  assert(f.photos[0].classList.contains('is-leaving'));
  assert(f.photos[0].classList.contains('is-current'));
  await f.tick();
  assert(f.photos[1].classList.contains('is-current'));
  assert(!f.photos[0].classList.contains('is-current'));
  assert.equal(f.photos[2].calls, 1);
});

test('failed first and middle photos are skipped; remaining photos retain order and loop', async () => {
  const f = fixture(); f.photos[0].reject(new Error('404')); await flush();
  f.photos[1].resolve(); await flush();
  assert(f.photos[1].classList.contains('is-current'));
  f.photos[2].reject(new Error('decode failed')); await flush(); f.photos[3].resolve(); await flush();
  await f.tick(); await f.tick(); assert(f.photos[3].classList.contains('is-current'));
  await f.tick(); await f.tick(); assert(f.photos[1].classList.contains('is-current'));
  assert.deepEqual(f.photos.map(p => p.calls), [1, 1, 1, 1]);
});

test('a single available image stays visible without an endless timer loop', async () => {
  const f = fixture(); f.photos[0].resolve(); await flush();
  for (const p of f.photos.slice(1)) { p.reject(new Error('offline')); await flush(); }
  await f.tick();
  assert(f.photos[0].classList.contains('is-current'));
  assert.equal(f.timers.size, 0);
});

test('reduced motion loads one photo and cancels pending slide changes', async () => {
  const f = fixture({ reduced: true }); f.photos[0].resolve(); await flush();
  assert.deepEqual(f.photos.map(p => p.calls), [1, 0, 0, 0]);
  assert.equal(f.timers.size, 0);
  await f.reduce(false); await f.tick(); await f.reduce(true);
  f.photos[1].resolve(); await flush();
  assert(f.photos[0].classList.contains('is-current'));
  assert.equal(f.timers.size, 0);
});

test('HTML starts only the first hero image request and retains a no-JavaScript image', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const block = html.split('<div class="hero-slideshow"')[1].split('</div>')[0];
  assert.equal((block.match(/<img src=/g) || []).length, 1);
  assert.equal((block.match(/<img data-src=/g) || []).length, 8);
  assert(block.includes('fetchpriority="high"'));
  assert(html.includes('js/hero-slideshow.js?v=2'));
});
