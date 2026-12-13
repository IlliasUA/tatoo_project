(() => {
  'use strict';
  globalThis.AlinaAdminWorkspace = { create({ request, onUnauthorized }) {
    const $ = id => document.getElementById(id);
    const make = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
    const literal = (tag, text, cls) => { const n = make(tag, text, cls); n.setAttribute('data-no-i18n', ''); return n; };
    const dated = (value, cls, isTime = false) => { const n = literal('span', isTime ? time(value) : date(value), cls); n.dataset[isTime ? 'adminTime' : 'adminDate'] = value; return n; };
    const topics = { tattoo: 'Tatouage', permanent: 'Maquillage permanent', formation: 'Formation', other: 'Autre' };
    const date = value => globalThis.AlinaAdminI18n?.formatDate(value) || new Date(value).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: 'short', year: 'numeric' });
    const time = value => globalThis.AlinaAdminI18n?.formatTime(value) || new Date(value).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
    let active = false, epoch = 0, selectedTab = 'statistics', period = '30', page = 1, pages = 1, filter = 'received', dateFrom = '', dateTo = '', currentMessage = null;
    let photos = [], photoId = null, galleryBusy = false, messageBusy = false, messageLoad = 0, galleryLoad = 0, statsLoad = 0, toastTimer;
    let upload = null, homeReplaceId = null;
    const messageLabels = new Map();
    const heroEditor = globalThis.AlinaAdminHero?.create({ request, onUnauthorized, onLibrary: () => loadGallery(), onStudio: () => studioEditor?.load() });
    const studioEditor = globalThis.AlinaAdminStudio?.create({ request, onUnauthorized });
    const maintenance = globalThis.AlinaAdminMaintenance?.create({ request, onUnauthorized, onSettings: () => tab('settings') });
    let unreadTimer, unreadLoad = 0;
    let diskTimer, diskLoad = 0, diskData = null;
    let loadTimer, loadVersion = 0, loadData = null;
    const loadValueIds = ['load-cpu-average', 'load-cpu-peak', 'load-ram-used', 'load-ram-capacity'];
    function renderLoad() {
      if (!loadData) return;
      const locale = globalThis.AlinaAdminI18n?.language || 'fr';
      const number = (value, digits = 1) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
      $('load-cpu-average').textContent = loadData.cpu ? `${number(loadData.cpu.averagePercent)} %` : '—';
      $('load-cpu-peak').textContent = loadData.cpu ? `${number(loadData.cpu.peakPercent)} %` : '—';
      const memory = loadData.memory;
      const unit = globalThis.AlinaAdminI18n?.translate?.('Gio') || 'Gio';
      $('load-ram-used').textContent = memory ? `${number(memory.usedPercent)} %` : '—';
      $('load-ram-capacity').textContent = memory ? `${number(memory.usedBytes / 1024 ** 3)} / ${number(memory.totalBytes / 1024 ** 3)} ${unit}` : '—';
      $('load-updated').dateTime = loadData.updatedAt;
      $('load-updated').textContent = `${date(loadData.updatedAt)} · ${time(loadData.updatedAt)}`;
      $('load-status').textContent = !loadData.cpu ? 'Mesure incomplète. Vérifiez le collecteur.' : !memory ? 'Mesure RAM indisponible.' : loadData.ready ? '' : 'Collecte initiale des cinq minutes…';
    }
    async function refreshLoad() {
      clearTimeout(loadTimer);
      if (!active || selectedTab !== 'settings') return;
      const version = epoch, load = ++loadVersion;
      $('load-refresh').disabled = true;
      $('load-status').textContent = 'Chargement…'; $('load-status').removeAttribute('data-error');
      try {
        const result = await request('system/load');
        if (!active || version !== epoch || load !== loadVersion) return;
        loadData = result.metrics; renderLoad();
      } catch (error) {
        if (active && version === epoch && load === loadVersion) {
          loadData = null; for (const id of loadValueIds) $(id).textContent = '—';
          fail(error, 'load-status');
        }
      } finally {
        if (active && version === epoch && load === loadVersion) {
          $('load-refresh').disabled = false;
          if (selectedTab === 'settings') loadTimer = setTimeout(refreshLoad, 60000);
        }
      }
    }
    $('load-refresh').addEventListener('click', refreshLoad);

    function renderDisk() {
      if (!diskData) return;
      const locale = globalThis.AlinaAdminI18n?.language || 'fr';
      const number = value => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
      $('disk-used').textContent = `${number(diskData.usedPercent)} %`;
      $('disk-free').textContent = number(diskData.freeBytes / 1024 ** 3);
      $('disk-progress').value = diskData.usedPercent;
      $('disk-progress').dataset.level = diskData.usedPercent >= 90 ? 'critical' : diskData.usedPercent >= 80 ? 'warning' : 'ok';
      $('disk-updated').dateTime = diskData.checkedAt;
      $('disk-updated').textContent = `${date(diskData.checkedAt)} · ${time(diskData.checkedAt)}`;
    }
    async function refreshDisk() {
      clearTimeout(diskTimer);
      if (!active || selectedTab !== 'settings') return;
      const version = epoch, load = ++diskLoad;
      $('disk-refresh').disabled = true;
      $('disk-status').textContent = 'Chargement…';
      try {
        const result = await request('system/disk');
        if (!active || version !== epoch || load !== diskLoad) return;
        diskData = result.disk; renderDisk(); $('disk-status').textContent = '';
      } catch (error) {
        if (active && version === epoch && load === diskLoad) fail(error, 'disk-status');
      } finally {
        if (active && version === epoch && load === diskLoad) {
          $('disk-refresh').disabled = false;
          if (selectedTab === 'settings') diskTimer = setTimeout(refreshDisk, 60000);
        }
      }
    }
    $('disk-refresh').addEventListener('click', refreshDisk);
    function unreadBadge(count) {
      if (!Number.isSafeInteger(count) || count < 0) return;
      $('nav-unread').textContent = String(count);
      $('nav-unread').hidden = count === 0;
    }
    async function refreshUnread() {
      clearTimeout(unreadTimer);
      if (!active) return;
      const version = epoch, load = ++unreadLoad;
      try {
        const result = await request('requests/unread-count');
        if (active && version === epoch && load === unreadLoad) unreadBadge(result.unread);
      } catch (error) {
        if (active && version === epoch && load === unreadLoad && error.status === 401) fail(error);
      } finally {
        if (active && version === epoch && load === unreadLoad) unreadTimer = setTimeout(refreshUnread, 30000);
      }
    }
    const currentPhoto = () => photos.find(photo => photo.id === photoId);
    function toast(text, tone = 'neutral') { clearTimeout(toastTimer); $('toast').textContent = text; $('toast').dataset.tone = tone; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500); }
    function fail(error, target) {
      if (error.status === 401) { clear(); onUnauthorized(); return; }
      const text = error.message || 'Connexion interrompue. Réessayez.';
      if (target) { $(target).textContent = text; $(target).dataset.error = 'true'; }
      toast(text, 'deleted');
    }
    function clear() {
      maintenance?.setAuthenticated(false);
      clearTimeout(loadTimer); loadVersion++; loadData = null;
      for (const id of [...loadValueIds, 'load-updated']) $(id).textContent = '—';
      $('load-updated').removeAttribute('datetime'); $('load-status').textContent = '';
      clearTimeout(diskTimer); diskLoad++; diskData = null;
      for (const id of ['disk-used', 'disk-free', 'disk-updated']) $(id).textContent = '—';
      $('disk-progress').value = 0; $('disk-progress').removeAttribute('data-level'); $('disk-updated').removeAttribute('datetime'); $('disk-status').textContent = '';
      clearTimeout(unreadTimer); unreadLoad++; $('nav-unread').hidden = true; $('nav-unread').textContent = '';
      heroEditor?.setAuthenticated(false);
      studioEditor?.setAuthenticated(false);
      epoch++; active = false; photos = []; currentMessage = null; photoId = null; upload = null; homeReplaceId = null; messageLabels.clear();
      for (const id of ['message-list', 'message-contacts', 'message-attachments', 'gallery-grid', 'gallery-home-list', 'home-replace-grid']) $(id).replaceChildren();
      for (const id of ['detail-name', 'detail-topic', 'detail-text', 'detail-received', 'message-error', 'messages-status', 'gallery-status']) $(id).textContent = '';
      for (const id of ['photo-dialog', 'home-replace-dialog', 'message-delete-dialog', 'message-archive-dialog']) if ($(id).open) $(id).close();
      $('archive-retention-note').textContent = '';
      $('detail-received').removeAttribute('data-admin-datetime');
      $('selected-photo').removeAttribute('src'); $('photo-location').textContent = ''; $('photo-delete-description').textContent = '';
      $('photo-upload').value = ''; for (const name of ['requests','visits','unique','pageviews','submissions','instagram','whatsapp']) $(`stat-${name}`).textContent = '—';
      for (const id of ['analytics-chart','analytics-sources','analytics-pages','analytics-photos']) $(id).replaceChildren();
      annualData = null; $('statistics-month-grid').replaceChildren(); $('statistics-year-status').textContent = '';
      chartData = null; for (const mode of modes) $(`change-${mode}`).textContent = '';
      $('analytics-form').textContent = ''; $('message-detail').hidden = true; $('toast').hidden = true;
    }
    let chartMode = 'visits', chartData = null, statsFrom = '', statsTo = '';
    let statisticsModel = 'chart', annualData = null;
    let annualYear = Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Paris', year: 'numeric' }).format(new Date()));
    const modes = ['visits', 'unique', 'pageviews'];
    const labels = { visits: 'Visites', unique: 'Visiteurs uniques', pageviews: 'Pages vues' };
    const series = { visits: 'chart', unique: 'uniqueChart', pageviews: 'pageViewsChart' };
    const values = { visits: 'visits', unique: 'uniqueVisitors', pageviews: 'pageViews' };
    function renderChart() {
      for (const mode of modes) $(`chart-mode-${mode}`).setAttribute('aria-pressed', String(mode === chartMode));
      $('traffic-title').textContent = labels[chartMode];
      const hourly = chartData?.hourly;
      analyticsChart((hourly || chartData)?.[series[chartMode]] || []);
    }
    for (const mode of modes) $(`chart-mode-${mode}`).addEventListener('click', () => {
      chartMode = mode; if (statisticsModel === 'annual') renderAnnual(); else renderChart();
    });
    document.addEventListener('alina:adminlanguagechange', () => { if (active) { renderDisk(); renderLoad(); if (statisticsModel === 'annual') renderAnnual(); else renderChart(); } });
    const monthNames = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
    const percentage = change => change === null || change === undefined ? '—' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%`;
    function yearOptions(years) {
      $('statistics-year').replaceChildren(...years.map(year => { const option = literal('option', String(year)); option.value = String(year); return option; }));
      $('statistics-year').value = String(annualYear);
    }
    yearOptions([annualYear, annualYear - 1]);
    function renderAnnual() {
      for (const mode of modes) {
        $(`chart-mode-${mode}`).setAttribute('aria-pressed', String(mode === chartMode));
        $(`stat-${mode}`).textContent = annualData ? String(annualData.totals[values[mode]] ?? 0) : '—';
      }
      const months = annualData?.months || monthNames.map((_, index) => ({ month: index + 1, totals: null, changes: {}, state: 'loading' }));
      $('statistics-month-grid').replaceChildren(...months.map(month => {
        const card = make('article', undefined, 'month-card');
        const heading = make('div', undefined, 'month-card-heading');
        heading.append(make('h4', monthNames[month.month - 1], 'month-name'));
        const state = month.state === 'current' ? 'En cours' : month.state === 'future' ? 'À venir' : month.state === 'unavailable' ? 'Indisponible' : '';
        heading.append(make('span', state, 'month-state'));
        const count = month.totals?.[values[chartMode]];
        const change = count === null || count === undefined ? null : month.changes?.[values[chartMode]];
        card.dataset.trend = change > 0 ? 'positive' : change < 0 ? 'negative' : 'neutral';
        card.dataset.state = month.state;
        card.append(heading, literal('strong', count === null || count === undefined ? '—' : Number(count).toLocaleString(globalThis.AlinaAdminI18n?.language || 'fr'), 'month-total'), literal('span', percentage(change), 'month-change'));
        return card;
      }));
    }
    async function annualStats() {
      const version = epoch, load = ++statsLoad;
      annualData = null; renderAnnual(); $('statistics-year-status').textContent = 'Chargement…';
      try {
        const result = await request(`statistics/year?year=${annualYear}&environment=${statsEnvironment}`);
        if (!active || version !== epoch || load !== statsLoad || statisticsModel !== 'annual') return;
        annualData = result; annualYear = result.year; yearOptions(result.years);
        $('statistics-year-status').textContent = ''; renderAnnual();
      } catch (error) { if (active && version === epoch && load === statsLoad) { $('statistics-year-status').textContent = ''; fail(error); } }
    }
    function selectStatisticsModel(model) {
      if (!active || model === statisticsModel) return;
      statisticsModel = model;
      const annual = model === 'annual';
      $('traffic-panel').dataset.model = model;
      $('statistics-model-chart').setAttribute('aria-pressed', String(!annual));
      $('statistics-model-year').setAttribute('aria-pressed', String(annual));
      $('statistics-year-control').hidden = !annual;
      $('statistics-year-view').hidden = !annual;
      $('statistics-chart-view').hidden = annual;
      for (const id of ['statistics-periods', 'statistics-date-filter', 'statistics-contact', 'statistics-details']) $(id).hidden = annual;
      stats();
    }
    $('statistics-model-chart').addEventListener('click', () => selectStatisticsModel('chart'));
    $('statistics-model-year').addEventListener('click', () => selectStatisticsModel('annual'));
    $('statistics-year').addEventListener('change', () => {
      const year = Number($('statistics-year').value);
      if (Number.isInteger(year) && year !== annualYear) { annualYear = year; if (active && statisticsModel === 'annual') annualStats(); }
    });
    function applyStatsDates() {
      const from = $('stats-from').value, to = $('stats-to').value;
      if (!from || !to) return;
      if (from > to) { $('stats-date-error').textContent = 'Période incorrecte.'; return; }
      $('stats-date-error').textContent = ''; statsFrom = from; statsTo = to; period = 'custom';
      document.querySelectorAll('[data-period]').forEach(item => item.setAttribute('aria-pressed', 'false'));
      $('chart-period').textContent = `${from} — ${to}`;
      if (active) stats();
    }
    $('stats-from').addEventListener('change', applyStatsDates);
    $('stats-to').addEventListener('change', applyStatsDates);
    $('stats-reset').addEventListener('click', () => {
      statsFrom = ''; statsTo = ''; period = '30';
      $('stats-from').value = ''; $('stats-to').value = ''; $('stats-date-error').textContent = '';
      $('chart-period').textContent = '30 jours';
      document.querySelectorAll('[data-period]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.period === '30 jours')));
      if (active) stats();
    });
    const analyticsScope = $('analytics-environment');
    let statsEnvironment = typeof location !== 'undefined' && !['alina-storonina.fr', 'www.alina-storonina.fr'].includes(location.hostname) ? 'preview' : 'production';
    analyticsScope.value = statsEnvironment;
    analyticsScope.addEventListener('change', () => { statsEnvironment = analyticsScope.value; if (active) stats(); });
    function analyticsList(id, items, labels) {
      $(id).replaceChildren(...(items?.length ? items.map(item => {
        const row = make('p', undefined, 'analytics-row'); row.append(make('span', labels[item.name] || item.name), make('strong', String(item.total))); return row;
      }) : [make('p', 'Aucune donnée pour cette période.', 'muted')]));
    }
    function analyticsChart(points = []) {
      const chart = $('analytics-chart'); chart.replaceChildren();
      const hourly = Boolean(chartData?.hourly);
      const translate = text => globalThis.AlinaAdminI18n?.translate(text) || text;
      const pointDate = point => hourly ? `${point.date.slice(0, 10)} ${point.interval}` : point.date;
      const pointValue = point => point.total === null ? translate(point.state === 'future' ? 'Heure à venir' : 'Données indisponibles') : point.total;
      const maximum = Math.max(0, ...points.map(point => point.total));
      chart.setAttribute('aria-label', labels[chartMode] + ' · ' + (points.map(point => `${pointDate(point)} : ${pointValue(point)}`).join(', ') || 'Aucune donnée'));
      if (!maximum && !(hourly && points.some(point => point.total !== null))) { chart.append(make('p', hourly ? 'Données indisponibles' : chartMode === 'unique' ? 'Les premiers visiteurs uniques apparaîtront ici.' : 'Aucune donnée pour cette période.', 'muted')); return; }
      const top = Math.max(1, Math.ceil(maximum / 4) * 4);
      const width = Math.max(160, chart.clientWidth || 900), height = Math.max(160, chart.clientHeight || 255);
      const left = Math.max(34, String(top).length * 7 + 14), right = width - 12, floor = height - 30, ceiling = 12;
      const x = (index, length) => length === 1 ? (left + right) / 2 : left + index / (length - 1) * (right - left);
      const y = total => floor - total / top * (floor - ceiling);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('preserveAspectRatio', 'xMinYMin meet'); svg.setAttribute('aria-hidden', 'true');
      function shape(name, attributes, text) {
        const node = document.createElementNS('http://www.w3.org/2000/svg', name);
        for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
        if (text !== undefined) node.textContent = text;
        svg.append(node); return node;
      }
      for (let tick = 0; tick <= 4; tick++) {
        const total = top * tick / 4;
        shape('line', { x1: left, x2: right, y1: y(total), y2: y(total), class: 'traffic-gridline' });
        shape('text', { x: left - 10, y: y(total) + 4, 'text-anchor': 'end', class: 'traffic-axis' }, String(total));
      }
      function drawSeries(items, className, fill = false) {
        let segment = [];
        const draw = () => {
          if (!segment.length) return;
          const coordinates = segment.map(({ point, index }) => `${x(index, points.length)},${y(point.total)}`);
          if (fill && segment.length > 1) shape('polygon', { points: `${x(segment[0].index, points.length)},${floor} ${coordinates.join(' ')} ${x(segment.at(-1).index, points.length)},${floor}`, class: 'traffic-area' });
          shape('polyline', { points: coordinates.join(' '), class: className });
          if (segment.length === 1) shape('circle', { cx: x(segment[0].index, points.length), cy: y(segment[0].point.total), r: 4, class: className === 'traffic-line' ? 'traffic-dot' : className });
          segment = [];
        };
        items.forEach((point, index) => { if (!point || point.total === null) draw(); else segment.push({ point, index }); });
        draw();
      }
      if (hourly) {
        drawSeries(points, 'traffic-line', true);
      } else {
        const coordinates = points.map((point, index) => `${x(index, points.length)},${y(point.total)}`);
        if (points.length > 1) shape('polygon', { points: `${left},${floor} ${coordinates.join(' ')} ${right},${floor}`, class: 'traffic-area' });
        shape('polyline', { points: coordinates.join(' '), class: 'traffic-line' });
        if (points.length === 1) shape('circle', { cx: x(0, 1), cy: y(points[0].total), r: 4, class: 'traffic-dot' });
      }
      const labelCount = Math.min(points.length, 7, Math.max(2, Math.floor((right - left) / 70) + 1));
      const labelIndexes = new Set(Array.from({ length: labelCount }, (_, index) => labelCount === 1 ? 0 : Math.round(index * (points.length - 1) / (labelCount - 1))));
      points.forEach((point, index) => {
        if (labelIndexes.has(index))
          shape('text', { x: x(index, points.length), y: height - 6, 'text-anchor': index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle', class: 'traffic-axis' }, hourly ? point.label : point.date.slice(5) || point.date);
      });
      const tooltip = make('p', '', 'traffic-tooltip'); tooltip.setAttribute('role', 'status');
      const targets = make('div', undefined, 'traffic-targets');
      const descriptions = [];
      let selectedPoint = null;
      targets.style.gridTemplateColumns = `repeat(${points.length}, minmax(0, 1fr))`;
      targets.style.left = `${left}px`; targets.style.right = `${width - right}px`;
      targets.style.top = `${ceiling}px`; targets.style.bottom = `${height - floor}px`;
      points.forEach((point, index) => {
        const target = make('button', undefined, 'traffic-target'); target.type = 'button';
        const translatedLabel = globalThis.AlinaAdminI18n?.translate(labels[chartMode]) || labels[chartMode];
        const description = `${pointDate(point)} · ${translatedLabel} : ${pointValue(point)}`;
        target.setAttribute('aria-label', description); target.title = description; target.tabIndex = index === 0 ? 0 : -1;
        const describe = () => {
          if (selectedPoint !== target) {
            selectedPoint?.removeAttribute('data-active');
            target.setAttribute('data-active', 'true'); selectedPoint = target;
          }
          tooltip.textContent = description;
        };
        descriptions.push(describe);
        for (const event of ['pointerenter', 'focus', 'click']) target.addEventListener(event, describe);
        target.addEventListener('keydown', event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1 : Math.max(0, Math.min(points.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)));
          target.tabIndex = -1; targets.children[next].tabIndex = 0; targets.children[next].focus();
        });
        targets.append(target);
      });
      let dragPointer = null;
      function describeAt(event) {
        const bounds = targets.getBoundingClientRect();
        if (!bounds.width) return;
        const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
        descriptions[Math.round(fraction * (points.length - 1))]?.();
      }
      targets.addEventListener('pointerdown', event => {
        if (event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
        dragPointer = event.pointerId;
        targets.setPointerCapture?.(event.pointerId);
        describeAt(event);
      });
      targets.addEventListener('pointermove', event => { if (dragPointer !== null && event.pointerId === dragPointer) describeAt(event); });
      function endDrag(event) {
        if (event.pointerId !== dragPointer) return;
        dragPointer = null;
        if (targets.hasPointerCapture?.(event.pointerId)) targets.releasePointerCapture(event.pointerId);
      }
      for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) targets.addEventListener(event, endDrag);
      chart.append(svg, targets, tooltip);
    }
    if (typeof ResizeObserver !== 'undefined') {
      let chartWidth = 0, chartHeight = 0;
      const chart = $('analytics-chart');
      const chartObserver = new ResizeObserver(() => {
        const width = chart.clientWidth, height = chart.clientHeight;
        if (!width || !height || (width === chartWidth && height === chartHeight)) return;
        chartWidth = width; chartHeight = height;
        if (active && chartData) renderChart();
      });
      chartObserver.observe(chart);
    }
    async function stats() {
      if (statisticsModel === 'annual') return annualStats();
      const version = epoch, load = ++statsLoad;
      chartData = null; for (const mode of modes) { $(`change-${mode}`).textContent = ''; $(`stat-${mode}`).textContent = '—'; } renderChart();
      try {
        const result = await request(`statistics?period=${period}&environment=${statsEnvironment}${period === 'custom' ? `&from=${statsFrom}&to=${statsTo}` : ''}`);
        if (!active || version !== epoch || load !== statsLoad) return;
        $('stat-requests').textContent = String(result.requests);
        for (const name of ['visits', 'instagram', 'whatsapp']) $(`stat-${name}`).textContent = String(result[name] ?? 0);
        $('stat-unique').textContent = String(result.uniqueVisitors ?? 0);
        $('stat-pageviews').textContent = String(result.pageViews ?? 0);
        $('stat-submissions').textContent = String(result.totals?.form_submit ?? 0);
        for (const mode of modes) {
          const before = result.previous?.[values[mode]], current = result[values[mode]] ?? 0;
          const change = before > 0 ? Math.round((current - before) / before * 100) : null;
          const indicator = $(`change-${mode}`);
          indicator.textContent = change === null ? '—' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%`;
          indicator.dataset.trend = change > 0 ? 'positive' : change < 0 ? 'negative' : 'neutral';
          indicator.title = 'Par rapport à la période précédente';
        }
        $('analytics-incomplete').hidden = period === 'custom' && statsTo < new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
        chartData = result; renderChart();
        analyticsList('analytics-sources', result.sources, { direct: 'Accès direct / non identifié', instagram: 'Instagram', facebook: 'Facebook', google: 'Google', bing: 'Bing', other: 'Autres sites' });
        analyticsList('analytics-pages', result.pages, { home: 'Accueil', portfolio: 'Portfolio', permanent: 'Maquillage permanent', formation: 'Formation', legal: 'Mentions légales' });
        $('analytics-form').textContent = `${result.totals?.form_open || 0} ouvertures · ${result.totals?.form_submit || 0} envois confirmés sur le site`;
        $('analytics-photos').replaceChildren(...(result.photos?.length ? result.photos.map(photo => {
          const figure = make('figure'), image = make('img'); image.src = photo.src; image.alt = 'Réalisation'; image.loading = 'lazy'; figure.append(image, make('figcaption', `${photo.total} consultation(s)`)); return figure;
        }) : [make('p', 'Aucune consultation pour cette période.', 'muted')]));
      } catch (error) { if (active && version === epoch && load === statsLoad) fail(error); }
    }
    function tab(name) {
      if (!active) return; selectedTab = name; clearTimeout(diskTimer); clearTimeout(loadTimer);
      if (name === 'settings') { refreshDisk(); refreshLoad(); }
      document.querySelectorAll('[data-tab]').forEach(button => { if (button.dataset.tab === name) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
      document.querySelectorAll('[data-panel]').forEach(panel => { panel.hidden = panel.id !== name; });
      if (name === 'statistics') stats();
      if (name === 'messages') { currentMessage = null; filter = 'received'; page = 1; selectMessageFilter(); $('message-date-filter').hidden = false; $('message-detail').hidden = true; $('message-list').hidden = false; $('message-pages').hidden = false; loadMessages(); }
      if (name === 'gallery') { loadGallery(); studioEditor?.load(); }
    }
    document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => tab(button.dataset.tab)));
    document.querySelectorAll('[data-period]').forEach(button => button.addEventListener('click', () => {
      period = { '1 jour': '1', '7 jours': '7', '30 jours': '30', Tout: 'all' }[button.dataset.period];
      document.querySelectorAll('[data-period]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      statsFrom = ''; statsTo = ''; $('stats-from').value = ''; $('stats-to').value = ''; $('stats-date-error').textContent = '';
      $('chart-period').textContent = button.dataset.period; if (active) stats();
    }));
    const themeKey = 'alina-admin-preferred-theme';
    function theme(value) {
      const dark = value === 'site'; document.documentElement.dataset.theme = dark ? 'site' : 'light';
      for (const prefix of ['', 'login-']) {
        $(`${prefix}theme-icon`).setAttribute('href', dark ? '#moon' : '#sun'); $(`${prefix}theme-toggle`).setAttribute('aria-pressed', String(dark));
        $(`${prefix}theme-toggle`).setAttribute('aria-label', dark ? 'Utiliser le fond clair' : 'Utiliser le fond du site');
      }
      try { localStorage.setItem(themeKey, value); } catch { /* Optional display preference. */ }
    }
    let saved = 'light'; try { saved = localStorage.getItem(themeKey) || 'light'; } catch { /* Default light theme. */ }
    theme(saved);
    for (const id of ['theme-toggle', 'login-theme-toggle']) $(id).addEventListener('click', () => theme(document.documentElement.dataset.theme === 'site' ? 'light' : 'site'));
    async function loadMessages() {
      const version = epoch, load = ++messageLoad;
      $('messages-status').textContent = 'Chargement…'; $('messages-prev').disabled = true; $('messages-next').disabled = true;
      try {
        const result = await request(`requests?page=${page}&view=${filter}${dateFrom ? `&from=${encodeURIComponent(dateFrom)}` : ''}${dateTo ? `&to=${encodeURIComponent(dateTo)}` : ''}`);
        if (!active || version !== epoch || load !== messageLoad) return;
        page = result.page; pages = result.pages;
        $('messages-page').textContent = `${page} / ${pages}`;
        messageLabels.clear();
        $('message-list').replaceChildren(...result.items.map(item => {
          const row = make('button', undefined, 'message-row'); row.type = 'button';
          const left = make('span', undefined, 'message-summary'), right = make('span', undefined, 'message-right');
          left.append(make('span', topics[item.topic] || item.topic, 'message-name'), literal('span', item.name, 'message-topic'), literal('span', item.preview, 'message-snippet'));
          const sent = item.notification_status === 'sent', when = sent && item.notified_at ? item.notified_at : item.created_at;
          const labels = make('span', undefined, 'message-labels');
          messageLabels.set(item.id, labels);
          if (item.archived_at) labels.append(make('span', 'Archives', 'status-pill'));
          if (!item.read_at) labels.append(make('span', 'New', 'status-pill new-pill'));
          right.append(labels, dated(when, 'message-date'), dated(when, 'message-time', true));
          row.append(left, right); row.addEventListener('click', () => showMessage(item.id)); return row;
        }));
        $('messages-status').textContent = result.items.length ? '' : 'Aucun message.';
        $('messages-prev').disabled = page <= 1; $('messages-next').disabled = page >= pages;
      } catch (error) { if (version === epoch && load === messageLoad) fail(error, 'messages-status'); }
    }
    function renderMessageError(item) {
      const problems = { attachment_unavailable: 'Une image jointe est indisponible.', worker_interrupted: 'L’envoi a été interrompu.', provider_timeout: 'Le service d’envoi n’a pas répondu à temps.' };
      $('message-error').textContent = item.notification_status === 'sending' ? 'Envoi en cours…' : item.notification_error_code ? (problems[item.notification_error_code] || 'Le service e-mail n’a pas confirmé l’envoi.') + (item.notification_next_attempt_at ? ` Nouvelle tentative : ${date(item.notification_next_attempt_at)} à ${time(item.notification_next_attempt_at)}.` : '') : '';
    }
    function renderMessageArchive(item) {
      $('archive-message').textContent = item.archived_at ? 'Restaurer la demande' : 'Archiver';
      $('archive-message').disabled = messageBusy;
      $('archive-retention-note').textContent = item.archived_at ? 'Demande archivée. Suppression automatique après six mois depuis sa réception, lors du nettoyage quotidien.' : '';
    }
    document.addEventListener?.('alina:adminlanguagechange', () => {
      if (currentMessage) { renderMessageError(currentMessage); renderMessageArchive(currentMessage); }
    });
    async function showMessage(id) {
      const version = epoch, load = ++messageLoad; $('messages-status').textContent = 'Chargement…'; currentMessage = null;
      try {
        const item = await request(`requests/${encodeURIComponent(id)}`); if (!active || version !== epoch || load !== messageLoad) return;
        currentMessage = item; $('detail-name').textContent = item.name; $('detail-topic').textContent = topics[item.topic] || item.topic; $('detail-text').textContent = item.message;
        $('detail-received').dataset.adminDatetime = item.created_at;
        $('detail-received').textContent = `${date(item.created_at)} · ${time(item.created_at)}`;
        const fields = [];
        for (const [label, value] of [['Contact souhaité', { whatsapp: 'WhatsApp', instagram: 'Instagram', email: 'E-mail' }[item.contact_method]], ['E-mail', item.email], ['Téléphone', item.phone], ['Instagram', item.instagram]]) if (value) fields.push(make('dt', label), literal('dd', value));
        $('message-contacts').replaceChildren(...fields);
        $('message-attachments').replaceChildren(...item.attachments.map((file, index) => {
          const link = make('a'); link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
          const image = make('img'); image.src = file.url; image.alt = `Référence ${index + 1}`; image.loading = 'lazy'; link.append(image); return link;
        }));
        renderMessageError(item);
        renderMessageArchive(item);
        $('delete-message').disabled = messageBusy || item.notification_status === 'sending'; $('messages-status').textContent = '';
        $('message-date-filter').hidden = true; $('message-list').hidden = true; $('message-pages').hidden = true; $('message-detail').hidden = false; $('detail-name').focus();
        await request(`requests/${encodeURIComponent(id)}/read`, {});
        if (active && version === epoch) { messageLabels.get(id)?.replaceChildren(...(item.archived_at ? [make('span', 'Archives', 'status-pill')] : [])); refreshUnread(); stats(); }
      } catch (error) { if (version === epoch && load === messageLoad) fail(error, 'messages-status'); }
    }
    function selectMessageFilter() {
      document.querySelectorAll('[data-filter]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.filter === filter)));
    }
    document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
      filter = button.dataset.filter; page = 1; currentMessage = null; selectMessageFilter();
      $('message-date-filter').hidden = false; $('message-detail').hidden = true; $('message-list').hidden = false; $('message-pages').hidden = false; loadMessages();
    }));
    $('messages-prev').addEventListener('click', () => { if (page > 1) { page--; loadMessages(); } });
    $('messages-next').addEventListener('click', () => { if (page < pages) { page++; loadMessages(); } });
    $('back-messages').addEventListener('click', () => { currentMessage = null; $('message-date-filter').hidden = false; $('message-detail').hidden = true; $('message-list').hidden = false; $('message-pages').hidden = false; loadMessages(); });
    function applyMessageDates() {
      const from = $('messages-from').value, to = $('messages-to').value;
      if (!from || !to) return;
      if (from > to) { toast('La date de début doit précéder la date de fin.', 'deleted'); return; }
      if (from === dateFrom && to === dateTo) return;
      dateFrom = from; dateTo = to; page = 1; loadMessages();
    }
    for (const id of ['messages-from', 'messages-to']) {
      $(id).addEventListener('input', applyMessageDates);
      $(id).addEventListener('change', applyMessageDates);
    }
    $('message-date-filter').addEventListener('submit', event => { event.preventDefault(); applyMessageDates(); });
    $('clear-message-dates').addEventListener('click', () => {
      dateFrom = ''; dateTo = ''; $('messages-from').value = ''; $('messages-to').value = ''; page = 1; loadMessages();
    });
    $('archive-message').addEventListener('click', () => {
      if (!currentMessage || messageBusy) return;
      if (currentMessage.archived_at) { setMessageArchived(false); return; }
      $('message-archive-warning').textContent = currentMessage.archive_expired
        ? 'Cette demande a plus de six mois. Elle sera supprimée avec ses images lors du prochain nettoyage automatique.'
        : 'La demande sera conservée dans les archives, puis supprimée avec ses images après six mois depuis sa réception. Une demande déjà âgée de six mois sera supprimée lors du prochain nettoyage.';
      $('message-archive-dialog').showModal(); $('cancel-message-archive').focus();
    });
    $('cancel-message-archive').addEventListener('click', () => { if (!messageBusy) $('message-archive-dialog').close(); });
    $('message-archive-dialog').addEventListener('cancel', event => { if (messageBusy) event.preventDefault(); });
    $('confirm-message-archive').addEventListener('click', () => setMessageArchived(true));
    async function setMessageArchived(archived) {
      if (!currentMessage || messageBusy) return;
      messageBusy = true; const version = epoch, id = currentMessage.id;
      $('archive-message').disabled = true; $('delete-message').disabled = true; $('confirm-message-archive').disabled = true;
      try {
        await request(`requests/${encodeURIComponent(id)}/archive`, { archived, confirmation: id });
        if (!active || version !== epoch || currentMessage?.id !== id) return;
        $('message-archive-dialog').close(); currentMessage = null;
        $('detail-text').textContent = ''; $('message-attachments').replaceChildren();
        $('message-detail').hidden = true; $('message-date-filter').hidden = false; $('message-list').hidden = false; $('message-pages').hidden = false;
        page = 1; refreshUnread(); stats(); await loadMessages();
        toast(archived ? 'Demande archivée.' : 'Demande restaurée.', 'success');
      } catch (error) { if (active && version === epoch) { $('message-archive-dialog').close(); fail(error); } }
      finally {
        messageBusy = false; $('confirm-message-archive').disabled = false;
        if (active && version === epoch && currentMessage?.id === id) { renderMessageArchive(currentMessage); $('delete-message').disabled = currentMessage.notification_status === 'sending'; }
      }
    }
    $('delete-message').addEventListener('click', () => { if (currentMessage && !messageBusy) { $('message-delete-dialog').showModal(); $('cancel-message-delete').focus(); } });
    $('cancel-message-delete').addEventListener('click', () => { if (!messageBusy) $('message-delete-dialog').close(); });
    $('message-delete-dialog').addEventListener('cancel', event => { if (messageBusy) event.preventDefault(); });
    $('confirm-message-delete').addEventListener('click', async () => {
      if (!currentMessage || messageBusy) return; messageBusy = true; const version = epoch, id = currentMessage.id;
      $('confirm-message-delete').disabled = true;
      try {
        const result = await request(`requests/${id}`, { confirmation: id }, 'DELETE'); if (!active || version !== epoch) return;
        $('message-delete-dialog').close(); currentMessage = null; $('message-detail').hidden = true; $('detail-text').textContent = ''; $('detail-received').removeAttribute('data-admin-datetime'); $('message-attachments').replaceChildren();
        $('message-date-filter').hidden = false; $('message-list').hidden = false; $('message-pages').hidden = false; page = 1; refreshUnread(); await loadMessages();
        toast(result.pendingFiles ? 'Message supprimé. Les images seront nettoyées automatiquement.' : 'Message supprimé.', 'deleted');
      } catch (error) { if (version === epoch) { $('message-delete-dialog').close(); fail(error); } }
      finally { messageBusy = false; $('confirm-message-delete').disabled = false; }
    });
    const homePhotos = () => photos.filter(photo => photo.pinned).sort((a, b) => (a.homePosition ?? 999) - (b.homePosition ?? 999));
    function renderGallery() {
      const selected = homePhotos();
      $('gallery-home-count').textContent = `${selected.length}/9`;
      $('gallery-home-list').replaceChildren(...selected.map((photo, index) => {
        const row = make('div', undefined, 'media-order-row'); row.dataset.mediaId = String(photo.id);
        const handle = make('button', '↕', 'media-drag-handle'); handle.type = 'button'; handle.disabled = galleryBusy;
        handle.setAttribute('aria-label', `Maintenir et déplacer la photo nº ${index + 1}`);
        handle.addEventListener('keydown', event => { if (!galleryBusy && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); moveHome(index, index + (event.key === 'ArrowUp' ? -1 : 1)); } });
        const preview = make('div', undefined, 'media-order-preview');
        const image = make('img'); image.src = `/${photo.src}`; image.alt = ''; image.loading = 'lazy';
        const number = make('span', String(index + 1), 'media-order-number'); number.setAttribute('data-no-i18n', ''); preview.append(image, number);
        const title = make('strong', index === 0 ? 'Grande photo' : `Photo nº ${index + 1}`, 'media-order-title');
        const actions = make('div', undefined, 'media-controls');
        const replace = make('button', 'Remplacer', 'text-button'); replace.type = 'button'; replace.disabled = galleryBusy;
        replace.addEventListener('click', () => openHomeReplacement(photo.id));
        const remove = make('button', 'Retirer', 'text-button'); remove.type = 'button'; remove.disabled = galleryBusy;
        remove.addEventListener('click', () => removeHome(photo.id));
        actions.append(replace, remove); row.append(handle, preview, title, actions); return row;
      }));
      $('gallery-grid').replaceChildren(...photos.map(photo => {
        const card = make('button', undefined, 'photo-card'); card.type = 'button';
        const image = make('img'); image.src = `/${photo.src}`; image.alt = photo.alt; image.loading = 'lazy';
        card.setAttribute('aria-label', photo.pinned ? 'Photographie visible sur l’accueil' : 'Photographie uniquement dans la galerie');
        const label = make('small', photo.pinned ? `Nº ${photo.homePosition} sur l’accueil` : 'Galerie uniquement', `photo-badge${photo.pinned ? ' on-home' : ''}`);
        const dots = make('span', '···'); dots.setAttribute('aria-hidden', 'true'); card.append(image, label, dots);
        card.addEventListener('click', () => { photoId = photo.id; placement(); $('photo-dialog').showModal(); }); return card;
      }));
    }
    function renderHomeReplacementOptions() {
      $('home-replace-grid').replaceChildren(...photos.filter(photo => !photo.pinned).map(photo => {
        const button = make('button', undefined, 'home-replace-choice'); button.type = 'button'; button.disabled = galleryBusy;
        button.setAttribute('aria-label', `Choisir cette photo pour l’accueil`);
        const image = make('img'); image.src = `/${photo.src}`; image.alt = photo.alt; image.loading = 'lazy';
        button.append(image); button.addEventListener('click', () => replaceHome(photo, homeReplaceId)); return button;
      }));
    }
    function openHomeReplacement(id) {
      if (galleryBusy) return;
      homeReplaceId = id; $('home-replace-status').textContent = '';
      renderHomeReplacementOptions(); $('home-replace-dialog').showModal();
    }
    async function saveHome(ids, message = 'Ordre enregistré.') {
      const version = epoch;
      const result = await request('gallery/home', { ids }, 'PUT');
      if (!active || version !== epoch) return null;
      photos = result.items; $('gallery-home-status').textContent = message;
      renderGallery(); return result;
    }
    async function replaceHome(photo, sourceId) {
      if (galleryBusy || !sourceId) return;
      const version = epoch; lockGallery(true); $('home-replace-status').textContent = 'Enregistrement…';
      try {
        const selected = homePhotos(); const index = selected.findIndex(item => item.id === sourceId);
        if (index < 0) throw new Error('Cette photographie n’est plus sur l’accueil.');
        selected[index] = photo; const saved = await saveHome(selected.map(item => item.id), 'Photo remplacée sur l’accueil.');
        if (!saved) return;
        if (!active || version !== epoch) return;
        $('home-replace-dialog').close(); homeReplaceId = null; toast('Photo remplacée sur l’accueil.');
      } catch (error) { if (version === epoch) fail(error, 'home-replace-status'); }
      finally { lockGallery(false); }
    }
    async function removeHome(id) {
      if (galleryBusy) return;
      const version = epoch; lockGallery(true); $('gallery-home-status').textContent = 'Enregistrement…';
      try { await saveHome(homePhotos().filter(photo => photo.id !== id).map(photo => photo.id), 'Photo retirée de l’accueil et conservée dans la galerie.');
        if (active && version === epoch) toast('Photo conservée dans la galerie.');
      } catch (error) { if (version === epoch) fail(error, 'gallery-home-status'); }
      finally { lockGallery(false); }
    }
    async function moveHome(from, to) {
      if (galleryBusy || to < 0 || to >= homePhotos().length) return;
      const selected = homePhotos();
      const [moved] = selected.splice(from, 1); selected.splice(to, 0, moved);
      return saveHomeOrder(selected.map(photo => photo.id));
    }
    async function saveHomeOrder(ids) {
      if (galleryBusy) return;
      const version = epoch; lockGallery(true); $('gallery-home-status').textContent = 'Enregistrement…';
      try {
        await saveHome(ids);
        if (!active || version !== epoch) return;
      } catch (error) { if (version === epoch) fail(error, 'gallery-home-status'); }
      finally { lockGallery(false); }
    }
    globalThis.AlinaAdminMediaOrder?.attach($('gallery-home-list'), {
      busy: () => galleryBusy,
      onDrop: ids => saveHomeOrder(ids.map(Number)),
      onCancel: renderGallery,
      relabel: rows => rows.forEach((row, index) => {
        row.querySelector('.media-order-number').textContent = String(index + 1);
        row.querySelector('.media-order-title').textContent = index === 0 ? 'Grande photo' : `Photo nº ${index + 1}`;
        row.querySelector('.media-drag-handle').setAttribute('aria-label', `Maintenir et déplacer la photo nº ${index + 1}`);
      }),
    });
    function placement() {
      const photo = currentPhoto(); if (!photo) return;
      $('selected-photo').src = `/${photo.src}`; $('selected-photo').hidden = false;
      $('photo-location').textContent = photo.pinned ? `Nº ${photo.homePosition} sur la page d’accueil` : photos.filter(item => item.pinned).length >= 9 ? 'Neuf photos sont déjà sur l’accueil. Retirez-en une avant d’ajouter celle-ci.' : 'Visible uniquement dans la galerie';
      $('photo-location').className = `location-label${photo.pinned ? ' on-home' : ''}`;
      $('toggle-home-photo').textContent = photo.pinned ? 'Retirer de l’accueil' : 'Afficher sur l’accueil';
      $('toggle-home-photo').disabled = galleryBusy || (!photo.pinned && photos.filter(item => item.pinned).length >= 9);
      $('photo-actions').hidden = false; $('photo-placement').hidden = false; $('photo-delete-confirm').hidden = true;
    }
    function lockGallery(value) { galleryBusy = value; for (const id of ['add-photo', 'toggle-home-photo', 'delete-photo', 'confirm-photo-delete', 'cancel-photo-delete', 'home-replace-upload', 'home-replace-cancel']) $(id).disabled = value; if (!value && currentPhoto() && $('photo-dialog').open) placement(); renderGallery(); if ($('home-replace-dialog').open) renderHomeReplacementOptions(); }
    async function loadGallery() {
      const version = epoch, load = ++galleryLoad; $('gallery-status').textContent = 'Chargement…';
      try {
        const result = await request('gallery'); if (!active || version !== epoch || load !== galleryLoad) return;
        photos = result.items; renderGallery(); $('gallery-status').textContent = photos.length ? '' : 'Ajoutez votre première photo.';
      } catch (error) { if (version === epoch) fail(error, 'gallery-status'); }
    }
    $('close-photo').addEventListener('click', () => { if (!galleryBusy) $('photo-dialog').close(); });
    $('photo-dialog').addEventListener('cancel', event => { if (galleryBusy) event.preventDefault(); });
    $('home-replace-cancel').addEventListener('click', () => { if (!galleryBusy) $('home-replace-dialog').close(); });
    $('home-replace-dialog').addEventListener('cancel', event => { if (galleryBusy) event.preventDefault(); });
    $('home-replace-dialog').addEventListener('close', () => { homeReplaceId = null; $('home-replace-status').textContent = ''; });
    $('home-replace-upload').addEventListener('click', () => { if (!galleryBusy) $('photo-upload').click(); });
    $('toggle-home-photo').addEventListener('click', async () => {
      const photo = currentPhoto(); if (!photo || galleryBusy) return; const version = epoch; lockGallery(true);
      try { const result = await request(`gallery/${photo.id}`, { pinned: !photo.pinned }, 'PATCH'); if (!active || version !== epoch) return;
        await loadGallery(); placement(); toast(result.item.pinned ? 'Photo ajoutée à l’accueil.' : 'Photo conservée uniquement dans la galerie.');
      } catch (error) { if (version === epoch) fail(error); } finally { lockGallery(false); }
    });
    $('delete-photo').addEventListener('click', () => { const photo = currentPhoto(); if (!photo || galleryBusy) return;
      $('photo-actions').hidden = true; $('photo-placement').hidden = true; $('photo-delete-confirm').hidden = false;
      $('photo-delete-description').textContent = photo.pinned ? 'Supprimer cette photo de la galerie et de l’accueil ?' : 'Supprimer cette photo de la galerie ?'; $('cancel-photo-delete').focus();
    });
    $('cancel-photo-delete').addEventListener('click', () => { if (!galleryBusy) placement(); });
    $('confirm-photo-delete').addEventListener('click', async () => {
      const photo = currentPhoto(); if (!photo || galleryBusy) return; const version = epoch; lockGallery(true);
      try { await request(`gallery/${photo.id}`, { confirmation: String(photo.id) }, 'DELETE'); if (!active || version !== epoch) return;
        photos = photos.filter(item => item.id !== photo.id); renderGallery(); $('photo-dialog').close(); $('selected-photo').removeAttribute('src'); photoId = null; await loadGallery();
        toast('Photo supprimée de la galerie.', 'deleted'); $('add-photo').focus();
      } catch (error) { if (version === epoch) fail(error); } finally { lockGallery(false); }
    });
    async function sendPhoto() {
      if (!upload || galleryBusy) return; const version = epoch; lockGallery(true); $('gallery-status').textContent = 'Ajout en cours…';
      const data = new FormData(); data.set('photo', upload.file); data.set('uploadId', upload.id);
      try { const result = await request('gallery', data); if (!active || version !== epoch) return;
        photos = [result.item, ...photos.filter(item => item.id !== result.item.id)]; renderGallery();
        if (upload.replaceHomeId) {
          const selected = homePhotos(); const index = selected.findIndex(photo => photo.id === upload.replaceHomeId);
          if (index < 0) throw new Error('Cette photographie n’est plus sur l’accueil.');
          selected[index] = result.item;
          if (!await saveHome(selected.map(photo => photo.id), 'Photo remplacée sur l’accueil.')) return;
          $('home-replace-dialog').close(); toast('Photo remplacée sur l’accueil.', 'success');
        } else toast('Photo ajoutée à la galerie.', 'success');
        upload = null; $('gallery-status').textContent = '';
      } catch (error) { if (version === epoch) { const status = upload?.replaceHomeId ? 'home-replace-status' : 'gallery-status'; fail(error, status); if (upload) { const retry = make('button', 'Réessayer', 'text-button'); retry.type = 'button'; retry.addEventListener('click', sendPhoto); $(status).append(' ', retry); } } }
      finally { lockGallery(false); }
    }
    $('add-photo').addEventListener('click', () => { if (!galleryBusy) { homeReplaceId = null; $('photo-upload').click(); } });
    $('photo-upload').addEventListener('change', () => {
      const file = $('photo-upload').files?.[0]; $('photo-upload').value = ''; if (!file || galleryBusy) return;
      if (!(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.type) || ((!file.type || file.type === 'application/octet-stream') && /\.hei[cf]$/i.test(file.name))) || file.size > 20 * 1024 ** 2) { toast('Utilisez une photo JPG, PNG, WebP ou HEIC de 20 Mo maximum.', 'deleted'); return; }
      upload = { file, id: crypto.randomUUID(), replaceHomeId: $('home-replace-dialog').open ? homeReplaceId : null }; sendPhoto();
    });
    let pendingRequest = typeof location !== 'undefined' ? /^#request=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(location.hash || '')?.[1] : null;
    return { setAuthenticated(value) { if (!value) clear(); else {
      active = true; heroEditor?.setAuthenticated(true); studioEditor?.setAuthenticated(true); maintenance?.setAuthenticated(true); refreshUnread();
      if (pendingRequest) { const id = pendingRequest; pendingRequest = null; tab('messages'); showMessage(id); }
      else tab(selectedTab);
    } } };
  } };
})();
