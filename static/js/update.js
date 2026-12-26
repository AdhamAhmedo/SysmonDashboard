/* Sysmon Dashboard - updates: header badge, update panel (all pages) and the Updates and Go back sections on the Settings page. */
'use strict';

(function () {
  const badge = $('#updateBadge');
  const panel = $('#updatePanel');
  const box = $('#updatesBody');
  const goBackBox = $('#goBackBody');
  if (!badge || !panel) return;

  let state = null;
  let timer = null;
  let waiting = false;
  const call = (name, body) => api(`/api/update/${name}`, { method: 'POST', body: body || {} });

  const HISTORY_TEXT = {
    updated: (e) => `Changed ${e.from} to ${e.to}`,
    rolled_back: (e) => `Went back from ${e.from} to ${e.to}`,
    restored: (e) => `Restored version ${e.to}`,
    failed: (e) => `Update to ${e.to} failed. Version ${e.from} kept`,
    failed_start: (e) => `Version ${e.to} did not start. Version ${e.from} restored`,
    interrupted: (e) => `Update to ${e.to} was interrupted. Version ${e.from} kept`,
  };

  function historyLine(entry) {
    const text = (HISTORY_TEXT[entry.action] || (() => entry.action))(entry);
    return h('li', null, h('span', { class: 'muted' }, `${formatTime(entry.time)} · `), text);
  }

  /* ---------- the panel ---------- */
  function openPanel(open) {
    panel.hidden = !open;
    badge.setAttribute('aria-expanded', String(open));
    if (open) render();
  }

  function releaseLink(url) {
    return url ? h('a', { class: 'button button-secondary', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Release page') : null;
  }

  function versionStep(from, to) {
    return h('div', { class: 'version-step' },
      h('div', null, h('small', null, 'Installed'), h('strong', null, from)),
      h('span', { 'aria-hidden': 'true' }, '→'),
      h('div', { class: 'is-new' }, h('small', null, 'New'), h('strong', null, to)));
  }

  function publishedDate(value) {
    const date = parseTime(value);
    return date ? date.toLocaleDateString([], { dateStyle: 'medium' }) : value;
  }

  function panelContent() {
    const s = state;
    const out = [];
    const install = s.install || {};
    if (waiting) {
      out.push(h('h2', null, 'Restarting…'), h('p', { class: 'muted', role: 'status', id: 'updateWait' }, 'The page reloads when the dashboard is back.'));
    } else if (s.pending) {
      const back = s.pending.kind === 'rollback';
      out.push(h('h2', null, back ? `Going back to ${s.pending.version}` : `Version ${s.pending.version} is ready`));
      out.push(h('p', { class: 'muted', role: 'status' }, s.launcher ? 'Restart to finish.' : 'Restart the dashboard to finish.'));
      if (s.pending.requirements_installed) out.push(h('p', { class: 'muted' }, 'New requirements were installed.'));
      if (s.pending.launcher_note) out.push(h('p', { class: 'notice notice-warning' }, 'This release changes start.bat. Copy the new file from the release page after the restart. It is not replaced automatically.'));
      if (s.launcher) out.push(h('div', { class: 'update-actions' }, h('button', { class: 'button button-primary', id: 'updateRestart', type: 'button', onClick: restartNow }, 'Restart now')));
    } else if (install.running) {
      out.push(h('h2', null, `Installing ${install.version || ''}`), h('p', { class: 'muted', role: 'status', id: 'updateProgress' }, install.message));
    } else if (s.available) {
      const a = s.available;
      out.push(h('h2', null, `Version ${a.version} is available`));
      out.push(versionStep(s.current_version, a.version));
      if (a.published_at) out.push(h('p', { class: 'muted' }, `Published ${publishedDate(a.published_at)}`));
      if (install.error) out.push(h('p', { class: 'notice notice-error', role: 'alert' }, install.error));
      out.push(h('h3', null, 'What changes'));
      out.push(h('pre', { class: 'update-notes', tabindex: '0', 'aria-label': 'Release notes' }, a.notes || 'No release notes.'));
      out.push(h('p', { class: 'hint-text' }, 'Alerts, rules and settings are kept. A restart finishes the update.'));
      out.push(h('div', { class: 'update-actions' },
        h('button', { class: 'button button-primary', id: 'updateInstall', type: 'button', onClick: () => installNow(a.version) }, 'Download and install'),
        releaseLink(a.page_url)));
    } else {
      out.push(h('h2', null, 'Updates'), h('p', { class: 'muted' }, s.last_message || 'No update is available.'));
    }
    return out;
  }

  function render() {
    if (!state) return;
    const s = state;
    const show = !!(s.available || s.pending || (s.install && s.install.running));
    badge.hidden = !show;
    if (show) {
      if (s.pending) badge.textContent = 'Restart to finish';
      else if (s.install && s.install.running) badge.textContent = 'Installing…';
      else badge.replaceChildren('Update', h('span', { class: 'update-badge-versions' }, ` ${s.current_version} → ${s.available.version}`));
    }
    if (!panel.hidden) clear(panel).append(...panelContent());
    renderBox();
  }

  /* ---------- the Updates and Go back sections on the Settings page ---------- */
  function renderBox() {
    if (!state) return;
    if (!box) { renderGoBack(); return; }
    const s = state;
    const checked = h('input', { type: 'checkbox', id: 'updateEnabled', checked: s.enabled, onChange: (e) => toggle(e.target) });
    const status = s.checking ? 'Checking…' : (s.last_message ? `${s.last_message}${s.last_check_at ? ` (${relativeTime(s.last_check_at)})` : ''}` : 'Not checked yet.');
    const rows = [
      h('p', { class: 'update-line' }, h('span', { class: 'muted' }, 'Installed version'), h('strong', { id: 'updateCurrent' }, s.current_version)),
      h('label', { class: 'update-check', htmlFor: 'updateEnabled' }, checked, h('span', null, 'Check for updates')),
      h('p', { class: 'hint-text' }, 'Off by default. When on, the dashboard asks GitHub for the newest release each time it starts, once a day while it is running, and when you press Check now. GitHub can see your IP address. Nothing about your events, rules or computer is sent.'),
      h('div', { class: 'button-row stacked' },
        h('button', { class: 'button button-secondary button-block', id: 'updateCheck', type: 'button', disabled: s.checking, onClick: checkNow }, 'Check now')),
      h('p', { class: 'muted', id: 'updateStatus', role: 'status' }, status),
    ];
    if (s.available || s.pending) rows.push(h('button', { class: 'button button-primary button-block', id: 'updateOpen', type: 'button', onClick: () => openPanel(true) }, s.pending ? 'Restart to finish' : `Version ${s.available.version} is available`));
    clear(box).append(...rows);
    renderGoBack();
  }

  function renderGoBack() {
    if (!goBackBox) return;
    const s = state;
    const rows = [];
    if (s.previous) {
      rows.push(h('p', { class: 'update-line' }, h('span', { class: 'muted' }, 'Previous version'), h('strong', { id: 'updatePrevious' }, s.previous.version)),
        h('button', { class: 'button button-secondary', id: 'updateRollback', type: 'button', disabled: !!s.pending || (s.install && s.install.running), onClick: () => goBack(s.previous.version) }, `Go back to ${s.previous.version}`));
    } else {
      rows.push(h('p', { class: 'muted', id: 'updatePrevious' }, 'No previous version is saved yet. It is saved when an update is installed.'));
    }
    if (s.history && s.history.length) {
      rows.push(h('details', { class: 'applied-details', id: 'updateHistory' }, h('summary', null, `Update history (${s.history.length})`), h('ul', { class: 'plain-list update-history' }, s.history.map(historyLine))));
    }
    clear(goBackBox).append(...rows);

  }

  /* ---------- actions ---------- */
  async function refresh() {
    clearTimeout(timer);
    try { state = await call('status'); } catch (error) { return; }   // the badge stays hidden if the status cannot be read
    render();
    if (state.checking || (state.install && state.install.running)) timer = setTimeout(refresh, 1000);
  }

  async function toggle(input) {
    try { state = await call('settings', { check_enabled: input.checked }); render(); if (input.checked) toast('Update check is on.'); else toast('Update check is off.'); }
    catch (error) { input.checked = !input.checked; toast(friendly(error), 'error'); }
  }

  async function checkNow(event) {
    setBusy(event.currentTarget, true, 'Checking…');
    try { state = await call('check'); render(); if (state.notice) toast(state.notice); }
    catch (error) { toast(friendly(error), 'error'); }
    finally { setBusy($('#updateCheck'), false); }
  }

  async function installNow(version) {
    try { state = await call('install', { version }); } catch (error) { toast(friendly(error), 'error'); return; }
    render();
    refresh();
  }

  async function goBack(version) {
    const ok = await confirmAction({ title: `Go back to ${version}?`, message: 'The dashboard restores the previous program files and restarts. Your data is not changed.', confirmLabel: `Go back to ${version}` });
    if (!ok) return;
    try { state = await call('rollback', { version }); } catch (error) { toast(friendly(error), 'error'); return; }
    openPanel(true);
    render();
  }

  async function restartNow() {
    const target = state.pending ? state.pending.version : null;
    try { await call('restart'); } catch (error) { toast(friendly(error), 'error'); return; }
    waiting = true;
    render();
    waitForServer(target, Date.now());
  }

  async function waitForServer(target, started) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      const response = await fetch('/api/update/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await response.json();
      if (data && data.current_version === target) { location.reload(); return; }
    } catch (error) { /* the server is still down */ }
    if (Date.now() - started > 90000) {
      waiting = false;
      state = Object.assign({}, state, { available: null, pending: null, last_message: 'The dashboard did not come back. Start start.bat again.' });
      render();
      return;
    }
    waitForServer(target, started);
  }

  document.addEventListener('update-started', () => { openPanel(true); refresh(); });
  badge.addEventListener('click', () => openPanel(panel.hidden));
  document.addEventListener('click', (event) => { if (!panel.hidden && !panel.contains(event.target) && !event.composedPath().includes(badge) && !event.target.closest('dialog, #updateOpen')) openPanel(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) { openPanel(false); badge.focus(); } });
  refresh();
})();
