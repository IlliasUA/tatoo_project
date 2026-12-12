const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(hash = '') {
  class Element {
    constructor() { this.children = []; this.events = {}; this.dataset = {}; this.attributes = {}; this.value = ''; this.style = {}; }
    set innerHTML(_) { throw new Error('Unsafe HTML'); }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return this.text || ''; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    addEventListener(name, callback) { this.events[name] = callback; }
    fire(name, event = {}) { return this.events[name]?.({ preventDefault() {}, ...event }); }
    setAttribute(key, value) { this.attributes[key] = value; }
    removeAttribute(key) { delete this.attributes[key]; }
    focus() { this.focused = true; }
    click() { return this.fire('click'); }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  let timerId = 0; const timers = new Map(), resizeObservers = [];
  const nodes = new Map(), $ = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const tabs = ['statistics', 'messages', 'gallery', 'settings'].map(name => { const n = new Element(); n.dataset.tab = name; return n; });
  const filters = ['all', 'received', 'archive', 'not_sent'].map(name => { const n = new Element(); n.dataset.filter = name; return n; });
  const requests = [], photo = { id: 1, src: 'images/work.webp', alt: 'Work', pinned: true, homePosition: 1 };
  const message = { id: 'request-id', name: '<img onerror=alert(1)>', email: 'client@example.com', phone: '+33612345678', topic: 'tattoo', preview: 'A project', message: '<script>private-message</script>', created_at: '2026-12-05T10:00:00Z', notified_at: '2026-12-05T10:01:00Z', notification_status: 'sent', attachments: [] };
  let transport = async (url, data, method) => {
    if (url.startsWith('statistics')) return { requests: 2 };
    if (url.startsWith('requests?')) return { items: [message], page: 1, pages: 1, total: 1 };
    if (url.startsWith('requests/') && !method) return message;
    if (url === 'gallery' && !data) return { items: [photo] };
    if (url.startsWith('gallery/') && method === 'PATCH') { photo.pinned = data.pinned; photo.homePosition = data.pinned ? 1 : null; return { item: { ...photo } }; }
    if (url === 'gallery' && data) return { item: { ...photo, id: 2, pinned: false } };
    return { deleted: true };
  };
  const context = {
    location: { hash },
    ResizeObserver: class { constructor(callback) { this.callback = callback; resizeObservers.push(this); } observe(target) { this.target = target; } },
    document: { addEventListener() {}, getElementById: $, createElement: () => new Element(), createElementNS: () => new Element(), documentElement: new Element(), querySelectorAll: selector => ({ '[data-tab]': tabs, '[data-panel]': [], '[data-period]': [], '[data-filter]': filters })[selector] || [] },
    crypto: { randomUUID }, FormData: class extends Map {}, setTimeout: (callback, delay) => {const id=++timerId;timers.set(id,{callback,delay});return id;}, clearTimeout(id) {timers.delete(id);},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/admin-workspace.js'), 'utf8'), context);
  let expired = false;
  const workspace = context.AlinaAdminWorkspace.create({ request: async (url, data, method) => { requests.push({ url, data, method }); return transport(url, data, method); }, onUnauthorized() { expired = true; workspace.setAuthenticated(false); } });
  workspace.setAuthenticated(true);
  return { $, tabs, filters, requests, photo, message, workspace, resizeChart(width, height) { $('analytics-chart').clientWidth = width; $('analytics-chart').clientHeight = height; for (const observer of resizeObservers) observer.callback(); }, pollUnread() {const entry=[...timers].find(([,timer])=>timer.delay===30000);if(entry){timers.delete(entry[0]);return entry[1].callback();}}, get expired() { return expired; }, setTransport(value) { transport = value; } };
}
test('live messages render safe server data and require confirmation before deleting', async () => {
  const f = fixture(); f.tabs[1].click(); await flush();
  f.$('message-list').children[0].click(); await flush();
  assert.equal(f.$('detail-name').textContent, f.message.name);
  const summary = f.$('message-list').children[0].children[0];
  assert('data-no-i18n' in summary.children[1].attributes);
  assert('data-no-i18n' in summary.children[2].attributes);
  assert('data-no-i18n' in f.$('message-contacts').children[1].attributes);
  assert.equal(f.$('detail-text').textContent, f.message.message);
  assert(f.requests.some(r => r.url === `requests/${f.message.id}/read` && r.data));
  f.$('delete-message').click(); assert.equal(f.requests.filter(r => r.method === 'DELETE').length, 0);
  await f.$('confirm-message-delete').click();
  const deletion = f.requests.find(r => r.method === 'DELETE'); assert.equal(deletion.data.confirmation, f.message.id);
});
test('messages always opens Received; Archive and Not sent keep independent filters', async () => {
  const f = fixture(); f.tabs[1].click(); await flush();
  assert(f.requests.some(r => r.url === 'requests?page=1&view=received'));
  assert.equal(f.filters[1].attributes['aria-pressed'], 'true');
  f.filters[2].click(); await flush();
  assert.match(f.requests.at(-1).url, /view=archive/);
  f.filters[3].click(); await flush();
  assert.match(f.requests.at(-1).url, /view=not_sent/);
  f.tabs[0].click(); f.tabs[1].click(); await flush();
  assert.match(f.requests.at(-1).url, /view=received/);
  assert.equal(f.filters[1].attributes['aria-pressed'], 'true');
});
test('archive requires confirmation, restores without deletion and refreshes the current list', async () => {
  const f = fixture(); f.tabs[1].click(); await flush();
  f.$('message-list').children[0].click(); await flush();
  f.message.archive_expired = true;
  f.$('archive-message').click();
  assert.equal(f.$('message-archive-dialog').open, true);
  assert.match(f.$('message-archive-warning').textContent, /plus de six mois/);
  assert.equal(f.requests.filter(r => r.url.endsWith('/archive')).length, 0);
  await f.$('confirm-message-archive').click(); await flush();
  const archive = f.requests.find(r => r.url.endsWith('/archive'));
  assert.equal(archive.data.archived, true); assert.equal(archive.data.confirmation, f.message.id);
  assert.equal(f.$('message-detail').hidden, true);
  assert.equal(f.$('message-archive-dialog').open, false);
  f.message.archived_at = '2026-12-06T10:00:00Z';
  f.filters[2].click(); await flush();
  f.$('message-list').children[0].click(); await flush();
  assert.equal(f.$('archive-message').textContent, 'Restaurer la demande');
  f.$('archive-message').click(); await flush();
  assert.equal(f.requests.filter(r => r.url.endsWith('/archive')).at(-1).data.archived, false);
  assert.equal(f.requests.filter(r => r.method === 'DELETE').length, 0);
});
test('failed archive keeps the request open, and late responses cannot repaint after logout', async () => {
  const f = fixture(); f.tabs[1].click(); await flush();
  f.$('message-list').children[0].click(); await flush();
  f.setTransport(async () => { throw new Error('Offline'); });
  f.$('archive-message').click(); await f.$('confirm-message-archive').click();
  assert.equal(f.$('message-detail').hidden, false);
  assert.equal(f.$('archive-message').disabled, false);
  let finish;
  f.setTransport(() => new Promise(resolve => { finish = resolve; }));
  f.$('archive-message').click(); const pending = f.$('confirm-message-archive').click();
  f.workspace.setAuthenticated(false); finish({ archived_at: '2026-12-06' }); await pending;
  assert.equal(f.$('detail-text').textContent, '');
  assert.equal(f.$('message-list').children.length, 0);
  assert.equal(f.$('message-archive-dialog').open, false);
});
test('homepage membership waits for server confirmation and keeps the photo in gallery', async () => {
  const f = fixture(); f.tabs[2].click(); await flush(); f.$('gallery-grid').children[0].click();
  await f.$('toggle-home-photo').click();
  const update = f.requests.find(r => r.method === 'PATCH'); assert.equal(update.data.pinned, false);
  assert.equal(f.$('gallery-grid').children.length, 1);
  assert.equal(f.$('photo-location').textContent, 'Visible uniquement dans la galerie');
});
test('homepage photo can be replaced from the gallery and removed without deleting either photo', async () => {
  const f = fixture();
  const other = { id: 2, src: 'images/other.webp', alt: 'Other', pinned: false, homePosition: null };
  let items = [f.photo, other];
  f.setTransport(async (url, data, method) => {
    if (url === 'gallery' && !data) return { items };
    if (url === 'gallery/home' && method === 'PUT') {
      assert.equal(new Set(data.ids).size, data.ids.length);
      items = items.map(photo => ({ ...photo, pinned: data.ids.includes(photo.id), homePosition: data.ids.indexOf(photo.id) + 1 || null }));
      return { items };
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  f.tabs[2].click(); await flush();
  f.$('gallery-home-list').children[0].children[3].children[0].click();
  assert.equal(f.$('home-replace-dialog').open, true);
  assert.equal(f.$('home-replace-grid').children.length, 1);
  await f.$('home-replace-grid').children[0].click();
  assert.deepEqual(Array.from(f.requests.filter(r => r.url === 'gallery/home').at(-1).data.ids), [2]);
  assert.equal(f.$('home-replace-dialog').open, false);
  assert.equal(f.$('gallery-grid').children.length, 2);
  assert.equal(f.$('gallery-home-list').children[0].children[1].children[0].src, '/images/other.webp');
  await f.$('gallery-home-list').children[0].children[3].children[1].click();
  assert.deepEqual(Array.from(f.requests.filter(r => r.url === 'gallery/home').at(-1).data.ids), []);
  assert.equal(f.$('gallery-home-list').children.length, 0);
  assert.equal(f.$('gallery-grid').children.length, 2);
  assert.equal(f.requests.filter(r => r.method === 'DELETE').length, 0);
});
test('uploading a replacement keeps the same homepage slot and retains the old gallery photo', async () => {
  const f = fixture();
  let items = [f.photo];
  f.setTransport(async (url, data, method) => {
    if (url === 'gallery' && !data) return { items };
    if (url === 'gallery' && data) return { item: { id: 3, src: 'api/gallery/images/new.webp', alt: 'New', pinned: false, homePosition: null } };
    if (url === 'gallery/home' && method === 'PUT') {
      assert.deepEqual(Array.from(data.ids), [3]);
      items = [{ ...f.photo, pinned: false, homePosition: null }, { id: 3, src: 'api/gallery/images/new.webp', alt: 'New', pinned: true, homePosition: 1 }];
      return { items };
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  f.tabs[2].click(); await flush();
  f.$('gallery-home-list').children[0].children[3].children[0].click();
  f.$('photo-upload').files = [{ type: 'image/jpeg', size: 1024 }];
  f.$('photo-upload').fire('change'); await flush();
  assert.equal(f.$('home-replace-dialog').open, false);
  assert.equal(f.$('gallery-home-list').children[0].children[1].children[1].textContent, '1');
  assert.equal(f.$('gallery-grid').children.length, 2);
  assert.equal(f.requests.filter(r => r.method === 'DELETE').length, 0);
});
test('new photo upload uses a stable id for retry and never opens placement dialog', async () => {
  const f = fixture(); f.tabs[2].click(); await flush();
  let attempts = 0;
  f.setTransport(async (url, data) => {
    if (url === 'gallery' && data) { attempts++; if (attempts === 1) throw new Error('Offline'); return { item: { ...f.photo, id: 2, pinned: false } }; }
    return { items: [f.photo] };
  });
  f.$('photo-upload').files = [{ type: 'image/jpeg', size: 1024 }]; f.$('photo-upload').fire('change'); await flush();
  f.$('gallery-status').children.at(-1).click(); await flush();
  const uploads = f.requests.filter(r => r.url === 'gallery' && r.data);
  assert.equal(uploads[0].data.get('uploadId'), uploads[1].data.get('uploadId'));
  assert.equal(f.$('photo-dialog').open, undefined);
  assert.equal(f.$('toast').dataset.tone, 'success'); assert.equal(f.$('gallery-grid').children.length, 2);
});
test('late personal-data responses cannot repaint after logout', async () => {
  const f = fixture(); f.tabs[1].click(); await flush(); let finish;
  f.setTransport(() => new Promise(resolve => { finish = resolve; }));
  f.$('message-list').children[0].click(); f.workspace.setAuthenticated(false); finish(f.message); await flush();
  assert.equal(f.$('detail-text').textContent, ''); assert.equal(f.$('message-list').children.length, 0);
});
test('message date range resets pagination, persists across pages and can be cleared', async () => {
  const f = fixture(); f.tabs[1].click(); await flush();
  f.setTransport(async url => ({ items: [f.message], page: Number(new URLSearchParams(url.split('?')[1]).get('page')), pages: 3, total: 25 }));
  const beforeFirstDate = f.requests.length;
  f.$('messages-from').value = '2026-12-01'; f.$('messages-from').fire('input'); await flush();
  assert.equal(f.requests.length, beforeFirstDate);
  assert.notEqual(f.$('messages-from').disabled, true); assert.notEqual(f.$('messages-to').disabled, true);
  assert.equal(f.$('messages-from').value, '2026-12-01');
  f.$('messages-to').value = '2026-12-02'; f.$('messages-to').fire('input'); await flush();
  const afterSecondDate = f.requests.length;
  f.$('messages-to').fire('change'); await flush();
  assert.equal(f.requests.length, afterSecondDate);
  assert.notEqual(f.$('messages-from').disabled, true); assert.notEqual(f.$('messages-to').disabled, true);
  assert.match(f.requests.at(-1).url, /page=1.*from=2026-12-01&to=2026-12-02/);
  f.$('messages-next').click(); await flush();
  assert.match(f.requests.at(-1).url, /page=2.*from=2026-12-01&to=2026-12-02/);
  const count = f.requests.length;
  f.$('messages-from').value = '2026-12-03'; f.$('messages-to').fire('change'); await flush();
  assert.equal(f.requests.length, count);
  f.$('clear-message-dates').click(); await flush();
  assert.match(f.requests.at(-1).url, /page=1/); assert.doesNotMatch(f.requests.at(-1).url, /from=|to=/);
});
test('only unread messages show New, without delivery or viewed labels', async () => {
  const f = fixture(); f.tabs[1].click(); await flush();
  let labels = f.$('message-list').children[0].children[1].children[0];
  assert.equal(labels.children.length, 1); assert.equal(labels.children[0].textContent, 'New');
  f.message.read_at = '2026-12-05T11:00:00Z'; f.tabs[1].click(); await flush();
  labels = f.$('message-list').children[0].children[1].children[0];
  assert.equal(labels.children.length, 0);
});
test('light is the default and login and dashboard theme controls stay synchronized', () => {
  const f = fixture();
  assert.equal(f.$('login-theme-icon').attributes.href, '#sun');
  assert.equal(f.$('theme-icon').attributes.href, '#sun');
  f.$('login-theme-toggle').click();
  assert.equal(f.$('login-theme-icon').attributes.href, '#moon');
  assert.equal(f.$('theme-icon').attributes.href, '#moon');
  f.$('theme-toggle').click();
  assert.equal(f.$('login-theme-icon').attributes.href, '#sun');
});


test('statistics render chart, sources, pages and photo counts; test scope stays separate and logout clears them', async () => {
  const f=fixture(); await flush();
  f.setTransport(async()=>({uniqueVisitors:2,requests:3,visits:5,instagram:2,whatsapp:1,chart:[{date:'2026-12-05',total:5}],sources:[{name:'google',total:4}],pages:[{name:'home',total:5}],totals:{form_open:4,form_submit:1},photos:[{id:1,src:'/images/work.webp',total:2}]}));
  f.$('analytics-environment').value='preview'; await f.$('analytics-environment').events.change(); await flush();
  assert(f.requests.at(-1).url.includes('environment=preview'));
  assert.equal(f.$('stat-visits').textContent,'5'); assert.equal(f.$('stat-requests').textContent,'3');
  assert.equal(f.$('analytics-chart').children.length,3); assert.match(f.$('analytics-chart').attributes['aria-label'], /2026-12-05 : 5/);
  assert.equal(f.$('analytics-sources').children[0].children[0].textContent,'Google');
  assert.equal(f.$('analytics-photos').children.length,1); assert.match(f.$('analytics-form').textContent,/4 ouvertures.*1 envois/);
  f.workspace.setAuthenticated(false); assert.equal(f.$('analytics-photos').children.length,0); assert.equal(f.$('stat-visits').textContent,'—');
});


test('chart toggles between visits and unique browsers without refetching or changing the period total', async () => {
  const f=fixture(); await flush();
  f.setTransport(async()=>({requests:0,uniqueVisitors:2,chart:[{date:'2026-12-05',total:5},{date:'2026-12-06',total:10}],uniqueChart:[{date:'2026-12-05',total:2},{date:'2026-12-06',total:1}]}));
  f.$('analytics-environment').value='preview'; f.$('analytics-environment').fire('change'); await flush();
  assert.match(f.$('analytics-chart').attributes['aria-label'], /2026-12-05 : 5/);
  const count=f.requests.length; f.$('chart-mode-unique').click();
  assert.equal(f.requests.length,count);
  assert.equal(f.$('chart-mode-unique').attributes['aria-pressed'],'true');
  assert.equal(f.$('chart-mode-visits').attributes['aria-pressed'],'false');
  assert.match(f.$('analytics-chart').attributes['aria-label'], /2026-12-05 : 2/);
  assert.match(f.$('analytics-chart').attributes['aria-label'], /2026-12-06 : 1/);
  assert.match(f.$('analytics-chart').attributes['aria-label'],/Visiteurs uniques/);
  f.$('chart-mode-visits').click(); assert.match(f.$('analytics-chart').attributes['aria-label'], /2026-12-05 : 5/);
  f.workspace.setAuthenticated(false); f.$('chart-mode-unique').click();
  assert.equal(f.$('analytics-chart').children[0].textContent,'Les premiers visiteurs uniques apparaîtront ici.');
});


test('pageview metric switches only the current graph and preserves percentage changes', async () => {
  const f=fixture(); await flush();
  f.setTransport(async()=>({requests:2,uniqueVisitors:1,visits:2,pageViews:12,chart:[{date:'2026-12-06',total:5}],pageViewsChart:[{date:'2026-12-06',total:12}],previous:{visits:2,uniqueVisitors:2,pageViews:6,pageViewsChart:[{date:'2026-12-05',total:6}]},totals:{form_submit:4}}));
  f.$('analytics-environment').fire('change'); await flush();
  assert.equal(f.$('stat-pageviews').textContent,'12');
  assert.equal(f.$('stat-submissions').textContent,'4');
  assert.equal(f.$('change-pageviews').textContent,'+100%');
  assert.equal(f.$('change-pageviews').dataset.trend,'positive');
  assert.equal(f.$('change-unique').textContent,'−50%');
  assert.equal(f.$('change-unique').dataset.trend,'negative');
  assert.equal(f.$('change-visits').textContent,'0%');
  assert.equal(f.$('change-visits').dataset.trend,'neutral');
  const before=f.requests.length;
  f.$('chart-mode-pageviews').click();
  assert.equal(f.requests.length,before);
  assert.match(f.$('analytics-chart').attributes['aria-label'], /Pages vues.*12/);
  assert(!f.$('analytics-chart').children[0].children.some(node => node.attributes.class==='traffic-previous'));
  f.$('analytics-chart').children[1].children[0].click();
  assert.match(f.$('analytics-chart').children[2].textContent,/2026-12-06.*: 12/);
  assert.doesNotMatch(f.$('analytics-chart').children[2].textContent,/2026-12-05/);
});
test('custom statistics dates apply only after both dates, in either order; reversed dates do not fetch', async () => {
  const f=fixture(); await flush(); const before=f.requests.length;
  f.$('stats-to').value='2026-12-06'; f.$('stats-to').fire('change');
  assert.equal(f.requests.length,before);
  f.$('stats-from').value='2026-12-01'; f.$('stats-from').fire('change'); await flush();
  assert.match(f.requests.at(-1).url,/period=custom.*from=2026-12-01&to=2026-12-06/);
  const count=f.requests.length;
  f.$('stats-from').value='2026-12-07'; f.$('stats-from').fire('change');
  assert.equal(f.requests.length,count);
  assert.equal(f.$('stats-date-error').textContent,'Période incorrecte.');
});


test('reset statistics dates clears both inputs and reloads the default thirty days', async () => {
  const f=fixture(); await flush();
  f.$('stats-from').value='2026-12-01'; f.$('stats-to').value='2026-12-06';
  f.$('stats-to').fire('change'); await flush();
  f.$('stats-reset').click(); await flush();
  assert.equal(f.$('stats-from').value,''); assert.equal(f.$('stats-to').value,'');
  assert.match(f.requests.at(-1).url,/period=30&/);
  assert(!f.requests.at(-1).url.includes('&from='));
  assert.equal(f.$('chart-period').textContent,'30 jours');
});

test('hourly chart leaves unavailable and future hours blank and preserves daily totals', async () => {
  const f=fixture(); await flush();
  const points=[null,0,4,null].map((total,index)=>({date:`2026-12-06T0${index}:00:00+01:00`,label:`0${index}:00`,interval:`0${index}:00–0${index+1}:00 (UTC+01:00)`,slot:`0${index}:00#0`,state:index===3?'future':index===0?'unavailable':'available',total}));
  f.setTransport(async()=>({requests:0,visits:9,uniqueVisitors:3,pageViews:15,hourly:{partial:true,chart:points,uniqueChart:points.map(p=>({...p,total:p.total===null?null:1})),pageViewsChart:points.map(p=>({...p,total:p.total===null?null:6}))},previous:{hourly:{chart:points.map(p=>({...p,total:null}))}}}));
  f.$('analytics-environment').fire('change'); await flush();
  assert.equal(f.$('stat-visits').textContent,'9');
  const [svg,targets,tooltip]=f.$('analytics-chart').children;
  const line=svg.children.find(n=>n.attributes.class==='traffic-line');
  assert.equal(line.attributes.points.split(' ').length,2);
  assert.doesNotMatch(line.attributes.points,/NaN|null/);
  targets.children[0].click(); assert.match(tooltip.textContent,/Données indisponibles/);
  targets.children[3].click(); assert.match(tooltip.textContent,/Heure à venir/);
  targets.children[2].click(); assert.match(tooltip.textContent,/02:00–03:00.*: 4/);
  const requests=f.requests.length; f.$('chart-mode-unique').click();
  assert.equal(f.requests.length,requests);
  assert.equal(f.$('stat-unique').textContent,'3');
  f.workspace.setAuthenticated(false);
});
test('hourly chart shows only current intervals across DST days', async () => {
  const f=fixture(); await flush();
  const point=(slot,total,date='2026-10-25')=>({date:date+'T02:00:00+01:00',slot,label:slot.slice(0,5),interval:slot.slice(0,5)+'–03:00',total});
  const current=[point('02:00#0',3),point('02:00#1',4),point('03:00#0',5)];
  const previous=[point('02:00#0',7,'2026-10-24'),point('03:00#0',9,'2026-10-24')];
  f.setTransport(async()=>({hourly:{chart:current},previous:{hourly:{chart:previous}}}));
  f.$('analytics-environment').fire('change'); await flush();
  const targets=f.$('analytics-chart').children[1], tooltip=f.$('analytics-chart').children[2];
  targets.children[1].click(); assert.doesNotMatch(tooltip.textContent,/2026-10-24/);
  targets.children[2].click(); assert.match(tooltip.textContent,/2026-10-25.*: 5/);
  assert.doesNotMatch(tooltip.textContent,/2026-10-24/);
});
test('collected empty hours render a zero line instead of an unavailable chart', async()=>{
  const f=fixture(); await flush();
  f.setTransport(async()=>({hourly:{chart:[{date:'2026-12-06T00:00:00+01:00',label:'00:00',interval:'00:00–01:00',slot:'00:00#0',total:0}]}}));
  f.$('analytics-environment').fire('change'); await flush();
  assert.equal(f.$('analytics-chart').children.length,3);
  assert(f.$('analytics-chart').children[0].children.some(n=>n.attributes.class==='traffic-dot'));
});

test('chart uses the actual pixel dimensions and reduces axis labels on phones without additional requests', async () => {
  const f = fixture(); await flush();
  const points = Array.from({ length: 30 }, (_, index) => ({ date: `2026-11-${String(index + 1).padStart(2, '0')}`, total: index + 1 }));
  f.setTransport(async () => ({ chart: points }));
  f.$('analytics-environment').fire('change'); await flush();
  const count = f.requests.length;
  for (const [width, height] of [[248, 210], [360, 210], [540, 300], [900, 300]]) {
    f.resizeChart(width, height);
    const [svg, targets] = f.$('analytics-chart').children;
    assert.equal(svg.attributes.viewBox, `0 0 ${width} ${height}`);
    assert.equal(svg.attributes.preserveAspectRatio, 'xMinYMin meet');
    const labels = svg.children.filter(node => node.attributes.class === 'traffic-axis' && node.attributes.y === String(height - 6));
    assert.equal(labels[0].textContent, '11-01');
    assert.equal(labels.at(-1).textContent, '11-30');
    assert(labels.length <= 7);
    if (width === 248) assert.equal(labels.length, 3);
    if (width === 900) assert.equal(labels.length, 7);
    for (let index = 1; index < labels.length; index++) assert(Number(labels[index].attributes.x) - Number(labels[index - 1].attributes.x) >= 60);
    assert.equal(targets.style.right, '12px'); assert.equal(targets.style.bottom, '30px');
  }
  assert.equal(f.requests.length, count);
  const rendered = f.$('analytics-chart').children[0];
  f.resizeChart(900, 300); assert.equal(f.$('analytics-chart').children[0], rendered);
  f.workspace.setAuthenticated(false); f.resizeChart(360, 210);
  assert.equal(f.$('analytics-chart').children.length, 0);
});

test('dragging over the chart updates the nearest point until the gesture ends without fetching', async()=>{
  const f=fixture(); await flush();
  f.setTransport(async()=>({chart:[{date:'2026-12-04',total:2},{date:'2026-12-05',total:4},{date:'2026-12-06',total:7}]}));
  f.$('analytics-environment').fire('change'); await flush();
  const [,targets,tooltip]=f.$('analytics-chart').children;
  targets.getBoundingClientRect=()=>({left:100,width:300});
  let captured;
  targets.setPointerCapture=id=>{captured=id};
  targets.hasPointerCapture=id=>captured===id;
  targets.releasePointerCapture=()=>{captured=null};
  const count=f.requests.length;
  targets.fire('pointerdown',{pointerId:1,pointerType:'touch',button:0,clientX:100});
  assert.equal(captured,1); assert.match(tooltip.textContent,/2026-12-04.*: 2/);
  assert.equal(targets.children[0].attributes['data-active'],'true');
  targets.fire('pointermove',{pointerId:2,clientX:400});
  assert.match(tooltip.textContent,/2026-12-04.*: 2/);
  targets.fire('pointermove',{pointerId:1,pointerType:'touch',clientX:250});
  assert.match(tooltip.textContent,/2026-12-05.*: 4/);
  assert.equal(targets.children[0].attributes['data-active'],undefined);
  assert.equal(targets.children[1].attributes['data-active'],'true');
  targets.fire('pointermove',{pointerId:1,clientX:900});
  assert.match(tooltip.textContent,/2026-12-06.*: 7/);
  assert.equal(targets.children[1].attributes['data-active'],undefined);
  assert.equal(targets.children[2].attributes['data-active'],'true');
  targets.fire('pointercancel',{pointerId:1}); assert.equal(captured,null);
  targets.fire('pointermove',{pointerId:1,clientX:100});
  assert.match(tooltip.textContent,/2026-12-06.*: 7/);
  assert.equal(targets.children[2].attributes['data-active'],'true');
  assert.equal(f.requests.length,count);
});


test('navigation badge polls the global unread count and clears only after a successful read', async()=>{
  const f=fixture(); await flush(); let unread=2, readSucceeds=false;
  f.setTransport(async(url,data)=>{
    if(url==='requests/unread-count') return {unread};
    if(url.endsWith('/read')) {if(!readSucceeds)throw new Error('Offline'); unread--;return {read:true};}
    if(url.startsWith('requests?')) return {items:[f.message],page:1,pages:1,total:1};
    if(url.startsWith('requests/')) return f.message;
    return {requests:unread};
  });
  await f.pollUnread(); assert.equal(f.$('nav-unread').textContent,'2');assert.equal(f.$('nav-unread').hidden,false);
  f.tabs[1].click();await flush();
  assert.equal(f.$('nav-unread').textContent,'2');
  f.$('message-list').children[0].click();await flush(); assert.equal(f.$('nav-unread').textContent,'2');
  readSucceeds=true;
  f.$('back-messages').click();await flush();f.$('message-list').children[0].click();await flush();await flush();
  assert.equal(f.$('nav-unread').textContent,'1');
  unread=0;await f.pollUnread();assert.equal(f.$('nav-unread').hidden,true);
  unread=3;await f.pollUnread();assert.equal(f.$('nav-unread').textContent,'3');
  f.workspace.setAuthenticated(false);assert.equal(f.$('nav-unread').hidden,true);
  const count=f.requests.length;await f.pollUnread();assert.equal(f.requests.length,count);
});
test('a late unread response cannot restore the badge after logout', async()=>{
  const f=fixture();await flush();let finish;
  f.setTransport(()=>new Promise(resolve=>{finish=resolve}));
  const pending=f.pollUnread();f.workspace.setAuthenticated(false);finish({unread:5});await pending;
  assert.equal(f.$('nav-unread').hidden,true);assert.equal(f.$('nav-unread').textContent,'');
});

test('Telegram request link opens the requested detail only after authentication', async () => {
  const id = randomUUID(), f = fixture(`#request=${id}`); await flush();
  assert(f.requests.some(r => r.url === `requests/${id}`));
  assert.equal(f.$('detail-text').textContent, f.message.message);
  const malformed = fixture('#request=../../other'); await flush();
  assert(!malformed.requests.some(r => r.url.includes('../')));
});

function annualReport(year) {
  return { year, years:[year,year-1], totals:{visits:120,uniqueVisitors:7,pageViews:340}, months:Array.from({length:12},(_,i)=>({month:i+1,state:i===11?'future':i===10?'current':'complete',totals:i===11?null:{visits:10+i,uniqueVisitors:2+i,pageViews:30+i},changes:{visits:[20,-10,0,null][i%4],uniqueVisitors:-50,pageViews:100}})) };
}
test('annual model renders twelve months and switches metrics locally without changing model 1',async()=>{
  const f=fixture();await flush();const year=Number(f.$('statistics-year').value);
  assert(!f.requests.some(r=>r.url.startsWith('statistics/year')));
  f.setTransport(async url=>url.startsWith('statistics/year')?annualReport(year):{});
  f.$('statistics-model-year').click();await flush();
  const cards=f.$('statistics-month-grid').children;
  assert.equal(cards.length,12);assert.equal(cards[0].children[0].children[0].textContent,'Janvier');
  assert.equal(cards[0].dataset.trend,'positive');assert.equal(cards[1].dataset.trend,'negative');assert.equal(cards[2].dataset.trend,'neutral');
  assert.equal(cards[0].children[1].textContent,'10');assert.equal(cards[0].children[2].textContent,'+20%');
  assert.equal(cards[11].children[1].textContent,'—');
  assert.equal(f.$('statistics-chart-view').hidden,true);assert.equal(f.$('statistics-periods').hidden,true);
  assert.equal(f.$('statistics-contact').hidden,true);assert.equal(f.$('stat-visits').textContent,'120');
  const before=f.requests.length;f.$('chart-mode-unique').click();
  assert.equal(f.requests.length,before);assert.equal(f.$('stat-unique').textContent,'7');
  assert.equal(f.$('statistics-month-grid').children[0].children[1].textContent,'2');
  assert.equal(f.$('statistics-month-grid').children[0].dataset.trend,'negative');
  f.$('chart-mode-pageviews').click();assert.equal(f.requests.length,before);
  assert.equal(f.$('statistics-month-grid').children[0].children[1].textContent,'30');
  f.$('statistics-model-chart').click();await flush();
  assert.equal(f.$('statistics-chart-view').hidden,false);assert.equal(f.$('statistics-periods').hidden,false);
  assert.equal(f.$('statistics-contact').hidden,false);assert(f.requests.at(-1).url.includes('period=30'));
});
test('year and environment changes ignore older annual responses',async()=>{
  const f=fixture();await flush();const year=Number(f.$('statistics-year').value);let finish;
  f.setTransport(url=>url.includes(`year=${year}&`)?new Promise(resolve=>{finish=resolve;}):Promise.resolve(annualReport(year-1)));
  f.$('statistics-model-year').click();await flush();
  f.$('statistics-year').value=String(year-1);f.$('statistics-year').fire('change');await flush();
  assert(f.requests.at(-1).url.includes(`year=${year-1}&`));
  finish(annualReport(year));await flush();assert.equal(f.$('statistics-year').value,String(year-1));
  f.$('analytics-environment').value='production';f.$('analytics-environment').fire('change');await flush();
  assert(f.requests.at(-1).url.includes('environment=production'));
});
test('annual data cannot return after logout',async()=>{
  const f=fixture();await flush();const year=Number(f.$('statistics-year').value);let finish;
  f.setTransport(()=>new Promise(resolve=>{finish=resolve;}));f.$('statistics-model-year').click();await flush();
  f.workspace.setAuthenticated(false);finish(annualReport(year));await flush();
  assert.equal(f.$('statistics-month-grid').children.length,0);assert.equal(f.$('stat-visits').textContent,'—');
});

test('settings fetches live disk capacity, displays update time and clears values on logout', async () => {
  const f = fixture();
  f.setTransport(async url => url === 'system/disk' ? { disk: {
    totalBytes: 100 * 1024 ** 3, freeBytes: 68.8 * 1024 ** 3,
    usedPercent: 31.2, checkedAt: '2026-12-07T20:50:00Z',
  } } : { requests: 0 });
  f.workspace.setAuthenticated(true); await flush();
  assert.equal(f.requests.filter(r => r.url === 'system/disk').length, 0);
  f.tabs[3].click(); await flush();
  assert.equal(f.$('disk-used').textContent, '31,2 %');
  assert.equal(f.$('disk-free').textContent, '68,8');
  assert.equal(f.$('disk-progress').value, 31.2);
  assert.equal(f.$('disk-updated').dateTime, '2026-12-07T20:50:00Z');
  f.workspace.setAuthenticated(false);
  assert.equal(f.$('disk-used').textContent, '—');
  assert.equal(f.$('disk-progress').value, 0);
});
test('a disk request that completes after logout cannot restore the card', async () => {
  const f = fixture(); let finish;
  f.setTransport(url => url === 'system/disk' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({requests:0}));
  f.workspace.setAuthenticated(true); f.tabs[3].click(); await flush();
  f.workspace.setAuthenticated(false);
  finish({disk:{totalBytes:1000,freeBytes:100,usedPercent:90,checkedAt:'2026-12-07T20:50:00Z'}}); await flush();
  assert.equal(f.$('disk-used').textContent, '—');
});

const runtimeMetrics = () => ({ memory: {totalBytes:4 * 1024 ** 3, availableBytes:2.6 * 1024 ** 3, usedBytes:1.4 * 1024 ** 3, usedPercent:35}, ready: true, observedSeconds: 300, updatedAt: '2026-12-07T21:50:00Z',
  cpu: { averagePercent: 12.5, peakPercent: 45 },
  traffic: { requests: 600, requestsPerSecond: 2, serverErrors: 3, clientErrors: 6, serverErrorPercent: .5, clientErrorPercent: 1 } });
test('settings shows CPU and RAM without error or request throughput counters', async () => {
  const f = fixture();
  f.setTransport(async url => url === 'system/load' ? { metrics: runtimeMetrics() } : { requests: 0 });
  f.workspace.setAuthenticated(true); await flush();
  assert.equal(f.requests.filter(r => r.url === 'system/load').length, 0);
  f.tabs[3].click(); await flush();
  assert.equal(f.$('load-cpu-average').textContent, '12,5 %');
  assert.equal(f.$('load-cpu-peak').textContent, '45 %');
  assert.equal(f.$('load-ram-used').textContent, '35 %');
  assert.equal(f.$('load-ram-capacity').textContent, '1,4 / 4 Gio');
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  assert.equal(html.includes('load-rps'), false);
  assert.equal(html.includes('load-requests'), false);
  assert.equal(html.includes('load-ram-available'), false);
  assert.equal(html.includes('load-errors-5xx'), false);
  assert.equal(fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8').includes('load-errors-4xx'), false);
  assert.equal(f.$('load-updated').dateTime, '2026-12-07T21:50:00Z');
  f.workspace.setAuthenticated(false);
  assert.equal(f.$('load-cpu-average').textContent, '—');
});
test('warmup is visible and stale or late metrics cannot appear as current measurements', async () => {
  const f = fixture();
  f.setTransport(async url => url === 'system/load' ? { metrics: { ...runtimeMetrics(), ready: false } } : {requests:0});
  f.workspace.setAuthenticated(true); f.tabs[3].click(); await flush();
  assert.equal(f.$('load-status').textContent, 'Collecte initiale des cinq minutes…');
  f.setTransport(async () => { throw Object.assign(new Error('Mesures du serveur indisponibles. Réessayez.'), {status:503}); });
  f.$('load-refresh').click(); await flush();
  assert.equal(f.$('load-cpu-average').textContent, '—');
  let finish;
  f.setTransport(() => new Promise(resolve => {finish = resolve;}));
  f.$('load-refresh').click(); await flush(); f.workspace.setAuthenticated(false);
  finish({metrics:runtimeMetrics()}); await flush();
  assert.equal(f.$('load-cpu-average').textContent, '—');
});

test('RAM absence is explicit and logout clears its values', async () => {
  const f = fixture();
  f.setTransport(async url => url === 'system/load' ? {metrics: {...runtimeMetrics(), memory:null}} : {requests:0});
  f.workspace.setAuthenticated(true); f.tabs[3].click(); await flush();
  assert.equal(f.$('load-ram-used').textContent, '—');
  assert.equal(f.$('load-status').textContent, 'Mesure RAM indisponible.');
  f.setTransport(async () => ({metrics:runtimeMetrics()}));
  f.$('load-refresh').click(); await flush();
  f.workspace.setAuthenticated(false);
  assert.equal(f.$('load-ram-used').textContent, '—');
  assert.equal(f.$('load-ram-capacity').textContent, '—');
});
