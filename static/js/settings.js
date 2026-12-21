'use strict';

const S = {
  saved: '',          // content currently saved as the draft
  schema: [],         // event types for the Rule Builder (from the server)
  status: null,       // Sysmon status
  backups: [],
  summary: [],        // event sections of the editor content (from the last validation)
  validateToken: 0,
  valid: true,
};
const editor = () => $('#xmlEditor');
const isDirty = () => editor().value !== S.saved;

/* ---------- draft state + validation ---------- */
function updateDraftState() {
  const dirty = isDirty();
  $('#draftState').textContent = dirty ? 'You have unsaved changes.' : 'Saved. This draft has not changed Sysmon.';
  $('#saveDraft').disabled = !dirty;
  $('#revertDraft').disabled = !dirty;
  const lines = editor().value.split('\n').length;
  $('#editorMeta').textContent = `${formatNumber(lines)} lines · ${formatNumber(editor().value.length)} characters`;
}

function renderValidation(result) {
  S.valid = result.valid;
  S.summary = result.summary || [];
  const pill = $('#validityPill');
  pill.className = `status-pill ${result.valid ? 'ok' : 'bad'}`;
  pill.textContent = result.valid ? (result.warnings.length ? `Valid · ${result.warnings.length} warning${result.warnings.length === 1 ? '' : 's'}` : 'Valid') : `${result.errors.length} problem${result.errors.length === 1 ? '' : 's'}`;
  const box = clear($('#validationBox'));
  if (result.errors.length) box.append(h('div', { class: 'notice notice-error' }, h('strong', null, 'Fix these before saving:'), h('ul', { class: 'plain-list' }, result.errors.map((e) => h('li', null, e)))));
  if (result.warnings.length) box.append(h('div', { class: 'notice notice-warning' }, h('strong', null, 'Worth a look:'), h('ul', { class: 'plain-list' }, result.warnings.map((w) => h('li', null, w)))));
  if (result.valid && !result.warnings.length) box.append(h('div', { class: 'notice notice-success' }, 'The structure and rules look valid. Sysmon does the final check when you apply the configuration.'));

  const body = clear($('#summaryRows'));
  if (!result.summary.length) { body.append(h('tr', null, h('td', { colspan: 5, class: 'empty-cell' }, result.valid ? 'This configuration contains no event rules.' : 'Fix the problems above to see the summary.'))); return; }
  const order = { 'Logs everything': 0 };
  [...result.summary].sort((a, b) => (a.behavior.includes('nothing') - b.behavior.includes('nothing')) || a.ids[0] - b.ids[0] || (order[a.behavior] ?? 1) - (order[b.behavior] ?? 1))
    .forEach((s) => body.append(h('tr', { class: s.behavior.includes('nothing') ? 'row-off' : '' },
      h('td', null, s.label), h('td', null, h('span', { class: 'event-id' }, s.ids.join(', '))),
      h('td', null, s.behavior), h('td', null, String(s.rules)), h('td', null, s.volume))));
}

async function validateNow() {
  const token = ++S.validateToken;
  try {
    const result = await api('/api/settings/validate', { method: 'POST', body: { content: editor().value } });
    if (token === S.validateToken) renderValidation(result);
  } catch (error) { if (token === S.validateToken) toast(friendly(error), 'error'); }
}
const validateSoon = debounce(validateNow, 500);

function setEditor(content, message) {
  editor().value = content;
  updateDraftState();
  validateNow();
  if (message) toast(message, 'success');
}

async function saveDraft() {
  if (!S.valid) { toast('Fix the problems listed below the editor before saving.', 'error'); return false; }
  const button = $('#saveDraft');
  setBusy(button, true, 'Saving…');
  try {
    const result = await api('/api/settings/config', { method: 'PUT', body: { content: editor().value } });
    S.saved = editor().value;
    toast(result.message + (result.backup ? ' The previous version was backed up.' : ''), 'success');
    await Promise.all([loadBackups(), loadApplied()]);
    return true;
  } catch (error) {
    toast(error.data && error.data.errors ? 'The draft has problems and was not saved. See the list below the editor.' : friendly(error), 'error');
    return false;
  } finally { setBusy(button, false); updateDraftState(); }
}

async function discardChanges() {
  if (!(await confirmAction({ title: 'Discard your changes?', message: 'The editor will go back to the last saved draft.', confirmLabel: 'Discard changes', danger: true }))) return;
  setEditor(S.saved);
}

async function confirmReplaceIfDirty(what) {
  if (!isDirty()) return true;
  return confirmAction({ title: 'Replace unsaved changes?', message: `You have unsaved changes in the editor. ${what} will replace them.`, confirmLabel: 'Replace', danger: true });
}

/* ---------- templates, import, export, format ---------- */
async function loadTemplate() {
  const name = $('#templateSelect').value;
  if (!name) { toast('Choose a template first.', 'error'); return; }
  if (!(await confirmReplaceIfDirty('The template'))) return;
  try { const data = await api(`/api/settings/templates/${encodeURIComponent(name)}`); setEditor(data.content, 'Template loaded into the editor. Click “Save draft” to keep it.'); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function importFile(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (!(await confirmReplaceIfDirty('The imported file'))) return;
  const form = new FormData();
  form.append('file', file);
  try { const data = await api('/api/settings/import', { method: 'POST', form }); setEditor(data.content, data.message); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function formatXml() {
  try { const data = await api('/api/settings/format', { method: 'POST', body: { content: editor().value } }); setEditor(data.content); toast('Layout tidied.', 'success'); }
  catch (error) { toast(friendly(error), 'error'); }
}

/* ---------- Rule Builder ---------- */
const builder = { event: null };

function currentEvent() { return S.schema.find((e) => e.tag === $('#bEvent').value) || S.schema[0]; }

function conditionOptionsFor(eventDef, fieldName) {
  const field = eventDef && eventDef.fields.find((f) => f.name === fieldName);
  if (field) return field.conditions;
  return ['is', 'is not', 'is any', 'contains', 'contains any', 'contains all', 'excludes', 'excludes any', 'excludes all', 'begin with', 'not begin with', 'end with', 'not end with'];
}

function labelFor(condition) { return (S.conditionLabels && S.conditionLabels[condition]) || condition; }

function builderRow() {
  const eventDef = currentEvent();
  const fieldSelect = h('select', { class: 'select-control b-field', 'aria-label': 'Field' },
    eventDef.fields.map((f) => h('option', { value: f.name }, f.name)), h('option', { value: '__custom' }, 'Other field…'));
  const customInput = h('input', { class: 'text-control b-custom', placeholder: 'Field name', 'aria-label': 'Custom field name', hidden: true, maxlength: 64 });
  const conditionSelect = h('select', { class: 'select-control b-condition', 'aria-label': 'Condition' });
  const valueInput = h('input', { class: 'text-control b-value', placeholder: 'Value', 'aria-label': 'Value', maxlength: 1000 });
  const refresh = () => {
    const custom = fieldSelect.value === '__custom';
    customInput.hidden = !custom;
    const name = custom ? '' : fieldSelect.value;
    const previous = conditionSelect.value;
    clear(conditionSelect);
    conditionOptionsFor(eventDef, name).forEach((c) => conditionSelect.append(h('option', { value: c, selected: c === previous }, labelFor(c))));
    const multi = /\bany\b|\ball\b/.test(conditionSelect.value);
    valueInput.placeholder = multi ? 'Separate values with ;  (a;b;c)' : (conditionSelect.value === 'image' ? 'Program name or path, e.g. powershell.exe' : 'Value');
  };
  fieldSelect.addEventListener('change', refresh);
  conditionSelect.addEventListener('change', refresh);
  refresh();
  const row = h('div', { class: 'config-condition' }, fieldSelect, customInput, conditionSelect, valueInput,
    h('button', { class: 'remove-condition', type: 'button', 'aria-label': 'Remove this condition', onClick: () => { if ($$('.config-condition').length > 1) row.remove(); } }, '×'));
  return row;
}

function resetBuilderRows() { clear($('#bConditions')).append(builderRow()); }

function updateEventNote() {
  const e = currentEvent();
  const ids = e.ids.length > 1 ? `Event IDs ${e.ids.join(', ')}` : `Event ID ${e.ids[0]}`;
  $('#bEventNote').textContent = `${e.help} (${ids}; ${e.volume} volume.)`;
}

async function addRule() {
  const box = $('#bError');
  box.hidden = true;
  const conditions = $$('.config-condition').map((row) => {
    const field = $('.b-field', row).value;
    const custom = field === '__custom';
    return { field: custom ? $('.b-custom', row).value.trim() : field, condition: $('.b-condition', row).value, value: $('.b-value', row).value.trim(), custom };
  });
  if (conditions.some((c) => !c.field || !c.value)) { box.textContent = 'Every condition needs a field and a value.'; box.hidden = false; return; }
  const rule = { event: currentEvent().tag, onmatch: $('input[name="bMode"]:checked').value, logic: $('#bLogic').value, name: $('#bName').value.trim(), conditions };
  const button = $('#bAdd');
  setBusy(button, true, 'Adding…');
  try {
    const data = await api('/api/settings/add-rule', { method: 'POST', body: { content: editor().value, rule } });
    setEditor(data.content, data.message);
    resetBuilderRows();
    $('#bName').value = '';
    $('#editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { box.textContent = friendly(error); box.hidden = false; }
  finally { setBusy(button, false); }
}

/* ---------- Sysmon status, setup, apply ---------- */
function copyButton(text) {
  return h('button', { class: 'button button-secondary button-small', type: 'button', onClick: async () => { try { await navigator.clipboard.writeText(text); toast('Copied.', 'success'); } catch (e) { toast('Copy is not available here. Select the text and copy it manually.', 'error'); } } }, 'Copy');
}

function renderStatus() {
  const s = S.status;
  const view = { running: ['online', 'Sysmon is running'], stopped: ['offline', 'Sysmon is stopped'], not_installed: ['offline', 'Sysmon is not installed'], unsupported: ['', 'Windows required'] }[s.state] || ['', 'Unknown'];
  $('#setupOrb').className = `service-orb ${view[0]}`;
  $('#setupTitle').textContent = view[1];
  $('#setupText').textContent = s.message;
  const guide = clear($('#setupGuide'));
  if (s.admin === false) guide.append(h('div', { class: 'notice notice-warning' }, 'The dashboard is not running as administrator, so it cannot apply a configuration. Close it and start it again from a terminal opened with “Run as administrator”.'));
  if (s.state === 'not_installed') {
    guide.append(h('h3', null, 'Set up Sysmon'),
      h('ol', { class: 'steps' },
        h('li', null, 'Download Sysmon (free) from ', h('a', { class: 'text-link', href: s.download_url, target: '_blank', rel: 'noopener noreferrer' }, 'Microsoft Sysinternals'), ' and unzip it.'),
        h('li', null, 'Look at the configuration draft on this page. “Balanced” is a good start. Click “Save draft”.'),
        h('li', null, 'Either: type the path to the unzipped Sysmon64.exe in the box under “Apply to Sysmon” and press “Install Sysmon with this configuration” (needs administrator rights).'),
        h('li', null, 'Or: open PowerShell as administrator in the folder with Sysmon64.exe and run:')),
      h('div', { class: 'code-block' }, h('code', null, s.setup_command), copyButton(s.setup_command)));
  }
}

async function detectSchema() {
  const row = $('#schemaRow');
  if (!S.status || !S.status.platform_supported || !S.status.installed) { row.hidden = true; return; }
  try {
    const d = await api('/api/settings/schema-version', { method: 'POST', body: { executable_path: $('#exePath').value.trim() } });
    if (!d.supported) { row.hidden = true; return; }
    row.hidden = false;
    row.replaceChildren(h('span', null, `Schema: Sysmon ${d.supported} · draft ${d.draft || '?'}`), d.matches ? h('span', { class: 'badge' }, 'matches') : schemaFixButton(d.supported));
  } catch (error) { row.hidden = true; }
}

async function loadApplied() {
  try {
    const data = await api('/api/settings/config');
    const a = data.applied;
    $('#applyState').textContent = !a.applied ? 'This dashboard has not applied a configuration yet.' : (a.matches_draft ? `The saved draft is what was last applied (${relativeTime(a.applied_at)}).` : 'The saved draft is different from what was last applied. Apply it to make Sysmon use it.');
  } catch (error) { /* shown elsewhere */ }
}

function applyMode() { return S.status && S.status.state === 'not_installed' ? 'install' : 'update'; }

function renderApplyControls() {
  const install = applyMode() === 'install';
  $('#applyButton').textContent = install ? 'Install Sysmon with this configuration' : 'Apply to Sysmon';
  if (S.status.executable && !$('#exePath').value) $('#exePath').value = S.status.executable;
  $('#applyHint').textContent = install ? 'Enter the path of the Sysmon64.exe you downloaded. Requires administrator rights.' : 'Applying uses the SAVED draft and requires administrator rights. Sysmon keeps its old configuration if it rejects the new one.';
  const unusable = !S.status.platform_supported;
  ['applyButton', 'showActive', 'showSupported'].forEach((id) => { $(`#${id}`).disabled = unusable; });
}

function showApplyResult({ ok, message, hints = [], output = '', fix = null }) {
  const box = $('#applyResult');
  const nodes = [h('div', { class: `notice ${ok ? 'notice-success' : 'notice-error'}`, role: ok ? 'status' : 'alert' }, h('strong', null, message))];
  if (hints.length) nodes.push(h('ul', { class: 'plain-list hint-list' }, hints.map((t) => h('li', null, t))));
  if (fix) nodes.push(fix);
  if (output) {
    nodes.push(h('details', { class: 'output-details', open: !ok }, h('summary', null, 'What Sysmon said'),
      h('pre', { class: 'terminal', tabindex: '0' }, output),
      h('button', { class: 'button button-ghost button-small', type: 'button', onClick: () => navigator.clipboard.writeText(output).then(() => toast('Copied.', 'success'), () => {}) }, 'Copy')));
  }
  box.replaceChildren(...nodes);
}

function schemaFixButton(version) {
  return h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => matchSchema(version) }, `Match schema version (set to ${version})`);
}

async function matchSchema(version) {
  try {
    const data = await api('/api/settings/set-schema-version', { method: 'POST', body: { content: editor().value, version } });
    setEditor(data.content, `Schema version set to ${version} in the editor. Save the draft, then apply again.`);
    $('#editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { toast(friendly(error), 'error'); }
}

async function applyConfig() {
  if (isDirty()) {
    const save = await confirmAction({ title: 'Save your changes first?', message: 'Sysmon is given the saved draft, and your editor has unsaved changes.', confirmLabel: 'Save and continue' });
    if (!save || !(await saveDraft())) return;
  }
  const install = applyMode() === 'install';
  const ok = await confirmAction({
    title: install ? 'Install Sysmon?' : 'Apply this configuration to Sysmon?',
    message: install ? 'Sysmon will be installed as a service and start recording with your draft.' : 'Sysmon will immediately use your saved draft.',
    details: ['Administrator rights are required.', 'More recorded events means a faster-growing log. Check the summary first.'],
    confirmLabel: install ? 'Install' : 'Apply',
  });
  if (!ok) return;
  const button = $('#applyButton');
  setBusy(button, true, 'Working…');
  try {
    const result = await api('/api/settings/apply', { method: 'POST', body: { executable_path: $('#exePath').value.trim(), mode: applyMode() } });
    showApplyResult({ ok: true, message: result.message, output: result.output });
    toast(result.message, 'success');
    S.status = await api('/api/settings/sysmon-status');
    renderStatus(); renderApplyControls(); loadApplied(); loadAppliedHistory(); refreshGlobalStatus(); detectSchema();
  } catch (error) {
    const d = error.data || {};
    const fix = d.supported_schema && d.file_schema && d.supported_schema !== d.file_schema ? schemaFixButton(d.supported_schema) : null;
    showApplyResult({ ok: false, message: friendly(error), hints: d.hints || [], output: d.output || '', fix });
    toast('Sysmon was not changed.', 'error');
  } finally { setBusy(button, false); }
}

async function showSysmon(what, title) {
  try {
    const result = await api('/api/settings/sysmon-info', { method: 'POST', body: { what, executable_path: $('#exePath').value.trim() } });
    showTextDialog(title, result.output, 'This is output from Sysmon itself.');
  } catch (error) { toast(friendly(error), 'error'); }
}

/* ---------- backups ---------- */
function selectedBackups() { return $$('.backup-check:checked').map((c) => c.value); }

async function loadBackups() {
  try {
    const data = await api('/api/settings/backups');
    S.backups = data.backups;
    $('#backupSummary').textContent = data.backups.length ? `${data.backups.length} backup${data.backups.length === 1 ? '' : 's'} (the newest ${data.max_backups} are kept). A backup is made automatically before each save.` : 'No backups yet. One is created automatically each time you save a changed draft.';
  } catch (error) { toast(friendly(error), 'error'); return; }
  $('#backupAll').checked = false;
  const list = clear($('#backupList'));
  S.backups.forEach((b) => list.append(h('div', { class: 'backup-item' },
    h('label', { class: 'backup-info' }, h('input', { type: 'checkbox', class: 'backup-check', value: b.name, 'aria-label': `Select backup from ${formatTime(b.modified)}` }),
      h('span', null, h('strong', null, formatTime(b.modified)), h('small', null, `${formatBytes(b.size)} · ${b.name}`))),
    h('div', { class: 'backup-actions' },
      h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => compareBackup(b.name) }, 'Compare'),
      h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => restoreBackup(b.name) }, 'Restore')))));
}

async function compareBackup(name) {
  try {
    const data = await api(`/api/settings/backups/diff?filename=${encodeURIComponent(name)}`);
    const dialog = h('dialog', { class: 'modal modal-wide', 'aria-labelledby': 'diffTitle' });
    const close = () => { dialog.close(); dialog.remove(); };
    const pre = h('pre', { class: 'raw-xml dialog-pre diff', tabindex: '0' });
    if (data.identical) pre.textContent = 'This backup is identical to the saved draft.';
    else data.diff.split('\n').forEach((line) => pre.append(h('span', { class: line.startsWith('+') && !line.startsWith('+++') ? 'diff-add' : (line.startsWith('-') && !line.startsWith('---') ? 'diff-del' : '') }, line + '\n')));
    dialog.append(h('h2', { id: 'diffTitle' }, 'Backup compared with the saved draft'),
      h('p', { class: 'muted' }, 'Red lines (−) are in the backup only. Green lines (+) are in your current draft only.'), pre,
      h('div', { class: 'modal-actions' }, h('button', { class: 'button button-primary', type: 'button', onClick: close }, 'Close')));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dialog); dialog.showModal();
  } catch (error) { toast(friendly(error), 'error'); }
}

async function restoreBackup(name) {
  const ok = await confirmAction({ title: 'Restore this backup?', message: 'The backup becomes your saved draft. Your current draft is backed up first, so you can undo this. Sysmon itself is not changed until you apply.', confirmLabel: 'Restore' });
  if (!ok) return;
  try { const result = await api('/api/settings/backups/restore', { method: 'POST', body: { filename: name } }); S.saved = result.content; setEditor(result.content, 'Backup restored as the saved draft.'); loadBackups(); loadApplied(); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function deleteBackups(all) {
  const names = all ? [] : selectedBackups();
  if (!all && !names.length) { toast('Select at least one backup first.', 'error'); return; }
  const ok = await confirmAction({ title: all ? 'Delete ALL backups?' : `Delete ${names.length} backup${names.length === 1 ? '' : 's'}?`, message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
  if (!ok) return;
  try { const r = await api('/api/settings/backups/delete', { method: 'POST', body: all ? { all: true } : { filenames: names } }); toast(`${r.count} backup${r.count === 1 ? '' : 's'} deleted.`, 'success'); loadBackups(); }
  catch (error) { toast(friendly(error), 'error'); }
}

/* ---------- applied history ---------- */
const sourceUrl = (src) => (src.kind === 'applied'
  ? `/api/settings/applied/${encodeURIComponent(src.file)}`
  : `/api/settings/backups/view?filename=${encodeURIComponent(src.file)}`);
const sourceTitle = (src) => (src.kind === 'applied' ? `Configuration applied ${formatTime(src.when)}` : `Backup from ${formatTime(src.when)}`);

async function loadAppliedHistory() {
  let list;
  try { list = (await api('/api/settings/applied')).applied; } catch (error) { toast(friendly(error), 'error'); return; }
  $('#appliedSummary').textContent = `Applied to Sysmon (${list.length})`;
  const host = clear($('#appliedList'));
  if (!list.length) { host.append(h('p', { class: 'muted' }, 'None yet.')); return; }
  list.forEach((item) => {
    const src = { kind: 'applied', file: item.name, when: item.applied_at };
    host.append(h('div', { class: 'backup-item' },
      h('div', { class: 'backup-info' }, h('strong', null, formatTime(item.applied_at)), h('small', null, `${formatBytes(item.size)} · ${item.name}`)),
      h('div', { class: 'backup-actions' },
        h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => viewSource(src) }, 'View'),
        h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => loadSource(src) }, 'Load'))));
  });
}

/* ---------- find a named rule or a section (opened from an event's ⋯ menu) ---------- */
const xmlEscape = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlUnescape = (v) => String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const regexEscape = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function noticeBox(kind, ...children) {
  const host = $('#findNotice');
  host.replaceChildren(h('div', { class: `notice notice-${kind}`, role: 'status' }, ...children, ' ',
    h('button', { class: 'button button-ghost button-small', type: 'button', onClick: () => host.replaceChildren() }, 'Dismiss')));
}

const noticeButton = (label, onClick, kind = 'secondary') => h('button', { class: `button button-${kind} button-small`, type: 'button', onClick }, label);

/* Position of the name in the editor text: the attribute form name="X" (just X), otherwise the first plain match. */
function locateRule(text, name) {
  const escaped = regexEscape(xmlEscape(name));
  const attr = new RegExp(`(?<![\\w:.-])name\\s*=\\s*(["'])${escaped}\\1`, 'i').exec(text);
  if (attr) return { index: attr.index + attr[0].indexOf(attr[1]) + 1, length: xmlEscape(name).length };
  const plain = new RegExp(escaped, 'i').exec(text);
  return plain ? { index: plain.index, length: plain[0].length } : null;
}

function selectInEditor(index, length) {
  const ta = editor();
  const line = ta.value.slice(0, index).split('\n').length;
  ta.focus();
  ta.setSelectionRange(index, index + length);
  const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  ta.scrollTop = Math.max(0, (line - 4) * lineHeight);
  return line;
}

function showXmlDialog(title, text, needle = '') {
  const dialog = h('dialog', { class: 'modal modal-wide', 'aria-labelledby': 'xmlDialogTitle' });
  const close = () => { dialog.close(); dialog.remove(); };
  const wanted = needle ? [needle, xmlEscape(needle)].map((v) => v.toLowerCase()) : [];
  const pre = h('pre', { class: 'raw-xml dialog-pre', tabindex: '0' });
  let hits = 0;
  (text || '(empty)').split('\n').forEach((line) => {
    const hit = wanted.some((w) => line.toLowerCase().includes(w));
    if (hit) hits += 1;
    pre.append(h('span', { class: hit ? 'xml-line line-hit' : 'xml-line' }, line));
  });
  dialog.append(h('h2', { id: 'xmlDialogTitle' }, title),
    needle ? h('p', { class: 'muted' }, hits ? `${hits} line${hits === 1 ? '' : 's'} contain “${needle}”.` : `No line contains “${needle}”.`) : null,
    pre, h('div', { class: 'modal-actions' }, h('button', { class: 'button button-primary', type: 'button', onClick: close }, 'Close')));
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  document.body.append(dialog);
  dialog.showModal();
  const first = pre.querySelector('.line-hit');
  if (first) first.scrollIntoView({ block: 'center' });
  return hits;
}

async function viewSource(src, needle = '') {
  try { const data = await api(sourceUrl(src)); showXmlDialog(sourceTitle(src), data.content, needle); }
  catch (error) { toast(friendly(error), 'error'); }
}

async function loadSource(src, needle = '') {
  if (!(await confirmReplaceIfDirty('That configuration'))) return;
  try {
    const data = await api(sourceUrl(src));
    setEditor(data.content, 'Loaded into the editor. Not saved yet.');
    if (needle) showDraftHit(needle);
  } catch (error) { toast(friendly(error), 'error'); }
}

async function removeRule(name) {
  if (!(await confirmAction({ title: 'Remove this rule from the draft?', message: `Every filter named “${name}” is removed from the editor. Nothing changes until you save and apply.`, confirmLabel: 'Remove rule', danger: true }))) return;
  try { const d = await api('/api/settings/remove-rule', { method: 'POST', body: { content: editor().value, name } }); setEditor(d.content, d.message); $('#findNotice').replaceChildren(); }
  catch (error) { toast(friendly(error), 'error'); }
}

function showDraftHit(name) {
  const text = editor().value;
  const where = locateRule(text, name);
  if (!where) return false;
  const line = selectInEditor(where.index, where.length);
  const actual = xmlUnescape(text.slice(where.index, where.index + where.length));
  noticeBox('info', h('strong', null, `Rule “${actual}”`), ` is at line ${line}. `, noticeButton('Remove this rule', () => removeRule(actual), 'danger'));
  return true;
}

function showOlderHit(name, src) {
  const inDraft = !!locateRule(editor().value, name);
  const where = src.kind === 'applied' ? `the configuration applied ${formatTime(src.when)}` : `the backup from ${formatTime(src.when)}`;
  noticeBox('info', h('strong', null, `“${name}”`), inDraft ? ` is in ${where}. ` : ` is not in the current draft. It is in ${where}. `,
    noticeButton('View it', () => viewSource(src, name)), ' ', noticeButton('Load it into the editor', () => loadSource(src, name)));
}

async function checkActive(name) {
  let result;
  try { result = await api('/api/settings/sysmon-info', { method: 'POST', body: { what: 'config', executable_path: $('#exePath').value.trim() } }); }
  catch (error) { toast(friendly(error), 'error'); return; }
  const hits = showXmlDialog('Configuration Sysmon is using now', result.output, name);
  noticeBox(hits ? 'success' : 'warning', h('strong', null, `“${name}”`),
    hits ? ' is in the configuration Sysmon is using. This dashboard has no copy of it.' : ' is not in the configuration Sysmon is using.');
}

function showNotFound(name, searched) {
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  noticeBox('warning', h('strong', null, `“${name}”`),
    ` was not found in the draft, ${count(searched.applied, 'applied configuration')} or ${count(searched.backups, 'backup')}. `,
    noticeButton('Check what Sysmon is using now', () => checkActive(name)));
}

async function findRule(name, query) {
  const result = await api(`/api/settings/find-rule?name=${encodeURIComponent(name)}`);
  const older = result.sources.filter((s) => s.kind !== 'draft');
  const chosen = query.get('file') && older.find((s) => s.kind === query.get('source') && s.file === query.get('file'));
  if (chosen) { showOlderHit(name, chosen); return; }
  if (showDraftHit(name)) return;
  if (older.length) { showOlderHit(name, older[0]); return; }
  showNotFound(name, result.searched);
  if (query.get('active') === '1') await checkActive(name);
}

function showSection(tag) {
  const def = S.schema.find((e) => e.tag === tag);
  if (!def) return;
  const where = new RegExp(`<${tag}(?![A-Za-z0-9_])`).exec(editor().value);
  if (!where) { noticeBox('warning', h('strong', null, def.label), ': no section in the draft.'); return; }
  selectInEditor(where.index, tag.length + 1);
  const entries = S.summary.filter((e) => e.event === tag);
  const text = entries.map((e) => `${e.behavior} (${e.rules} rule${e.rules === 1 ? '' : 's'})`).join('; ');
  noticeBox('info', h('strong', null, def.label), text ? `: ${text}` : '');
}

/* ---------- start ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  $('#bNameHelp').append(helpTip('ruleName'));
  $('#bEventHelp').append(helpTip('eventId')); $('#bModeHelp').append(helpTip('includeExclude')); $('#bCondHelp').append(helpTip('condition'));

  editor().addEventListener('input', () => { updateDraftState(); validateSoon(); });
  $('#saveDraft').addEventListener('click', saveDraft);
  $('#revertDraft').addEventListener('click', discardChanges);
  $('#loadTemplate').addEventListener('click', loadTemplate);
  $('#importFile').addEventListener('change', importFile);
  $('#exportXml').addEventListener('click', () => downloadText('SysmonDashboard.xml', editor().value));
  $('#formatXml').addEventListener('click', formatXml);
  $('#bEvent').addEventListener('change', () => { updateEventNote(); resetBuilderRows(); });
  $('#bAddCondition').addEventListener('click', () => $('#bConditions').append(builderRow()));
  $('#bAdd').addEventListener('click', addRule);
  $('#applyButton').addEventListener('click', applyConfig);
  $('#showActive').addEventListener('click', () => showSysmon('config', 'Configuration Sysmon is using now'));
  $('#showSupported').addEventListener('click', () => showSysmon('schema', 'What this version of Sysmon supports'));
  $('#backupAll').addEventListener('change', (e) => $$('.backup-check').forEach((c) => { c.checked = e.target.checked; }));
  $('#deleteSelected').addEventListener('click', () => deleteBackups(false));
  $('#deleteAll').addEventListener('click', () => deleteBackups(true));
  window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

  try {
    const [config, schema, templates, status] = await Promise.all([api('/api/settings/config'), api('/api/settings/schema'), api('/api/settings/templates'), api('/api/settings/sysmon-status')]);
    S.saved = config.content; editor().value = config.content;
    S.schema = schema.events; S.status = status;
    S.conditionLabels = Object.fromEntries(schema.conditions.map((c) => [c.name, c.label]));
    schema.events.forEach((e) => $('#bEvent').append(h('option', { value: e.tag }, `${e.label} (${e.ids.join('/')})`)));
    templates.templates.forEach((t) => $('#templateSelect').append(h('option', { value: t.name, title: t.description }, t.title)));
    updateEventNote(); resetBuilderRows();
    renderStatus(); renderApplyControls(); loadApplied(); loadAppliedHistory();
    updateDraftState(); loadBackups();
    if (location.hash === '#setup') $('#setup').scrollIntoView();
    detectSchema();
  } catch (error) { toast(friendly(error), 'error'); $('#draftState').textContent = 'Could not load the configuration.'; return; }
  await validateNow();
  const query = new URLSearchParams(location.search);
  try {
    if (query.get('find')) await findRule(query.get('find'), query);
    else if (query.get('section')) showSection(query.get('section'));
  } catch (error) { toast(friendly(error), 'error'); }
});
