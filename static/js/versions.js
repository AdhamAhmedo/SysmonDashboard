'use strict';
/* Settings: every version, what is stored on this computer, install and delete. */
(() => {
  const box = () => $('#versionsBody');
  const call = (name, body) => api(`/api/update/${name}`, { method: 'POST', body: body || {} });
  const size = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

  let open = false;
  function show(on) {
    open = on;
    const list = $('#versionsList'), toggle = $('#versionsToggle');
    if (!list) return;
    list.hidden = !on;
    toggle.textContent = on ? 'Hide versions' : 'Show versions';
    toggle.setAttribute('aria-expanded', String(on));
    if (!on) $$('details', list).forEach((d) => { d.open = false; });
  }

  async function install(row) {
    const older = row.warnings.join(' ');
    const ok = await confirmAction({ title: `Install ${row.version}?`, message: `${older ? `${older} ` : ''}Your data is not changed by the installation. The dashboard restarts to finish.`, confirmLabel: `Install ${row.version}` });
    if (!ok) return;
    try { await call('install', { version: row.version }); } catch (error) { toast(friendly(error), 'error'); return; }
    document.dispatchEvent(new CustomEvent('update-started'));
  }

  async function remove() {
    const chosen = $$('#versionsBody input:checked').map((i) => i.value);
    if (!chosen.length) { toast('No stored version is selected.', 'error'); return; }
    if (!await confirmAction({ title: 'Delete stored copies?', message: chosen.join(', '), confirmLabel: 'Delete', danger: true })) return;
    try { render(await call('delete-versions', { versions: chosen })); toast('Deleted.', 'success'); }
    catch (error) { toast(friendly(error), 'error'); }
  }

  function line(row) {
    const marks = [row.installed && 'Installed', row.stored && `Stored · ${size(row.size)}`, row.removed && 'No longer available'].filter(Boolean);
    return h('div', { class: `version-row${row.removed ? ' is-removed' : ''}`, 'data-version': row.version },
      row.stored ? h('input', { type: 'checkbox', value: row.version, 'aria-label': `Select stored copy ${row.version}` }) : h('span', { class: 'version-gap' }),
      h('details', null,
        h('summary', null, h('strong', null, row.version), h('span', { class: 'muted' }, row.published_at), marks.map((m) => h('span', { class: 'version-mark' }, m))),
        h('pre', { class: 'update-notes', tabindex: '0', 'aria-label': `Release notes ${row.version}` }, row.notes || 'No release notes.'),
        row.warnings.map((w) => h('p', { class: 'notice notice-warning' }, w)),
        row.installed ? null : h('button', { type: 'button', class: 'button button-secondary button-small', disabled: !row.installable, onClick: () => install(row) }, `Install ${row.version}`)));
  }

  function render(data) {
    clear(box()).append(
      h('p', { class: 'muted' }, data.listed_at ? `List read from GitHub ${relativeTime(data.listed_at)}.` : 'The list from GitHub has not been read yet.'),
      h('div', { class: 'update-actions' },
        h('button', { type: 'button', class: 'button button-secondary button-small', id: 'versionsToggle', 'aria-controls': 'versionsList', onClick: () => show(!open) }),
        h('button', { type: 'button', class: 'button button-secondary button-small', id: 'versionsRefresh', onClick: refresh }, 'Read list from GitHub')),
      h('div', { id: 'versionsList' },
        h('div', { class: 'version-list' }, data.versions.map(line)),
        data.versions.some((r) => r.stored) ? h('div', { class: 'update-actions' }, h('button', { type: 'button', class: 'button button-small reset-button', id: 'versionsDelete', onClick: remove }, 'Delete selected copies')) : null));
    show(open);
  }

  async function load() {
    try { render(await call('versions')); } catch (error) { box().textContent = friendly(error); }
  }

  async function refresh() {
    try {
      const state = await call('check');
      toast(state.notice || state.last_message || 'Checked.');
      open = true;
      await load();
    } catch (error) { toast(friendly(error), 'error'); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!box()) return;
    load();
    // Where the click started is asked, because reading the list redraws the buttons.
    document.addEventListener('click', (e) => {
      if (open && !e.composedPath().some((n) => n.id === 'versions' || n.tagName === 'DIALOG' || n.id === 'toastHost')) show(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open && !$('dialog[open]')) show(false); });
    addEventListener('hashchange', () => { if (location.hash !== '#versions') show(false); });
  });
})();
