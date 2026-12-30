'use strict';

const META_FIELDS = ['id', 'process', 'details', 'computer'];
const S = { rules: [], operators: [], schemaEvents: [], templates: [], categories: [], library: [], alerts: [], selected: new Set(),
            editingIndex: -1, editing: null, scopeIds: [], windowsLogs: [], logs: [], tab: 'alerts' };

/* ---------- tabs ---------- */
function showTab(name) {
  S.tab = name;
  const onAlerts = name === 'alerts';        // 'library' is the deleted rules view, inside the Rules tab
  ['alerts', 'rules'].forEach((key) => {
    const active = (key === 'alerts') === onAlerts;
    $(`#tab-${key}`).classList.toggle('active', active);
    $(`#tab-${key}`).setAttribute('aria-selected', String(active));
  });
  ['alerts', 'rules', 'library'].forEach((key) => { $(`#panel-${key}`).hidden = key !== name; });
  $('#checkWrap').hidden = !onAlerts;
  $('#moreAlerts').hidden = !onAlerts;
  $('#moreRules').hidden = onAlerts;
  $('#newRule').hidden = onAlerts;
  if (name === 'alerts') loadHistory();
  history.replaceState(null, '', name === 'alerts' ? location.pathname : `#${name}`);
}

/* ---------- rules ---------- */
async function saveRules(newRules, message) {
  const data = await api('/api/alerts/rules', { method: 'PUT', body: { rules: newRules } });
  S.rules = data.rules;
  renderRules();
  loadLibrary();
  if (message) toast(message, 'success');
}

function describeCondition(c) {
  const label = (S.operators.find((o) => o.name === c.operator) || { label: c.operator }).label.replace(/ \(.*\)$/, '');
  return `${c.field} ${label} “${c.value}”`;
}

const SOURCE_LABELS = { sysmon: 'Sysmon', windows: 'Windows', both: 'Sysmon and Windows' };
const logLabel = (name) => (S.windowsLogs.find((l) => l.name === name) || { label: name }).label;

function typeLabel(id, source) {
  if (source !== 'windows' && EVENT_NAMES[id]) return `${id} · ${EVENT_NAMES[id]}`;
  const found = S.windowsLogs.flatMap((l) => l.events).find((e) => e.id === id);
  return `${id} · ${found ? found.name : 'Event'}`;
}

function describeRule(rule) {
  return [SOURCE_LABELS[rule.source || 'sysmon'], (rule.logs || []).map(logLabel).join(', '),
    rule.event_ids.length ? rule.event_ids.map((i) => typeLabel(i, rule.source)).join(', ') : 'All event types',
    rule.threshold ? `${rule.threshold.count} or more in ${rule.threshold.minutes} min` : '',
    rule.repeat_minutes ? `once per program every ${rule.repeat_minutes} min` : ''].filter(Boolean).join(' · ');
}

function renderRules() {
  $('#countRules').textContent = S.rules.length ? String(S.rules.length) : '';
  const enabled = S.rules.filter((r) => r.enabled).length;
  $('#rulesSummary').textContent = S.rules.length ? `${S.rules.length} rules, ${enabled} turned on` : '';
  const items = S.rules.length ? S.rules.map((rule, index) => {
    const joiner = rule.match === 'all' ? ' AND ' : ' OR ';
    const scope = describeRule(rule);
    const toggleId = `toggle-${rule.id}`;
    return h('div', { class: `rule-item ${rule.enabled ? '' : 'disabled'}` },
      h('div', { class: 'rule-main' },
        h('div', { class: 'rule-title' }, h('strong', null, rule.name), severityBadge(rule.severity)),
        rule.description ? h('small', null, rule.description) : null,
        h('small', null, scope),
        h('small', { class: 'rule-conditions' }, (rule.conditions.map(describeCondition).join(joiner) || 'No conditions')
          + ((rule.exceptions || []).length ? ` · except when ${rule.exceptions.map(describeCondition).join(' OR ')}` : ''))),
      h('div', { class: 'rule-item-actions' },
        h('label', { class: 'switch', htmlFor: toggleId },
          h('input', { type: 'checkbox', id: toggleId, checked: rule.enabled, 'aria-label': `Rule “${rule.name}” is ${rule.enabled ? 'on' : 'off'}`, onChange: (e) => toggleRule(index, e.target.checked) }),
          h('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => openEditor(index) }, 'Edit'),
        h('button', { class: 'button button-ghost button-small', type: 'button', onClick: () => deleteRule(index) }, 'Delete')));
  }) : [h('div', { class: 'empty-state' }, 'No rules yet. Use “+ New rule”; ready-made rules are under “From library…”.')];
  $('#rulesList').replaceChildren(...items);
}

async function toggleRule(index, enabled) {
  try { await saveRules(S.rules.map((r, i) => (i === index ? { ...r, enabled } : r)), enabled ? 'Rule turned on.' : 'Rule turned off.'); }
  catch (error) { toast(friendly(error), 'error'); renderRules(); }
}

async function deleteRule(index) {
  const rule = S.rules[index];
  const ok = await confirmAction({ title: 'Delete this rule?', message: `“${rule.name}” moves to Deleted rules, where you can restore it. Alerts it already created are kept.`, confirmLabel: 'Delete rule', danger: true });
  if (!ok) return;
  try { await saveRules(S.rules.filter((_, i) => i !== index), 'Rule moved to Deleted rules.'); } catch (error) { toast(friendly(error), 'error'); }
}

/* ---------- rule editor ---------- */
function fieldNamesForScope() {
  const names = new Set(META_FIELDS);
  const wanted = new Set(S.scopeIds.map(Number));
  S.schemaEvents.forEach((e) => { if (!wanted.size || e.ids.some((id) => wanted.has(id))) e.fields.forEach((f) => names.add(f.name)); });
  return [...names].sort();
}

function conditionRow(c) {
  const operatorSelect = h('select', { class: 'select-control cond-operator', 'aria-label': 'Operator' },
    S.operators.map((o) => h('option', { value: o.name, selected: o.name === (c.operator || 'contains') }, o.label)));
  return h('div', { class: 'condition-row' },
    h('div', { class: 'cell' }, h('input', { class: 'text-control cond-field', list: 'fieldSuggestions', value: c.field || '', placeholder: 'Field, e.g. Image *', 'aria-label': 'Field', 'aria-required': 'true', maxlength: 64 })),
    operatorSelect, h('div', { class: 'cell' }, h('input', { class: 'text-control cond-value', value: c.value || '', placeholder: 'Value *', 'aria-label': 'Value', 'aria-required': 'true', maxlength: 500 })),
    h('button', { class: 'remove-condition', type: 'button', 'aria-label': 'Remove this condition', onClick: (e) => { e.currentTarget.parentElement.remove(); checkRule(); } }, '×'));
}

function renderTypeChoices() {
  const source = $('#ruleSource').value;
  const option = (id, name) => h('option', { value: id }, `${id} · ${name}`);
  const sysmon = Object.entries(EVENT_NAMES).map(([id, name]) => option(id, name));
  const windows = S.windowsLogs.map((l) => h('optgroup', { label: l.label }, l.events.map((e) => option(e.id, e.name))));
  $('#scopeSelect').replaceChildren(h('option', { value: '' }, 'Add an event type…'),
    ...(source === 'windows' ? [] : sysmon), ...(source === 'sysmon' ? [] : windows));
  $('#logField').hidden = source === 'sysmon';
  $('#logChips').replaceChildren(...S.logs.map((name) => h('span', { class: 'chip' }, logLabel(name),
    h('button', { type: 'button', 'aria-label': `Remove log ${logLabel(name)}`, onClick: () => { S.logs = S.logs.filter((x) => x !== name); renderTypeChoices(); } }, '×'))));
}

/* "Save rule" waits for the required fields; a field that was left empty says so beside it. */
function fieldError(input, text) {
  const id = input.dataset.errorId || (input.dataset.errorId = `error-${(S.errorCount = (S.errorCount || 0) + 1)}`);
  let note = document.getElementById(id);
  const show = Boolean(text && input.dataset.left);
  input.setAttribute('aria-invalid', String(show));
  if (!show) { note?.remove(); input.removeAttribute('aria-describedby'); return; }
  if (!note) { note = h('small', { class: 'field-error', id }); input.after(note); }
  note.textContent = text;
  input.setAttribute('aria-describedby', id);
}
function checkRule() {
  const typed = S.scopeIds.length > 0;      // with event types chosen, a condition may stay empty
  let complete = Boolean($('#ruleName').value.trim());
  fieldError($('#ruleName'), complete ? '' : 'Give the rule a name.');
  const rows = $$('.condition-row', $('#conditionsList'));
  rows.forEach((row, index) => {
    const field = $('.cond-field', row), value = $('.cond-value', row);
    const needed = !typed || field.value.trim() || value.value.trim();
    fieldError(field, needed && !field.value.trim() ? 'Type a field name.' : '');
    fieldError(value, needed && !value.value.trim() ? 'Type a value.' : '');
    if (needed && !(field.value.trim() && value.value.trim())) complete = false;
    $('.remove-condition', row).style.visibility = index ? '' : 'hidden';     // the first one stays
  });
  // an exception is optional, but not half of one
  $$('.condition-row', $('#exceptionsList')).forEach((row) => {
    const field = $('.cond-field', row), value = $('.cond-value', row);
    const started = Boolean(field.value.trim() || value.value.trim());
    fieldError(field, started && !field.value.trim() ? 'Type a field name.' : '');
    fieldError(value, started && !value.value.trim() ? 'Type a value.' : '');
    if (started && !(field.value.trim() && value.value.trim())) complete = false;
  });
  $('#ruleForm button[type=submit]').disabled = !complete;
}
/* What was typed or chosen; an empty condition row is not a change. */
const typedRule = () => { const rule = readEditor(); rule.conditions = rule.conditions.filter((c) => c.field || c.value); return JSON.stringify(rule); };
const rowValues = (list) => $$('.condition-row', $(list)).map((row) => ({ field: $('.cond-field', row).value.trim(), operator: $('.cond-operator', row).value, value: $('.cond-value', row).value.trim() }));
const ruleChanged = () => typedRule() !== S.opened;
/* Closing with changes asks first. */
async function leaveEditor() {
  if (ruleChanged() && !(await confirmAction({ title: 'Discard your changes?', message: 'The rule is not saved.', confirmLabel: 'Discard', cancelLabel: 'Stay', danger: true }))) return false;
  closeEditor();
  return true;
}

function renderScope() {
  $('#scopeChips').replaceChildren(...S.scopeIds.map((id) => h('span', { class: 'chip' }, typeLabel(id, $('#ruleSource').value),
    h('button', { type: 'button', 'aria-label': `Remove event type ${id}`, onClick: () => { S.scopeIds = S.scopeIds.filter((x) => x !== id); renderScope(); } }, '×'))));
  $('#fieldSuggestions').replaceChildren(...fieldNamesForScope().map((n) => h('option', { value: n })));
  if ($('#editorPanel').open) checkRule();
}

function openEditor(index, preset) {
  showTab('rules');
  S.editingIndex = index;
  S.editing = preset || (index >= 0 ? S.rules[index] : { name: '', severity: 'medium', match: 'all', description: '', event_ids: [], conditions: [{}], enabled: true });
  $('#ruleSource').value = S.editing.source || 'sysmon';
  S.logs = [...(S.editing.logs || [])];
  $('#thresholdCount').value = S.editing.threshold ? S.editing.threshold.count : '';
  $('#thresholdMinutes').value = S.editing.threshold ? S.editing.threshold.minutes : '';
  $('#repeatMinutes').value = S.editing.repeat_minutes || '';
  renderTypeChoices();
  $('#editorTitle').textContent = index >= 0 ? 'Edit rule' : 'New rule';
  $('#ruleName').value = S.editing.name || '';
  $('#ruleSeverity').value = S.editing.severity || 'medium';
  $('#ruleMatch').value = S.editing.match || 'all';
  $('#ruleDescription').value = S.editing.description || '';
  S.scopeIds = [...(S.editing.event_ids || [])];
  renderScope();
  $('#conditionsList').replaceChildren(...(S.editing.conditions.length ? S.editing.conditions : [{}]).map(conditionRow));
  $('#exceptionsList').replaceChildren(...(S.editing.exceptions || []).map(conditionRow));
  $('#ruleError').hidden = true;
  $$('#ruleForm .field-error').forEach((note) => note.remove());
  delete $('#ruleName').dataset.left;
  checkRule();
  S.opened = typedRule();
  const e = S.editing;
  $('#moreOptions').open = Boolean(e.description || e.threshold || e.repeat_minutes || (e.event_ids || []).length || e.match === 'any');
  $('#fromLibrary').hidden = index >= 0;
  if (!$('#editorPanel').open) $('#editorPanel').showModal();
  $('.rule-body').scrollTop = 0;
  $('#ruleName').focus();
}

function closeEditor() { $('#editorPanel').close(); S.editing = null; }

function readEditor() {
  return {
    ...(S.editing && S.editing.id ? { id: S.editing.id } : {}),
    name: $('#ruleName').value.trim(), severity: $('#ruleSeverity').value, match: $('#ruleMatch').value, description: $('#ruleDescription').value.trim(),
    source: $('#ruleSource').value, logs: $('#ruleSource').value === 'sysmon' ? [] : S.logs,
    threshold: $('#thresholdCount').value || $('#thresholdMinutes').value ? { count: $('#thresholdCount').value, minutes: $('#thresholdMinutes').value } : null,
    repeat_minutes: $('#repeatMinutes').value || null,
    event_ids: S.scopeIds, enabled: S.editing ? S.editing.enabled !== false : true,
    conditions: rowValues('#conditionsList').filter((c) => c.field || c.value || !S.scopeIds.length),
    exceptions: rowValues('#exceptionsList').filter((c) => c.field || c.value),
  };
}

async function submitRule(event) {
  event.preventDefault();
  const rule = readEditor();
  const box = $('#ruleError');
  const problem = !rule.name ? 'Give the rule a name.' : (rule.conditions.some((c) => !c.field || !c.value) ? 'Every condition needs a field and a value.' : '');
  if (problem) { box.textContent = problem; box.hidden = false; return; }
  try { await saveRules(S.editingIndex >= 0 ? S.rules.map((r, i) => (i === S.editingIndex ? rule : r)) : [...S.rules, rule], 'Rule saved.'); closeEditor(); }
  catch (error) { box.textContent = friendly(error); box.hidden = false; }
}

/* ---------- ready-made rule library ---------- */
function openTemplates() {
  const dialog = h('dialog', { class: 'modal modal-wide', 'aria-labelledby': 'tplTitle' });
  const close = () => { dialog.close(); dialog.remove(); };
  const search = h('input', { class: 'text-control', type: 'search', placeholder: 'Search rules…', 'aria-label': 'Search rules' });
  const category = h('select', { class: 'select-control', 'aria-label': 'Category' }, h('option', { value: '' }, 'All categories'), S.categories.map((c) => h('option', { value: c }, c)));
  const list = h('div', { class: 'template-list' });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = S.templates.filter((t) => (!category.value || t.category === category.value) && (!q || `${t.name} ${t.description} ${t.mitre.join(' ')}`.toLowerCase().includes(q)));
    const added = new Set(S.rules.map((r) => r.name.toLowerCase()));
    let lastCategory = '';
    const rows = [];
    items.forEach((t) => {
      if (t.category !== lastCategory) { rows.push(h('h3', { class: 'template-category' }, t.category)); lastCategory = t.category; }
      const preset = { source: t.source, logs: t.logs, threshold: t.threshold, repeat_minutes: t.repeat_minutes, exceptions: t.exceptions, name: t.name, severity: t.severity, match: t.match, description: t.description, event_ids: t.event_ids, conditions: t.conditions, enabled: true };
      rows.push(h('div', { class: 'template-item' },
        h('div', null, h('strong', null, t.name), ' ', severityBadge(t.severity), ' ', t.mitre.map((m) => h('span', { class: 'badge' }, m)),
          h('small', null, t.description), h('small', { class: 'requires' }, `Needs: ${t.requires}`)),
        added.has(t.name.toLowerCase()) ? h('span', { class: 'muted' }, 'Added') : h('div', { class: 'template-actions' },
          h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => { close(); openEditor(-1, preset); } }, 'Edit first'),
          h('button', { class: 'button button-primary button-small', type: 'button', onClick: async () => {
            try { await saveRules([...S.rules, preset], `“${t.name}” added.`); draw(); } catch (error) { toast(friendly(error), 'error'); } } }, 'Add'))));
    });
    list.replaceChildren(...(rows.length ? rows : [h('div', { class: 'empty-state' }, 'No rules match.')]));
  };
  search.addEventListener('input', draw);
  category.addEventListener('change', draw);
  dialog.append(h('h2', { id: 'tplTitle' }, `Rule library (${S.templates.length} rules)`),
    h('div', { class: 'modal-filters' }, search, category), list,
    h('div', { class: 'modal-actions' }, h('button', { class: 'button button-primary', type: 'button', onClick: close }, 'Close')));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.body.append(dialog);
  draw();
  dialog.showModal();
  search.focus();
}

/* ---------- alerts ---------- */
function applyBulkBar() {
  $('#selectAll').hidden = !S.alerts.length;
  $('#bulkBar').hidden = S.selected.size === 0;
  $('#bulkCount').textContent = `${S.selected.size} selected`;
  $('#selectAll').checked = S.alerts.length > 0 && S.alerts.every((a) => S.selected.has(a.id));
}

const statusChip = (status) => h('span', { class: `status-chip ${status}` }, status);

function renderAlerts() {
  const archived = false;
  const rows = S.alerts.length ? S.alerts.slice(0, S.shown).map((a, index) => {
    const row = h('tr', { class: 'clickable-row', tabindex: '0', 'aria-label': `${a.severity} alert: ${a.rule_name}. Press Enter to open the event.` },
      h('td', { class: 'check-cell' }, h('input', { type: 'checkbox', checked: S.selected.has(a.id), 'aria-label': `Select alert ${a.rule_name}`,
        onClick: (e) => e.stopPropagation(), onChange: (e) => { if (e.target.checked) S.selected.add(a.id); else S.selected.delete(a.id); applyBulkBar(); } })),
      h('td', { class: 'row-number' }, formatNumber(index + 1)),
      h('td', { class: 'event-time' }, formatTime(a.event_time)),
      h('td', null, severityBadge(a.severity)), h('td', null, statusChip(a.status || 'new')),
      h('td', null, a.rule_name, a.has_evidence ? [' ', h('span', { class: 'badge', title: 'Related events saved' }, 'evidence')] : null),
      h('td', { class: 'event-summary-cell', title: a.summary }, h('span', { class: 'event-id' }, a.event_id), ' ', a.log ? [h('span', { class: 'badge' }, a.log), ' '] : null, a.summary));
    row.addEventListener('click', () => openAlert(index));
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); openAlert(index); } });
    return row;
  }) : [h('tr', null, h('td', { colspan: 7, class: 'empty-cell' }, archived ? 'The archive is empty.' : 'No alerts match. New events that match your rules appear here.'))];
  $('#historyRows').replaceChildren(...rows);   // replaced in one step, so the page does not jump
  applyBulkBar();
}

/* The alert's rule, opened with an exception for the program already filled in. Nothing is saved yet. */
function addException(alert, event) {
  const index = S.rules.findIndex((rule) => rule.id === alert.rule_id);
  if (index < 0) { toast('The rule of this alert no longer exists.', 'info'); return; }
  openEditor(index);
  if ($$('.condition-row', $('#exceptionsList')).length >= 10) { toast('This rule already has 10 exceptions.', 'info'); return; }
  // the program that acted: its full path, so that a copy of the name elsewhere still alerts
  const fields = event?.fields || {};
  const field = ['SourceImage', 'Image', 'NewProcessName', 'ProcessName'].find((name) => fields[name] && fields[name] !== '-');
  if (field && (S.rules[index].exceptions || []).some((c) => c.field === field && c.value.toLowerCase() === fields[field].toLowerCase())) {
    toast('This rule already has that exception.', 'info');
    return;
  }
  const row = conditionRow(field ? { field, operator: 'equals', value: fields[field] } : {});
  $('#exceptionsList').append(row);
  checkRule();
  if (!field) toast('This event names no program. Fill in the exception yourself.', 'info');
  $('.cond-value', row).focus();
}

function openAlert(index) {
  const archived = false;
  EventDetail.open({
    items: S.alerts.map((a) => ({ id: a.event_id, alert_id: a.id, record_id: a.record_id, source: a.channel })), index,
    load: async (item) => { const data = await api(`/api/alert/${item.alert_id}/event`); if (archived && data.alert) data.alert.archived = true; return data; },
    onAlertChanged: () => loadHistory(),
  });
}

/* Every alert is loaded; rows are drawn in steps while scrolling. */
function moreRows() {
  if (!$('#panel-alerts').hidden && (S.shown || 0) < S.alerts.length && window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 600) {
    S.shown += 200;
    renderAlerts();
  }
}

async function loadHistory() {
  try {
    const params = new URLSearchParams({ limit: '5000' });
    if ($('#severityFilter').value) params.set('severity', $('#severityFilter').value);
    if ($('#statusFilter').value) params.set('status', $('#statusFilter').value);
    const data = await api(`/api/alerts/history?${params}`);
    S.alerts = data.alerts;
    S.shown = S.shown || 200;
    S.total = data.overview.total;
    const live = data.overview;
    $('#countAlerts').textContent = live.by_status.new ? `${live.by_status.new} new` : (live.total ? String(live.total) : '');
    $('#historySummary').textContent = S.alerts.length
      ? `${formatNumber(S.alerts.length)} shown of ${formatNumber(live.total)}` : '';
    S.selected = new Set([...S.selected].filter((id) => S.alerts.some((a) => a.id === id)));
    renderAlerts();
  } catch (error) { $('#historyRows').replaceChildren(h('tr', null, h('td', { colspan: 7, class: 'empty-cell' }, friendly(error)))); }
}

async function bulk(status) {
  try { const r = await api('/api/alerts/status', { method: 'POST', body: { ids: [...S.selected], status } }); toast(`${r.changed} alerts updated.`, 'success'); S.selected.clear(); loadHistory(); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function bulkDelete() {
  const ids = [...S.selected];
  const ok = await confirmAction({ title: ids.length > 1 ? `Delete ${ids.length} alerts?` : 'Delete this alert?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
  if (!ok) return;
  try { const r = await api('/api/alerts/delete', { method: 'POST', body: { ids } }); toast(`${r.deleted} deleted.`, 'success'); S.selected.clear(); loadHistory(); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function archiveAlerts(ids) {
  if (!ids && !S.total) { toast('There are no alerts to archive.', 'info'); return; }
  try {
    const folder = await chooseArchive({ title: ids ? `Archive ${ids.length} alerts` : 'Archive all alerts', allowNew: true });
    if (folder === null) return;
    const r = await archivePost({ action: 'archive', folder, ids });
    toast(`${r.moved} alerts moved to the archive.`, 'success'); S.selected.clear(); loadHistory();
  } catch (error) { toast(friendly(error), 'error'); }
}

async function deleteArchive() {
  const ok = await confirmAction({ title: 'Delete the archive permanently?', message: 'Archived alerts and their saved events will be deleted for good. This cannot be undone. Export them first if you may need them.', confirmLabel: 'Delete permanently', danger: true });
  if (!ok) return;
  try { const r = await api('/api/alerts/history?permanent=true', { method: 'DELETE' }); toast(r.message, 'success'); loadHistory(); } catch (error) { toast(friendly(error), 'error'); }
}

async function scan(limit, button) {
  setBusy(button, true, 'Checking…');
  try {
    const data = await api('/api/alerts/scan', { method: 'POST', body: { limit } });
    toast(`Checked ${formatNumber(data.scanned)} events: ${formatNumber(data.new_alerts)} new alert${data.new_alerts === 1 ? '' : 's'}.${data.problems.length ? ` ${data.problems.join(' ')}` : ''}`, data.problems.length ? 'info' : 'success');
    loadHistory();
  } catch (error) { toast(`${friendly(error)} ${eventErrorHelp(error.kind)}`, 'error'); }
  finally { setBusy(button, false); }
}

/* ---------- library of deleted rules ---------- */
async function restoreFromLibrary(entry) {
  try { const r = await api('/api/alerts/library/restore', { method: 'POST', body: { lib_id: entry.lib_id } }); S.rules = r.rules; renderRules(); toast('Rule restored.', 'success'); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function removeFromLibrary(entry) {
  if (!(await confirmAction({ title: 'Remove this deleted rule?', message: 'This copy of the rule will be deleted for good.', confirmLabel: 'Remove', danger: true }))) return;
  try { await api(`/api/alerts/library/${entry.lib_id}`, { method: 'DELETE' }); loadLibrary(); } catch (error) { toast(friendly(error), 'error'); }
}

async function loadLibrary() {
  try {
    const data = await api('/api/alerts/library');
    S.library = data.library;
    $('#countLibrary').textContent = S.library.length ? String(S.library.length) : '';
    const items = S.library.length ? S.library.map((entry) => h('div', { class: 'rule-item' },
      h('div', { class: 'rule-main' }, h('div', { class: 'rule-title' }, h('strong', null, entry.rule.name), severityBadge(entry.rule.severity)),
        h('small', null, `${entry.reason === 'deleted' ? 'Deleted' : 'Saved'} ${formatTime(entry.saved_at)}`),
        h('small', null, describeRule(entry.rule)),
        h('small', { class: 'rule-conditions' }, entry.rule.conditions.map(describeCondition).join(entry.rule.match === 'all' ? ' AND ' : ' OR '))),
      h('div', { class: 'rule-item-actions' },
        h('button', { class: 'button button-primary button-small', type: 'button', onClick: () => restoreFromLibrary(entry) }, 'Restore'),
        h('button', { class: 'button button-ghost button-small', type: 'button', onClick: () => removeFromLibrary(entry) }, 'Remove'))))
      : [h('div', { class: 'empty-state' }, 'Nothing here. Rules you delete are kept here.')];
    $('#libraryList').replaceChildren(...items);
  } catch (error) { /* shown elsewhere */ }
}

async function importRules(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const form = new FormData();
  form.append('file', file);
  try {
    const r = await api('/api/alerts/rules/import', { method: 'POST', form });
    S.rules = r.rules;
    renderRules();
    toast(`${r.added} added, ${r.skipped_duplicates} already present${r.invalid.length ? `, ${r.invalid.length} invalid` : ''}.`, r.invalid.length ? 'info' : 'success');
    showTab('rules');
  } catch (error) { toast(friendly(error), 'error'); }
}

/* A light and the time of the last check; the details are on hover (and read by screen readers). */
function showMonitor(state, short, full) {
  const chip = $('#monitorStatus');
  chip.className = `monitor-chip is-${state}`;
  chip.title = full;
  chip.replaceChildren(h('span', { class: `status-dot ${state === 'on' ? 'online' : (state === 'error' ? 'offline' : '')}`, 'aria-hidden': 'true' }),
    h('span', { 'aria-hidden': 'true' }, short), h('span', { class: 'sr-only' }, full));
}

async function loadMonitor() {
  try {
    const m = await api('/api/alerts/monitor');
    if (!m.running) { showMonitor('off', 'Monitor off', 'Background monitor is off. Alerts are only created by “Check past events”.'); return; }
    if (m.last_error) { showMonitor('error', 'Monitor error', `Monitor could not read events: ${m.last_error}`); return; }
    showMonitor('on', m.last_run ? `Last check ${relativeTime(m.last_run)}` : 'Starting…',
      `Monitor on. Checks every ${m.interval_seconds} s.${m.windows_logs.length ? ` Windows logs: ${m.windows_logs.join(', ')}.` : ''}`);
  } catch (error) { showMonitor('error', 'Monitor error', friendly(error)); }
}

document.addEventListener('DOMContentLoaded', async () => {
  bindMenu($('#checkButton'), $('#checkMenu'));
  bindMenu($('#moreButton'), $('#moreMenu'));
  $$('#checkMenu [data-scan]').forEach((b) => b.addEventListener('click', () => scan(Number(b.dataset.scan), $('#checkButton'))));
  ['alerts', 'rules'].forEach((k) => $(`#tab-${k}`).addEventListener('click', () => showTab(k)));
  $('#newRule').addEventListener('click', () => openEditor(-1));

  $('#showDeleted').addEventListener('click', () => { $('#moreMenu').hidden = true; $('#moreButton').setAttribute('aria-expanded', 'false'); showTab('library'); });
  $('#backToRules').addEventListener('click', () => showTab('rules'));
  $('#cancelRule').addEventListener('click', leaveEditor);
  $('#ruleForm').addEventListener('input', checkRule);
  $('#ruleForm').addEventListener('focusout', (e) => { if (e.target.matches('#ruleName, .cond-field, .cond-value')) { e.target.dataset.left = '1'; checkRule(); } });
  addEventListener('beforeunload', (e) => { if ($('#editorPanel').open && ruleChanged()) e.preventDefault(); });
  $('#editorPanel').addEventListener('cancel', (e) => { e.preventDefault(); leaveEditor(); });
  $('#fromLibrary').addEventListener('click', async () => { if (await leaveEditor()) openTemplates(); });
  $('#ruleForm').addEventListener('submit', submitRule);
  $('#addException').addEventListener('click', () => { $('#exceptionsList').append(conditionRow({})); checkRule(); });
  $('#addCondition').addEventListener('click', () => { $('#conditionsList').append(conditionRow({})); checkRule(); });
  window.addEventListener('scroll', moreRows, { passive: true });
  $('#severityFilter').addEventListener('change', loadHistory);
  $('#statusFilter').addEventListener('change', loadHistory);
  $('#bulkArchive').addEventListener('click', () => archiveAlerts(S.selected.size === S.total ? null : [...S.selected]));   // null: all, as "Archive all" did
  $('#deleteArchive').addEventListener('click', deleteArchive);
  $('#importRules').addEventListener('change', importRules);
  $$('[data-bulk]').forEach((b) => b.addEventListener('click', () => bulk(b.dataset.bulk)));
  $('#bulkDelete').addEventListener('click', bulkDelete);
  $('#selectAll').addEventListener('change', (e) => { S.alerts.forEach((a) => (e.target.checked ? S.selected.add(a.id) : S.selected.delete(a.id))); renderAlerts(); });
  $('#keepCopy').addEventListener('change', async (e) => {
    const box = e.target;
    if (!box.checked && !await confirmAction({ title: 'Stop saving event copies?', message: 'Windows removes old events when a log is full. Without a copy, an older alert may have no event details, and an investigation may be incomplete.', confirmLabel: 'Stop saving', danger: true })) { box.checked = true; return; }
    try { await api('/api/alerts/settings', { method: 'PUT', body: { keep_event_copy: box.checked } }); toast(box.checked ? 'Alerts will keep a copy of their event.' : 'New alerts will not keep a copy of their event.', 'success'); }
    catch (error) { toast(friendly(error), 'error'); box.checked = !box.checked; }
  });
  const scope = $('#scopeSelect');
  $('#ruleSource').addEventListener('change', () => { if ($('#ruleSource').value === 'sysmon') S.scopeIds = S.scopeIds.filter((id) => EVENT_NAMES[id]); renderTypeChoices(); renderScope(); });
  $('#logSelect').addEventListener('change', (e) => { if (e.target.value && !S.logs.includes(e.target.value)) S.logs.push(e.target.value); e.target.value = ''; renderTypeChoices(); });
  scope.addEventListener('change', () => { const id = Number(scope.value); if (id && !S.scopeIds.includes(id)) { S.scopeIds.push(id); renderScope(); } scope.value = ''; });
  $('#sevHelp').append(helpTip('severity'));
  $('#matchHelp').append(helpTip('andOr'));
  $('#scopeHelp').append(helpTip('eventId'));
  $('#conditionHelp').append(helpTip('condition'));
  $('#exceptHelp').append(helpTip('No alert when any one of these lines matches the event.'));

  try {
    const [rules, schema, templates, settings] = await Promise.all([api('/api/alerts/rules'), api('/api/settings/schema'), api('/api/alerts/templates'), api('/api/alerts/settings')]);
    S.windowsLogs = rules.windows_logs;
    $('#logSelect').append(...rules.windows_logs.map((l) => h('option', { value: l.name }, l.label)));
    S.rules = rules.rules; S.operators = rules.operators; S.schemaEvents = schema.events; S.templates = templates.templates; S.categories = templates.categories;
    $('#keepCopy').checked = settings.keep_event_copy;
  } catch (error) { toast(friendly(error), 'error'); }
  const asked = new URLSearchParams(location.search);     // links from the Overview
  for (const [name, select] of [['severity', '#severityFilter'], ['status', '#statusFilter']]) {
    if ($$(`${select} option`).some((o) => o.value === asked.get(name))) $(select).value = asked.get(name);
  }
  renderRules();
  loadLibrary();
  loadHistory();
  loadMonitor();
  const hash = location.hash.slice(1);
  if (['rules', 'library'].includes(hash)) showTab(hash);
  if (hash.startsWith('except=')) {          // "Add exception" chosen on another page
    const id = encodeURIComponent(hash.slice(7));
    history.replaceState(null, '', '#rules');
    try { const data = await api(`/api/alert/${id}/event`); addException(data.alert, data.event); } catch (error) { toast(friendly(error), 'error'); }
  }
  window.addEventListener('hashchange', () => { const to = location.hash.slice(1); showTab(['rules', 'library'].includes(to) ? to : 'alerts'); });
  // refresh quietly: never while something is open, selected or being typed
  setInterval(() => {
    if (!document.hidden && !EventDetail.isOpen() && !$('dialog[open]') && !S.selected.size) { loadMonitor(); loadHistory(); }     // the tab count stays current
  }, 10000);
});
