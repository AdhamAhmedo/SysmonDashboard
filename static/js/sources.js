'use strict';
/* Settings page: which logs are shown. */
(() => {
  let installedLoaded = false;

  function render(data) {
    ['sysmon', 'windows'].forEach((key) => { const box = $(`#${key}On`); box.checked = data[key]; box.disabled = false; });
    $('#logList').replaceChildren(...data.logs.map((log) => h('li', null,
      h('span', { class: 'log-name', title: log.name }, log.label),
      h('span', { class: 'muted' }, log.important ? 'Important events' : 'All events'),
      h('button', { class: 'button button-ghost button-small', type: 'button', 'aria-label': `Remove ${log.label}`, onClick: () => change({ remove: log.name }) }, 'Remove'))));
    if (!data.logs.length) $('#logList').replaceChildren(h('li', { class: 'muted' }, 'No logs chosen.'));
  }

  async function change(body) {
    try { render(await api('/api/sources', { method: 'POST', body })); toast('Saved.', 'success'); }
    catch (error) { toast(friendly(error), 'error'); load(); }
  }

  async function load() {
    try { render(await api('/api/sources')); } catch (error) { toast(friendly(error), 'error'); }
  }

  /* The list of installed logs is long, so it is read only when the section is opened. */
  async function loadInstalled() {
    if (installedLoaded || !$('#logsDetails').open) return;
    installedLoaded = true;
    try {
      const data = await api('/api/sources/installed');
      $('#logAdd').append(...data.logs.map((name) => h('option', { value: name }, name)));
    } catch (error) { installedLoaded = false; toast(friendly(error), 'error'); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('#sysmonOn').addEventListener('change', (e) => change({ sysmon: e.target.checked }));
    $('#windowsOn').addEventListener('change', (e) => change({ windows: e.target.checked }));
    $('#logsDetails').addEventListener('toggle', loadInstalled);
    $('#logAddButton').addEventListener('click', () => { const name = $('#logAdd').value; if (name) { change({ add: name }); $('#logAdd').value = ''; } });
    load();
  });
})();
