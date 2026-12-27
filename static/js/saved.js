'use strict';
/* Saved searches, as filter buttons beside the search box. A name like "Folder/Sub/Name" puts the
   search in folders. What does not fit in the row is listed under "»". */
(() => {
  let items = [];
  const open = new Set();      // folders unfolded in a list
  let shownFor = null;         // the bar button whose list is open

  const partsOf = (text) => text.split('/').map((p) => p.trim()).filter(Boolean);

  async function put(next, message) {
    try {
      items = (await api('/api/searches', { method: 'PUT', body: { searches: next } })).searches;
      render();
      toast(message, 'success');
    } catch (error) { toast(friendly(error), 'error'); }
  }

  /* {items, folders: Map name -> node}, from the folder path of every search. */
  function tree() {
    const root = { items: [], folders: new Map() };
    items.forEach((item) => {
      let node = root;
      partsOf(item.group).forEach((name) => {
        if (!node.folders.has(name)) node.folders.set(name, { items: [], folders: new Map() });
        node = node.folders.get(name);
      });
      node.items.push(item);
    });
    return root;
  }
  const count = (node) => node.items.length + [...node.folders.values()].reduce((sum, child) => sum + count(child), 0);

  function closeAll() {
    $('#savedPop').hidden = true;
    shownFor?.setAttribute('aria-expanded', 'false');
    shownFor = null;
    $('#savedMenu').hidden = true;
    $('#savedButton').setAttribute('aria-expanded', 'false');
  }

  function run(item) {
    closeAll();
    $('#searchInput').value = item.query;
    startOver();
  }

  function row(item, manage) {
    const button = h('button', { type: 'button', class: 'saved-run', title: item.query, onClick: () => run(item) }, item.name);
    if (!manage) return h('div', { class: 'saved-row' }, button);
    return h('div', { class: 'saved-row' }, button,
      h('button', { type: 'button', class: 'column-delete', title: `Delete ${item.name}`, 'aria-label': `Delete saved search ${item.name}`, onClick: async (e) => {
        e.stopPropagation();
        if (await confirmAction({ title: 'Delete this saved search?', message: `“${item.name}”`, confirmLabel: 'Delete', danger: true })) {
          put(items.filter((x) => x !== item), 'Search deleted.');
        }
      } }, '×'));
  }

  /* The searches of one folder, its sub-folders folded below them. */
  function branch(node, manage, path = '') {
    return [...node.items.map((item) => row(item, manage)), ...[...node.folders].map(([name, child]) => {
      const key = `${path}/${name}`;
      const box = h('details', { class: 'saved-group', open: open.has(key) }, h('summary', null, `${name} (${count(child)})`), branch(child, manage, key));
      box.addEventListener('toggle', () => { if (box.open) open.add(key); else open.delete(key); });
      return box;
    })];
  }

  function showPop(button, content) {
    if (shownFor === button) { closeAll(); return; }
    closeAll();
    const pop = $('#savedPop');
    pop.replaceChildren(...content());
    pop.hidden = false;
    shownFor = button;
    button.setAttribute('aria-expanded', 'true');
    const wrap = pop.offsetParent.getBoundingClientRect(), at = button.getBoundingClientRect();
    pop.style.left = `${Math.max(0, Math.min(at.left - wrap.left, wrap.width - pop.offsetWidth))}px`;
    pop.style.top = `${at.bottom - wrap.top + 4}px`;
  }

  function barButton(text, title, onClick, menu) {
    return h('button', { type: 'button', class: menu ? 'saved-chip is-folder' : 'saved-chip', title, onClick,
      'aria-haspopup': menu ? 'true' : null, 'aria-expanded': menu ? 'false' : null }, text);
  }

  /* As many buttons as fit beside the search box; the rest under "»". */
  function renderBar() {
    const bar = $('#savedBar');
    const root = tree();
    const entries = [
      ...[...root.folders].map(([name, node]) => ({ make: () => {
        const button = barButton(name, `${count(node)} saved in ${name}`, () => showPop(button, () => branch(node, false, name)), true);
        return button;
      }, listed: () => branch({ items: [], folders: new Map([[name, node]]) }, false) })),
      ...root.items.map((item) => ({ make: () => barButton(item.name, item.query, () => run(item)), listed: () => [row(item, false)] })),
    ];
    closeAll();
    bar.replaceChildren(...entries.map((entry) => entry.make()));
    bar.hidden = !entries.length;
    if (!entries.length) return;
    // The search box keeps its comfortable width: the bar takes only what is left over.
    const form = $('#filterForm');
    const room = Math.max(40, form.clientWidth - Math.min(420, form.clientWidth * 0.62) - $('.saved-wrap').offsetWidth - 24);
    bar.style.maxWidth = `${room}px`;
    const widths = [...bar.children].map((child) => child.offsetWidth + 4);
    if (widths.reduce((a, b) => a + b, 0) <= room) return;
    let used = 34, fit = 0;                      // 34: the "»" button
    while (fit < widths.length && used + widths[fit] <= room) { used += widths[fit]; fit += 1; }
    [...bar.children].slice(fit).forEach((child) => child.remove());
    const more = barButton('»', `${entries.length - fit} more`, () => showPop(more, () => entries.slice(fit).flatMap((entry) => entry.listed())), true);
    more.setAttribute('aria-label', 'More saved searches');
    bar.append(more);
  }

  function render() {
    const list = branch(tree(), true);
    $('#savedList').replaceChildren(...(list.length ? list : [h('small', null, 'No saved searches.')]));
    renderBar();
  }

  async function load() {
    try { items = (await api('/api/searches')).searches; render(); }
    catch (error) { toast(friendly(error), 'error'); }
  }

  function save() {
    const parts = partsOf($('#savedName').value);
    const query = $('#searchInput').value.trim();
    if (!query) { toast('The search box is empty.', 'error'); return; }
    if (!parts.length) { toast('Enter a name.', 'error'); $('#savedName').focus(); return; }
    const item = { name: parts.pop(), group: parts.join('/'), query };
    $('#savedName').value = '';
    parts.forEach((_, i) => open.add(`/${parts.slice(0, i + 1).join('/')}`));
    put([...items, item], 'Search saved.');
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindMenu($('#savedButton'), $('#savedMenu'));
    $('#savedButton').addEventListener('click', () => {
      const opening = !$('#savedMenu').hidden;
      $('#savedPop').hidden = true; shownFor?.setAttribute('aria-expanded', 'false'); shownFor = null;
      if (opening) load().then(() => { $('#savedMenu').hidden = false; $('#savedButton').setAttribute('aria-expanded', 'true'); });
    });
    $('#savedSave').addEventListener('click', save);
    $('#savedName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    document.addEventListener('click', (e) => {
      if (shownFor && !e.composedPath().some((n) => n.id === 'savedPop' || n.id === 'savedBar')) closeAll();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && shownFor) { const button = shownFor; closeAll(); button.focus(); }
    });
    let width = innerWidth;
    addEventListener('resize', debounce(() => { if (innerWidth !== width) { width = innerWidth; renderBar(); } }, 200));
    load();
  });
})();
