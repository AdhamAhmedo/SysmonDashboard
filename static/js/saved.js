'use strict';
/* Saved searches: a name for what is in the search box, listed by group. */
(() => {
  let items = [];
  const open = new Set();      // groups that are unfolded

  async function put(next, message) {
    try {
      items = (await api('/api/searches', { method: 'PUT', body: { searches: next } })).searches;
      render();
      toast(message, 'success');
    } catch (error) { toast(friendly(error), 'error'); }
  }

  function row(item) {
    return h('div', { class: 'saved-row' },
      h('button', { type: 'button', class: 'saved-run', title: item.query, onClick: () => {
        $('#savedMenu').hidden = true; $('#savedButton').setAttribute('aria-expanded', 'false');
        $('#searchInput').value = item.query; startOver();
      } }, item.name),
      h('button', { type: 'button', class: 'column-delete', title: `Delete ${item.name}`, 'aria-label': `Delete saved search ${item.name}`, onClick: async (e) => {
        e.stopPropagation();
        if (await confirmAction({ title: 'Delete this saved search?', message: `“${item.name}”`, confirmLabel: 'Delete', danger: true })) {
          put(items.filter((x) => x !== item), 'Search deleted.');
        }
      } }, '×'));
  }

  function render() {
    const groups = [...new Set(items.map((i) => i.group).filter(Boolean))];
    $('#savedGroups').replaceChildren(...groups.map((g) => h('option', { value: g })));
    const list = items.filter((i) => !i.group).map(row);
    groups.forEach((group) => {
      const inside = items.filter((i) => i.group === group);
      const box = h('details', { class: 'saved-group', open: open.has(group) }, h('summary', null, `${group} (${inside.length})`), inside.map(row));
      box.addEventListener('toggle', () => { if (box.open) open.add(group); else open.delete(group); });
      list.push(box);
    });
    $('#savedList').replaceChildren(...(list.length ? list : [h('small', null, 'No saved searches.')]));
  }

  async function load() {
    try { items = (await api('/api/searches')).searches; render(); }
    catch (error) { toast(friendly(error), 'error'); }
  }

  function save() {
    const item = { name: $('#savedName').value.trim(), group: $('#savedGroup').value.trim(), query: $('#searchInput').value.trim() };
    if (!item.query) { toast('The search box is empty.', 'error'); return; }
    if (!item.name) { toast('Enter a name.', 'error'); $('#savedName').focus(); return; }
    $('#savedName').value = '';
    open.add(item.group);
    put([...items, item], 'Search saved.');
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindMenu($('#savedButton'), $('#savedMenu'));
    $('#savedButton').addEventListener('click', () => { if (!$('#savedMenu').hidden) load(); });
    $('#savedSave').addEventListener('click', save);
    $('#savedMenu').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); save(); } });
  });
})();
