const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const root = resolve(__dirname, '..');
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const pages = ['index.html', 'portfolio.html', 'formation.html', 'maquillage-permanent.html'];
const origin = 'https://alina-storonina.fr';
const publicPath = (page) => page === 'index.html' ? '' : page.slice(0, -'.html'.length);
test('canonical and social metadata agree with the permanent sitemap', () => {
  const sitemap = read('public/sitemap.xml');
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(urls, pages.map((page) => `${origin}/${publicPath(page)}`));
  for (const [index, page] of pages.entries()) {
    const html = read(`public/${page}`);
    assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
    assert.ok(html.includes(`<link rel="canonical" href="${urls[index]}">`));
    assert.ok(html.includes(`<meta property="og:url" content="${urls[index]}">`));
    assert.ok(html.includes(`name="twitter:image" content="${origin}/images/social-preview-v1.jpg"`));
    assert.ok(!html.includes('qualification-silver-key-finishing.trycloudflare.com'));
  }
  const legal = read('public/mentions-legales.html');
  assert.match(legal, /<meta name="robots" content="noindex">/);
  assert.match(legal, /<link rel="canonical" href="https:\/\/alina-storonina\.fr\/mentions-legales">/);
  assert.match(legal, /<meta property="og:url" content="https:\/\/alina-storonina\.fr\/mentions-legales">/);
});
test('preview blocks indexing independently of the tunnel; admin retains its own noindex', () => {
  assert.match(read('preview/nginx-default.conf'), /add_header X-Robots-Tag "noindex, nofollow" always;/);
  assert.match(read('public/robots.txt'), /Sitemap: https:\/\/alina-storonina.fr\/sitemap.xml/);
  assert.doesNotMatch(read('public/robots.txt'), /Disallow:\s*\//);
  for (const page of ['index.html', 'maquette.html', 'reset-password.html']) {
    assert.match(read(`public/admin/${page}`), /name="robots" content="noindex, nofollow"/);
  }
});
