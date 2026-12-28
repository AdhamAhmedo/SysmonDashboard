'use strict';

const archivePost = (body) => api('/api/archives', { method: 'POST', body });

/* "Parent / Child" names for a list of folders. */
function archivePath(folders, folder) {
  const parent = folders.find((f) => f.id === folder.parent);
  return parent ? `${archivePath(folders, parent)} / ${folder.name}` : folder.name;
}

/* Ask where to put something. Resolves to a folder id ('' is the top), or null on Cancel.
   allowNew adds a name field, filled with the date. */
async function chooseArchive({ title, allowNew = false, onlyNew = false, topLabel = 'Unsorted', exclude = '' }) {
  const { folders } = await api('/api/archives');
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'modal', 'aria-labelledby': 'archiveTitle' });
    const finish = (value) => { dialog.close(); dialog.remove(); resolve(value); };
    const short = (text) => (text.length > 60 ? `…${text.slice(-59)}` : text);
    const list = folders.filter((f) => f.id !== exclude).map((f) => [f.id, short(archivePath(folders, f))]);
    const select = (id, options) => h('select', { class: 'select-control full-width', id }, options.map(([v, t]) => h('option', { value: v }, t)));
    const where = select('archiveWhere', [...(allowNew ? [['new', 'None']] : []), ['', topLabel], ...list]);
    const inside = select('archiveInside', list);
    const nested = h('input', { type: 'checkbox', id: 'archiveNested' });
    const name = h('input', { onFocus: (e) => e.target.select(), class: 'text-control', id: 'archiveName', maxlength: '80', value: `Alerts ${new Date().toLocaleDateString('en-CA')}` });
    const label = (text, forId) => h('label', { class: 'field-label', for: forId }, text);
    const fields = h('div', { hidden: !allowNew && !onlyNew }, label('Name', 'archiveName'), name);
    const nest = h('div', { hidden: !list.length || (!allowNew && !onlyNew) }, h('label', { class: 'check-line' }, nested, ' Create inside another archive'), inside);
    inside.hidden = true;
    inside.setAttribute('aria-label', 'Inside archive');
    nested.addEventListener('change', () => { inside.hidden = !nested.checked; });
    where.addEventListener('change', () => { fields.hidden = where.value !== 'new'; nest.hidden = fields.hidden || !list.length; });
    const ok = async () => {
      try {
        finish(onlyNew || where.value === 'new' ? (await archivePost({ action: 'create', name: name.value, folder: nested.checked ? inside.value : '' })).created.id : where.value);
      } catch (error) { toast(friendly(error), 'error'); }
    };
    dialog.append(h('h2', { id: 'archiveTitle' }, title), fields,
      ...(onlyNew ? [] : [label(allowNew ? 'Or select an existing archive' : 'Archive', 'archiveWhere'), where]), nest,
      h('div', { class: 'editor-actions' }, h('button', { class: 'button button-secondary', type: 'button', onClick: () => finish(null) }, 'Cancel'),
        h('button', { class: 'button button-primary', type: 'button', id: 'archiveOk', onClick: ok }, 'OK')));
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(null); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
