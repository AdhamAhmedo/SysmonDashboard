'use strict';

const V = { folder: '', folders: [], alerts: [], selected: new Set(), shown: 200 };

function open(folder) { V.folder = folder; V.selected.clear(); V.shown = 200; history.replaceState(null, '', folder === null ? location.pathname : `#${folder || 'unsorted'}`); load(); }

async function act(body) {
  try { await archivePost(body); V.selected.clear(); } catch (error) { toast(friendly(error), 'error'); }
  load();
}

function tile(id, name, count, menu) {
  return h('div', { class: 'archive-tile' },
    h('button', { class: 'archive-open', type: 'button', title: name, onClick: () => open(id) },
      h('span', { class: 'folder-icon', 'aria-hidden': 'true' }), h('strong', null, name), h('small', null, `${formatNumber(count)} alerts`)), menu);
}

/* The archive and every archive inside it. */
function within(id) { return [id, ...V.folders.filter((f) => f.parent === id).flatMap((f) => within(f.id))]; }

async function removeFolder(folder) {
  const ids = within(folder.id);
  const alerts = V.folders.filter((f) => ids.includes(f.id)).reduce((sum, f) => sum + f.count, 0);
  const force = alerts > 0 || ids.length > 1;
  if (force && !(await confirmAction({ title: `Delete “${folder.name}” and everything in it?`,
    message: `${formatNumber(alerts)} alerts and ${formatNumber(ids.length - 1)} archives inside it will be permanently deleted.`,
    confirmLabel: 'Force delete', danger: true }))) return;
  act({ action: 'delete_folder', id: folder.id, force });
}

function folderMenu(folder) {
  const menu = h('details', { class: 'card-menu' });
  const item = (label, onClick, extra = '') => h('button', { class: `button button-ghost button-small ${extra}`, type: 'button', onClick: () => { menu.open = false; onClick(); } }, label);
  menu.append(h('summary', { 'aria-label': `Actions for ${folder.name}` }, '⋮'), h('div', { class: 'card-menu-list' },
    item('Rename', () => renameFolder(folder)),
    item('Move', async () => {
      const to = await chooseArchive({ title: `Move “${folder.name}”`, topLabel: 'Top level', exclude: folder.id });
      if (to !== null) act({ action: 'move_folder', id: folder.id, folder: to });
    }),
    item('Delete', () => removeFolder(folder), 'is-danger')));
  return menu;
}

const viewName = () => (safeStorage((s) => s.getItem('archiveView')) === 'list' ? 'list' : 'folders');

function viewSwitch() {
  const button = ([name, label]) => {
    const icon = $(`#viewIcons`).content.querySelector(`[data-icon="${name}"]`).cloneNode(true);
    return h('button', { class: 'view-button', type: 'button', 'data-view': name, title: label, 'aria-label': label, 'aria-pressed': String(viewName() === name),
      onClick: (e) => {
        safeStorage((s) => s.setItem('archiveView', name));
        $('#archiveTiles').dataset.view = name;
        $$('.view-button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
      } }, icon);
  };
  return h('div', { class: 'archive-view', role: 'group', 'aria-label': 'View' }, [['folders', 'Folders'], ['list', 'List']].map(button));
}

/* Dragging the path moves it sideways; a drag is not a click on the name under it. */
function dragToScroll(box) {
  let start = null, moved = false;
  box.addEventListener('pointerdown', (e) => { if (e.button === 0) { start = e.clientX + box.scrollLeft; moved = false; } });
  addEventListener('pointermove', (e) => {
    if (start === null) return;
    if (Math.abs(start - e.clientX - box.scrollLeft) > 4) moved = true;
    if (moved) box.scrollLeft = start - e.clientX;
  });
  ['pointerup', 'pointercancel'].forEach((type) => addEventListener(type, () => { start = null; }));
  box.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
}

function renameFolder(folder) {
  const dialog = h('dialog', { class: 'modal', 'aria-labelledby': 'renameTitle' });
  const close = () => { dialog.close(); dialog.remove(); };
  const name = h('input', { onFocus: (e) => e.target.select(), class: 'text-control', id: 'renameName', maxlength: '80', value: folder.name, 'aria-labelledby': 'renameTitle' });
  dialog.append(h('h2', { id: 'renameTitle' }, 'Rename archive'), name, h('div', { class: 'editor-actions' },
    h('button', { class: 'button button-secondary', type: 'button', onClick: close }, 'Cancel'),
    h('button', { class: 'button button-primary', type: 'button', id: 'renameOk', onClick: () => { close(); act({ action: 'rename', id: folder.id, name: name.value }); } }, 'Rename')));
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  document.body.append(dialog);
  dialog.showModal();
}

function marks() {
  ['#moveAlerts', '#restoreAlerts', '#deleteAlerts'].forEach((id) => { $(id).hidden = !V.selected.size; });
  $('#moveAlerts').disabled = !V.selected.size;
  $('#restoreAlerts').disabled = !V.selected.size;
  $('#deleteAlerts').disabled = !V.selected.size;
  $('#selectArchived').checked = V.alerts.length > 0 && V.selected.size === V.alerts.length;
  $('#archiveCount').textContent = V.selected.size ? `${V.selected.size} selected` : `${formatNumber(V.alerts.length)} alerts`;
}

function openArchived(index) {
  EventDetail.open({
    items: V.alerts.map((a) => ({ id: a.event_id, alert_id: a.id, record_id: a.record_id, source: a.channel })), index,
    load: async (item) => { const data = await api(`/api/alert/${item.alert_id}/event`); if (data.alert) data.alert.archived = true; return data; },
    onAlertChanged: () => load(),
  });
}

function draw(data) {
  V.folders = data.folders;
  V.alerts = data.alerts;
  V.unsorted = data.unsorted;
  const top = V.folder === null;
  const here = V.folders.find((f) => f.id === V.folder);
  const crumbs = [];
  for (let f = here; f; f = V.folders.find((x) => x.id === f.parent)) crumbs.unshift(f);
  const crumb = (label, id) => h('button', { class: `button button-ghost button-small${id === V.folder ? ' is-here' : ''}`, type: 'button', title: label, 'aria-current': id === V.folder ? 'location' : null, onClick: () => open(id) }, label);
  const path = h('div', { class: 'path-crumbs' }, crumb('All archives', null),
    V.folder === '' ? crumb('Unsorted', '') : crumbs.map((f) => crumb(f.name, f.id)));
  dragToScroll(path);
  $('#archivePath').replaceChildren(path, ...(top ? [viewSwitch()] : []));
  path.scrollLeft = path.scrollWidth;       // the end of a long path: where you are
  $('#archiveTiles').dataset.view = viewName();
  const inside = V.folders.filter((f) => f.parent === (V.folder || '') && V.folder !== '');
  const children = top ? V.folders.filter((f) => !f.parent) : inside;
  const tiles = children.map((f) => tile(f.id, f.name, f.count, folderMenu(f)));
  if (top && data.unsorted) tiles.push(tile('', 'Unsorted', data.unsorted));
  const none = () => h('div', { class: 'empty-state' }, h('span', { class: 'folder-icon is-empty', 'aria-hidden': 'true' }), h('p', null, 'No archives.'),
    h('button', { class: 'button button-primary button-small', type: 'button', onClick: () => $('#newArchive').click() }, 'Create archive'));
  $('#archiveTiles').replaceChildren(...(tiles.length || !top ? tiles : [none()]));
  $('#archiveBar').hidden = top;
  $('.table-wrap').hidden = top;
  $('#archiveRows').replaceChildren(...V.alerts.slice(0, V.shown).map((a, index) => h('tr', { class: 'clickable-row', tabindex: '0',
    'aria-label': `${a.severity} alert: ${a.rule_name}. Press Enter to open the event.`,
    onClick: (e) => { if (!e.target.closest('input, a')) openArchived(index); },
    onKeydown: (e) => { if (e.key === 'Enter' && e.target.tagName === 'TR') openArchived(index); } },
    h('td', null, h('input', { type: 'checkbox', 'aria-label': `Select ${a.rule_name}`, checked: V.selected.has(a.id),
      onChange: (e) => { if (e.target.checked) V.selected.add(a.id); else V.selected.delete(a.id); marks(); } })),
    h('td', null, new Date(a.event_time || a.time || a.created_at).toLocaleString()),
    h('td', null, a.severity), h('td', null, a.status), h('td', null, a.rule_name),
    h('td', null, h('a', { href: `/events?alert=${encodeURIComponent(a.id)}` }, 'Open event')))));
  marks();
}

async function load() {
  try {
    draw(await api(`/api/archives?folder=${encodeURIComponent(V.folder === null ? '-' : V.folder)}`));
  } catch (error) { toast(friendly(error), 'error'); }
}

document.addEventListener('DOMContentLoaded', () => {
  const hash = location.hash.slice(1);
  V.folder = hash ? (hash === 'unsorted' ? '' : hash) : null;
  $('#newArchive').addEventListener('click', async () => {
    const dialogDone = await chooseArchive({ title: 'New archive', onlyNew: true });
    if (dialogDone !== null) load();
  });
  $('#selectArchived').addEventListener('change', (e) => { V.selected = new Set(e.target.checked ? V.alerts.map((a) => a.id) : []); draw({ folders: V.folders, alerts: V.alerts }); });
  $('#moveAlerts').addEventListener('click', async () => {
    const to = await chooseArchive({ title: 'Move alerts', allowNew: true });
    if (to !== null) act({ action: 'move_alerts', ids: [...V.selected], folder: to });
  });
  $('#restoreAlerts').addEventListener('click', () => act({ action: 'restore', ids: [...V.selected] }));
  $('#deleteAlerts').addEventListener('click', async () => {
    if (!(await confirmAction({ title: `Delete ${V.selected.size} alerts?`, message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try { await api('/api/alerts/delete', { method: 'POST', body: { ids: [...V.selected] } }); V.selected.clear(); } catch (error) { toast(friendly(error), 'error'); }
    load();
  });
  window.addEventListener('scroll', () => {
    if (V.shown < V.alerts.length && window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 600) {
      V.shown += 200;
      draw({ folders: V.folders, alerts: V.alerts, unsorted: V.unsorted });
    }
  }, { passive: true });
  document.addEventListener('click', (e) => $$('.card-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }));
  load();
});
