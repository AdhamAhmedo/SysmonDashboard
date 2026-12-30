/* Sysmon Dashboard - shared helpers. No external libraries, no inline scripts (strict CSP). */
'use strict';

const EVENT_NAMES = {
  1: 'Process Create', 2: 'File Creation Time Changed', 3: 'Network Connection',
  4: 'Sysmon Service State Changed', 5: 'Process Terminate', 6: 'Driver Loaded', 7: 'Image (DLL) Loaded',
  8: 'Remote Thread Created', 9: 'Raw Disk Read', 10: 'Process Access', 11: 'File Created',
  12: 'Registry Object Created/Deleted', 13: 'Registry Value Set', 14: 'Registry Key/Value Renamed',
  15: 'File Stream Created', 16: 'Sysmon Configuration Changed', 17: 'Pipe Created', 18: 'Pipe Connected',
  19: 'WMI Filter', 20: 'WMI Consumer', 21: 'WMI Consumer Binding', 22: 'DNS Query',
  23: 'File Deleted (saved copy)', 24: 'Clipboard Changed', 25: 'Process Tampering',
  26: 'File Deleted (no copy)', 27: 'Executable File Blocked', 28: 'File Shredding Blocked',
  29: 'Executable File Detected', 255: 'Sysmon Error',
};

const EVENT_TAGS = {
  1: 'ProcessCreate', 2: 'FileCreateTime', 3: 'NetworkConnect', 5: 'ProcessTerminate', 6: 'DriverLoad', 7: 'ImageLoad',
  8: 'CreateRemoteThread', 9: 'RawAccessRead', 10: 'ProcessAccess', 11: 'FileCreate', 12: 'RegistryEvent', 13: 'RegistryEvent',
  14: 'RegistryEvent', 15: 'FileCreateStreamHash', 17: 'PipeEvent', 18: 'PipeEvent', 19: 'WmiEvent', 20: 'WmiEvent', 21: 'WmiEvent',
  22: 'DnsQuery', 23: 'FileDelete', 24: 'ClipboardChange', 25: 'ProcessTampering', 26: 'FileDeleteDetected',
  27: 'FileBlockExecutable', 28: 'FileBlockShredding', 29: 'FileExecutableDetected',
};

const CATEGORY_LABELS = {
  process: 'Programs starting/stopping', network: 'Network and DNS', file: 'Files', registry: 'Registry',
  system: 'Sysmon itself (service, config, errors)', other: 'Drivers, DLLs, pipes, WMI, other',
};

const GLOSSARY = {
  sysmon: 'Sysmon is a free Microsoft tool that records what happens on Windows: programs starting, network connections, file changes and more. This dashboard reads those records.',
  event: 'An event is one recorded action, such as "a program started" or "a file was created".',
  eventId: 'Every kind of event has a number. For example 1 = a program started, 3 = a network connection, 11 = a file was created, 22 = a DNS (website name) lookup.',
  rule: 'A rule tells the dashboard what to look for. When an event matches the rule, an alert is created.',
  alert: 'An alert is a notice that a recorded event matched one of your rules. It is a reason to take a look, not proof that something is wrong.',
  condition: 'A condition compares one detail of an event (a "field", such as the program name) with a value you type.',
  config: 'The Sysmon configuration is an XML file that tells Sysmon which events to record and which to skip.',
  includeExclude: 'Include = record ONLY events that match. Exclude = record everything EXCEPT events that match.',
  andOr: 'AND = every condition must match. OR = any one condition is enough.',
  severity: 'How serious a match is. It only changes how alerts are labelled and sorted.',
  monitor: 'While this program is running, it checks for new events every 30 seconds and creates alerts for matches.',
  draft: 'The draft is the copy of the configuration you edit here. Saving it does not change Sysmon. Only "Apply to Sysmon" does.',
  ruleName: 'This name is written into every event the rule records (the RuleName field), so you can see later which rule caused an event.',
  field: 'A field is one piece of information inside an event, for example Image (the program) or DestinationPort (the network port).',
};

/* ---------- tiny DOM helpers ---------- */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/* A color rule on a line: a row color, a text color, or both. Without a text color, black or white
   letters are used, whichever reads better on the row color. */
function paintRow(node, paint) {
  node.classList.remove('painted-row', 'painted-text');
  if (!paint.row) {
    if (paint.text) { node.classList.add('painted-text'); node.style.setProperty('--paint', paint.text); }
    return;
  }
  const strength = (paint.strength ?? 100) / 100;
  const behind = [15, 27, 44];        // the panel behind the color
  const light = [1, 3, 5].map((at, i) => (parseInt(paint.row.slice(at, at + 2), 16) * strength + behind[i] * (1 - strength)) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  node.classList.add('painted-row');
  node.style.setProperty('--paint', paint.row);
  node.style.setProperty('--strength', `${strength * 100}%`);
  node.style.setProperty('--ink', paint.text || (light > 0.179 ? '#000' : '#fff'));
}

/* Settings > Events view: row size and column borders, on every events table. */
function applyView() {
  const view = safeStorage((s) => JSON.parse(s.getItem('eventView'))) || {};
  document.documentElement.dataset.rows = view.rows || '';
  document.documentElement.dataset.borders = view.borders ? 'on' : '';
}
applyView();
document.addEventListener('DOMContentLoaded', () => {
  const rows = document.getElementById('viewRows');
  if (!rows) return;
  const borders = document.getElementById('viewBorders'), preview = document.getElementById('viewPreview');
  const apply = document.getElementById('viewApply');
  const show = () => {
    preview.dataset.rows = rows.value; preview.dataset.borders = borders.checked ? 'on' : '';
    const now = document.documentElement.dataset;
    apply.hidden = rows.value === (now.rows || '') && borders.checked === (now.borders === 'on');
  };
  rows.value = document.documentElement.dataset.rows;
  borders.checked = document.documentElement.dataset.borders === 'on';
  show();
  rows.addEventListener('change', show);
  borders.addEventListener('change', show);
  document.getElementById('viewApply').addEventListener('click', () => {
    safeStorage((s) => s.setItem('eventView', JSON.stringify({ rows: rows.value, borders: borders.checked })));
    applyView();
    show();
    toast('View applied.', 'success');
  });
});

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (['value', 'checked', 'disabled', 'hidden', 'selected', 'htmlFor', 'type', 'title', 'multiple', 'readOnly'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

function helpTip(key) {
  const text = GLOSSARY[key] || key;
  return h('span', { class: 'help-tip', tabindex: '0', role: 'note', 'aria-label': text, 'data-tip': text }, '?');
}

/* ---------- formatting ---------- */
function eventTypeName(id) { return EVENT_NAMES[Number(id)] || `Event ${id}`; }
/* Windows events carry their own name: their numbers mean something else than Sysmon numbers. */
function typeName(event) { return event.type_name || eventTypeName(event.id); }
function formatNumber(value) { return value === null || value === undefined ? '—' : Number(value).toLocaleString(); }

function parseTime(value) {
  if (!value) return null;
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!match) return null;
  const ms = (match[3] || '0').slice(0, 3).padEnd(3, '0');
  const date = new Date(`${match[1]}T${match[2]}.${ms}${match[4] || 'Z'}`);
  return Number.isNaN(date.getTime()) ? null : date;
}
function formatTime(value) {
  const date = parseTime(value);
  return date ? date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' }) : (value || '—');
}
function relativeTime(value) {
  const date = value instanceof Date ? value : parseTime(value);
  if (!date) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}
function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/* ---------- API client ---------- */
class ApiError extends Error {
  constructor(message, status, kind, data) { super(message); this.status = status; this.kind = kind; this.data = data; }
}

async function api(url, { method = 'GET', body, form } = {}) {
  const options = { method, headers: {} };
  if (body !== undefined) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
  if (form) options.body = form;
  let response;
  try { response = await fetch(url, options); }
  catch (error) { throw new ApiError('Cannot reach the dashboard. Is the program still running?', 0, 'network'); }
  let data = null;
  try { data = await response.json(); } catch (error) { /* not JSON */ }
  if (!response.ok || (data && data.success === false)) {
    throw new ApiError((data && data.message) || `The request failed (${response.status}).`, response.status, data && data.kind, data);
  }
  return data;
}

/* Whatever goes wrong, people see a plain sentence, never code or a function name. */
function friendly(error) {
  if (error instanceof ApiError) return error.message;
  console.error(error);   // the technical detail stays in the browser's developer console
  return 'Something went wrong. Reload the page and try again.';
}

let lastProblemToast = 0;
function reportUnexpected(error) {
  console.error(error);
  if (Date.now() - lastProblemToast < 5000) return;
  lastProblemToast = Date.now();
  toast('Something went wrong. Reload the page and try again.', 'error');
}
window.addEventListener('error', (event) => reportUnexpected(event.error || event.message));
window.addEventListener('unhandledrejection', (event) => { if (!(event.reason instanceof ApiError)) reportUnexpected(event.reason); });

const EVENT_ERROR_HELP = {
  access_denied: 'Close the dashboard, open a terminal with "Run as administrator", and start it again. (Alternative: add your Windows account to the "Event Log Readers" group.)',
  not_found: 'Install Sysmon with a configuration first. The Configuration page has a step-by-step guide.',
  tool_missing: 'The dashboard reads events with the Windows tool wevtutil, which only exists on Windows.',
  timeout: 'The log is very large. Try a shorter time range or an event type filter.',
};
function eventErrorHelp(kind) { return EVENT_ERROR_HELP[kind] || ''; }

/* ---------- toasts ---------- */
function toast(message, type = 'info') {
  const host = $('#toastHost');
  if (!host) return;
  const node = h('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' }, message);
  host.append(node);
  while (host.children.length > 3) host.firstElementChild.remove();     // fast clicks must not fill the screen
  setTimeout(() => node.remove(), type === 'error' ? 8000 : 4500);
}

/* ---------- accessible confirmation dialog ---------- */
function confirmAction({ title, message, details, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'modal', 'aria-labelledby': 'confirmTitle' });
    const finish = (result) => { dialog.close(); dialog.remove(); resolve(result); };
    dialog.append(
      h('h2', { id: 'confirmTitle' }, title),
      h('p', { class: 'muted' }, message),
      ...(details ? [h('ul', { class: 'plain-list' }, details.map((line) => h('li', null, line)))] : []),    // append() prints "null"
      h('div', { class: 'modal-actions' },
        h('button', { class: 'button button-secondary', type: 'button', onClick: () => finish(false) }, cancelLabel),
        h('button', { class: `button ${danger ? 'button-danger' : 'button-primary'}`, type: 'button', onClick: () => finish(true) }, confirmLabel)),
    );
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(false); });
    document.body.append(dialog);
    dialog.showModal();
    $('.button-secondary', dialog).focus();
  });
}

function showTextDialog(title, text, note) {
  const dialog = h('dialog', { class: 'modal modal-wide', 'aria-labelledby': 'textDialogTitle' });
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.append(
    h('h2', { id: 'textDialogTitle' }, title),
    note ? h('p', { class: 'muted' }, note) : null,
    h('pre', { class: 'raw-xml dialog-pre', tabindex: '0' }, text || '(empty)'),
    h('div', { class: 'modal-actions' }, h('button', { class: 'button button-primary', type: 'button', onClick: close }, 'Close')),
  );
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  document.body.append(dialog);
  dialog.showModal();
}

/* ---------- tooltips: one layer on <body>, so no panel can clip them ---------- */
function initTooltips() {
  const bubble = h('div', { id: 'tipBubble', class: 'tip-bubble', role: 'tooltip', hidden: true });
  document.body.append(bubble);
  const hide = () => { bubble.hidden = true; };
  const show = (target) => {
    // Inside an open dialog, or the dialog covers the text.
    const home = target.closest('dialog') || document.body;
    if (bubble.parentElement !== home) home.append(bubble);
    bubble.textContent = target.dataset.tip || '';
    bubble.style.left = '0px';
    bubble.style.top = '0px';
    bubble.hidden = false;
    const rect = target.getBoundingClientRect();
    const margin = 8;
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const left = Math.max(margin, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - margin));
    let top = rect.top - height - margin;
    if (top < margin) top = rect.bottom + margin;   // not enough room above: show below
    bubble.style.left = `${Math.round(left)}px`;
    bubble.style.top = `${Math.round(top)}px`;
  };
  const tipOf = (event) => (event.target && event.target.closest ? event.target.closest('.help-tip') : null);
  document.addEventListener('mouseover', (event) => { const t = tipOf(event); if (t) show(t); });
  document.addEventListener('mouseout', (event) => { if (tipOf(event)) hide(); });
  document.addEventListener('focusin', (event) => { const t = tipOf(event); if (t) show(t); });
  document.addEventListener('focusout', (event) => { if (tipOf(event)) hide(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
}

/* ---------- date/time inputs (the browser shows local time; the server wants UTC) ---------- */
function pad2(n) { return String(n).padStart(2, '0'); }
function toLocalInput(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}
/* For an end ("To") time, endOfSecond makes 13:34:42 mean "through 13:34:42.999", as people expect. */
function localInputToIso(value, endOfSecond = false) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() + (endOfSecond ? 999 : 0)).toISOString();
}
function formatDuration(seconds) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minute${Math.round(seconds / 60) === 1 ? '' : 's'}`;
  return `${(seconds / 3600).toFixed(1)} hours`;
}

/* ---------- a ⋯ menu that opens above everything, so scrolling tables never clip it ---------- */
let openKebab = null;
function closeKebab(focus) {
  if (!openKebab) return;
  const { popover, button } = openKebab;
  popover.remove(); button.setAttribute('aria-expanded', 'false');
  if (focus) button.focus();
  openKebab = null;
}
document.addEventListener('click', (e) => { if (openKebab && !openKebab.popover.contains(e.target) && !openKebab.button.contains(e.target)) closeKebab(false); });
window.addEventListener('resize', () => closeKebab(false));
window.addEventListener('scroll', () => closeKebab(false), true);

/* items: a function returning [{label, onClick, danger}] or {separator: true} */
function kebab(items, { label = 'More actions', className = '' } = {}) {
  const button = h('button', { class: `kebab-button ${className}`, type: 'button', 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, '⋯');
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (openKebab && openKebab.button === button) { closeKebab(true); return; }
    closeKebab(false);
    const list = (typeof items === 'function' ? items() : items).filter(Boolean);
    const popover = h('div', { class: 'menu-popover kebab-popover', role: 'menu', 'aria-label': label },
      list.map((item) => item.separator ? h('hr') : h('button', { class: `menu-item ${item.danger ? 'danger' : ''}`, role: 'menuitem', type: 'button',
        onClick: (e) => { e.stopPropagation(); closeKebab(false); item.onClick(); } }, item.label)));
    document.body.append(popover);
    const rect = button.getBoundingClientRect();
    popover.style.left = '0px'; popover.style.top = '0px';
    const left = Math.max(8, Math.min(rect.right - popover.offsetWidth, window.innerWidth - popover.offsetWidth - 8));
    const below = rect.bottom + 6 + popover.offsetHeight <= window.innerHeight - 8;
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(below ? rect.bottom + 6 : Math.max(8, rect.top - popover.offsetHeight - 6))}px`;
    button.setAttribute('aria-expanded', 'true');
    openKebab = { popover, button };
    const first = $('button', popover);
    if (first) first.focus();
    popover.addEventListener('keydown', (e) => {
      const buttons = $$('button', popover);
      const at = buttons.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(at + 1) % buttons.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(at - 1 + buttons.length) % buttons.length].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeKebab(true); }
      else if (e.key === 'Tab') closeKebab(false);
    });
  });
  return button;
}

/* ---------- misc ---------- */
function debounce(fn, delay = 400) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) { button.dataset.label = button.textContent; button.disabled = true; if (label) button.textContent = label; button.setAttribute('aria-busy', 'true'); }
  else { button.disabled = false; button.removeAttribute('aria-busy'); if (button.dataset.label) button.textContent = button.dataset.label; }
}

function downloadText(filename, text, type = 'application/xml') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = h('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeStorage(action) { try { return action(window.localStorage); } catch (error) { return null; } }

function severityBadge(level) { return h('span', { class: `severity ${level}` }, level); }

/* ---------- a button that opens/closes a small popover menu ---------- */
function bindMenu(button, menu) {
  const close = (focus) => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); if (focus) button.focus(); };
  button.addEventListener('click', () => { const open = menu.hidden; menu.hidden = !open; button.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) close(false); });
  button.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(true); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(true); });
  menu.addEventListener('click', (e) => { if (e.target.closest('.menu-item, a')) close(false); });
  return close;
}

/* ---------- navigation + help menu ---------- */
function initNavigation() {
  const toggle = $('#navToggle');
  const links = $('#navLinks');
  if (toggle && links) {
    toggle.addEventListener('click', () => { const open = links.classList.toggle('open'); toggle.setAttribute('aria-expanded', String(open)); });
  }
  const button = $('#helpButton');
  const menu = $('#helpMenu');
  if (!button || !menu) return;
  const close = (focus) => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); if (focus) button.focus(); };
  button.addEventListener('click', () => { const open = menu.hidden; menu.hidden = !open; button.setAttribute('aria-expanded', String(open)); if (open) $('a', menu).focus(); });
  document.addEventListener('click', (event) => { if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) close(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { if (!menu.hidden) close(true); if (links) { links.classList.remove('open'); } } });
}

/* A closed button that opens a list of checkboxes: choose none (= everything) or several. */
function multiPicker(host) {
  if (!host) return null;
  const summary = h('summary', { class: 'select-control' });
  const menu = h('div', { class: 'multi-menu' });
  const details = h('details', { class: 'multi' }, summary, menu);
  const boxes = () => $$('input', menu);
  const values = () => boxes().filter((b) => b.checked).map((b) => b.value);
  const label = () => {
    const chosen = boxes().filter((b) => b.checked);
    summary.textContent = !chosen.length ? host.dataset.all : (chosen.length === 1 ? chosen[0].nextSibling.textContent : `${chosen.length} chosen`);
    summary.setAttribute('aria-label', `${host.dataset.label}: ${summary.textContent}`);
  };
  const changed = () => { label(); host.dispatchEvent(new Event('change')); };
  host.replaceChildren(details);
  document.addEventListener('click', (e) => { if (!host.contains(e.target)) details.open = false; });
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && details.open) { details.open = false; summary.focus(); e.stopPropagation(); } });
  label();
  return {
    values,
    setOptions(options) {
      menu.replaceChildren(h('button', { class: 'button button-ghost button-small', type: 'button', onClick: () => { boxes().forEach((b) => { b.checked = false; }); changed(); } }, 'Clear'),
        ...options.map((o) => h('label', null, h('input', { type: 'checkbox', value: o.value, onChange: changed }), h('span', null, o.label))));
      label();
    },
    setCounts(counts) {
      boxes().forEach((b) => {
        const parent = b.parentNode;
        $$('.pick-count', parent).forEach((old) => old.remove());
        if (counts.has(b.value)) parent.append(h('span', { class: 'pick-count' }, formatNumber(counts.get(b.value))));
      });
    },
    set(list) { boxes().forEach((b) => { b.checked = list.includes(b.value); }); label(); },
  };
}
/* "category:x" and "event_id:n" choices as request parameters. */
function addTypeParams(params, values) {
  const groups = {};
  values.forEach((v) => { const [key, value] = v.split(':'); if (value) (groups[key] = groups[key] || []).push(value); });
  Object.entries(groups).forEach(([key, list]) => params.set(key, list.join(',')));
  return params;
}

/* Row color strength, 0 to 100. Strong colors get white text so that it stays readable. */
function applyTint(table, strength) {
  if (!table) return;
  const mix = 6 + Math.round(Number(strength ?? 30) * 0.46);      // 6% to 52% of the source color
  table.style.setProperty('--tint', `${mix}%`);
  table.classList.toggle('strong-tint', mix >= 18);
}

function showMonitoring(monitoring) {
  const dot = $('#globalStatusDot');
  const text = $('#globalStatusText');
  if (!dot || !text) return;
  dot.className = `status-dot ${monitoring.level === 'warning' ? '' : monitoring.level}`;
  if (text.textContent !== monitoring.label) text.textContent = monitoring.label;
  $('#globalStatus').title = monitoring.detail;
}

async function refreshGlobalStatus() {
  try {
    showMonitoring((await api('/api/settings/sysmon-status')).monitoring);
  } catch (error) {
    showMonitoring({ level: 'offline', label: 'Dashboard offline', detail: 'The dashboard does not answer.' });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initNavigation();
  initTooltips();
  refreshGlobalStatus();
  setInterval(refreshGlobalStatus, 60000);
});

/* A menu never reaches past the screen: it gets the room below its top edge and scrolls inside. */
function fitMenu(menu) {
  menu.style.maxHeight = '';
  const top = menu.getBoundingClientRect().top;
  if (!menu.hidden && top >= 0) menu.style.maxHeight = `${Math.max(120, window.innerHeight - top - 8)}px`;
}
new MutationObserver((changes) => changes.forEach((c) => { if (c.target.classList.contains('menu-popover')) fitMenu(c.target); }))
  .observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
window.addEventListener('resize', () => document.querySelectorAll('.menu-popover:not([hidden])').forEach(fitMenu));

/* One readable tooltip for everything with a title, in place of the browser's own. */
(() => {
  let box, owner, timer;
  const hide = () => {
    clearTimeout(timer);
    if (owner && !owner.hasAttribute('title')) owner.setAttribute('title', owner.dataset.tip);
    owner = null;
    if (box) box.hidden = true;
  };
  /* The text is already on screen, in full. Icons (with a text for screen readers only) keep theirs. */
  const flat = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const isCut = (node) => node && node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1;
  const onlyRepeats = (node, text) => {
    if (node.querySelector('.sr-only')) return false;
    const inside = [node, ...node.querySelectorAll('*')];
    return inside.some((el) => flat(el.textContent) === flat(text)) && !inside.some(isCut) && !isCut(node.parentElement);
  };
  document.addEventListener('pointerover', (e) => {
    const target = e.target.closest?.('[title]');
    if (!target || target === owner) { if (owner && !owner.contains(e.target)) hide(); return; }
    hide();
    if (!target.title) return;
    owner = target;
    target.dataset.tip = target.title;
    target.removeAttribute('title');
    timer = setTimeout(() => {
      if (!owner?.isConnected || onlyRepeats(owner, owner.dataset.tip)) return;
      if (!box) { box = document.createElement('div'); box.className = 'tooltip'; box.setAttribute('role', 'tooltip'); }
      (owner.closest('dialog') || document.body).append(box);
      box.textContent = owner.dataset.tip;
      box.hidden = false;
      const at = owner.getBoundingClientRect(), size = box.getBoundingClientRect();
      box.style.left = `${Math.max(6, Math.min(window.innerWidth - size.width - 6, at.left + (at.width - size.width) / 2))}px`;
      box.style.top = `${at.bottom + size.height + 12 > window.innerHeight ? Math.max(6, at.top - size.height - 8) : at.bottom + 8}px`;
    }, 350);
  });
  document.addEventListener('pointerout', (e) => { if (owner && !owner.contains(e.relatedTarget)) hide(); });
  ['pointerdown', 'keydown', 'scroll'].forEach((type) => document.addEventListener(type, hide, true));
})();

/* A name field that already has text: it is selected, ready to be replaced. */
document.addEventListener('focusin', (e) => { if (e.target.matches?.('#archiveName, #renameName')) e.target.select(); });
