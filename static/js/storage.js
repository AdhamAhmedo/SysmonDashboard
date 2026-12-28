'use strict';
/* Settings > Storage: the drive in one bar, safe cleaning, and removing your own data. */
(() => {
  const COLORS = ['#4f8cff', '#8b5cf6', '#22b8a6', '#e5a000', '#ef5b6b', '#f472b6', '#84cc16', '#06b6d4', '#fb923c', '#a78bfa', '#94a3b8', '#d4a373'];
  let items = [];
  let picked = '';
  const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
  const chosen = (list) => $$(`${list} input:checked`).map((box) => box.value);

  function marks() {
    const n = chosen('#storageList').length;
    $('#storageDelete').disabled = !n;
    $('#storageAll').checked = n > 0 && n === $$('#storageList input').length;
    $('#storageClean').disabled = !chosen('#storageSafe').length;
  }

  /* The picked part stands out; the others fade. */
  function highlight() {
    $$('#storageRoot [data-part]').forEach((node) => {
      node.classList.toggle('is-dim', Boolean(picked) && node.dataset.part !== picked);
      if (node.matches('button')) node.setAttribute('aria-pressed', String(node.dataset.part === picked));
    });
  }

  function segment(key, name, bytes, color) {
    const tip = () => {
      const box = $('#storageTip');
      box.textContent = `${name}: ${size(bytes)}`;
      box.style.top = `${node.offsetTop + node.offsetHeight / 2}px`;
      box.classList.add('is-shown');
    };
    const hide = () => $('#storageTip').classList.remove('is-shown');
    const node = h('button', { type: 'button', class: 'storage-part', 'data-part': key, 'aria-label': `${name}: ${size(bytes)}`,
      onMouseenter: tip, onFocus: tip, onMouseleave: hide, onBlur: hide, onClick: () => { picked = picked === key ? '' : key; tip(); highlight(); } });
    node.style.flexGrow = String(bytes);
    node.style.background = color;
    return node;
  }

  function row(item, color, box) {
    const key = h('span', { class: 'storage-key' });
    key.style.background = color;
    return h(box ? 'label' : 'div', { class: 'storage-row', 'data-part': item.key },
      box || h('span'), key,
      h('span', null, h('strong', null, item.name), item.critical ? h('span', { class: 'storage-critical' }, 'Important') : null,
        item.effect ? h('small', { class: 'muted' }, item.effect) : null),
      h('span', null, size(item.size)));
  }

  async function load() {
    try {
      const data = await api('/api/storage');
      items = data.items.filter((i) => i.size > 0).map((i) => ({ ...i, color: COLORS[data.items.indexOf(i) % COLORS.length] }));
      const system = data.system.map((s, i) => ({ ...s, key: `system${i}`, color: ['#64748b', '#0ea5e9', '#38bdf8'][i % 3] }));
      const { total, used, free } = data.disk;
      const own = data.total + system.reduce((sum, s) => sum + s.size, 0);
      $('#storageTotal').textContent = `${size(used)} of ${size(total)} used on this drive · ${size(free)} free · Sysmon Dashboard data ${size(data.total)}`;
      picked = '';
      $('#storageBar').replaceChildren(segment('free', 'Free space', free, 'rgba(128,150,190,.18)'), segment('other', 'Other files on this drive', Math.max(0, used - own), '#475569'),
        ...[...system, ...items].map((i) => segment(i.key, i.name, i.size, i.color)));
      const tick = (item, on) => h('input', { type: 'checkbox', value: item.key, checked: on, onChange: marks });
      const safe = items.filter((i) => i.safe), mine = items.filter((i) => !i.safe);
      $('#storageSafe').replaceChildren(...(safe.length ? safe.map((i) => row(i, i.color, tick(i, true))) : [h('p', { class: 'muted' }, 'Nothing to clean.')]));
      $('#storageList').replaceChildren(...(mine.length ? mine.map((i) => row(i, i.color, tick(i, false))) : [h('p', { class: 'muted' }, 'No data yet.')]));
      $('#storageSystem').replaceChildren(...system.map((s) => row(s, s.color)));
      marks();
    } catch (error) { toast(friendly(error), 'error'); }
  }

  /* Important data: the word has to be typed. Resolves to the word, or null. */
  function askWord(names) {
    return new Promise((resolve) => {
      const dialog = h('dialog', { class: 'modal', 'aria-labelledby': 'wipeTitle' });
      const finish = (value) => { dialog.close(); dialog.remove(); resolve(value); };
      const ok = h('button', { class: 'button button-danger', type: 'button', id: 'wipeOk', disabled: true, onClick: () => finish('delete') }, 'Delete');
      const word = h('input', { class: 'text-control', id: 'wipeWord', autocomplete: 'off', onInput: (e) => { ok.disabled = e.target.value.trim().toLowerCase() !== 'delete'; } });
      dialog.append(h('h2', { id: 'wipeTitle' }, 'Delete important data?'),
        h('p', null, `${names}. This cannot be undone. Sysmon and Windows logs are not changed.`),
        h('label', { class: 'field-label', for: 'wipeWord' }, 'Type delete'), word,
        h('div', { class: 'editor-actions' }, h('button', { class: 'button button-secondary', type: 'button', onClick: () => finish(null) }, 'Cancel'), ok));
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(null); });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  async function send(keys, word, done) {
    try {
      await api('/api/storage/delete', { method: 'POST', body: { keys, word } });
      $$('#storageRoot [data-part]').forEach((node) => { if (keys.includes(node.dataset.part)) node.classList.add('is-removing'); });
      await new Promise((next) => setTimeout(next, 450));      // let the removed parts leave
      toast(done, 'success');
    } catch (error) { toast(friendly(error), 'error'); }
    load();
  }

  async function remove() {
    const keys = chosen('#storageList');
    const list = items.filter((i) => keys.includes(i.key));
    let word = '';
    if (list.some((i) => i.critical)) {
      word = await askWord(list.map((i) => i.name).join(', '));
      if (word === null) return;
    } else if (!(await confirmAction({ title: 'Delete the selected data?', message: `${list.map((i) => `${i.name}: ${i.effect}`).join(' ')} This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    send(keys, word, 'Deleted.');
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('#storageAll').addEventListener('change', (e) => { $$('#storageList input').forEach((box) => { box.checked = e.target.checked; }); marks(); });
    $('#storageDelete').addEventListener('click', remove);
    $('#storageClean').addEventListener('click', () => send(chosen('#storageSafe'), '', 'Cleaned.'));
    window.addEventListener('hashchange', () => { if (location.hash === '#storage') load(); });
    load();
  });
})();
