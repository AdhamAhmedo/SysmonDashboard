'use strict';

(() => {
  const COLORS = ['#4f8cff', '#8b5cf6', '#22b8a6', '#e5a000', '#ef5b6b', '#f472b6', '#84cc16', '#06b6d4', '#fb923c', '#a78bfa', '#94a3b8', '#d4a373'];
  let items = [];
  let template;
  const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
  const chosen = () => $$('#storageList input:checked').map((box) => box.value);

  function marks() {
    const n = chosen().length;
    $('#storageDelete').disabled = !n;
    $('#storageAll').checked = n > 0 && n === items.length;
  }

  function ring(color, share, start) {
    const c = template.cloneNode();
    Object.entries({ cx: 21, cy: 21, r: 15.915, fill: 'none', stroke: color, 'stroke-width': 7,
      'stroke-dasharray': `${share} ${100 - share}`, 'stroke-dashoffset': 25 - start }).forEach(([k, v]) => c.setAttribute(k, v));
    return c;
  }

  async function load() {
    try {
      const data = await api('/api/storage');
      items = data.items;
      $('#storageTotal').textContent = `${size(data.total)} used`;
      let start = 0;
      const rings = [ring('rgba(128,150,190,.2)', 100, 0)];
      items.forEach((item, i) => {
        const share = data.total ? (item.size * 100) / data.total : 0;
        if (share) rings.push(ring(COLORS[i], share, start));
        start += share;
      });
      $('#storageChart').replaceChildren(...rings);
      $('#storageList').replaceChildren(...items.map((item, i) => {
        const key = h('span', { class: 'storage-key' });
        key.style.background = COLORS[i];
        return h('label', { class: 'storage-row' }, h('input', { type: 'checkbox', value: item.key, onChange: marks }), key,
          h('span', null, h('strong', null, item.name), h('small', { class: 'muted' }, item.effect)), h('span', null, size(item.size)));
      }));
      marks();
    } catch (error) { toast(friendly(error), 'error'); }
  }

  /* Everything selected: the word has to be typed. Resolves to the word, or null. */
  function askWord() {
    return new Promise((resolve) => {
      const dialog = h('dialog', { class: 'modal', 'aria-labelledby': 'wipeTitle' });
      const finish = (value) => { dialog.close(); dialog.remove(); resolve(value); };
      const ok = h('button', { class: 'button button-danger', type: 'button', id: 'wipeOk', disabled: true, onClick: () => finish('DELETE') }, 'Delete everything');
      const word = h('input', { class: 'text-control', id: 'wipeWord', autocomplete: 'off', onInput: (e) => { ok.disabled = e.target.value !== 'DELETE'; } });
      dialog.append(h('h2', { id: 'wipeTitle' }, 'Delete everything?'),
        h('p', null, 'All dashboard data on this computer is deleted: alerts, archive, rules, searches, configuration files, exports, stored versions and settings. Sysmon and Windows logs are not changed. This cannot be undone.'),
        h('label', { class: 'field-label', for: 'wipeWord' }, 'Type DELETE'), word,
        h('div', { class: 'editor-actions' }, h('button', { class: 'button button-secondary', type: 'button', onClick: () => finish(null) }, 'Cancel'), ok));
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(null); });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  async function remove() {
    const keys = chosen();
    const all = keys.length === items.length;
    let word = '';
    if (all) {
      word = await askWord();
      if (word === null) return;
    } else {
      const message = items.filter((i) => keys.includes(i.key)).map((i) => `${i.name}: ${i.effect}`).join(' ');
      if (!(await confirmAction({ title: 'Delete the selected data?', message: `${message} This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    }
    try {
      await api('/api/storage/delete', { method: 'POST', body: { keys, word } });
      if (all) { try { localStorage.clear(); } catch (e) { /* storage can be off */ } }
      toast('Deleted.', 'success');
    } catch (error) { toast(friendly(error), 'error'); }
    load();
  }

  document.addEventListener('DOMContentLoaded', () => {
    template = $('#storageChart circle');
    $('#storageAll').addEventListener('change', (e) => { $$('#storageList input').forEach((box) => { box.checked = e.target.checked; }); marks(); });
    $('#storageDelete').addEventListener('click', remove);
    window.addEventListener('hashchange', () => { if (location.hash === '#storage') load(); });
    load();
  });
})();
