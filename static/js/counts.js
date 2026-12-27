/* Sysmon Dashboard - Events: totals by log and event type ("shown / total"). */
'use strict';

const totals = { data: null, key: '', request: 0 };

function renderCount() {
  const shown = scrollMode() ? Scroller.total() : state.events.length;
  const data = totals.data;
  const total = data && data.sources.length ? ` · Total ${formatNumber(data.total)}${data.done ? '' : '+'}` : '';
  $('#resultCount').textContent = `Shown ${formatNumber(shown)}${total}`;
}

/* How many events match the search, type and time. Counted in steps, apart from the page itself. */
const matches = { count: 0, active: false, busy: false, failed: false, request: 0 };

function renderStatus() {
  const busy = state.searching || matches.busy;
  const box = $('#searchState');
  const failed = state.failed || matches.failed;
  box.className = `search-state ${busy ? 'is-busy' : (failed || state.stopped ? '' : 'is-done')}`;
  box.textContent = busy ? 'Searching…' : (failed ? '' : (state.stopped ? 'Stopped' : 'Done'));
  $('#stopSearch').hidden = !busy;
  const out = $('#matchCount');
  out.hidden = !matches.active || matches.failed || state.failed;
  out.textContent = `Matching ${formatNumber(matches.count)}${matches.busy || state.stopped ? '+' : ''}`;
}

async function loadMatches() {
  const mine = ++matches.request;
  state.stopped = false;
  const f = readFilters();
  Object.assign(matches, { count: 0, failed: false, active: Boolean(f.q) || hasNarrowFilters(f) });
  matches.busy = matches.active;
  renderStatus();
  if (!matches.active) return;
  if (!f.q) {       // only a type or a time: the index knows how many, without reading
    try {
      for (;;) {
        const data = await findPlace(pinned(f), 0);
        if (mine !== matches.request) return;
        matches.count = data.total;
        if (data.done) break;
        renderStatus();
        await new Promise((resolve) => { setTimeout(resolve, 300); });
      }
    } catch (error) {
      if (mine !== matches.request) return;
      matches.failed = true;
    }
    matches.busy = false;
    renderStatus();
    return;
  }
  const params = sourceParams(typeParams(timeParams(new URLSearchParams(), f), f), f);
  if (f.q) params.set('q', f.q);
  try {
    for (;;) {
      const data = await api(`/api/events/matches?${params}`);
      if (mine !== matches.request) return;
      matches.count += data.matched;
      if (data.done) break;
      params.set('cursor', JSON.stringify(data.next_cursor));
      renderStatus();
    }
  } catch (error) {
    if (mine !== matches.request) return;
    matches.failed = true;             // the page already shows what is wrong
  }
  matches.busy = false;
  renderStatus();
}

/* The two parts shown to people: Sysmon, and all Windows logs together. */
function countParts() {
  const sources = totals.data ? totals.data.sources : [];
  return [['Sysmon', sources.filter((s) => s.key === 'sysmon')], ['Windows', sources.filter((s) => s.key !== 'sysmon')]]
    .filter(([, list]) => list.length)
    .map(([name, list]) => ({ name, list, total: list.reduce((sum, s) => sum + s.total, 0) }));
}

function showSource(view, type, log, search) {
  if (search !== undefined) $('#searchInput').value = search;
  setView(view);
  typePicker.set(type ? [type] : []);
  if (logPicker) logPicker.set(log ? [log] : []);
  showSourceInputs();
  startOver();
}

function countRow(label, count, onClick) {
  return h('li', null, h(onClick ? 'button' : 'span', onClick ? { class: 'count-row', type: 'button', onClick } : { class: 'count-row' },
    h('span', null, label), h('strong', null, formatNumber(count))));
}

function renderCounts() {
  renderCount();
  const parts = countParts();
  $('#countPop').replaceChildren(...parts.map((p) => h('span', { class: 'count-line' }, h('span', null, p.name), h('strong', null, formatNumber(p.total)))));
  $('#countPanel').replaceChildren(...parts.map((p) => h('section', { class: 'count-column', 'aria-label': `${p.name} totals` },
    h('h3', null, h('span', null, p.name), h('strong', null, formatNumber(p.total))),
    p.list.map((source) => {
      const sysmon = source.key === 'sysmon';
      const rows = source.types.map((t) => countRow(`${t.id} · ${sysmon ? (EVENT_NAMES[t.id] || 'Event') : (t.name || 'Event')}`, t.count,
        sysmon ? (EVENT_NAMES[t.id] ? () => showSource('sysmon', `event_id:${t.id}`, '') : null)
          : () => showSource('windows', '', source.key, `id == ${t.id}`)));
      return h('div', null,
        sysmon ? null : h('ul', { class: 'count-list count-log' }, countRow(source.label, source.total, () => showSource('windows', '', source.key))),
        rows.length ? h('ul', { class: 'count-list' }, rows) : h('p', { class: 'muted' }, 'No events'));
    }))));

  const types = new Map(), logs = new Map();
  (totals.data ? totals.data.sources : []).forEach((source) => {
    if (source.key !== 'sysmon') { logs.set(source.key, source.total); return; }
    Object.keys(EVENT_NAMES).forEach((id) => types.set(`event_id:${id}`, 0));
    source.types.forEach((t) => types.set(`event_id:${t.id}`, t.count));
    Object.entries(source.groups).forEach(([name, count]) => types.set(`category:${name}`, count));
  });
  if (types.size) typePicker.setCounts(types);
  if (logPicker && logs.size) logPicker.setCounts(logs);
}

/* Totals follow the chosen logs only, not the search, time or event type. A large log is counted in steps. */
async function loadCounts() {
  const mine = ++totals.request;
  const f = readFilters();
  const params = new URLSearchParams();
  if (windowsOn()) params.set('view', currentView());
  if (f.log) params.set('log', f.log);
  const key = params.toString();
  if (key !== totals.key) { totals.key = key; totals.data = null; renderCount(); }
  try {
    for (;;) {
      const data = await api(`/api/events/counts?${params}`);
      if (mine !== totals.request) return;
      totals.data = data;
      renderCounts();
      if (data.done) return;
    }
  } catch (error) {
    if (mine !== totals.request) return;
    totals.data = null;                    // the page already shows why the log cannot be read
    renderCounts();
  }
}

function setupCounts() {
  const button = $('#countButton'), panel = $('#countPanel');
  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    button.parentNode.classList.toggle('is-open', !panel.hidden);
  });
  button.addEventListener('keydown', (e) => { if (e.key === 'Escape') button.parentNode.classList.add('is-dismissed'); });
  const close = () => { if (!panel.hidden) button.click(); };
  // pointerdown, because a click inside the box can redraw it before "click" arrives
  const swallow = (e) => { e.stopPropagation(); e.preventDefault(); };
  document.addEventListener('pointerdown', (e) => {
    removeEventListener('click', swallow, true);
    if (panel.hidden || panel.contains(e.target) || button.contains(e.target)) return;
    close();
    e.stopPropagation(); e.preventDefault();
    addEventListener('click', swallow, { capture: true, once: true });
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  button.parentNode.addEventListener('mouseleave', () => button.parentNode.classList.remove('is-dismissed'));
  button.addEventListener('blur', () => button.parentNode.classList.remove('is-dismissed'));
}
