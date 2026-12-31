'use strict';

const state = {
  events: [], cursors: [null], page: 0, nextCursor: null, more: false, capped: false, scanned: 0,
  logRecords: null, requestId: 0, parts: [], partFirst: 0, shown: 1, toTop: false, stop: false, offsets: [0], failed: false, stopped: false, applied: null,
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
const loadMoreMode = () => safeStorage((s) => s.getItem('eventPaging')) === 'more';
const pageFromTop = () => safeStorage((s) => s.getItem('eventPageTop')) !== 'off';

/* ---------- columns ---------- */
function stored(key, fallback) {
  try { return JSON.parse(safeStorage((s) => s.getItem(key)) || 'null') || fallback; } catch (error) { return fallback; }
}
function store(key, value) { safeStorage((s) => s.setItem(key, JSON.stringify(value))); }

/* ---------- added columns and widths ---------- */
const MAX_FIELDS = 10;
const ROW_NUMBER_WIDTH = 36;
const HIDDEN_NUMBER_WIDTH = 18;   // room for the "#" that shows them again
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
const numbersShown = () => safeStorage((s) => s.getItem('eventNumbers')) !== 'off';

function applyWidths() {
  const table = $('.event-table'), mode = widthMode(), columns = visibleColumns();
  const widths = stored('eventColumnWidths', {});
  const sum = columns.reduce((total, c) => total + (WEIGHTS[c.key] || 14), 0);
  table.classList.toggle('is-fixed', mode !== 'auto');
  table.classList.toggle('is-fit', mode === 'fit');
  table.style.width = '';
  $('colgroup', table)?.remove();
  table.classList.toggle('numbers-hidden', !numbersShown());
  if (mode === 'auto') return;
  const cols = columns.map((c) => {
    const col = h('col');
    col.style.width = mode === 'fit' ? `${((WEIGHTS[c.key] || 14) / sum) * 100}%` : `${widths[c.key] || 160}px`;
    return col;
  });
  // expanded: as wide as the largest number in view needs
  const largest = Math.max(1, ...$$('#eventRows td.row-number').map((td) => td.textContent.length));
  const numberWidth = numbersShown() ? Math.max(ROW_NUMBER_WIDTH, largest * 8 + 12) : HIDDEN_NUMBER_WIDTH;
  const first = h('col'); first.style.width = `${numberWidth}px`;
  table.prepend(h('colgroup', null, first, cols));
  if (mode === 'custom') table.style.width = `${columns.reduce((total, c) => total + (widths[c.key] || 160), numberWidth)}px`;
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
  th.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/column', column.key);
    const box = $('#tableWrap'), top = box.scrollTop, page = scrollY;       // the list must not move while dragging
    const hold = () => { if (box.scrollTop !== top) box.scrollTop = top; if (scrollY !== page) scrollTo(scrollX, page); };
    box.addEventListener('scroll', hold); addEventListener('scroll', hold);
    addEventListener('dragend', () => { box.removeEventListener('scroll', hold); removeEventListener('scroll', hold); }, { once: true, capture: true });
    addEventListener('drop', () => setTimeout(() => { box.removeEventListener('scroll', hold); removeEventListener('scroll', hold); }), { once: true });
  });
  th.addEventListener('dragover', (e) => e.preventDefault());
  th.addEventListener('drop', (e) => { e.preventDefault(); moveColumn(e.dataTransfer.getData('text/column'), column.key); });
  const width = () => th.getBoundingClientRect().width;
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    setWidth(column.key, width() + (e.key === 'ArrowLeft' ? -16 : 16));
  });
  grip.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    const range = document.createRange();
    const wide = (node) => { range.selectNodeContents(node); const box = getComputedStyle(node); return range.getBoundingClientRect().width + parseFloat(box.paddingLeft) + parseFloat(box.paddingRight); };
    const cells = $$('#eventRows tr.clickable-row').map((row) => row.cells[th.cellIndex]);
    setWidth(column.key, Math.ceil(Math.max(wide(title) + 24, ...cells.map(wide))) + 2);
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
  const place = $('#columnsMenu').scrollTop;
  const menu = clear($('#columnsMenu'));
  const shown = new Set(visibleColumns().map((c) => c.key));
  const optional = availableColumns();
  const item = (c) => {
    const check = h('label', { class: 'menu-check' }, h('input', { type: 'checkbox', checked: shown.has(c.key), disabled: shown.has(c.key) && shown.size === 1, onChange: (e) => {
      saveColumns({ ...savedColumns(), ...Object.fromEntries(optional.map((x) => [x.key, x.key === c.key ? e.target.checked : shown.has(x.key)])) });
      renderColumnsMenu(); renderTable(); if (c.field && e.target.checked) loadPage(); $(`#columnsMenu input[data-key="${c.key}"]`)?.focus({ preventScroll: true }); $('#columnsMenu').scrollTop = place; } }), ` ${c.label}`);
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
const showMatchCase = () => $('#matchCase').setAttribute('aria-pressed', String(/^\s*case:/i.test($('#searchInput').value)));
/* "Load more" adds at most 100 rows at a time: bigger parts make it slow. */
function partSize() {
  const select = $('#pageSize');
  const more = loadMoreMode();
  $$('option', select).forEach((o) => { o.hidden = o.disabled = more && Number(o.value) > 100; });
  if (more && Number(select.value) > 100) select.value = '100';
  return select.value;
}

function readFilters() {
  const view = currentView();
  return {
    // With a type chosen, "both" is written out: a link with only a type means Sysmon.
    view: windowsOn() && (view !== 'both' || typePicker.values().length) ? view : '', log: logPicker ? logPicker.values().join(',') : '',
    q: $('#searchInput').value.trim(), type: typePicker.values().join(','), mode: $('#timeMode').value,
    at: localInputToIso($('#atTime').value), tol: $('#atTol').value,
    from: localInputToIso($('#fromTime').value), to: localInputToIso($('#toTime').value), size: partSize(),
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
    case 'process': return h('td', { class: 'nowrap' }, event.process || blank());
    case 'user': return h('td', { class: 'nowrap' }, event.user || blank());
    case 'src': return h('td', { class: 'nowrap mono-cell' }, event.src || blank());
    case 'dst': return h('td', { class: 'nowrap mono-cell' }, event.dst || blank());
    case 'proto': return h('td', { class: 'nowrap' }, event.proto || blank());
    default: {
      const text = column.field ? (event.extra?.[column.field] || blank()) : event.details;
      return h('td', { class: column.field ? 'field-cell' : 'event-summary-cell', title: text }, text);
    }
  }
}

function drawHead(columns = visibleColumns()) {
  $('#eventHead').replaceChildren(h('tr', null, h('th', { scope: 'col', class: 'row-number' }, h('button', { type: 'button', class: 'number-toggle', 'aria-pressed': String(!numbersShown()), 'aria-label': 'Show full row numbers',
    onClick: () => { safeStorage((s) => s.setItem('eventNumbers', numbersShown() ? 'off' : 'on')); renderTable(); } }, '#')), columns.map(headCell)));
}
function noteRow(text, columns, onClick = null) {
  return h('tr', { class: 'note-row' }, h('td', { colspan: columns + 1, class: 'empty-cell' },
    h('div', { class: 'note-view' }, onClick ? h('button', { type: 'button', class: 'text-link link-button', onClick }, text) : text)));
}
function emptyText() {
  if ($('#searchInput').value || hasNarrowFilters()) return 'No events match these filters.';
  return currentView() === 'sysmon' ? 'No events yet. If Sysmon is installed, use the computer for a moment and press Refresh.' : 'No events in the chosen logs.';
}

const blank = () => h('span', { class: 'is-blank' });

const eventKey = (event) => `${event.source || ''}:${event.record_id}`;
function selectEvent(event) {
  state.selected = eventKey(event);
  $$('#eventRows tr.clickable-row').forEach((row) => row.classList.toggle('is-selected', row.dataset.key === state.selected));
}

function eventRow(event, number, columns, colors, open) {
  const row = h('tr', { tabindex: '0', class: 'clickable-row', 'aria-label': `${windowsOn() ? `${event.source ? event.log : 'Sysmon'}: ` : ''}${typeName(event)} at ${formatTime(event.time)}. Press Enter for details.` },
    h('td', { class: 'row-number' }, formatNumber(event.number || number)), columns.map((c) => cellFor(c, event)));
  if (colors.use) row.classList.add('src-row', `c-${event.source ? colors.windows : colors.sysmon}`);
  if (state.marked && String(event.record_id) === state.marked.record && event.time === state.marked.time) row.classList.add('is-marked');
  if (event.paint) paintRow(row, event.paint);
  if (colors.use && colors.tint) row.classList.add('tinted');
  if (colors.use && colors.marker) row.classList.add('marked');
  if (colors.sourceHidden) row.title = event.source ? event.log : 'Sysmon';
  if (widthMode() !== 'auto') [...row.cells].forEach((td) => { td.title = td.title || td.textContent; });
  row.dataset.key = eventKey(event);
  if (row.dataset.key === state.selected) row.classList.add('is-selected');
  const choose = () => { selectEvent(event); open(); };
  row.addEventListener('click', choose);
  row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
  return row;
}

/* "Load more" keeps only the last parts on the page: earlier ones are removed and read again on demand. */
const MORE_PARTS = 3;
const rowsIn = (from, to) => state.parts.slice(from, to).reduce((sum, part) => sum + part.count, 0);
/* Rows of the list before the first one on the page. */
const baseRow = () => (state.offsets[state.page] || 0) + (loadMoreMode() ? rowsIn(0, state.partFirst) : 0);

function listRow(event, number, columns, colors) {
  return eventRow(event, number, columns, colors, () => showDetail(state.events, state.events.indexOf(event), baseRow()));
}
function moreHead(columns) {
  let row = null;
  if (state.partFirst) row = noteRow('Load previous', columns, loadPrevious);
  else if (state.offsets[state.page]) row = noteRow('Back to the start of the list', columns, () => startOver());
  row?.classList.add('more-head');
  return row;
}
let headTimer = 0;
let headSight = null;
function watchHead(row) {
  headSight?.disconnect();
  clearTimeout(headTimer);
  if (!row || !state.partFirst) return;
  headSight = new IntersectionObserver((entries) => {
    clearTimeout(headTimer);
    if (entries[entries.length - 1].isIntersecting) headTimer = setTimeout(() => { if (row.isConnected) loadPrevious(); }, 1000);
  });
  headSight.observe(row.querySelector('button') || row);
}
function moreFoot(columns) {
  const row = state.more ? noteRow('Load more', columns, loadMore) : noteRow('End', columns);
  row.classList.add('more-foot');
  return row;
}
/* Columns keep their width while parts come and go, so nothing jumps and little is laid out again. */
function freezeColumns() {
  const table = $('.event-table');
  if (table.classList.contains('is-fixed') || !state.events.length) return;
  const heads = $$('#eventHead th');
  const widths = heads.map((th) => th.getBoundingClientRect().width);
  if (numbersShown()) widths[0] = Math.max(widths[0], formatNumber(Math.max(state.numberTotal || 0, 100000)).length * 7 + 10);
  heads.forEach((th, i) => { th.style.width = `${widths[i]}px`; });
  table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
  table.classList.add('is-fixed');
  table.dataset.frozen = '1';
}

function renderTable() {
  const table = $('.event-table');
  if (table.dataset.frozen) { table.classList.remove('is-fixed'); table.style.width = ''; delete table.dataset.frozen; }
  applyTint(table, $('#filterForm').dataset.colorStrength);
  renderColorKey();
  if (scrollMode()) { if (Scroller.filters()) Scroller.redraw(); return; }
  const columns = visibleColumns();
  const colors = rowColors();
  drawHead(columns);
  const base = baseRow();
  const rows = state.events.length
    ? state.events.map((event, index) => listRow(event, base + index + 1, columns, colors))
    : [noteRow(emptyText(), columns.length)];
  if (loadMoreMode() && state.events.length) {
    const head = moreHead(columns.length);
    if (head) rows.unshift(head);
    rows.push(moreFoot(columns.length));
  }
  table.classList.remove('has-target');
  applyWidths();
  $('#eventRows').replaceChildren(...rows);   // swapped in one step: the page never collapses, so it never jumps
  if (loadMoreMode()) { freezeColumns(); watchHead($('#eventRows .more-head')); }
}

/* The details, numbered by the row in the whole list. */
function showDetail(items, index, base, listTotal = null) {
  const found = ($('#matchCount').hidden ? $('#resultCount') : $('#matchCount')).textContent.match(/(?:Matching|Total) ([\d,]+)/);
  const total = state.numbered ? state.numberTotal : listTotal ?? (found ? Number(found[1].replace(/,/g, '')) : 0);
  const whole = total ? { numbers: items.map((item, i) => item.number || base + i + 1), total } : null;
  EventDetail.open({
    whole, items, index, onShow: selectEvent, terms: state.highlight || parseTerms($('#searchInput').value),
    load: async (item) => { const data = await api(recordUrl(item)); return { event: data.event, source: 'live', alert: null }; },
  });
}

function renderMeta(searching = false) {
  const count = state.events.length;
  state.searching = searching;
  renderCount();
  renderStatus();
  showPageNumber(searching);
  $('#newerPage').disabled = state.page === 0 || searching;
  $('#olderPage').disabled = !state.more || searching;
  $('.pagination-controls').hidden = scrollMode();
  ['#newerPage', '#pageInfo', '#olderPage'].forEach((id) => { $(id).hidden = loadMoreMode(); });
  $$('#pageSize option').forEach((o) => { o.textContent = `${o.value} per ${loadMoreMode() ? 'load' : 'page'}`; });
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
  if (!append) { state.ahead = null; state.parts = []; state.partFirst = 0; state.shown = 1; }
  state.loadingPart = false;
  let cursor = append ? state.nextCursor : state.cursors[state.page];
  let collected = append ? [...state.events] : [];
  state.scanned = append ? state.scanned : 0;
  state.capped = false;
  const wrap = $('#tableWrap');
  wrap.setAttribute('aria-busy', 'true');
  $('#searchProgress').hidden = true;
  try {
    for (;;) {
      const url = eventsUrl(f, Math.max(1, limit - collected.length), cursor);
      const early = state.ahead?.url === url ? await state.ahead.answer : null;     // read ahead already
      state.ahead = null;
      const data = early || await api(url);
      noteNumbers(data);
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
  if (loadMoreMode()) { state.parts = [{ cursor: state.cursors[state.page], count: state.events.length }]; state.partFirst = 0; state.shown = 1; }
  if (state.toTop) { state.toTop = false; showTop(); }
  readAhead(f);
}
/* The address of one part of the list. A filtered list asks for its row numbers in the whole list. */
function eventsUrl(f, limit, cursor) {
  const params = pageParams(f, limit, cursor);
  params.set('number', '1');
  if (state.numberAnchor) params.set('anchor', JSON.stringify(state.numberAnchor));
  return `/api/events?${params}`;
}
function noteNumbers(data) {
  state.numbered = Boolean(data.anchor);
  if (data.anchor) { state.numberAnchor = data.anchor; state.numberTotal = data.log_total; }
}
/* A jump with hidden numbers shows the number of that row, and faded ones around it. */
function revealNumbers(on) {
  const table = $('.event-table');
  table.classList.toggle('has-target', on);
  if (numbersShown()) return;
  const longest = Math.max(1, ...$$('tr.is-target td.row-number, tr.is-near td.row-number', table).map((td) => td.textContent.length));
  const wanted = on ? Math.max(ROW_NUMBER_WIDTH, longest * 8 + 12) : HIDDEN_NUMBER_WIDTH;
  const col = $('colgroup col', table);
  if (col) { col.style.width = `${wanted}px`; return; }
  const heads = $$('#eventHead th');
  if (!table.classList.contains('is-fixed') || !heads[0]?.style.width) return;
  const delta = wanted - parseFloat(heads[0].style.width);
  heads[0].style.width = `${wanted}px`;
  const last = heads[heads.length - 1];
  last.style.width = `${parseFloat(last.style.width) - delta}px`;
}
function markNear(rows, index) {
  rows[index]?.classList.add('is-target');
  [-2, -1, 1, 2].forEach((step) => rows[index + step]?.classList.add('is-near'));
  revealNumbers(true);
}
/* "Load more": the next part is read before it is asked for. */
function readAhead(f) {
  if (!loadMoreMode() || !state.more || state.failed) return;
  const url = eventsUrl(f, Number(f.size), state.nextCursor);
  state.ahead = { url, answer: api(url).catch(() => null) };
}
/* One part from ``cursor``; a search that pauses on a long log is continued until the part is there. */
async function readPart(f, cursor, size) {
  const mine = state.requestId;
  let found = [], position = cursor, data;
  $('#tableWrap').setAttribute('aria-busy', 'true');
  state.loadingPart = true;
  $$('.more-head button, .more-foot button').forEach((button) => { button.disabled = true; });
  state.stop = false;
  try {
    do {
      const url = eventsUrl(f, size - found.length, position);
      const early = state.ahead?.url === url ? await state.ahead.answer : null;
      state.ahead = null;
      data = early || await api(url);
      if (mine !== state.requestId) return null;
      noteNumbers(data);
      found = found.concat(data.events);
      position = data.next_cursor;
      state.scanned += data.scanned;
      if (data.scan_capped) updateProgress(found.length);
    } while (data.scan_capped && data.more && found.length < size && !state.stop);
    showProblem(null);
    return { events: found, next: data.next_cursor, more: data.more };
  } catch (error) {
    if (mine === state.requestId) showProblem(error);
    return null;
  } finally {
    if (mine === state.requestId) {
      state.loadingPart = false;
      $('#tableWrap').setAttribute('aria-busy', 'false');
      $('#searchProgress').hidden = true;
      $$('.more-head button, .more-foot button').forEach((button) => { button.disabled = false; });
    }
  }
}

/* Rows are added and removed; the row the reader looks at stays where it is. */
function changeRows(change) {
  const box = $('#tableWrap');
  const rows = $$('#eventRows tr.clickable-row');
  const top = box.getBoundingClientRect().top;
  const seen = rows.find((row) => row.getBoundingClientRect().bottom > top);
  const before = seen?.getBoundingClientRect().top;
  change(rows);
  const columns = visibleColumns().length;
  $('#eventRows .more-head')?.remove();
  const head = moreHead(columns);
  if (head) $('#eventRows').prepend(head);
  $('#eventRows .more-foot').replaceWith(moreFoot(columns));
  if (seen?.isConnected) box.scrollTop += seen.getBoundingClientRect().top - before;
  watchHead(head);
}

async function loadMore() {
  if (!loadMoreMode() || state.loadingPart || !state.more || !state.parts.length) return;
  const f = state.applied || readFilters();
  const cursor = state.nextCursor;
  const got = await readPart(f, cursor, Number(f.size));
  if (!got) return;
  const columns = visibleColumns();
  const colors = rowColors();
  changeRows((rows) => {
    const end = state.partFirst + state.shown;
    state.parts.length = end;
    if (got.events.length) {
      state.parts.push({ cursor, count: got.events.length });
      const number = baseRow() + state.events.length;
      $('#eventRows .more-foot').before(...got.events.map((event, i) => listRow(event, number + i + 1, columns, colors)));
      state.events.push(...got.events);
      state.shown += 1;
    }
    state.nextCursor = got.next; state.more = got.more;
    if (state.shown > MORE_PARTS) {             // the oldest part leaves the page
      const { count } = state.parts[state.partFirst];
      rows.slice(0, count).forEach((row) => row.remove());
      state.events.splice(0, count);
      state.partFirst += 1; state.shown -= 1;
    }
  });
  renderMeta(false);
  readAhead(f);
}

async function loadPrevious() {
  if (!loadMoreMode() || state.loadingPart || !state.partFirst) return;
  const f = state.applied || readFilters();
  const part = state.parts[state.partFirst - 1];
  const got = await readPart(f, part.cursor, part.count);
  if (!got) return;
  const columns = visibleColumns();
  const colors = rowColors();
  changeRows((rows) => {
    part.count = got.events.length;
    state.partFirst -= 1; state.shown += 1;
    const number = baseRow();
    rows[0].before(...got.events.map((event, i) => listRow(event, number + i + 1, columns, colors)));
    state.events.unshift(...got.events);
    if (state.shown > MORE_PARTS) {             // the newest part leaves; "Load more" reads it again
      const last = state.parts[state.partFirst + state.shown - 1];
      rows.slice(rows.length - last.count).forEach((row) => row.remove());
      state.events.splice(state.events.length - last.count, last.count);
      state.shown -= 1;
      state.nextCursor = last.cursor; state.more = true;
    }
  });
  renderMeta(false);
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
function findPlace(f, row, anchor, at) {
  const params = pageParams(f, 1, null);
  params.set('row', String(row));
  if (at) params.set('at', String(at));
  if (anchor) params.set('anchor', JSON.stringify(anchor));
  return api(`/api/events/place?${params}`);
}

/* "Page 3": the number is edited in place; Enter goes there, Escape or leaving puts it back. */
function showPageNumber(busy) {
  const current = String(state.page + 1);
  const number = h('span', { id: 'pageNumber', class: 'page-number', contenteditable: busy ? 'false' : 'true', role: 'textbox',
    inputmode: 'numeric', spellcheck: 'false', 'aria-label': 'Page number' }, current);
  number.addEventListener('input', () => { if (/\D/.test(number.textContent) || number.textContent.length > 6) number.textContent = number.textContent.replace(/\D/g, '').slice(0, 6); });
  number.addEventListener('blur', () => { number.textContent = current; });
  number.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') number.blur();
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const page = Number(number.textContent);
    number.blur();
    if (page >= 1 && page !== Number(current)) goToRow((page - 1) * Number(readFilters().size) + 1);
  });
  $('#pageInfo').replaceChildren('Page ', number);
}

async function goToRow(wanted) {
  const f = state.applied || readFilters();
  const step = scrollMode() ? Scroller.CHUNK : Number(f.size);
  const byLog = state.numbered;      // filtered: "#" means the number in the whole list
  // New events move the numbers. A jump counts from the log as it is now, for finding and showing alike.
  if (byLog) state.numberAnchor = null;
  if (!byLog && !f.q && scrollMode() && Scroller.indexed()) { Scroller.show(wanted); return; }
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
        place = await findPlace(filters, 0, null, byLog ? wanted : null);
        if (!current()) return;
        if (place.done) break;                       // only while a large log is counted for the first time
        progress(`Counting events… ${formatNumber(place.total)}`);
        await new Promise((resolve) => { setTimeout(resolve, 300); });
      }
      if (byLog && place.numbers) state.numberAnchor = place.numbers;
      number = byLog && place.found !== null ? place.found + 1 : Math.min(wanted, place.total);
      if (number) place = { ...(await findPlace(filters, Math.floor((number - 1) / step) * step, place.anchor)), total: place.total };
    } else {
      // Search text has to be read; never further than the number of matches, when that is known.
      if (!byLog && matches.active && !matches.busy && !matches.failed) number = Math.min(wanted, matches.count);
      let cursor = null, found = 0;
      while (found < number) {
        const params = pageParams(f, 1, cursor);
        params.set('step', String(step));
        params.set('want', String(number - found));
        if (byLog) { params.set('at', String(wanted)); if (state.numberAnchor) params.set('anchor', JSON.stringify(state.numberAnchor)); }
        const data = await api(`/api/events/positions?${params}`);
        if (!current()) return;
        cursors.push(...data.cursors);
        found += data.matched; cursor = data.next_cursor;
        if (data.numbers) state.numberAnchor = data.numbers;
        if (data.done || data.reached) break;
        progress(`Searching the text up to #${formatNumber(number)} · ${formatNumber(found)}`);
      }
      number = Math.min(number, found);
    }
  } catch (error) { toast(friendly(error), 'error'); giveUp(); return; }
  if (!current()) return;
  if (!number) { toast('There are no events in this list.', 'info'); giveUp(); return; }
  if (byLog) {
    const at = () => Number($('#eventRows tr.is-target td.row-number')?.textContent.replace(/,/g, ''));
    setTimeout(() => { if (at() && at() < wanted) toast(`#${formatNumber(wanted)} is not in this list. It ends at #${formatNumber(at())}.`, 'info'); }, 300);
  }
  if (!byLog && number < wanted) toast(`The list ends at #${formatNumber(number)}.`, 'info');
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
  markNear($$('#eventRows tr.clickable-row'), number - 1 - page * step);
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
    if (state.applied?.q && !state.events.length && !state.searching) {
      $('#searchInput').value = '';
      toast('The search had no results, so it was cleared.', 'info');
      startOver();
    } else $('#searchInput').value = state.applied?.q || '';
    goToRow(wanted);
    showMatchCase();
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
  state.numberAnchor = null; state.numbered = false;
  loadPage(); loadTimeline(moving); if (!moving) loadCounts(); loadMatches();
}

/* ---------- the chart can be hidden; the choice is remembered ---------- */
function setupChartToggle() {
  const button = $('#chartToggle');
  const show = (on, animate = false) => {
    const panel = $('#timelinePanel');
    panel.getAnimations().forEach((a) => a.cancel());
    const slide = [{ height: '0px', opacity: 0, overflow: 'hidden' }, { height: `${panel.offsetHeight || 140}px`, opacity: 1, overflow: 'hidden' }];
    if (!animate || !moves()) panel.hidden = !on;
    else if (on) { panel.hidden = false; slide[1].height = `${panel.offsetHeight}px`; panel.animate(slide, { duration: 220, easing: 'ease-out' }); }
    else panel.animate(slide.reverse(), { duration: 180, easing: 'ease-in' }).onfinish = () => { panel.hidden = true; };
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Hide the chart' : 'Show the chart';
  };
  show(safeStorage((s) => s.getItem('eventChart')) !== 'off');
  button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    show(on, true);
    safeStorage((s) => s.setItem('eventChart', on ? 'on' : 'off'));
  });
}

/* ---------- chart height: drag the line under it, or use the arrow keys ---------- */
function setupChartResize() {
  const grip = $('#chartGrip'), chart = $('#eventTimeline');
  const set = (pixels) => {
    const height = Math.max(36, Math.min(140, Math.round(pixels)));
    chart.style.height = chart.style.minHeight = `${height}px`;
    grip.setAttribute('aria-valuenow', height);
    return height;
  };
  set(stored('eventChartHeight', 52));
  grip.addEventListener('dblclick', () => $('#chartToggle').click());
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

/* The alert's row can be far down the list: count to it, then go there. */
async function showMarked() {
  let cursor = null, before = 0;
  try {
    for (let step = 0; step < 40 && state.marked; step += 1) {
      const data = await api(`/api/events?${pageParams(state.applied, 500, cursor)}`);
      const at = data.events.findIndex((e) => String(e.record_id) === state.marked.record && e.time === state.marked.time);
      if (at >= 0) { await goToRow(before + at + 1); return; }
      if (!data.more) return;
      before += data.events.length; cursor = data.next_cursor;
    }
  } catch (error) { toast(friendly(error), 'error'); }
}

/* Leaving the page keeps the list; coming back shows it again without a new search. */
const pageKey = () => `${safeStorage((s) => s.getItem('eventPaging'))}&${pageParams(state.applied || readFilters(), $('#pageSize').value, null)}`;
function keepPage() {
  const scroll = scrollMode() ? Scroller.keep() : null;
  if (!scroll && (scrollMode() || state.searching || !state.events.length)) { sessionStorage.removeItem('keptPage'); return; }
  const { page, cursors, offsets, events, nextCursor, more, capped, scanned, numbered, numberAnchor, numberTotal, parts, partFirst, shown } = state;
  try { sessionStorage.setItem('keptPage', JSON.stringify(scroll ? { key: pageKey(), scroll, numbered, numberAnchor, numberTotal } : { key: pageKey(), top: $('#tableWrap').scrollTop, page, cursors, offsets, events, nextCursor, more, capped, scanned, parts, partFirst, shown })); } catch (error) { /* too large: searched again next time */ }
}
function restorePage(link) {
  if (link.has('alert') || link.has('record') || performance.getEntriesByType('navigation')[0]?.type === 'reload') return false;
  try {
    const { key, top, scroll, ...kept } = JSON.parse(sessionStorage.getItem('keptPage'));
    if (key !== pageKey() || Boolean(scroll) !== scrollMode()) return false;
    if (scroll) {
      state.applied = scroll.filters;
      Object.assign(state, kept);
      renderColorKey(); applyTint($('.event-table'), $('#filterForm').dataset.colorStrength);
      Scroller.restore(scroll);
      return true;
    }
    Object.assign(state, kept);
    state.highlight = state.highlight || parseTerms($('#searchInput').value);
  } catch (error) { return false; }
  renderTable(); renderMeta(false);
  $('#tableWrap').scrollTop = top;
  return true;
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
        state.marked = { record: String(data.event.record_id), time: data.event.time };
        showTimeInputs(); openTimeBox(false); syncUrl(); state.applied = readFilters(); history.replaceState(null, '', `${location.pathname}${location.search}`);
        state.cursors = [null]; state.page = 0; loadPage().then(showMarked); loadTimeline(); loadMatches();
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
  // "Aa" writes case: in front of the text, so saved searches and exports keep it
  $('#matchCase').addEventListener('click', () => {
    const box = $('#searchInput');
    box.value = /^\s*case:/i.test(box.value) ? box.value.replace(/^\s*case:\s*/i, '') : `case: ${box.value}`;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    showMatchCase();
    box.focus();
  });
  $('#searchInput').addEventListener('input', showMatchCase);
  ['typeFilter', 'pageSize', 'atTime', 'atTol', 'fromTime', 'toTime'].forEach((id) => $(`#${id}`).addEventListener('change', () => startOver()));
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
  setupChartControls();
  let width = innerWidth;       // a new width needs a different number of bars
  addEventListener('resize', debounce(() => { if (innerWidth !== width) { width = innerWidth; loadTimeline(); } }, 300));
  $('#resetFilters').addEventListener('click', () => { state.marked = null; chartRange = null; $('#filterForm').reset(); writeFilters({}); startOver(); });
  $('#refreshEvents').addEventListener('click', () => startOver());
  // "Load more", "End" and messages stay in the middle of what is in view, however wide the table is
  new ResizeObserver(() => $('#tableWrap').style.setProperty('--view-width', `${$('#tableWrap').clientWidth}px`)).observe($('#tableWrap'));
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
  if (!restorePage(deepLink)) loadPage();
  loadTimeline(); loadCounts(); loadMatches();
  addEventListener('pagehide', keepPage);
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
  showPending();
  markFields();
}

/* The waiting search, shown in the details panel so nothing has to be closed to see it. */
function showPending() {
  $('#pendingText').textContent = $('#searchInput').value;
  $('#pendingSearch').hidden = false;
}
