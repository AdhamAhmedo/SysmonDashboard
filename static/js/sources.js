'use strict';
/* Settings page: categories on the left, and the choice of logs. */
(() => {
  let chosen = [];
  let installed = null;
  const picked = new Set();
  const selected = new Set();
  let step = 'pick';

  /* ---------- categories: the address after # names a category or a place inside one ---------- */
  function showCategory() {
    let target = document.getElementById(location.hash.slice(1));
    let section = target && target.closest('[data-section]');
    if (!section) { section = $(`[data-section="${$('.settings-layout').dataset.default}"]`); target = null; }
    $$('[data-section]').forEach((s) => { s.hidden = s !== section; });
    $$('.settings-nav a').forEach((a) => {
      if (a.getAttribute('href') === `#${section.id}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (target && target !== section) target.scrollIntoView(); else window.scrollTo(0, 0);
    if (section.id === 'logs') checkChosen();
  }

  /* ---------- search: kept in this browser ---------- */
  function setupSearchSettings() {
    const box = $('#instantSearch');
    box.checked = safeStorage((s) => s.getItem('instantSearch')) === 'on';
    box.addEventListener('change', () => safeStorage((s) => s.setItem('instantSearch', box.checked ? 'on' : 'off')));
  }

  /* ---------- events list: pages or scrolling, kept in this browser ---------- */
  function setupListSettings() {
    const paging = $('#eventPaging'), top = $('#eventPageTop');
    paging.value = ['scroll', 'more'].find((v) => v === safeStorage((s) => s.getItem('eventPaging'))) || 'pages';
    top.checked = safeStorage((s) => s.getItem('eventPageTop')) !== 'off';
    const show = () => { top.disabled = paging.value !== 'pages'; };
    const pageTopShown = () => { $('#pageTopRow').hidden = paging.value !== 'pages'; };
    pageTopShown();
    paging.addEventListener('change', () => { safeStorage((s) => s.setItem('eventPaging', paging.value)); show(); pageTopShown(); });
    top.addEventListener('change', () => safeStorage((s) => s.setItem('eventPageTop', top.checked ? 'on' : 'off')));
    show();
  }

  /* ---------- chosen logs ---------- */
  function problemBox(problem) {
    return h('div', { class: 'log-problem' }, h('p', null, problem.reason),
      h('ul', null, ...problem.steps.map((text) => h('li', null, text))));
  }

  function updateSelection() {
    $('#logRemove').disabled = !selected.size;
    $('#logSelectAll').checked = chosen.length > 0 && selected.size === chosen.length;
  }

  /* One row of color choices per source; the other source's color cannot be picked. */
  function renderColors(data) {
    const box = $('#colorRows');
    box.checked = data.color_rows; box.disabled = false;
    const strength = $('#colorStrength');
    strength.value = data.color_strength; strength.disabled = false;
    renderPreview(data);
    const marker = $('#colorMarker');
    marker.checked = data.color_marker; marker.disabled = false;
    [['sysmon', 'windows'], ['windows', 'sysmon']].forEach(([name, other]) => {
      const set = $(`#${name}Colors`);
      $$('label', set).forEach((label) => label.remove());
      set.append(...data.colors.map((color) => {
        const title = color[0].toUpperCase() + color.slice(1);
        const input = h('input', { type: 'radio', name: `${name}Color`, value: color, onChange: () => change({ [`${name}_color`]: color }) });
        input.checked = data[`${name}_color`] === color;
        input.disabled = data[`${other}_color`] === color;
        return h('label', { class: `swatch c-${color}`, title }, input, h('span', { class: 'key-square', 'aria-hidden': 'true' }), h('span', { class: 'swatch-name' }, title));
      }));
    });
  }

  function renderPreview(data) {
    $('#tintPreview tbody').replaceChildren(...[['Sysmon', data.sysmon_color], ['Windows', data.windows_color]].map(([name, color]) =>
      h('tr', { class: `src-row tinted c-${color}` }, h('td', null, name), h('td', null, 'Example row text'))));
    applyTint($('#tintPreview'), $('#colorStrength').value);
  }

  function render(data) {
    renderColors(data);
    ['sysmon', 'windows'].forEach((key) => { const box = $(`#${key}On`); box.checked = data[key]; box.disabled = false; });
    chosen = data.logs;
    selected.clear();
    $('#logList').replaceChildren(...chosen.map((log) => h('li', { 'data-log': log.name },
      h('label', { class: 'log-check' },
        h('input', { type: 'checkbox', onChange: (e) => { if (e.target.checked) selected.add(log.name); else selected.delete(log.name); updateSelection(); } }),
        h('span', { class: 'log-name', title: log.name }, log.label)),
      h('span', { class: 'muted' }, log.important ? 'Important events' : 'All events'))));
    if (!chosen.length) $('#logList').replaceChildren(h('li', { class: 'muted' }, 'No logs chosen.'));
    updateSelection();
  }

  /* Logs saved earlier can stop working (permission, removed): say so under the log. */
  async function checkChosen() {
    try {
      const { problems } = await api('/api/sources/status');
      $$('#logList .log-problem').forEach((box) => box.remove());
      problems.forEach((problem) => {
        const row = $$('#logList li').find((li) => li.dataset.log === problem.name);
        if (row) row.append(problemBox(problem));
      });
    } catch (error) { toast(friendly(error), 'error'); }
  }

  async function change(body) {
    try {
      const data = await api('/api/sources', { method: 'POST', body });
      render(data);
      if (!body.add) toast('Saved.', 'success');     // adding shows its own result
      checkChosen();
      return data;
    } catch (error) { toast(friendly(error), 'error'); load(); return null; }
  }

  async function load() {
    try { render(await api('/api/sources')); } catch (error) { toast(friendly(error), 'error'); }
  }

  /* ---------- add dialog: pick, review, result ---------- */
  function show(name) {
    step = name;
    $('#pickStep').hidden = name !== 'pick';
    $('#reviewStep').hidden = name === 'pick';
    $('#logBack').hidden = name !== 'review';
    $('#logCancel').hidden = name === 'result';
    const next = $('#logNext');
    next.textContent = name === 'pick' ? 'Review' : (name === 'review' ? `Add ${picked.size}` : 'Close');
    next.disabled = name !== 'result' && !picked.size;
    $('#logDialogTitle').textContent = { pick: 'Add logs', review: 'Add these logs?', result: 'Result' }[name];
  }

  function countText() { $('#pickCount').textContent = `${picked.size} selected`; $('#logNext').disabled = !picked.size; }

  function renderPick() {
    if (!installed) return;
    const words = $('#logSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
    const have = new Set(chosen.map((log) => log.name));
    const found = installed.filter((name) => !have.has(name) && words.every((w) => name.toLowerCase().includes(w)));
    $('#pickList').replaceChildren(...found.map((name) => h('li', null, h('label', { class: 'log-check' },
      h('input', { type: 'checkbox', checked: picked.has(name) ? 'checked' : null, onChange: (e) => { if (e.target.checked) picked.add(name); else picked.delete(name); countText(); } }),
      h('span', { class: 'log-name' }, name)))));
    if (!found.length) $('#pickList').replaceChildren(h('li', { class: 'muted' }, 'No logs found.'));
    countText();
  }

  async function openDialog() {
    picked.clear();
    $('#logSearch').value = '';
    show('pick');
    $('#pickList').replaceChildren(h('li', { class: 'muted' }, 'Loading…'));
    $('#logDialog').showModal();
    try {
      installed = (await api('/api/sources/installed')).logs;
      renderPick();
    } catch (error) { $('#pickList').replaceChildren(h('li', { class: 'muted' }, friendly(error))); }
  }

  async function next() {
    if (step === 'result') { $('#logDialog').close(); return; }
    if (step === 'pick') {
      $('#reviewStep').replaceChildren(h('ul', { class: 'log-list log-pick', tabindex: '0', 'aria-label': 'Selected logs' }, ...[...picked].map((name) => h('li', null, h('span', { class: 'log-name' }, name)))));
      show('review');
      return;
    }
    $('#logNext').disabled = true;
    $('#logNext').textContent = 'Checking…';
    const data = await change({ add: [...picked] });
    if (!data) { show('review'); return; }
    const parts = [h('p', null, data.added.length ? `Added: ${data.added.join(', ')}.` : 'No log was added.')];
    [['Not added', data.failed], ['Added, with a note', data.notes]].forEach(([title, list]) => {
      if (list.length) parts.push(h('h3', null, title), ...list.map((p) => h('div', { class: 'log-result' }, h('strong', null, p.name), problemBox(p))));
    });
    $('#reviewStep').replaceChildren(h('div', { class: 'log-pick', tabindex: '0', role: 'region', 'aria-label': 'Result details' }, ...parts));
    show('result');
  }

  async function removeSelected() {
    const names = [...selected];
    const labels = chosen.filter((log) => selected.has(log.name)).map((log) => log.label);
    const ok = await confirmAction({ title: 'Remove these logs?', message: labels.join(', '), confirmLabel: 'Remove' });
    if (ok) change({ remove: names });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    setupSearchSettings();
    setupListSettings();
    $('#sysmonOn').addEventListener('change', (e) => change({ sysmon: e.target.checked }));
    $('#windowsOn').addEventListener('change', (e) => change({ windows: e.target.checked }));
    $('#colorRows').addEventListener('change', (e) => change({ color_rows: e.target.checked }));
    $('#colorStrength').addEventListener('input', (e) => applyTint($('#tintPreview'), e.target.value));
    $('#colorStrength').addEventListener('change', (e) => change({ color_strength: Number(e.target.value) }));
    $('#colorMarker').addEventListener('change', (e) => change({ color_marker: e.target.checked }));
    $('#logSelectAll').addEventListener('change', (e) => {
      const on = e.target.checked;     // each click below changes this box again
      $$('#logList input').forEach((box) => { if (box.checked !== on) box.click(); });
    });
    $('#logRemove').addEventListener('click', removeSelected);
    $('#logAddOpen').addEventListener('click', openDialog);
    $('#logSearch').addEventListener('input', renderPick);
    $('#logNext').addEventListener('click', next);
    $('#logBack').addEventListener('click', () => show('pick'));
    $('#logCancel').addEventListener('click', () => $('#logDialog').close());
    await load();
    window.addEventListener('hashchange', showCategory);
    showCategory();
  });
})();
