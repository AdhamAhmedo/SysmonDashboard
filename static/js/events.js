'use strict';

const state = {
  events: [], cursors: [null], page: 0, nextCursor: null, more: false, capped: false, scanned: 0,
  logRecords: null, requestId: 0, stop: false, offsets: [0], failed: false, stopped: false, applied: null,
};

const TYPE_OPTIONS = [
  ...Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value: `category:${value}`, label: `Group: ${label}` })),
  ...Object.entries(EVENT_NAMES).map(([id, name]) => ({ value: `event_id:${id}`, label: `${id} · ${name}` })),
];

const COLUMNS = [
  { key: 'time', label: 'Time', on: true }, { key: 'log', label: 'Source', on: true }, { key: 'type', label: 'Type', on: true }, { key: 'process', label: 'Program', on: true },
  { key: 'user', label: 'User', on: false }, { key: 'src', label: 'Source address:port', on: true }, { key: 'dst', label: 'Destination address:port', on: true },
  { key: 'proto', label: 'Protocol', on: false }, { key: 'details', label: 'What happened', on: true },
];
const FILTER_KEYS = ['view', 'log', 'q', 'type', 'mode', 'at', 'tol', 'from', 'to', 'size'];

let typePicker = null;
let logPicker = null;     // only when Windows logs are on
const split = (text) => (text ? text.split(',') : []);

/* ---------- columns ---------- */
function stored(key, fallback) {
  try { return JSON.parse(safeStorage((s) => s.getItem(key)) || 'null') || fallback; } catch (error) { return fallback; }
}
function store(key, value) { safeStorage((s) => s.setItem(key, JSON.stringify(value))); }

/* ---------- added columns and widths ---------- */
const MAX_FIELDS = 10;
const ROW_NUMBER_WIDTH = 36;
const WEIGHTS = { time: 19, log: 8, type: 14, process: 10, user: 10, src: 12, dst: 12, proto: 7, details: 22 };

function addFieldColumn(name) {
  const names = stored('eventFieldColumns', []);
  if (!names.includes(name) && names.length >= MAX_FIELDS) { toast(`No more than ${MAX_FIELDS} added columns.`, 'error'); return; }
  if (!names.includes(name)) store('eventFieldColumns', [...names, name]);
  store('eventColumns', { ...savedColumns(), [`f:${name}`]: true });
  toast(`Column added: ${name}`, 'success');
  renderColumnsMenu();
  loadPage();
  markFields();
}
function deleteFieldColumn(name) {
  store('eventFieldColumns', stored('eventFieldColumns', []).filter((n) => n !== name));
  const widths = stored('eventColumnWidths', {});
  delete widths[`f:${name}`];
  store('eventColumnWidths', widths);
  renderColumnsMenu(); renderTable();
}

/* Widths: automatic, fitted to the screen, or set by hand. */
function widthMode() { return stored('eventWidthMode', 'auto'); }
function setWidth(key, pixels) {
  const widths = stored('eventColumnWidths', {});
  if (widthMode() !== 'custom') {      // start from what is on the screen
    $$('#eventHead th[data-key]').forEach((th) => { widths[th.dataset.key] = Math.round(th.getBoundingClientRect().width); });
    store('eventWidthMode', 'custom');
  }
  widths[key] = Math.max(48, Math.min(1200, Math.round(pixels)));
  store('eventColumnWidths', widths);
  applyWidths(); renderColumnsMenu();
}
function applyWidths() {
  const table = $('.event-table'), mode = widthMode(), columns = visibleColumns();
  const widths = stored('eventColumnWidths', {});
  const sum = columns.reduce((total, c) => total + (WEIGHTS[c.key] || 14), 0);
  table.classList.toggle('is-fixed', mode !== 'auto');
  table.classList.toggle('is-fit', mode === 'fit');
  table.style.width = '';
  $('colgroup', table)?.remove();
  if (mode === 'auto') return;
  const cols = columns.map((c) => {
    const col = h('col');
    col.style.width = mode === 'fit' ? `${((WEIGHTS[c.key] || 14) / sum) * 100}%` : `${widths[c.key] || 160}px`;
    return col;
  });
  const first = h('col'); first.style.width = `${ROW_NUMBER_WIDTH}px`;
  table.prepend(h('colgroup', null, first, cols));
  if (mode === 'custom') table.style.width = `${columns.reduce((total, c) => total + (widths[c.key] || 160), ROW_NUMBER_WIDTH)}px`;
}
/* Put one column where another is now. */
function moveColumn(key, target) {
  const order = availableColumns().map((c) => c.key);
  const from = order.indexOf(key), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return;
  order.splice(to, 0, ...order.splice(from, 1));
  store('eventColumnOrder', order);
  renderColumnsMenu(); renderTable();
}
function closeColumnMenu() { $('#headMenu')?.remove(); }
function openColumnMenu(column, anchor) {
  closeColumnMenu();
  const shown = visibleColumns().map((c) => c.key), at = shown.indexOf(column.key);
  const item = (text, disabled, run) => h('button', { type: 'button', class: 'menu-item', disabled, onClick: () => {
    closeColumnMenu(); run(); $(`#eventHead th[data-key="${column.key}"] .col-title`)?.focus(); } }, text);
  const menu = h('div', { class: 'menu-popover head-menu', id: 'headMenu' },
    item('Move left', at === 0, () => moveColumn(column.key, shown[at - 1])),
    item('Move right', at === shown.length - 1, () => moveColumn(column.key, shown[at + 1])),
    item('Hide column', shown.length === 1, () => { saveColumns({ ...savedColumns(), [column.key]: false }); renderColumnsMenu(); renderTable(); }));
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.top = `${box.bottom + 4}px`;
  menu.style.left = `${Math.min(box.left, innerWidth - menu.offsetWidth - 8)}px`;
  menu.querySelector('button:not(:disabled)')?.focus();
}
document.addEventListener('click', (e) => { if (!e.target.closest('#headMenu')) closeColumnMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeColumnMenu(); });

function headCell(column) {
  const grip = h('span', { class: 'col-grip', tabindex: '0', role: 'button',
    'aria-label': `Width of ${column.label}. Left and right arrows change it.` });
  const title = h('button', { type: 'button', class: 'col-title', 'aria-haspopup': 'true', onClick: (e) => { e.stopPropagation(); openColumnMenu(column, title); } },
    column.field ? column.label : column.label.toUpperCase());
  const th = h('th', { scope: 'col', 'data-key': column.key, title: column.label, draggable: 'true' }, title, grip);
  th.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/column', column.key));
  th.addEventListener('dragover', (e) => e.preventDefault());
  th.addEventListener('drop', (e) => { e.preventDefault(); moveColumn(e.dataTransfer.getData('text/column'), column.key); });
  const width = () => th.getBoundingClientRect().width;
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    setWidth(column.key, width() + (e.key === 'ArrowLeft' ? -16 : 16));
  });
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const x = e.clientX, start = width();
    const move = (m) => setWidth(column.key, start + m.clientX - x);
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
  return th;
}

function savedColumns() {
  try { return JSON.parse(safeStorage((s) => s.getItem('eventColumns')) || 'null'); } catch (error) { return null; }
}
/* The Source column exists only when Windows logs are on. */
function availableColumns() {
  const added = stored('eventFieldColumns', []).map((name) => ({ key: `f:${name}`, label: name, on: true, field: name }));
  const all = [...COLUMNS.slice(0, -1), ...added, COLUMNS[COLUMNS.length - 1]];
  const order = stored('eventColumnOrder', []);
  const sorted = order.map((key) => all.find((c) => c.key === key)).filter(Boolean);
  all.forEach((c, index) => { if (!sorted.includes(c)) sorted.splice(index, 0, c); });     // new columns keep their usual place
  return sorted.filter((c) => c.key !== 'log' || windowsOn());
}
function visibleColumns() {
  const saved = savedColumns();
  const shown = availableColumns().filter((c) => (saved && c.key in saved ? saved[c.key] : c.on));
  return shown.length ? shown : availableColumns().filter((c) => c.key === 'time');
}

/* ---------- row colors: one for Sysmon, one for Windows ---------- */
function rowColors() {
  const data = $('#filterForm').dataset;
  const sourceHidden = windowsOn() && !visibleColumns().some((c) => c.key === 'log');
  // With the Source column hidden, the colored edge stays even when row coloring is off.
  return { use: windowsOn() && (Boolean(data.colorRows) || sourceHidden), tint: Boolean(data.colorRows), sourceHidden,
    sysmon: data.sysmonColor, windows: data.windowsColor };
}
function renderColorKey() {
  const key = $('#sourceKey');
  if (!key) return;
  const colors = rowColors(), view = currentView();
  key.hidden = !colors.use;
  key.replaceChildren(...[['sysmon', 'Sysmon'], ['windows', 'Windows']]
    .filter(([name]) => view === 'both' || view === name)
    .map(([name, text]) => h('span', { class: `source-key c-${colors[name]}` }, h('span', { class: 'key-square', 'aria-hidden': 'true' }), text)));
}

/* ---------- Windows logs: the switch and filter exist only when they are turned on ---------- */
function windowsOn() { return Boolean($('#filterForm').dataset.windows); }
function currentView() {
  if (!windowsOn()) return 'sysmon';
  if (!$('#filterForm').dataset.sysmon) return 'windows';
  const checked = $('input[name="sourceView"]:checked');
  return checked ? checked.value : 'both';
}
function showSourceInputs() {
  const view = currentView();
  if (windowsOn()) $('#logFilterLabel').hidden = view === 'sysmon';
  if (logPicker && view === 'sysmon') logPicker.set([]);
  if (view === 'windows') typePicker.set([]);       // event types belong to Sysmon
  $('#typeFilterBox').hidden = view === 'windows';
}
function showSourceProblems(problems) {
  if (windowsOn()) $('#sourceProblems').textContent = (problems || []).join(' ');
}
function sourceParams(params, f) {
  if (f.view) params.set('view', f.view);
  if (f.log) params.set('log', f.log);
  return params;
}
function recordUrl(item) {
  return `/api/events/${item.record_id}${item.source ? `?log=${encodeURIComponent(item.source)}` : ''}`;
}
function saveColumns(map) { safeStorage((s) => s.setItem('eventColumns', JSON.stringify(map))); }

function renderColumnsMenu() {
  const menu = clear($('#columnsMenu'));
  const shown = new Set(visibleColumns().map((c) => c.key));
  const optional = availableColumns();
  const item = (c) => {
    const check = h('label', { class: 'menu-check' }, h('input', { type: 'checkbox', checked: shown.has(c.key), disabled: shown.has(c.key) && shown.size === 1, onChange: (e) => {
      saveColumns({ ...savedColumns(), ...Object.fromEntries(optional.map((x) => [x.key, x.key === c.key ? e.target.checked : shown.has(x.key)])) });
      renderColumnsMenu(); renderTable(); if (c.field && e.target.checked) loadPage(); $(`#columnsMenu input[data-key="${c.key}"]`)?.focus(); } }), ` ${c.label}`);
    check.firstChild.dataset.key = c.key;
    return h('div', { class: 'column-item' }, check, c.field ? h('button', { type: 'button', class: 'column-delete', title: `Delete ${c.label}`,
      'aria-label': `Delete column ${c.label}`, onClick: (e) => { e.stopPropagation(); deleteFieldColumn(c.field); } }, '×') : null);
  };
  [['Shown', optional.filter((c) => shown.has(c.key))], ['Hidden', optional.filter((c) => !shown.has(c.key))]]
    .filter(([, list]) => list.length)
    .forEach(([title, list]) => menu.append(h('small', null, title), ...list.map(item)));
  const mode = widthMode();
  const choose = h('select', { class: 'select-control', 'aria-label': 'Column widths', onChange: (e) => {
    store('eventWidthMode', e.target.value); renderColumnsMenu(); renderTable(); } },
    [['auto', 'Automatic'], ['fit', 'Fit to screen'], ...(mode === 'custom' ? [['custom', 'Custom']] : [])]
      .map(([value, text]) => h('option', { value, selected: value === mode }, text)));
  menu.append(h('hr'), h('small', null, 'Widths'), choose,
    h('small', null, 'Select a column title to move or hide it. Drag a title to reorder, or an edge to resize. + in the event details adds a column.'));
}

/* ---------- filters: controls <-> URL ---------- */
function readFilters() {
  const view = currentView();
  return {
    // With a type chosen, "both" is written out: a link with only a type means Sysmon.
    view: windowsOn() && (view !== 'both' || typePicker.values().length) ? view : '', log: logPicker ? logPicker.values().join(',') : '',
    q: $('#searchInput').value.trim(), type: typePicker.values().join(','), mode: $('#timeMode').value,
    at: localInputToIso($('#atTime').value), tol: $('#atTol').value,
    from: localInputToIso($('#fromTime').value), to: localInputToIso($('#toTime').value), size: $('#pageSize').value,
  };
}

function writeFilters(f) {
  if (windowsOn()) {
    const view = f.view || (f.type ? 'sysmon' : '');       // a link with an event type is about Sysmon
    const radio = $(`input[name="sourceView"][value="${view === 'sysmon' || view === 'windows' ? view : 'both'}"]`);
    if (radio) radio.checked = true;
    logPicker.set(split(f.log));
  }
  $('#searchInput').value = f.q || '';
  typePicker.set(split(f.type));
  $('#timeMode').value = f.mode || '';
  $('#atTime').value = f.at ? toLocalInput(new Date(f.at)) : '';
  $('#atTol').value = f.tol || '0';
  $('#fromTime').value = f.from ? toLocalInput(new Date(f.from)) : '';
  $('#toTime').value = f.to ? toLocalInput(new Date(f.to)) : '';
  $('#pageSize').value = f.size || '100';
  showTimeInputs();
  showSourceInputs();
}

function showTimeInputs() {
  const mode = $('#timeMode').value;
  $('.time-pick').classList.toggle('is-any', !mode);
  $('#timeAround').hidden = mode !== 'around';
  $('#timeCustom').hidden = mode !== 'custom';
}

function syncUrl() {
  const f = readFilters();
  const params = new URLSearchParams();
  FILTER_KEYS.forEach((k) => { if (f[k] && !(k === 'size' && f[k] === '100') && !(k === 'tol' && f[k] === '0')) params.set(k, f[k]); });
  const query = params.toString();
  history.replaceState(null, '', query ? `?${query}` : location.pathname);
  safeStorage((s) => s.setItem('eventFilters', query));
}

function restoreFilters() {
  let query = location.search.slice(1);
  const hasFilter = FILTER_KEYS.some((k) => new URLSearchParams(query).has(k));
  if (!hasFilter && !new URLSearchParams(query).has('record') && !new URLSearchParams(query).has('alert')) query = safeStorage((s) => s.getItem('eventFilters')) || '';
  const params = new URLSearchParams(query);
  const f = {};
  FILTER_KEYS.forEach((k) => { f[k] = params.get(k) || ''; });
  writeFilters(f);
}

function timeParams(params, f) {
  if (f.mode === 'around' && f.at) {
    const centre = new Date(f.at).getTime();
    const tol = Number(f.tol) * 1000;
    params.set('from', new Date(centre - tol).toISOString());
    params.set('to', new Date(centre + tol + 999).toISOString());
  } else if (f.mode === 'custom') {
    if (f.from) params.set('from', f.from);
    if (f.to) params.set('to', new Date(new Date(f.to).getTime() + 999).toISOString());
  } else if (f.mode) {
    params.set('since_minutes', f.mode);
  }
  return params;
}

function typeParams(params, f) {
  return addTypeParams(params, split(f.type));
}

function hasNarrowFilters(f = readFilters()) { return Boolean(f.type || f.mode); }

/* A pasted date/time (as shown in the table, or as stored) means "show me that moment". */
function detectMoment(text) {
  let t = String(text || '').trim().replace(/^["'“”]+|["'“”]+$/g, '');
  if (!t || t.length > 40) return null;
  // the table leaves out this year: "Nov 28, 12:23:20 PM" or "28 Nov, 12:23:20"
  t = t.replace(/^([A-Za-z]{3,}\.? \d{1,2}|\d{1,2} [A-Za-z]{3,}\.?)(?:,| at)? (?=\d{1,2}:)/, `$1 ${new Date().getFullYear()} `);
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*([AP]M)?$/i.test(t)) t = `${new Date().toDateString()} ${t}`;
  else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(t) && !/[zZ+]/.test(t)) t = `${t.replace(' ', 'T')}Z`;   // Sysmon's UtcTime is UTC
  else if (!/\d{1,2}:\d{2}/.test(t)) return null;
  const date = new Date(t);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseTerms(text) {
  return [...String(text || '').matchAll(/"([^"]+)"|(\S+)/g)].map((m) => m[1] || m[2]).filter(Boolean);
}

function showProblem(error) {
  const host = $('#eventsProblem');
  if (!error) { host.replaceChildren(); return; }
  host.replaceChildren(h('div', { class: 'notice notice-warning', role: 'alert' },
    h('strong', null, friendly(error)), ' ', eventErrorHelp(error.kind),
    error.kind === 'not_found' ? [' ', h('a', { class: 'text-link', href: '/settings#setup' }, 'Open the setup guide')] : null));
}

/* ---------- table ---------- */
/* The year is left out when it is this year; the full time is on hover. */
function shortTime(value) {
  const date = parseTime(value);
  if (!date) return value || '—';
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
  return date.toLocaleString([], { ...year, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function cellFor(column, event) {
  switch (column.key) {
    case 'time': return h('td', { class: 'event-time', title: formatTime(event.time) }, shortTime(event.time));
    case 'log': return h('td', { class: 'nowrap' }, h('span', { class: `badge source-badge ${event.source ? 'is-windows' : ''} c-${event.source ? rowColors().windows : rowColors().sysmon}` }, event.source ? event.log : 'Sysmon'));
    case 'type': return h('td', { class: 'nowrap' }, h('span', { class: 'event-id' }, event.id), ' ', h('span', { class: 'type-name' }, typeName(event)));
    case 'process': return h('td', { class: 'nowrap' }, event.process || '—');
    case 'user': return h('td', { class: 'nowrap' }, event.user || '—');
    case 'src': return h('td', { class: 'nowrap mono-cell' }, event.src || '—');
    case 'dst': return h('td', { class: 'nowrap mono-cell' }, event.dst || '—');
    case 'proto': return h('td', { class: 'nowrap' }, event.proto || '—');
    default: {
      const text = column.field ? (event.extra?.[column.field] || '—') : event.details;
      return h('td', { class: column.field ? 'field-cell' : 'event-summary-cell', title: text }, text);
    }
  }
}

function renderTable() {
  const columns = visibleColumns();
  $('#eventHead').replaceChildren(h('tr', null, h('th', { scope: 'col', class: 'row-number' }, '#'), columns.map(headCell)));
  const rows = [];
  const colors = rowColors();
  renderColorKey();
  if (!state.events.length) {
    const filtered = $('#searchInput').value || hasNarrowFilters();
    rows.push(h('tr', null, h('td', { colspan: columns.length + 1, class: 'empty-cell' },
      filtered ? 'No events match these filters.' : (currentView() === 'sysmon' ? 'No events yet. If Sysmon is installed, use the computer for a moment and press Refresh.' : 'No events in the chosen logs.'))));
  }
  state.events.forEach((event, index) => {
    const row = h('tr', { tabindex: '0', class: 'clickable-row', 'aria-label': `${windowsOn() ? `${event.source ? event.log : 'Sysmon'}: ` : ''}${typeName(event)} at ${formatTime(event.time)}. Press Enter for details.` },
      h('td', { class: 'row-number' }, formatNumber(state.offsets[state.page] + index + 1)), columns.map((c) => cellFor(c, event)));
    if (colors.use) row.classList.add('src-row', `c-${event.source ? colors.windows : colors.sysmon}`);
    if (colors.use && colors.tint) row.classList.add('tinted');
    if (colors.sourceHidden) row.title = event.source ? event.log : 'Sysmon';
    row.addEventListener('click', () => openDetail(index));
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(index); } });
    rows.push(row);
  });
  if (widthMode() !== 'auto') rows.forEach((row) => [...row.cells].forEach((td) => { td.title = td.title || td.textContent; }));
  applyWidths();
  $('#eventRows').replaceChildren(...rows);   // swapped in one step: the page never collapses, so it never jumps
}

function openDetail(index) {
  EventDetail.open({
    items: state.events, index, terms: state.highlight || parseTerms($('#searchInput').value),
    load: async (item) => { const data = await api(recordUrl(item)); return { event: data.event, source: 'live', alert: null }; },
  });
}

function renderMeta(searching = false) {
  const count = state.events.length;
  state.searching = searching;
  renderCount();
  renderStatus();
  $('#pageInfo').textContent = `Page ${state.page + 1}`;
  $('#newerPage').disabled = state.page === 0 || searching;
  $('#olderPage').disabled = !state.more || searching;
  const note = $('#searchNote');
  const nodes = [];
  if (!searching && state.capped) {
    nodes.push(`Search paused after ${formatNumber(state.scanned)} events. `, h('button', { class: 'text-link link-button', type: 'button', onClick: () => loadPage({ append: true }) }, 'Continue searching older events'));
  }
  note.replaceChildren(...nodes);
}

function updateProgress(collected) {
  $('#searchProgress').hidden = false;
  const bar = $('#progressBar');
  const usable = state.logRecords && !hasNarrowFilters();
  if (usable) { bar.max = 100; bar.value = Math.min(99, Math.round((state.scanned / state.logRecords) * 100)); } else bar.removeAttribute('value');
  $('#progressText').textContent = `Searched ${formatNumber(state.scanned)}` + (usable ? ` (about ${bar.value}%)` : '') + ` · ${formatNumber(collected)} found`;
}

/* ---------- loading ---------- */
async function loadPage({ append = false } = {}) {
  state.searching = true; state.failed = false; state.stopped = false;
  renderStatus();     // the busy sign shows at once
  const mine = ++state.requestId;
  state.stop = false;
  const f = state.applied || readFilters();     // text typed but not yet searched stays out of paging
  const limit = Number(f.size);
  let cursor = append ? state.nextCursor : state.cursors[state.page];
  let collected = append ? [...state.events] : [];
  state.scanned = append ? state.scanned : 0;
  state.capped = false;
  const wrap = $('#tableWrap');
  wrap.setAttribute('aria-busy', 'true');
  $('#searchProgress').hidden = true;
  try {
    for (;;) {
      const params = sourceParams(typeParams(timeParams(new URLSearchParams(), f), f), f);
      params.set('limit', String(Math.max(1, limit - collected.length)));
      if (f.q) params.set('q', f.q);
      const added = visibleColumns().filter((c) => c.field).map((c) => c.field);
      if (added.length) params.set('fields', added.join(','));
      if (cursor) params.set(typeof cursor === 'object' ? 'cursor' : 'before', typeof cursor === 'object' ? JSON.stringify(cursor) : cursor);
      const data = await api(`/api/events?${params}`);
      if (mine !== state.requestId) return;
      collected = collected.concat(data.events);
      state.scanned += data.scanned;
      state.events = collected; state.nextCursor = data.next_cursor; state.more = data.more; state.capped = data.scan_capped;
      state.highlight = data.highlight;
      renderTable();
      showSourceProblems(data.problems);
      if (state.capped && collected.length >= limit) { state.capped = false; state.more = true; }
      if (state.capped && !state.stop) { updateProgress(collected.length); renderMeta(true); cursor = data.next_cursor; continue; }
      break;
    }
    showProblem(null);
  } catch (error) {
    if (mine !== state.requestId) return;
    if (!append) { state.events = []; state.more = false; }
    state.capped = false;
    state.failed = true;
    showProblem(error);
    if (!error.kind) toast(friendly(error), 'error');
  } finally {
    if (mine === state.requestId) { wrap.setAttribute('aria-busy', 'false'); $('#searchProgress').hidden = true; }
  }
  if (mine === state.requestId) { renderTable(); renderMeta(false); }
}

/* Stop: keep what has been found, ignore answers still on the way. */
function stopSearch() {
  state.stop = true;
  matches.request += 1; matches.busy = false;
  if (state.searching) {
    state.requestId += 1;
    if (!state.scanned) { state.events = []; state.nextCursor = null; state.more = false; state.capped = false; }
    else state.capped = state.more;
    $('#tableWrap').setAttribute('aria-busy', 'false');
    $('#searchProgress').hidden = true;
    renderTable();
  }
  state.stopped = true;
  renderMeta(false);
}

function goOlder() {
  if (!state.more) return;
  state.cursors = state.cursors.slice(0, state.page + 1);
  state.cursors.push(state.nextCursor);
  state.offsets[state.page + 1] = state.offsets[state.page] + state.events.length;
  state.page += 1;
  loadPage();
}
function goNewer() { if (state.page > 0) { state.page -= 1; loadPage(); } }

function startOver() {
  const moment = detectMoment($('#searchInput').value);
  if (moment) {   // the search box held a date and time: go to that moment instead of searching for the text
    $('#timeMode').value = 'around';
    $('#atTime').value = toLocalInput(moment);
    $('#atTol').value = '0';
    $('#searchInput').value = '';
    showTimeInputs();
    toast(`Showing events at ${formatTime(moment.toISOString())}.`, 'info');
  }
  syncUrl();
  $('#pendingSearch').hidden = true;
  state.applied = readFilters();
  state.cursors = [null]; state.page = 0;
  loadPage(); loadTimeline(); loadCounts(); loadMatches();
}

/* ---------- timeline ---------- */
function showZoom() {
  const f = readFilters();
  const active = f.mode === 'custom' || f.mode === 'around';
  $('#zoomInfo').hidden = !active;
  if (active) {
    const a = f.mode === 'around' ? new Date(new Date(f.at).getTime() - Number(f.tol) * 1000) : (f.from ? new Date(f.from) : null);
    const b = f.mode === 'around' ? new Date(new Date(f.at).getTime() + Number(f.tol) * 1000) : (f.to ? new Date(f.to) : null);
    $('#zoomText').textContent = `${a ? formatTime(a.toISOString()) : 'The start'}  to  ${b ? formatTime(b.toISOString()) : 'now'}`;
  }
}

function zoomTo(start, endExclusive) {
  $('#timeMode').value = 'custom';
  $('#fromTime').value = toLocalInput(start);
  $('#toTime').value = toLocalInput(new Date(endExclusive.getTime() - 1));
  showTimeInputs();
  startOver();
}

function chartMessage(text) {
  const note = $('#timelineNote');
  note.textContent = text; note.className = 'chart-message';
}

async function loadTimeline() {
  showZoom();
  try {
    const f = readFilters();
    const data = await api(`/api/events/summary?${sourceParams(typeParams(timeParams(new URLSearchParams(), f), f), f)}`);
    state.logRecords = data.log && data.log.records;
    const timeline = $('#eventTimeline');
    if (!data.timeline.length || !data.sample_size) {
      timeline.replaceChildren();
      chartMessage('No events in this period.'); $('#timelineStart').textContent = ''; $('#timelineEnd').textContent = '';
      return;
    }
    const max = Math.max(1, ...data.timeline.map((b) => b.count));
    const width = data.bucket_seconds;
    const bars = data.timeline.map((bucket) => {
      const startDate = new Date(bucket.time);
      const label = `${formatTime(bucket.time)}, ${formatDuration(width)}: ${bucket.count} events. Select to zoom in.`;
      const bar = h('button', { class: 'timeline-bar', type: 'button', title: label, 'aria-label': label, onClick: () => zoomTo(startDate, new Date(startDate.getTime() + width * 1000)) });
      bar.style.height = `${Math.max(bucket.count ? 4 : 1, (bucket.count / max) * 100)}%`;
      return bar;
    });
    timeline.replaceChildren(...bars);
    $('#timelineNote').className = 'sr-only';
    $('#timelineNote').textContent = `Each bar is ${formatDuration(width)}. Click a bar to zoom in. ` +
      (data.truncated ? `Shows the newest ${formatNumber(data.sample_limit)} events of this period.` : `${formatNumber(data.sample_size)} events.`);
    timeline.title = data.truncated ? `Shows the newest ${formatNumber(data.sample_limit)} events of this period.` : '';
    $('#timelineStart').textContent = formatTime(data.range_start || data.oldest);
    $('#timelineEnd').textContent = formatTime(data.range_end || data.newest);
  } catch (error) { chartMessage('The chart is unavailable right now.'); }
}

/* ---------- the chart can be hidden; the choice is remembered ---------- */
function setupChartToggle() {
  const button = $('#chartToggle');
  const show = (on) => {
    $('#timelinePanel').hidden = !on;
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Hide the chart' : 'Show the chart';
  };
  show(safeStorage((s) => s.getItem('eventChart')) !== 'off');
  button.addEventListener('click', () => {
    const on = $('#timelinePanel').hidden;
    show(on);
    safeStorage((s) => s.setItem('eventChart', on ? 'on' : 'off'));
  });
}

/* ---------- chart height: drag the line under it, or use the arrow keys ---------- */
function setupChartResize() {
  const grip = $('#chartGrip'), chart = $('#eventTimeline');
  const set = (pixels) => {
    const height = Math.max(24, Math.min(260, Math.round(pixels)));
    chart.style.height = chart.style.minHeight = `${height}px`;
    grip.setAttribute('aria-valuenow', height);
    return height;
  };
  set(stored('eventChartHeight', 44));
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    store('eventChartHeight', set(Number(grip.getAttribute('aria-valuenow')) + (e.key === 'ArrowDown' ? 12 : -12)));
  });
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const y = e.clientY, start = Number(grip.getAttribute('aria-valuenow'));
    const move = (m) => store('eventChartHeight', set(start + m.clientY - y));
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
}

/* ---------- deep links: /events?record=ID or /events?alert=ID ---------- */
async function openFromUrl(params) {
  const alertId = params.get('alert');
  const record = params.get('record');
  try {
    if (alertId) {
      const data = await api(`/api/alert/${alertId}/event`);
      if (data.event) {   // show the events around the alert, then the alert's own event
        $('#timeMode').value = 'around'; $('#atTime').value = toLocalInput(parseTime(data.event.time) || new Date()); $('#atTol').value = '300';
        showTimeInputs(); syncUrl(); state.applied = readFilters(); history.replaceState(null, '', `${location.pathname}${location.search}`);
        state.cursors = [null]; state.page = 0; loadPage(); loadTimeline(); loadMatches();
      }
      EventDetail.open({ items: [{ id: data.alert.event_id, alert_id: alertId }], index: 0, load: () => api(`/api/alert/${alertId}/event`) });
    } else if (record) {
      EventDetail.open({ items: [{ record_id: record, source: params.get('log') || '' }], index: 0,
        load: async (item) => { const d = await api(recordUrl(item)); return { event: d.event, source: 'live', alert: null }; } });
    }
  } catch (error) { toast(friendly(error), 'error'); }
}

document.addEventListener('DOMContentLoaded', () => {
  const deepLink = new URLSearchParams(location.search);     // read before syncUrl() rewrites the address bar
  typePicker = multiPicker($('#typeFilter'));
  typePicker.setOptions(TYPE_OPTIONS);
  logPicker = multiPicker($('#logFilter'));
  if (logPicker) logPicker.setOptions(JSON.parse($('#logFilter').dataset.options).map((log) => ({ value: log.name, label: log.label })));
  renderColumnsMenu();
  restoreFilters();
  renderTable();
  $$('input[name="sourceView"]').concat(logPicker ? [$('#logFilter')] : []).forEach((input) => input.addEventListener('change', () => { showSourceInputs(); startOver(); }));
  $('#filterForm').addEventListener('submit', (e) => { e.preventDefault(); startOver(); });
  ['typeFilter', 'pageSize', 'atTime', 'atTol', 'fromTime', 'toTime'].forEach((id) => $(`#${id}`).addEventListener('change', startOver));
  $('#timeMode').addEventListener('change', () => { showTimeInputs(); if (!['around', 'custom'].includes($('#timeMode').value) || $('#atTime').value || $('#fromTime').value) startOver(); });
  $('#resetFilters').addEventListener('click', () => { $('#filterForm').reset(); writeFilters({}); startOver(); });
  $('#refreshEvents').addEventListener('click', startOver);
  $('#zoomOut').addEventListener('click', () => { $('#timeMode').value = ''; showTimeInputs(); startOver(); });
  $('#olderPage').addEventListener('click', goOlder);
  $('#newerPage').addEventListener('click', goNewer);
  $('#searchInput').addEventListener('input', () => { $('#pendingSearch').hidden = true; markFields(); });
  $('#pendingRun').addEventListener('click', () => { EventDetail.close(); startOver(); });
  $('#stopSearch').addEventListener('click', stopSearch);
  const columnsButton = $('#columnsButton'), columnsMenu = $('#columnsMenu');
  columnsButton.addEventListener('click', () => { columnsMenu.hidden = !columnsMenu.hidden; columnsButton.setAttribute('aria-expanded', String(!columnsMenu.hidden)); });
  document.addEventListener('click', (e) => { if (!columnsMenu.hidden && !columnsMenu.contains(e.target) && e.target !== columnsButton) { columnsMenu.hidden = true; columnsButton.setAttribute('aria-expanded', 'false'); } });
  syncUrl();
  state.applied = readFilters();
  setupCounts();
  setupChartToggle();
  setupChartResize();
  loadPage(); loadTimeline(); loadCounts(); loadMatches();
  openFromUrl(deepLink);
});

/* "Filter" and "Exclude" on a field in the event details: adds to the search box, like Wireshark.
   The search runs at once only when that setting is on. */
function fieldPart(name, value, exclude) {
  let text = String(value);
  let operator = '==';
  const quote = text.includes('"') ? "'" : '"';
  if (text.includes(quote) || text.length > 200) { text = text.split(quote)[0].slice(0, 200); operator = 'contains'; }
  return `${exclude ? 'not ' : ''}${name} ${operator} ${quote}${text}${quote}`;
}
/* Is this exact condition in the search box? "not X" does not count as "X". */
function inSearch(part) {
  const text = $('#searchInput').value;
  const at = text.indexOf(part);
  return at >= 0 && (part.startsWith('not ') || !text.slice(0, at).endsWith('not '));
}
function hasColumn(name) { return visibleColumns().some((c) => c.field === name); }
/* Keeps the marks on the fields of the open event up to date. */
function markFields() {
  $$('#eventDrawer [data-part]').forEach((b) => b.setAttribute('aria-pressed', String(inSearch(b.dataset.part))));
  $$('#eventDrawer [data-column]').forEach((b) => b.setAttribute('aria-pressed', String(hasColumn(b.dataset.column))));
}

function applyFieldFilter(name, value, exclude) {
  const part = fieldPart(name, value, exclude);
  const now = $('#searchInput').value.trim();
  if (now === part || now.endsWith(`&& ${part}`)) { showPending(); return; }
  const isFilter = /==|!=|&&|\|\||\bcontains\b/.test(now);
  const before = !now ? '' : (isFilter ? (/\bor\b|\|\|/.test(now) ? `(${now}) && ` : `${now} && `) : `${now.split(/\s+/).join(' && ')} && `);
  $('#searchInput').value = before + part;
  if (safeStorage((s) => s.getItem('instantSearch')) === 'on') { startOver(); markFields(); return; }     // the details stay open
  showPending();
  markFields();
}

/* The waiting search, shown in the details panel so nothing has to be closed to see it. */
function showPending() {
  $('#pendingText').textContent = $('#searchInput').value;
  $('#pendingSearch').hidden = false;
}
