'use strict';

const FIT = window.matchMedia('(min-width: 961px) and (min-height: 561px)');     // the same rule as in the CSS
const SHORT_LIST = 8;       // rows on small screens, where the page scrolls
let loading = false;
let soon = null;
let last = null;

function sourceData() { return $('#problemHost').dataset; }

function setupGuide(data) {
  const host = clear($('#problemHost'));
  const { sysmon, events_error: eventsError } = data;
  const kind = eventsError ? eventsError.kind : null;
  if (!data.sysmon_shown && !eventsError) return;     // Sysmon advice does not concern Windows logs
  if (!sysmon.platform_supported) {
    host.append(h('div', { class: 'notice notice-warning', role: 'note' },
      h('strong', null, 'This computer is not running Windows. '),
      'Sysmon only runs on Windows, so there are no events to show here. You can still explore the Configuration page.'));
  } else if (sysmon.state === 'not_installed' || kind === 'not_found') {
    host.append(h('div', { class: 'notice notice-info', role: 'note' },
      h('strong', null, 'Sysmon is not installed yet. '), 'Install it to start recording events: ',
      h('a', { class: 'text-link', href: '/settings#setup' }, 'follow the setup guide'), '.'));
  } else if (kind === 'access_denied' && !data.mixed) {
    host.append(h('div', { class: 'notice notice-warning', role: 'alert' },
      h('strong', null, 'Windows is blocking access to the Sysmon log. '), eventErrorHelp('access_denied')));
  } else if (eventsError) {
    host.append(h('div', { class: 'notice notice-error', role: 'alert' }, eventsError.message, ' ', eventErrorHelp(kind)));
  }
}

function renderAlertBand(alerts) {
  const open = alerts.open;
  const levels = alerts.open_by_severity;
  const urgent = levels.critical + levels.high;
  $('#alertBand').className = `alert-band ${urgent ? 'is-urgent' : (open ? 'is-attention' : 'is-clear')}`;
  $('#statAlerts').textContent = formatNumber(open);
  $('#statAlertsFoot').textContent = open
    ? (urgent ? `${formatNumber(urgent)} critical or high` : 'No critical or high alerts')
    : (alerts.rules_enabled ? 'Nothing to review' : 'No rules are turned on');
  Object.entries(levels).forEach(([level, count]) => {
    const value = $(`#level-${level}`);
    value.textContent = formatNumber(count);
    value.parentNode.classList.toggle('is-zero', !count);
  });
}

function sourceName(key) {
  if (key === 'sysmon') return 'Sysmon';
  return 'Windows';
}

/* "Sysmon 400 · Windows 120" */
function split(pairs) {
  const sums = {};
  pairs.forEach(([key, count]) => { sums[sourceName(key)] = (sums[sourceName(key)] || 0) + count; });
  return Object.keys(sums).sort().map((name) => `${name} ${formatNumber(sums[name])}`).join(' · ');     // Sysmon first
}

function renderStats(data) {
  const { totals, day, monitor, monitoring } = data;
  showMonitoring(monitoring);
  clear($('#systemList')).append(...(monitoring.items.length ? monitoring.items.map((item) => h('li', null,
    h('span', { class: `status-dot ${item.ok ? (item.partial ? '' : 'online') : 'offline'}`, 'aria-hidden': 'true' }),
    h('span', null, item.name), h('strong', null, item.text))) : [h('li', null, 'Every source is turned off')]));

  const readable = totals.sources.length > 0;
  $('#statLog').textContent = readable ? formatNumber(totals.total) : '—';
  $('#statLogFoot').textContent = !totals.done ? 'Counting…'
    : (readable ? split(totals.sources.map((s) => [s.key, s.total])) : 'No log can be read');

  const counted = Object.keys(day.by_source).length > 0;
  $('#statDay').textContent = counted ? formatNumber(day.total) : '—';
  $('#statDayFoot').textContent = !day.done ? 'Counting…' : (counted ? split(Object.entries(day.by_source)) : 'No log can be read');

  $('#statMonitor').textContent = monitor.running ? 'On' : 'Off';
  $('#statMonitorFoot').textContent = monitor.last_error ? 'Last check failed'
    : (monitor.running ? `Checks new events for alerts${monitor.last_run ? ` · ${relativeTime(monitor.last_run)}` : ''}` : 'New events are not checked for alerts');
}

/* Sources hidden with the squares above the chart; remembered in this browser. */
function hiddenSources() {
  return new Set((safeStorage((s) => s.getItem('overviewHidden')) || '').split(',').filter(Boolean));
}

function renderDay(day) {
  const data = sourceData();
  const color = (name) => (name === 'Sysmon' ? data.sysmonColor : data.windowsColor);
  const names = [...new Set(Object.keys(day.by_source).map(sourceName))].sort();
  const hidden = hiddenSources();
  if (names.every((name) => hidden.has(name))) names.forEach((name) => hidden.delete(name));
  const bars = day.bars.map((hour) => {
    const sums = {};
    Object.entries(hour.counts).forEach(([key, count]) => {
      const name = sourceName(key);
      if (!hidden.has(name)) sums[name] = (sums[name] || 0) + count;
    });
    return { start: parseTime(hour.start), sums, total: Object.values(sums).reduce((a, b) => a + b, 0) };
  });
  const max = Math.max(0, ...bars.map((bar) => bar.total));
  const total = bars.reduce((sum, bar) => sum + bar.total, 0);
  const clock = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const chart = clear($('#dayChart'));
  chart.append(...bars.map((bar) => {
    const text = `${clock(bar.start)}: ${formatNumber(bar.total)} events${Object.entries(bar.sums).length > 1
      ? ` (${names.filter((n) => bar.sums[n]).map((n) => `${n} ${formatNumber(bar.sums[n])}`).join(', ')})` : ''}`;
    if (!bar.total) return h('span', { class: 'day-bar' });     // nothing to open
    const from = bar.start.toISOString(), to = new Date(bar.start.getTime() + day.bucket_seconds * 1000 - 1).toISOString();
    return h('a', { class: 'day-bar', href: `/events?mode=custom&from=${from}&to=${to}`, title: text, 'aria-label': text },
      ['Windows', 'Sysmon'].filter((name) => bar.sums[name]).map((name) => {
        const part = h('span', { class: `day-part c-${color(name)}` });
        part.style.display = 'block';
        part.style.height = `${Math.max(3, (bar.sums[name] / max) * 100)}%`;
        return part;
      }));
  }));
  if (!total) chart.append(h('p', { class: 'day-empty' }, day.done ? 'No events in the last 24 hours' : 'Counting…'));
  $('#dayMax').textContent = max ? formatNumber(max) : '';
  $('#dayHalf').textContent = max > 1 ? formatNumber(Math.round(max / 2)) : '';
  clear($('#dayLegend')).append(...names.map((name) => h(names.length > 1 ? 'button' : 'span', {
    class: `legend-item c-${color(name)}`, type: names.length > 1 ? 'button' : null, 'data-source': name,
    'aria-pressed': names.length > 1 ? String(!hidden.has(name)) : null,
    title: names.length > 1 ? `${hidden.has(name) ? 'Show' : 'Hide'} ${name} in the chart` : null,
    onClick: names.length > 1 ? () => {
      if (!hidden.delete(name)) {
        if (hidden.size === names.length - 1) { toast('One source stays shown.', 'info'); return; }
        hidden.add(name);
      }
      safeStorage((s) => s.setItem('overviewHidden', [...hidden].join(',')));
      renderDay(last.day);
      $(`#dayLegend [data-source="${name}"]`)?.focus();
    } : null,
  }, h('i', { 'aria-hidden': 'true' }), name)));
  [['#dayStart', 0], ['#dayQuarter', 6], ['#dayMiddle', 12], ['#dayThree', 18]].forEach(([id, at]) => {
    $(id).textContent = bars[at] ? clock(bars[at].start) : '';
  });
}

/* Fill a list with as many items as fit; on small screens a short, fixed number. */
function fill(box, host, items) {
  host.replaceChildren(...(FIT.matches ? items : items.slice(0, SHORT_LIST)));
  while (FIT.matches && box.scrollHeight > box.clientHeight && host.children.length > 1) host.lastElementChild.remove();
}

function renderRecent(events, eventsError) {
  const body = $('#recentEvents');
  const data = sourceData();
  if (eventsError || !events.length) {
    body.replaceChildren(h('tr', null, h('td', { colspan: data.windows ? 4 : 3, class: 'empty-cell' }, eventsError ? eventsError.message : 'No events yet.')));
    return;
  }
  applyTint(body.closest('table'), data.colorStrength);
  fill(body.closest('.fit-list'), body, events.map((event) => {
    const open = () => { location.href = `/events?record=${event.record_id}${event.source ? `&log=${encodeURIComponent(event.source)}` : ''}`; };
    const color = event.source ? data.windowsColor : data.sysmonColor;
    const row = h('tr', { class: 'clickable-row', tabindex: '0', onClick: open, onKeydown: (e) => { if (e.key === 'Enter') open(); } },
      h('td', { class: 'event-time' }, formatTime(event.time)),
      data.windows ? h('td', { class: 'nowrap' }, h('span', { class: `badge source-badge c-${color}` }, event.source ? event.log : 'Sysmon')) : null,
      h('td', { class: 'nowrap' }, h('span', { class: 'event-id', title: typeName(event) }, event.id), ' ', typeName(event)),
      h('td', { class: 'event-summary-cell', title: event.details }, event.details));
    if (data.windows && (data.colorRows || data.colorMarker)) row.classList.add('src-row', `c-${color}`);
    if (data.windows && data.colorRows) row.classList.add('tinted');
    if (data.windows && data.colorMarker) row.classList.add('marked');
    return row;
  }));
}

function renderAlerts(alerts) {
  const host = $('#recentAlerts');
  if (!alerts.recent.length) {
    host.replaceChildren(h('div', { class: 'empty-state' }, alerts.rules_enabled
      ? 'No open alerts.'
      : 'No rules are turned on. Add some on the Alerts page.'));
    return;
  }
  fill(host, host, alerts.recent.map((alert) => h('a', { class: `dashboard-alert-row ${alert.severity}`, href: `/events?alert=${alert.id}` },
    h('div', null, h('strong', null, alert.rule_name), h('small', null, `${formatTime(alert.event_time)} · ${eventTypeName(alert.event_id)}`)),
    severityBadge(alert.severity))));
}

function renderLists() {
  if (!last) return;
  renderRecent(last.recent_events, last.events_error);
  renderAlerts(last.alerts);
}

async function load() {
  if (loading) return;
  loading = true;
  clearTimeout(soon);
  const state = $('#refreshState');
  $('#refreshButton').classList.add('is-busy');     // the text stays, so nothing moves
  try {
    const data = await api('/api/dashboard/overview');
    last = data;
    $('#sourceProblems').textContent = (data.problems || []).join(' ');
    setupGuide(data);
    renderAlertBand(data.alerts);
    renderStats(data);
    renderDay(data.day);
    renderLists();
    state.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    if (!data.day.done || !data.totals.done) soon = setTimeout(load, 500);
  } catch (error) {
    state.textContent = 'Update failed';
    toast(friendly(error), 'error');
  } finally { loading = false; $('#refreshButton').classList.remove('is-busy'); }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#refreshButton').addEventListener('click', load);
  window.addEventListener('resize', debounce(renderLists, 150));
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
});
