'use strict';

function selectedFormat() { return $('input[name="format"]:checked').value; }

/* The source controls exist only when Windows logs are on. */
function exportView() {
  const box = $('#exportSources');
  if (!box) return 'sysmon';
  return box.dataset.sysmon ? ($('#exportView').value || 'both') : 'windows';
}
let typePicker = null;
let logPicker = null;

function showSourceFields() {
  const view = exportView();
  $('#exportTypeField').hidden = view === 'windows';
  if (view === 'windows') typePicker.set([]);
  if ($('#exportSources')) {
    $('#exportLogField').hidden = view === 'sysmon';
    if (view === 'sysmon') logPicker.set([]);
  }
  updatePrivacyNote();
}

function exportUrl() {
  const params = new URLSearchParams({ format: selectedFormat(), limit: $('#exportLimit').value, details: String($('#exportDetails').checked) });
  addTypeParams(params, typePicker.values());
  const view = exportView();
  if ($('#exportSources') && view !== 'both') params.set('view', view);
  if (logPicker && logPicker.values().length) params.set('log', logPicker.values().join(','));
  const from = localInputToIso($('#exportFrom').value);
  const to = localInputToIso($('#exportTo').value, true);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (!from && $('#exportRange').value) params.set('since_minutes', $('#exportRange').value);
  return `/api/reports/export?${params}`;
}

function updatePrivacyNote() {
  const note = $('#privacyNote');
  const details = $('#exportDetails').checked;
  note.className = `notice ${details ? 'notice-warning' : 'notice-info'}`;
  note.textContent = details
    ? 'This file will contain private details such as folder paths, usernames and command lines. Do not share it publicly without reviewing it.'
    : `This file will contain: ${exportView() === 'sysmon' ? '' : 'source log, '}time, event ID, event type, record number and provider. It does not contain computer names, usernames, file paths or command lines.`;
}

async function download(event) {
  event.preventDefault();
  const button = $('#exportButton');
  setBusy(button, true, 'Preparing…');
  clear($('#exportProblem'));
  const controller = new AbortController();
  try {
    // Ask first so that problems (for example Sysmon not installed) show a clear message instead of a broken file.
    const response = await fetch(exportUrl(), { signal: controller.signal });
    if (!response.ok) {
      let message = 'The export failed.', kind = '';
      try { const data = await response.json(); message = data.message || message; kind = data.kind || ''; } catch (error) { /* ignore */ }
      $('#exportProblem').append(h('div', { class: 'notice notice-warning', role: 'alert' }, message, ' ', eventErrorHelp(kind)));
      return;
    }
    const skipped = response.headers.get('X-Skipped-Logs');
    if (skipped) $('#exportProblem').append(h('div', { class: 'notice notice-warning', role: 'alert' }, `Not included in the file. ${skipped}`));
    controller.abort();            // headers are fine: let the browser download the file itself
    window.location.assign(exportUrl());
    toast('Your download is starting.', 'success');
  } catch (error) {
    if (error.name !== 'AbortError') toast('Cannot reach the dashboard. Is the program still running?', 'error');
  } finally { setTimeout(() => setBusy(button, false), 800); }
}

document.addEventListener('DOMContentLoaded', () => {
  typePicker = multiPicker($('#exportType'));
  typePicker.setOptions([...Object.entries(CATEGORY_LABELS).map(([v, l]) => ({ value: `category:${v}`, label: `Group: ${l}` })),
    ...Object.entries(EVENT_NAMES).map(([id, n]) => ({ value: `event_id:${id}`, label: `${id} · ${n}` }))]);
  logPicker = multiPicker($('#exportLog'));
  if (logPicker) logPicker.setOptions(JSON.parse($('#exportLog').dataset.options).map((log) => ({ value: log.name, label: log.label })));
  $('#exportDetails').addEventListener('change', updatePrivacyNote);
  $('#exportForm').addEventListener('submit', download);
  if ($('#exportView')) $('#exportView').addEventListener('change', showSourceFields);
  showSourceFields();
});
