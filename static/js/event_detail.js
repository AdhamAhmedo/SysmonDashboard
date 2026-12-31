'use strict';
/* The event details panel, shared by the Events and Alerts pages. */

const EventDetail = (() => {
  const FIELD_GROUPS = [
    ['Network', ['Protocol', 'Initiated', 'SourceIp', 'SourceHostname', 'SourcePort', 'SourcePortName', 'SourceIsIpv6', 'DestinationIp', 'DestinationHostname', 'DestinationPort', 'DestinationPortName', 'DestinationIsIpv6']],
    ['Process', ['Image', 'CommandLine', 'CurrentDirectory', 'User', 'IntegrityLevel', 'ProcessId', 'OriginalFileName', 'FileVersion', 'Description', 'Product', 'Company', 'TerminalSessionId']],
    ['Parent process', ['ParentImage', 'ParentCommandLine', 'ParentUser', 'ParentProcessId']],
    ['Source and target', ['SourceImage', 'SourceUser', 'SourceProcessId', 'SourceThreadId', 'TargetImage', 'TargetUser', 'TargetProcessId', 'GrantedAccess', 'CallTrace', 'NewThreadId', 'StartAddress', 'StartModule', 'StartFunction']],
    ['File', ['TargetFilename', 'CreationUtcTime', 'PreviousCreationUtcTime', 'IsExecutable', 'Archived', 'Contents']],
    ['Registry', ['EventType', 'TargetObject', 'Details', 'NewName']],
    ['DNS', ['QueryName', 'QueryStatus', 'QueryResults']],
    ['Pipe and WMI', ['PipeName', 'Operation', 'EventNamespace', 'Name', 'Query', 'Type', 'Destination', 'Consumer', 'Filter']],
    ['Loaded file or driver', ['ImageLoaded', 'Signed', 'Signature', 'SignatureStatus']],
    ['Hashes', ['Hashes', 'Hash']],
    ['Identifiers', ['UtcTime', 'ProcessGuid', 'ParentProcessGuid', 'LogonGuid', 'LogonId', 'SourceProcessGuid', 'SourceProcessGUID', 'TargetProcessGuid', 'TargetProcessGUID']],
  ];
  const RELATED_SCOPES = [['family', 'Process family (parent and children)'], ['process', 'This process only'], ['window', 'Everything nearby']];
  const RELATED_WINDOWS = [[60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [3600, '1 hour'], [21600, '6 hours'], [86400, '24 hours']];

  const state = { items: [], index: -1, terms: [], load: null, current: null, tab: 'details', lastFocus: null, back: [],
                  related: { scope: 'family', window: 3600 }, token: 0, showRule: false };

  const el = (id) => document.getElementById(id);
  const base = (path) => String(path || '').split(/[\\/]/).pop();
  const dir = (path) => { const p = String(path || ''); const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')); return i > 0 ? p.slice(0, i + 1) : ''; };

  /* ---------- highlighting ---------- */
  function marked(text) {
    const value = text === null || text === undefined ? '' : String(text);
    const terms = (state.terms || []).filter(Boolean);
    if (!terms.length || !value) return document.createTextNode(value);
    const pattern = new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|'), 'gi');
    const fragment = document.createDocumentFragment();
    let last = 0;
    value.replace(pattern, (match, offset) => { fragment.append(value.slice(last, offset)); fragment.append(h('mark', null, match)); last = offset + match.length; return match; });
    fragment.append(value.slice(last));
    return fragment;
  }

  /* ---------- the one-line sentence, with the important words styled ---------- */
  const P = (v) => ({ k: 'program', v }), F = (v) => ({ k: 'file', v }), A = (v) => ({ k: 'address', v }),
        U = (v) => ({ k: 'user', v }), N = (v) => ({ k: 'name', v }), D = (v) => ({ k: 'path', v }), T = (v) => ({ k: 'text', v });
  const KIND_LABEL = { program: 'Program', file: 'File name', address: 'Network address', user: 'User', name: 'Name', path: 'Folder' };

  function headlineParts(event) {
    if (event.source) return [T(typeName(event)), [T(' · '), T(event.details)]];
    const f = event.fields || {};
    const id = Number(event.id);
    const who = event.process || base(f.Image) || 'A program';
    const parent = base(f.ParentImage);
    const file = (path) => [F(base(path) || '(unknown)'), dir(path) ? [T(' in '), D(dir(path))] : null];
    switch (id) {
      case 1: return [P(who), T(' started'), parent ? [T(', launched by '), P(parent)] : null, f.User ? [T(' for '), U(f.User)] : null];
      case 5: return [P(who), T(' stopped')];
      case 3: return [P(who), T(' connected to '), A(`${f.DestinationHostname && f.DestinationHostname !== '-' ? f.DestinationHostname + ' ' : ''}${event.dst || f.DestinationIp || ''}`.trim()), f.Protocol ? T(` (${String(f.Protocol).toUpperCase()})`) : null];
      case 22: return [P(who), T(' looked up the address of '), A(f.QueryName || '')];
      case 11: return [P(who), T(' created the file '), file(f.TargetFilename)];
      case 23: case 26: return [P(who), T(' deleted the file '), file(f.TargetFilename)];
      case 15: return [P(who), T(' created a file stream on '), file(f.TargetFilename)];
      case 12: case 13: case 14: {
        const key = String(f.TargetObject || '').replace(/\//g, '\\');
        return [P(who), T(' changed the registry value '), N(base(key)), key.includes('\\') ? [T(' in '), D(key.slice(0, key.lastIndexOf('\\') + 1))] : null];
      }
      case 7: return [P(who), T(' loaded '), ...file(f.ImageLoaded)];
      case 6: return [T('Driver loaded: '), ...file(f.ImageLoaded)];
      case 8: return [P(base(f.SourceImage)), T(' started a thread inside '), P(base(f.TargetImage))];
      case 10: return [P(base(f.SourceImage)), T(' accessed the memory of '), P(base(f.TargetImage))];
      case 17: case 18: return [P(who), T(id === 17 ? ' created the pipe ' : ' connected to the pipe '), N(f.PipeName || '')];
      case 16: return [T('Sysmon configuration changed'), f.Configuration ? [T(': '), ...file(f.Configuration)] : null];
      case 4: return [T('Sysmon service state: '), N(f.State || 'changed')];
      default: return [T(eventTypeName(id)), event.process ? [T(' · '), P(event.process)] : null];
    }
  }

  function partsNode(parts) {
    const out = [];
    parts.flat(Infinity).forEach((part) => {
      if (!part) return;
      if (part.k === 'text') out.push(part.v);
      else out.push(h('span', { class: `hl hl-${part.k}`, title: KIND_LABEL[part.k] || '' }, marked(part.v)));
    });
    return out;
  }

  /* ---------- tabs ---------- */
  function renderTabs() {
    const tabs = clear(el('drawerTabs'));
    const windows = Boolean((state.items[state.index] || {}).source || (state.current && state.current.alert && state.current.alert.channel));      // related events exist for Sysmon only
    if (windows && state.tab === 'related') state.tab = 'details';
    [['details', 'Details'], ['raw', 'Raw XML'], ...(windows ? [] : [['related', 'Related']])].forEach(([key, label]) => {
      tabs.append(h('button', { class: `tab ${state.tab === key ? 'active' : ''}`, role: 'tab', type: 'button', id: `tab-${key}`,
        'aria-selected': String(state.tab === key), onClick: () => { state.tab = key; safeStorage((s) => s.setItem('eventTab', key)); renderTabs(); renderPanel(); } }, label));
    });
  }

  function renderPanel() {
    const content = el('drawerContent');
    content.setAttribute('aria-labelledby', `tab-${state.tab}`);
    if (!state.current) return;
    const nodes = { details: detailsPanel, raw: rawPanel, related: relatedPanel }[state.tab]();
    content.replaceChildren(...nodes);
    content.scrollTop = 0;
  }

  /* ---------- Details tab ---------- */
  function valueNode(name, value) {
    const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
    const node = h('span', { class: 'detail-value' }, marked(text) || '');
    if (/Ip$/.test(name) && text) node.append(' ', h('span', { class: 'badge' }, text.includes(':') ? 'IPv6' : 'IPv4'));
    if (/^(Image|ParentImage|SourceImage|TargetImage|ImageLoaded|TargetFilename)$/.test(name) && text) node.classList.add('is-path');
    return node;
  }

  /* Which Sysmon rule recorded the event: hidden until asked for, then looked up in every configuration kept. */
  function ruleInfo(event) {
    const fields = event.fields || {};
    const name = String(fields.RuleName || '');
    const box = h('div', { class: 'rule-box' });
    if (name && name !== '-') {
      box.append(h('div', null, h('span', { class: 'detail-key' }, 'Sysmon rule'), ' ', h('strong', null, name)));
      const where = h('div', { class: 'rule-where muted' }, 'Searching configurations…');
      box.append(where);
      api(`/api/settings/find-rule?name=${encodeURIComponent(name)}`).then((r) => {
        if (!r.found) {
          where.replaceChildren(h('span', null, `Not found in the current draft, ${r.searched.applied} applied configuration${r.searched.applied === 1 ? '' : 's'} or ${r.searched.backups} backup${r.searched.backups === 1 ? '' : 's'}. `),
            h('a', { class: 'text-link', href: `/settings?find=${encodeURIComponent(name)}&active=1#apply` }, 'Check what Sysmon is using now →'));
          return;
        }
        where.className = 'rule-where';
        where.replaceChildren(...r.sources.map((src) => h('div', null,
          h('a', { class: 'text-link', href: `/settings?find=${encodeURIComponent(name)}${src.file ? `&source=${src.kind}&file=${encodeURIComponent(src.file)}` : ''}#editor` },
            src.kind === 'draft' ? 'Current draft' : (src.kind === 'applied' ? `Configuration applied ${formatTime(src.when)}` : `Backup from ${formatTime(src.when)}`)),
          src.count > 1 ? ` (${src.count} filters)` : '')));
      }).catch(() => where.replaceChildren('The configurations could not be searched right now.'));
    } else {
      const tag = EVENT_TAGS[Number(event.id)];
      box.append(h('div', null, h('span', { class: 'detail-key' }, 'Sysmon rule'), ' ', h('span', { class: 'muted' }, 'none named')));
      box.append(tag
        ? h('div', { class: 'rule-where' }, `Recorded by the ${eventTypeName(event.id)} section (event ${event.id}). `, h('a', { class: 'text-link', href: `/settings?section=${tag}#editor` }, 'Show that section →'))
        : h('div', { class: 'rule-where muted' }, 'Sysmon records this event itself; no rule is involved.'));
    }
    return box;
  }

  /* One field. On the Events page it can be added to the search as a filter. */
  function fieldRow(name, value) {
    const row = h('div', { class: 'detail-row' }, h('span', { class: 'detail-key' }, name), valueNode(name, value));
    if (typeof applyFieldFilter === 'function' && /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && typeof value === 'string' && value && !/[\r\n]/.test(value)) {
      row.classList.add('has-filter');
      row.append(h('span', { class: 'field-actions' }, [['=', 'Filter', false], ['≠', 'Exclude', true]].map(([sign, word, exclude]) =>
        h('button', { type: 'button', class: `field-action ${exclude ? 'is-exclude' : 'is-include'}`, title: `${word} ${name}`, 'aria-label': `${word} ${name}`,
          'data-part': fieldPart(name, value, exclude), 'aria-pressed': String(inSearch(fieldPart(name, value, exclude))), onClick: () => applyFieldFilter(name, value, exclude) }, sign)),
        typeof addFieldColumn === 'function' ? h('button', { type: 'button', class: 'field-action is-column', title: `Add column ${name}`, 'aria-label': `Add column ${name}`,
          'data-column': name, 'aria-pressed': String(hasColumn(name)), onClick: () => addFieldColumn(name) }, '+') : null));
    }
    return row;
  }

  function detailsPanel() {
    const { event } = state.current;
    const fields = event.fields || {};
    const used = new Set(['RuleName']);
    const nodes = [];
    const user = (event.source ? event.user : fields.User) ? `User: ${event.source ? event.user : fields.User}` : '';
    const menu = kebab(() => [
      ...(event.source ? [] : [{ label: state.showRule ? 'Hide the Sysmon rule' : 'Which Sysmon rule recorded this?', onClick: () => { state.showRule = !state.showRule; renderPanel(); } }]),
      { label: 'Copy fields', onClick: () => copyText(JSON.stringify(fields, null, 2)) },
      { label: 'Copy raw XML', onClick: () => copyText(event.raw_xml || '') },
    ], { label: 'More about this event', className: 'summary-menu' });
    nodes.push(h('div', { class: 'detail-summary' }, menu, h('strong', { class: 'headline' }, partsNode(headlineParts(event))),
      h('span', null, [formatTime(event.time), event.computer ? `Computer: ${event.computer}` : '', user].filter(Boolean).join('  ·  '))));
    if (state.showRule) nodes.push(ruleInfo(event));
    FIELD_GROUPS.forEach(([title, names]) => {
      const present = names.filter((n) => Object.prototype.hasOwnProperty.call(fields, n));
      if (!present.length) return;
      present.forEach((n) => used.add(n));
      nodes.push(h('section', { class: 'field-group' }, h('h3', null, title), present.map((n) => fieldRow(n, fields[n]))));
    });
    const other = Object.keys(fields).filter((n) => !used.has(n));
    if (other.length) nodes.push(h('section', { class: 'field-group' }, h('h3', null, 'Other'), other.map((n) => fieldRow(n, fields[n]))));
    const system = event.system || {};
    nodes.push(h('details', { class: 'field-group system-group' }, h('summary', null, 'System'),
      [['Record ID', system.record_id || event.record_id], ['Computer', system.computer || event.computer], ['Provider', system.provider || event.provider], ['Channel', system.channel]]
        .filter(([, v]) => v).map(([k, v]) => h('div', { class: 'detail-row' }, h('span', { class: 'detail-key' }, k), h('span', { class: 'detail-value' }, v)))));
    return nodes;
  }

  /* ---------- Raw tab ---------- */
  function rawPanel() {
    const { event } = state.current;
    const nodes = [];
    if (event.reconstructed) nodes.push(h('div', { class: 'notice notice-info' }, 'This text was rebuilt from the saved fields because the original raw log was not saved.'));
    nodes.push(h('div', { class: 'button-row tight' }, h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => copyText(event.raw_xml || '') }, 'Copy')));
    nodes.push(h('pre', { class: 'raw-xml raw-main', tabindex: '0' }, marked(event.raw_xml || '')));
    return nodes;
  }

  /* ---------- Related tab ---------- */
  function select(options, value, onChange, label) {
    return h('select', { class: 'select-control', 'aria-label': label, onChange: (e) => onChange(Number.isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value)) },
      options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
  }

  function relatedPanel() {
    const { event, source } = state.current;
    const box = h('div', { class: 'related-results' });
    const nodes = [];
    if (source === 'saved') {
      nodes.push(h('div', { class: 'notice notice-info' }, 'This event is no longer in the Windows log, so related events cannot be searched. If you saved related events with this alert, download them from the alert bar above.'));
      return nodes;
    }
    nodes.push(h('div', { class: 'related-controls' },
      select(RELATED_SCOPES, state.related.scope, (v) => { state.related.scope = v; }, 'What to include'),
      select(RELATED_WINDOWS, state.related.window, (v) => { state.related.window = v; }, 'Time window around the event'),
      h('button', { class: 'button button-primary button-small', type: 'button', onClick: () => runRelated(box) }, 'Find related events')));
    nodes.push(h('p', { class: 'hint-text' }, 'The window is measured before and after this event.'));
    nodes.push(box);
    return nodes;
  }

  async function runRelated(box) {
    const { event } = state.current;
    const mine = state.token;
    box.replaceChildren(h('div', { class: 'empty-state' }, 'Searching…'));
    try {
      const data = await api(`/api/events/${event.record_id}/related?scope=${state.related.scope}&window=${state.related.window}`);
      if (mine !== state.token) return;
      const notes = [h('p', { class: 'hint-text' }, `${formatNumber(data.events.length)} events. Searched ${formatNumber(data.scanned)} events from ${formatTime(data.searched_from)} to ${formatTime(data.searched_to)}.`)];
      if (data.scan_capped) notes.push(h('div', { class: 'notice notice-warning' }, 'The search reached its limit of 50,000 events before covering the whole window. Choose a shorter window for a complete answer.'));
      if (data.truncated) notes.push(h('div', { class: 'notice notice-warning' }, 'More than 2,000 events matched. The 2,000 nearest to this event are shown.'));
      const list = h('div', { class: 'related-list' }, data.events.map((item) => h('button', { type: 'button', class: `related-item ${item.record_id === String(event.record_id) ? 'is-base' : ''}`,
        'aria-current': item.record_id === String(event.record_id) ? 'true' : null, onClick: () => openRelated(item) },
        h('span', { class: 'event-time' }, formatTime(item.time)), h('span', { class: 'event-id' }, item.id), h('span', { class: 'related-text' }, item.details))));
      box.replaceChildren(...notes, data.events.length ? list : h('div', { class: 'empty-state' }, 'No related events were found in this window.'));
    } catch (error) { if (mine === state.token) box.replaceChildren(h('div', { class: 'notice notice-warning' }, friendly(error))); }
  }

  function openRelated(item) {
    state.back.push({ items: state.items, index: state.index, load: state.load, current: state.current });
    state.items = [item]; state.index = 0; state.tab = 'details';     // a newly opened event starts on its Details
    state.load = async (it) => { const d = await api(`/api/events/${it.record_id}`); return { event: d.event, source: 'live', alert: null }; };
    show();
  }

  /* ---------- alert bar ---------- */
  function renderAlertBar() {
    const host = clear(el('drawerAlert'));
    const alert = state.current && state.current.alert;
    if (!alert) return;
    const locked = Boolean(alert.archived);
    const status = h('select', { class: 'select-control', 'aria-label': 'Alert status', disabled: locked }, ['new', 'reviewing', 'resolved', 'ignored'].map((s) => h('option', { value: s, selected: s === alert.status }, s[0].toUpperCase() + s.slice(1))));
    const note = h('input', { class: 'text-control', value: alert.note || '', placeholder: 'Note (optional)', maxlength: 2000, 'aria-label': 'Note', disabled: locked });
    const evidence = h('div', { class: 'evidence-row' });
    const save = h('button', { class: 'button button-primary button-small', type: 'button', disabled: locked, title: locked ? 'Archived alerts are read-only' : null, onClick: async () => {
      try { const d = await api(`/api/alert/${alert.id}`, { method: 'PATCH', body: { status: status.value, note: note.value } }); Object.assign(alert, d.alert); toast('Alert saved.', 'success'); if (state.onAlertChanged) state.onAlertChanged(d.alert); }
      catch (error) { toast(friendly(error), 'error'); } } }, 'Save');
    host.append(h('div', { class: 'alert-bar' }, h('div', { class: 'alert-bar-title' }, severityBadge(alert.severity), h('strong', null, alert.rule_name),
        location.pathname === '/events' ? null : h('a', { class: 'text-link', href: `/events?alert=${alert.id}` }, 'Open in Events →'),
        h('span', { class: 'toolbar-spacer' }),
        // on the Alerts page the rule opens at once; elsewhere that page is opened first
        h('button', { class: 'button button-secondary button-small', type: 'button', onClick: () => {
          const event = state.current.event;
          if (typeof addException !== 'function') { location.assign(`/alerts#except=${alert.id}`); return; }
          close();
          addException(alert, event);
        } }, 'Add exception…'),
        h('button', { class: 'button button-ghost button-small danger-text', type: 'button', onClick: async () => {
          if (!(await confirmAction({ title: 'Delete this alert?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
          try { await api('/api/alerts/delete', { method: 'POST', body: { ids: [alert.id] } }); toast('Alert deleted.', 'success'); close(); if (state.onAlertChanged) state.onAlertChanged(alert); }
          catch (error) { toast(friendly(error), 'error'); } } }, 'Delete')),
      h('div', { class: 'alert-bar-row' }, status, note, save), evidence));
    if (!alert.channel) renderEvidence(evidence, alert);      // related events exist for Sysmon only
  }

  async function renderEvidence(box, alert) {
    box.replaceChildren();
    let info = null;
    try { info = await api(`/api/alert/${alert.id}/evidence`); } catch (error) { info = null; }
    if (info && info.exists) {
      box.append(h('span', null, `Related events saved: ${formatNumber(info.event_count)} (${formatTime(info.saved_at)}).`),
        h('a', { class: 'text-link', href: `/api/alert/${alert.id}/evidence?download=true` }, 'Download'),
        h('button', { class: 'text-link link-button', type: 'button', onClick: async () => { await api(`/api/alert/${alert.id}/evidence`, { method: 'DELETE' }); renderEvidence(box, alert); } }, 'Remove'));
      return;
    }
    if (state.current.source === 'saved') { box.append(h('span', { class: 'muted' }, 'The event is no longer in the Windows log, so related events cannot be collected now.')); return; }
    const scope = select(RELATED_SCOPES, state.related.scope, (v) => { state.related.scope = v; }, 'What to save');
    const win = select(RELATED_WINDOWS, state.related.window, (v) => { state.related.window = v; }, 'Time window');
    const button = h('button', { class: 'button button-secondary button-small', type: 'button', onClick: async () => {
      setBusy(button, true, 'Saving…');
      try { await api(`/api/alert/${alert.id}/evidence`, { method: 'POST', body: { scope: state.related.scope, window: state.related.window } }); toast('Related events saved with this alert.', 'success'); if (state.onAlertChanged) state.onAlertChanged(alert); renderEvidence(box, alert); }
      catch (error) { toast(friendly(error), 'error'); setBusy(button, false); } } }, 'Save related events');
    box.append(scope, win, button);
  }

  /* ---------- open / navigate / close ---------- */
  async function show() {
    const item = state.items[state.index];
    if (!item) return;
    const mine = ++state.token;
    state.onShow?.(item);
    const drawer = el('eventDrawer');
    if (drawer.hidden) state.lastFocus = document.activeElement;
    drawer.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => { drawer.classList.add('open'); el('drawerBackdrop').classList.add('open'); });
    el('drawerPosition').textContent = state.whole && !state.back.length
      ? `${formatNumber(state.whole.numbers[state.index])} / ${formatNumber(state.whole.total)}`
      : (state.items.length > 1 ? `${state.index + 1} / ${state.items.length}` : '');
    el('previousEvent').disabled = state.index <= 0;
    el('nextEvent').disabled = state.index >= state.items.length - 1;
    el('previousEvent').hidden = el('nextEvent').hidden = state.items.length <= 1 && !state.back.length;
    el('drawerTitle').textContent = item.id ? `${typeName(item)} (Event ${item.id})` : 'Event';
    state.current = null;
    clear(el('drawerBanner')); clear(el('drawerAlert'));
    renderTabs();
    el('drawerContent').replaceChildren(h('div', { class: 'empty-state' }, 'Loading…'));
    el('closeDrawer').focus();
    try {
      const result = await state.load(item);
      if (mine !== state.token) return;
      state.current = result;
      if (!result.event) {
        el('drawerContent').replaceChildren(h('div', { class: 'notice notice-warning' }, 'This event is no longer in the Windows log and no copy was saved with the alert.'));
        renderAlertBar();
        return;
      }
      el('drawerTitle').textContent = `${typeName(result.event)} (Event ${result.event.id})`;
      if (result.source === 'saved') {
        el('drawerBanner').replaceChildren(h('div', { class: 'notice notice-info', role: 'note' }, h('strong', null, 'Saved copy. '), 'This event is no longer in the Windows log. This is the copy saved when the alert was created.'));
      } else if (state.back.length) {
        el('drawerBanner').replaceChildren(h('button', { class: 'button button-ghost button-small', type: 'button', onClick: goBack }, '← Back to the previous event'));
      }
      renderAlertBar();
      renderPanel();
    } catch (error) {
      if (mine !== state.token) return;
      el('drawerContent').replaceChildren(h('div', { class: 'notice notice-warning' }, friendly(error)));
    }
  }

  function goBack() {
    const previous = state.back.pop();
    if (!previous) return;
    Object.assign(state, { items: previous.items, index: previous.index, load: previous.load, tab: 'details' });
    show();
  }

  function fitTitle() {
    const title = el('drawerTitle');
    title.style.fontSize = '';
    for (let size = 17; size > 11 && title.scrollWidth > title.clientWidth; size -= 1) title.style.fontSize = `${size - 1}px`;
    title.title = title.textContent;
  }
  new MutationObserver(() => requestAnimationFrame(fitTitle)).observe(document.getElementById('drawerTitle'), { childList: true, characterData: true, subtree: true });

  function open({ items, index = 0, terms = [], load, onAlertChanged = null, whole = null, onShow = null }) {
    Object.assign(state, { whole, onShow, items, index, terms, load, back: [], onAlertChanged, showRule: false, tab: safeStorage((s) => s.getItem('eventTab')) || 'details' });
    if (!['details', 'raw', 'related'].includes(state.tab)) state.tab = 'details';
    show();
  }

  function close() {
    const drawer = el('eventDrawer');
    if (drawer.hidden) return;
    drawer.classList.remove('open');
    el('drawerBackdrop').classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    state.token += 1;
    setTimeout(() => { if (!drawer.classList.contains('open')) drawer.hidden = true; }, 220);
    if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus();
    if (state.onClose) state.onClose();
  }

  function copyText(text) {
    navigator.clipboard.writeText(text).then(() => toast('Copied to the clipboard.', 'success'), () => toast('Copying is not available in this browser context.', 'error'));
  }

  function trapFocus(event) {
    const drawer = el('eventDrawer');
    if (drawer.hidden || event.key !== 'Tab') return;
    const items = $$('button, summary, a[href], select, input, pre[tabindex]', drawer).filter((n) => !n.disabled && n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!el('eventDrawer')) return;
    el('closeDrawer').addEventListener('click', close);
    el('drawerBackdrop').addEventListener('click', close);
    el('previousEvent').addEventListener('click', () => { if (state.index > 0) { state.index -= 1; show(); } else goBack(); });
    el('nextEvent').addEventListener('click', () => { if (state.index < state.items.length - 1) { state.index += 1; show(); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el('eventDrawer').hidden) close(); trapFocus(e); });
  });

  return { open, close, isOpen: () => !el('eventDrawer').hidden, headlineParts, KIND_LABEL };
})();
