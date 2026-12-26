'use strict';

const state = {
  events: [], cursors: [null], page: 0, nextCursor: null, more: false, capped: false, scanned: 0,
  logRecords: null, requestId: 0, toTop: false, stop: false, offsets: [0], failed: false, stopped: false, applied: null,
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
const scrollMode = () => safeStorage((s) => s.getItem('eventPaging')) === 'scroll';
const pageFromTop = () => safeStorage((s) => s.getItem('eventPageTop')) !== 'off';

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
  return { use: windowsOn() && Boolean(data.colorRows || data.colorMarker), tint: Boolean(data.colorRows), marker: Boolean(data.colorMarker), sourceHidden,
    sysmon: data.sysmonColor, windows: data.windowsColor };
}
/* The squares in the footer: select one to hide or show that source. */
function renderColorKey() {
  const key = $('#sourceKey');
  if (!key) return;
  const colors = rowColors(), view = currentView();
  const both = Boolean($('#filterForm').dataset.sysmon);
  key.hidden = !both;
  if (!both) return;
  const focused = document.activeElement?.dataset?.source;
  key.replaceChildren(...[['sysmon', 'Sysmon'], ['windows', 'Windows']].map(([name, text]) => {
    const on = view === 'both' || view === name;
    return h('button', { type: 'button', class: `source-key c-${colors[name]}`, 'data-source': name, 'aria-pressed': String(on),
      title: on ? `Hide ${text} events` : `Show ${text} events`, onClick: () => toggleSource(name) },
    h('span', { class: 'key-square', 'aria-hidden': 'true' }), text);
  }));
  if (focused) $(`#sourceKey [data-source="${focused}"]`)?.focus();
}
function setView(view) {
  const input = $('#sourceView');
  if (input) input.value = view === 'sysmon' || view === 'windows' ? view : '';
}
function toggleSource(name) {
  const view = currentView(), other = name === 'sysmon' ? 'windows' : 'sysmon';
  if (view === name) { toast('One source stays shown.', 'info'); return; }
  setView(view === 'both' ? other : 'both');
  showSourceInputs(); renderColorKey(); startOver();
}

/* ---------- Windows logs: the switch and filter exist only when they are turned on ---------- */
function windowsOn() { return Boolean($('#filterForm').dataset.windows); }
function currentView() {
  if (!windowsOn()) return 'sysmon';
  if (!$('#filterForm').dataset.sysmon) return 'windows';
  return $('#sourceView').value || 'both';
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
    setView(view);
    logPicker.set(split(f.log));
  }
  $('#searchInput').value = f.q || '';
  typePicker.set(split(f.type));
  $('#timeMode').value = f.mode || '';
  if ($('#timeMode').value !== (f.mode || '')) $('#timeMode').value = '';     // an old or edited address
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
  const exact = mode === 'around' || mode === 'custom';
  $('.time-pick').classList.toggle('is-any', !mode);
  $('#timeAround').hidden = mode !== 'around';
  $('#timeCustom').hidden = mode !== 'custom';
  $('#timeEdit').hidden = !exact;
  if (!exact) openTimeBox(false);
  const f = { mode, at: $('#atTime').value, from: $('#fromTime').value, to: $('#toTime').value };
  $('#timeHint').textContent = exact && !timeActive(f) ? 'Enter a time to filter.' : '';
}
function openTimeBox(open) {
  $('#timePop').hidden = !open;
  $('#timeEdit').setAttribute('aria-expanded', String(open));
}
/* Is there a time limit in force? "Around a moment" with no moment is not one. */
function timeActive(f) {
  if (f.mode === 'around') return Boolean(f.at);
  if (f.mode === 'custom') return Boolean(f.from || f.to);
  return /^\d+$/.test(f.mode || '');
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
  } else if (timeActive(f) && f.mode !== 'around') {
    params.set('since_minutes', f.mode);
  }
  return params;
}

function typeParams(params, f) {
  return addTypeParams(params, split(f.type));
}

function hasNarrowFilters(f = readFilters()) { return Boolean(f.type) || timeActive(f); }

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
    h('strong', null, 'The events could not be loaded. '), friendly(error), ' ', eventErrorHelp(error.kind),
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

function drawHead(columns = visibleColumns()) {
  $('#eventHead').replaceChildren(h('tr', null, h('th', { scope: 'col', class: 'row-number' }, '#'), columns.map(headCell)));
}
function noteRow(text, columns, onClick = null) {
  return h('tr', { class: 'note-row' }, h('td', { colspan: columns + 1, class: 'empty-cell' },
    onClick ? h('button', { type: 'button', class: 'text-link link-button', onClick }, text) : text));
}
function emptyText() {
  if ($('#searchInput').value || hasNarrowFilters()) return 'No events match these filters.';
  return currentView() === 'sysmon' ? 'No events yet. If Sysmon is installed, use the computer for a moment and press Refresh.' : 'No events in the chosen logs.';
}

function eventRow(event, number, columns, colors, open) {
  const row = h('tr', { tabindex: '0', class: 'clickable-row', 'aria-label': `${windowsOn() ? `${event.source ? event.log : 'Sysmon'}: ` : ''}${typeName(event)} at ${formatTime(event.time)}. Press Enter for details.` },
    h('td', { class: 'row-number' }, formatNumber(number)), columns.map((c) => cellFor(c, event)));
  if (colors.use) row.classList.add('src-row', `c-${event.source ? colors.windows : colors.sysmon}`);
  if (colors.use && colors.tint) row.classList.add('tinted');
  if (colors.use && colors.marker) row.classList.add('marked');
  if (colors.sourceHidden) row.title = event.source ? event.log : 'Sysmon';
  if (widthMode() !== 'auto') [...row.cells].forEach((td) => { td.title = td.title || td.textContent; });
  row.addEventListener('click', open);
  row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return row;
}

function renderTable() {
  applyTint($('.event-table'), $('#filterForm').dataset.colorStrength);
  renderColorKey();
  if (scrollMode()) { if (Scroller.filters()) Scroller.redraw(); return; }
  const columns = visibleColumns();
  const colors = rowColors();
  drawHead(columns);
  const rows = state.events.length
    ? state.events.map((event, index) => eventRow(event, state.offsets[state.page] + index + 1, columns, colors, () => showDetail(state.events, index)))
    : [noteRow(emptyText(), columns.length)];
  applyWidths();
  $('#eventRows').replaceChildren(...rows);   // swapped in one step: the page never collapses, so it never jumps
}

function showDetail(items, index) {
  EventDetail.open({
    items, index, terms: state.highlight || parseTerms($('#searchInput').value),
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
  $('.pagination-controls').hidden = scrollMode();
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
function pageParams(f, limit, cursor) {
  const params = sourceParams(typeParams(timeParams(new URLSearchParams(), f), f), f);
  params.set('limit', String(limit));
  if (f.q) params.set('q', f.q);
  const added = visibleColumns().filter((c) => c.field).map((c) => c.field);
  if (added.length) params.set('fields', added.join(','));
  if (cursor) params.set(typeof cursor === 'object' ? 'cursor' : 'before', typeof cursor === 'object' ? JSON.stringify(cursor) : cursor);
  return params;
}

async function loadPage({ append = false } = {}) {
  const f = state.applied || readFilters();     // text typed but not yet searched stays out of paging
  if (scrollMode()) { renderColorKey(); applyTint($('.event-table'), $('#filterForm').dataset.colorStrength); await Scroller.start(f); return; }
  state.searching = true; state.failed = false; state.stopped = false;
  renderStatus();     // the busy sign shows at once
  const mine = ++state.requestId;
  state.stop = false;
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
      const data = await api(`/api/events?${pageParams(f, Math.max(1, limit - collected.length), cursor)}`);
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
  } finally {
    if (mine === state.requestId) { wrap.setAttribute('aria-busy', 'false'); $('#searchProgress').hidden = true; }
  }
  if (mine !== state.requestId) return;
  renderTable();
  renderMeta(false);
  if (state.toTop) { state.toTop = false; showTop(); }
}
function showTop() {
  const wrap = $('#tableWrap');
  wrap.scrollTop = 0;
  if (wrap.getBoundingClientRect().top < 0) wrap.scrollIntoView();
}

/* "#5000" in the search box: go to that row of the list. */
const jumpNumber = (text) => { const found = /^\s*#\s*([\d,]{1,9})\s*$/.exec(text); return found ? Number(found[1].replaceAll(',', '')) : 0; };

/* "Last hour" moves with the clock. A list that is read by row number needs a fixed start. */
function pinned(f) {
  if (!timeActive(f) || f.mode === 'around' || f.mode === 'custom') return f;
  return { ...f, mode: 'custom', from: new Date(Date.now() - Number(f.mode) * 60000).toISOString(), to: '' };
}
/* Where a row is, from the index of the log: nothing is read, so any row is as quick as the first. */
function findPlace(f, row, anchor) {
  const params = pageParams(f, 1, null);
  params.set('row', String(row));
  if (anchor) params.set('anchor', JSON.stringify(anchor));
  return api(`/api/events/place?${params}`);
}

async function goToRow(wanted) {
  const f = state.applied || readFilters();
  const step = scrollMode() ? Scroller.CHUNK : Number(f.size);
  if (!f.q && scrollMode() && Scroller.indexed()) { Scroller.show(wanted); return; }
  const mine = ++state.requestId;
  if (scrollMode()) Scroller.stop();
  state.searching = true; state.stop = false; renderStatus();
  const current = () => mine === state.requestId && !state.stop;
  const giveUp = () => { state.searching = false; $('#searchProgress').hidden = true; if (scrollMode()) Scroller.resume(); else renderStatus(); };
  const progress = (text) => { $('#searchProgress').hidden = false; $('#progressBar').removeAttribute('value'); $('#progressText').textContent = text; };
  let number = wanted, place = null;
  const cursors = [];
  try {
    if (!f.q) {
      const filters = pinned(f);
      for (;;) {
        place = await findPlace(filters, 0);
        if (!current()) return;
        if (place.done) break;                       // only while a large log is counted for the first time
        progress(`Counting events… ${formatNumber(place.total)}`);
        await new Promise((resolve) => { setTimeout(resolve, 300); });
      }
      number = Math.min(wanted, place.total);
      if (number) place = { ...(await findPlace(filters, Math.floor((number - 1) / step) * step, place.anchor)), total: place.total };
    } else {
      // Search text has to be read; never further than the number of matches, when that is known.
      if (matches.active && !matches.busy && !matches.failed) number = Math.min(wanted, matches.count);
      let cursor = null, found = 0;
      while (found < number) {
        const params = pageParams(f, 1, cursor);
        params.set('step', String(step));
        params.set('want', String(number - found));
        const data = await api(`/api/events/positions?${params}`);
        if (!current()) return;
        cursors.push(...data.cursors);
        found += data.matched; cursor = data.next_cursor;
        if (data.done) break;
        progress(`Searching the text up to #${formatNumber(number)} · ${formatNumber(found)}`);
      }
      number = Math.min(number, found);
    }
  } catch (error) { toast(friendly(error), 'error'); giveUp(); return; }
  if (!current()) return;
  if (!number) { toast('There are no events in this list.', 'info'); giveUp(); return; }
  if (number < wanted) toast(`The list ends at #${formatNumber(number)}.`, 'info');
  $('#searchProgress').hidden = true;
  state.searching = false;
  if (scrollMode()) {
    if (!f.q) { await Scroller.start(f); Scroller.show(number); } else await Scroller.jump(cursors.slice(0, Math.floor((number - 1) / step)), number, number);
    return;
  }
  const page = Math.floor((number - 1) / step);
  if (place) { state.cursors = []; state.cursors[0] = null; if (page) state.cursors[page] = place.cursor; }
  else state.cursors = [null, ...cursors.slice(0, page)];
  state.offsets = Array.from({ length: page + 1 }, (_, i) => i * step);
  state.page = page;
  await loadPage();
  const row = $$('#eventRows tr.clickable-row')[number - 1 - page * step];
  row?.classList.add('is-target');
  row?.scrollIntoView({ block: 'center' });
  row?.focus({ preventScroll: true });
}

/* Stop: keep what has been found, ignore answers still on the way. */
function stopSearch() {
  state.stop = true;
  matches.request += 1; matches.busy = false;
  if (scrollMode()) { Scroller.stop(); state.stopped = true; $('#searchProgress').hidden = true; renderMeta(false); return; }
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
  state.toTop = pageFromTop();
  loadPage();
}
async function goNewer() {
  if (state.page === 0 || state.searching) return;
  const page = state.page - 1;
  if (state.cursors[page] === undefined) {       // the page before a jump was never read
    try {
      state.cursors[page] = (await findPlace(pinned(state.applied || readFilters()), page * Number($('#pageSize').value))).cursor;
    } catch (error) { toast(friendly(error), 'error'); return; }
  }
  state.page = page; state.toTop = pageFromTop(); loadPage();
}

function startOver(moving = false) {
  const wanted = jumpNumber($('#searchInput').value);
  if (wanted) {   // the list stays as it is filtered; only the place changes
    $('#searchInput').value = state.applied?.q || '';
    goToRow(wanted);
    return;
  }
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
  state.cursors = [null]; state.page = 0; state.toTop = true;
  loadPage(); loadTimeline(moving === true); if (moving !== true) loadCounts(); loadMatches();
}

/* ---------- timeline: from the first event to the last, or the chosen time ---------- */
let timelineRequest = 0;
let dragged = null;       // the bar where a drag across the chart began
let chartRange = null;    // no time filter: null = the last 24 hours, 'all', or {from, to}
let chartData = null;     // what is drawn: {from, to, first, last} in milliseconds
const MIN_SPAN = 60000;
const DAY = 86400000;

function spanText(ms) {
  const seconds = Math.round(ms / 1000);
  for (const [size, name] of [[86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']]) {
    if (seconds >= size || size === 1) {
      const count = Math.round((seconds / size) * (seconds / size < 10 ? 10 : 1)) / (seconds / size < 10 ? 10 : 1);
      return `${formatNumber(count)} ${name}${count === 1 ? '' : 's'}`;
    }
  }
  return '';
}
/* The slider: 0 shows everything, 100 one minute. Each step narrows by the same factor. */
const wholeSpan = () => Math.max(MIN_SPAN * 2, chartData.last - chartData.first);
const spanAt = (value) => wholeSpan() * (MIN_SPAN / wholeSpan()) ** (value / 100);
const sliderAt = (span) => Math.max(0, Math.min(100, Math.round((100 * Math.log(span / wholeSpan())) / Math.log(MIN_SPAN / wholeSpan()))));

/* Show this range. With a time filter in force the list follows; without one only the chart moves. */
function showRange(from, to) {
  if (!chartData) return;
  const span = to - from;
  const filtered = timeActive(readFilters());
  if (span >= chartData.last - chartData.first) {
    chartRange = 'all';
    if (filtered) { $('#timeMode').value = ''; showTimeInputs(); startOver(); } else loadTimeline(true);
    return;
  }
  if (to > chartData.last) { to = chartData.last; from = to - span; }
  if (from < chartData.first) { from = chartData.first; to = from + span; }
  Object.assign(chartData, { from, to });       // a second click moves on from here, not from what is still drawn
  if (filtered) zoomTo(new Date(from), new Date(to + 1));
  else { chartRange = { from, to }; loadTimeline(true); }
}
function setupChartRange() {
  const slider = $('#rangeZoom');
  const wanted = () => spanAt(Number(slider.value));
  slider.addEventListener('input', () => { if (chartData) $('#rangeText').textContent = Number(slider.value) ? spanText(wanted()) : 'All'; });
  slider.addEventListener('change', () => {
    if (!chartData) return;
    if (!Number(slider.value)) showRange(chartData.first, chartData.last);
    else { const end = Math.min(chartData.to, chartData.last); showRange(end - wanted(), end); }
  });
  [['#rangeBack', -1], ['#rangeForward', 1]].forEach(([id, way]) => $(id).addEventListener('click', () => {
    if (!chartData) return;
    const step = ((chartData.to - chartData.from) / 2) * way;
    showRange(chartData.from + step, Math.min(chartData.to, chartData.last) + step);
  }));
}
/* The controls under the chart show where we are. */
function showRangeControls(data) {
  const slider = $('#rangeZoom');
  const known = Boolean(data.first);
  chartData = known ? { first: Date.parse(data.first), last: Date.parse(data.last) + 1,      // +1: browsers drop microseconds
    from: Date.parse(data.start || data.first), to: Date.parse(data.end || data.last) + 1 } : null;
  $('#rangeBack').disabled = !known || chartData.from <= chartData.first;
  $('#rangeForward').disabled = !known || chartData.to >= chartData.last;
  slider.disabled = !known;
  if (!known) { $('#rangeText').textContent = ''; return; }
  const everything = chartData.from <= chartData.first && chartData.to >= chartData.last;
  slider.value = everything ? 0 : sliderAt(chartData.to - chartData.from);
  $('#rangeText').textContent = everything ? 'All' : spanText(chartData.to - chartData.from);
}

function zoomTo(start, endExclusive) {
  $('#timeMode').value = 'custom';
  $('#fromTime').value = toLocalInput(start);
  $('#toTime').value = toLocalInput(new Date(endExclusive.getTime() - 1));
  showTimeInputs();
  startOver(true);
}

function chartMessage(text) {
  const note = $('#timelineNote');
  note.textContent = text; note.className = 'chart-message';
  $('#timelineMax').textContent = ''; $('#timelineHalf').textContent = '';
}

function timelineBars(data) {
  const colors = rowColors();
  const width = data.bucket_seconds * 1000;
  const totals = data.bars.map((bar) => Object.values(bar.counts).reduce((a, b) => a + b, 0));
  const max = Math.max(1, ...totals);        // the tallest bar fills the chart
  const nodes = data.bars.map((bucket, index) => {
    const start = new Date(bucket.start);
    const sysmon = bucket.counts.sysmon || 0;
    const count = totals[index];
    if (!count) return h('span', { class: 'timeline-bar is-empty', 'data-index': index });     // nothing to open
    const detail = windowsOn() ? ` (Sysmon ${formatNumber(sysmon)}, Windows ${formatNumber(count - sysmon)})` : '';
    const label = `${formatTime(bucket.start)}, ${formatDuration(data.bucket_seconds)}: ${formatNumber(count)} events${detail}. Select to zoom in.`;
    const parts = [['windows', count - sysmon], ['sysmon', sysmon]].filter(([, n]) => n).map(([name, n]) => {
      const part = h('span', { class: `bar-part${windowsOn() ? ` c-${colors[name]}` : ''}` });
      part.style.flexGrow = n;
      return part;
    });
    const bar = h('button', { class: 'timeline-bar', type: 'button', title: label, 'aria-label': label, 'data-index': index,
      onClick: () => zoomTo(new Date(Math.max(start.getTime(), Date.parse(data.start))),
        new Date(Math.min(start.getTime() + width, timeActive(readFilters()) ? Date.parse(data.end) + 1 : Infinity))) }, parts);
    bar.style.height = `${(count / max) * 100}%`;
    bar.style.minHeight = `${parts.length * 5}px`;       // a few events beside many must still be seen
    return bar;
  });
  return { nodes, max };
}

async function loadTimeline(moving = false) {
  const mine = ++timelineRequest;
  const f = readFilters();
  const chart = $('#eventTimeline');
  const filtered = timeActive(f);
  const ask = (range) => {
    const params = sourceParams(typeParams(timeParams(new URLSearchParams(), f), f), f);
    if (range) {
      params.set('from', new Date(range.from).toISOString());
      if (range.to) params.set('to', new Date(range.to).toISOString());
    }
    params.set('buckets', String(Math.max(30, Math.min(200, Math.round((chart.clientWidth || 720) / 8)))));
    params.set('offset', String(-new Date().getTimezoneOffset() * 60));
    if (!filtered) params.set('clamp', '1');
    if (moving) params.set('counted', '1');
    return api(`/api/events/timeline?${params}`);
  };
  try {
    let data = await ask(filtered || chartRange === 'all' ? null : (chartRange || { from: Date.now() - DAY }));
    // Nothing in the last 24 hours: show the 24 hours up to the last event instead.
    if (!filtered && !chartRange && !data.total && data.done && data.last) {
      const last = Date.parse(data.last) + 1;
      data = await ask({ from: last - DAY, to: last });
    }
    if (mine !== timelineRequest) return;
    showRangeControls(data);
    if (!data.total) {
      chart.replaceChildren();
      chartMessage(data.done ? 'No events in this period.' : 'Counting events…');
      $('#timelineStart').textContent = ''; $('#timelineEnd').textContent = '';
    } else {
      const { nodes, max } = timelineBars(data);
      chart.replaceChildren(...nodes);
      chart.bars = data.bars; chart.width = data.bucket_seconds;
      $('#timelineNote').className = 'sr-only';
      $('#timelineNote').textContent = `Each bar is ${formatDuration(data.bucket_seconds)}. Click a bar, or drag across several, to zoom in. ${formatNumber(data.total)} events.`;
      $('#timelineMax').textContent = formatNumber(max);
      $('#timelineHalf').textContent = max > 1 ? formatNumber(Math.round(max / 2)) : '';
      $('#timelineStart').textContent = formatTime(data.start);
      $('#timelineEnd').textContent = formatTime(data.end);
    }
    if (!data.done) setTimeout(() => { if (mine === timelineRequest) loadTimeline(); }, 700);
  } catch (error) { if (mine === timelineRequest) { chart.replaceChildren(); chartMessage('The chart is unavailable right now.'); } }
}

function setupChartDrag() {
  const chart = $('#eventTimeline');
  // By position along the chart, so the gaps between bars and short bars count too.
  const indexAt = (e) => {
    const box = chart.getBoundingClientRect();
    if (e.clientY < box.top - 20 || e.clientY > box.bottom + 20) return null;
    const bars = $$('.timeline-bar', chart);
    const found = bars.findIndex((bar) => e.clientX < bar.getBoundingClientRect().right + 1);
    return found < 0 ? null : found;
  };
  const mark = (to) => $$('.timeline-bar', chart).forEach((bar, i) => bar.classList.toggle('is-picked',
    dragged !== null && to !== null && i >= Math.min(dragged, to) && i <= Math.max(dragged, to) && to !== dragged));
  chart.addEventListener('pointerdown', (e) => { if (e.button === 0) dragged = indexAt(e); });
  chart.addEventListener('pointermove', (e) => { if (dragged !== null) mark(indexAt(e)); });
  addEventListener('pointerup', (e) => {
    if (dragged === null) return;
    const to = indexAt(e), from = dragged;
    mark(null); dragged = null;
    if (to === null || to === from) return;        // a plain click: the bar handles it
    const picked = $$('.timeline-bar', chart).slice(Math.min(from, to), Math.max(from, to) + 1);
    if (picked.every((bar) => bar.classList.contains('is-empty'))) return;
    const first = new Date(chart.bars[Math.min(from, to)].start);
    const last = new Date(chart.bars[Math.max(from, to)].start);
    zoomTo(first, new Date(last.getTime() + chart.width * 1000));
  });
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
    const height = Math.max(36, Math.min(260, Math.round(pixels)));
    chart.style.height = chart.style.minHeight = `${height}px`;
    grip.setAttribute('aria-valuenow', height);
    return height;
  };
  set(stored('eventChartHeight', 60));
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
        showTimeInputs(); openTimeBox(false); syncUrl(); state.applied = readFilters(); history.replaceState(null, '', `${location.pathname}${location.search}`);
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
  (logPicker ? [$('#logFilter')] : []).forEach((input) => input.addEventListener('change', () => { showSourceInputs(); startOver(); }));
  $('#filterForm').addEventListener('submit', (e) => { e.preventDefault(); startOver(); });
  ['typeFilter', 'pageSize', 'atTime', 'atTol', 'fromTime', 'toTime'].forEach((id) => $(`#${id}`).addEventListener('change', startOver));
  $('#timeMode').addEventListener('change', () => {
    chartRange = null;
    showTimeInputs();
    const mode = $('#timeMode').value;
    openTimeBox(mode === 'around' || mode === 'custom');
    startOver();
  });
  $('#timeEdit').addEventListener('click', () => openTimeBox($('#timePop').hidden));
  $('#timeDone').addEventListener('click', () => { openTimeBox(false); $('#timeEdit').focus(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.time-wrap')) openTimeBox(false); });
  $('.time-wrap').addEventListener('keydown', (e) => { if (e.key === 'Escape') openTimeBox(false); });
  ['atTime', 'fromTime', 'toTime'].forEach((id) => $(`#${id}`).addEventListener('change', showTimeInputs));
  $('#atTime').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); startOver(); openTimeBox(false); } });
  Scroller.setup();
  setupChartDrag();
  setupChartRange();
  let width = innerWidth;       // a new width needs a different number of bars
  addEventListener('resize', debounce(() => { if (innerWidth !== width) { width = innerWidth; loadTimeline(); } }, 300));
  $('#resetFilters').addEventListener('click', () => { chartRange = null; $('#filterForm').reset(); writeFilters({}); startOver(); });
  $('#refreshEvents').addEventListener('click', startOver);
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
