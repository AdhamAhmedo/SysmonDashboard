'use strict';

const archivePost = (body) => api('/api/archives', { method: 'POST', body });

/* "Parent / Child" names for a list of folders. */
function archivePath(folders, folder) {
  const parent = folders.find((f) => f.id === folder.parent);
  return parent ? `${archivePath(folders, parent)} / ${folder.name}` : folder.name;
}

/* Ask where to put something. Resolves to a folder id ('' is the top), or null on Cancel.
   allowNew adds a name field, filled with the date. */
async function chooseArchive({ title, allowNew = false, topLabel = 'Unsorted', exclude = '' }) {
  const { folders } = await api('/api/archives');
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'modal', 'aria-labelledby': 'archiveTitle' });
    const finish = (value) => { dialog.close(); dialog.remove(); resolve(value); };
    const options = [...(allowNew ? [['new', 'New archive']] : []), ['', topLabel],
      ...folders.filter((f) => f.id !== exclude).map((f) => [f.id, archivePath(folders, f)])];
    const where = h('select', { class: 'select-control full-width', id: 'archiveWhere' }, options.map(([v, t]) => h('option', { value: v }, t)));
    const name = h('input', { class: 'text-control', id: 'archiveName', maxlength: '80', value: `Alerts ${new Date().toLocaleDateString('en-CA')}` });
    const inside = h('select', { class: 'select-control full-width', id: 'archiveInside' },
      [['', 'Top level'], ...folders.map((f) => [f.id, archivePath(folders, f)])].map(([v, t]) => h('option', { value: v }, t)));
    const fields = h('div', { hidden: !allowNew }, h('label', { class: 'field-label', for: 'archiveName' }, 'Name'), name,
      h('label', { class: 'field-label', for: 'archiveInside' }, 'Inside'), inside);
    where.addEventListener('change', () => { fields.hidden = where.value !== 'new'; });
    const ok = async () => {
      try {
        finish(where.value === 'new' ? (await archivePost({ action: 'create', name: name.value, folder: inside.value })).created.id : where.value);
      } catch (error) { toast(friendly(error), 'error'); }
    };
    dialog.append(h('h2', { id: 'archiveTitle' }, title), h('label', { class: 'field-label', for: 'archiveWhere' }, 'Archive'), where, fields,
      h('div', { class: 'editor-actions' }, h('button', { class: 'button button-secondary', type: 'button', onClick: () => finish(null) }, 'Cancel'),
        h('button', { class: 'button button-primary', type: 'button', id: 'archiveOk', onClick: ok }, 'OK')));
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(null); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
