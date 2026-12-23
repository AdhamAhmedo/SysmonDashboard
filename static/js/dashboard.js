'use strict';

const CATEGORY_ORDER = ['process', 'network', 'file', 'registry', 'system', 'other'];
let loading = false;
let again = false;     // the view changed while a load was running

function sourceData() { return $('#problemHost').dataset; }
function currentView() {
  if (!sourceData().windows) return 'sysmon';
  if (!sourceData().sysmon) return 'windows';
  return $('input[name="overviewView"]:checked').value;
}

function setupGuide(sysmon, eventsError) {
  const host = $('#problemHost');
  clear(host);
  const kind = eventsError ? eventsError.kind : null;
  if (currentView() === 'windows' && !eventsError) return;     // Sysmon advice does not concern Windows logs
  if (!sysmon.platform_supported) {
    host.append(h('div', { class: 'notice notice-warning', role: 'note' },
      h('strong', null, 'This computer is not running Windows. '),
      'Sysmon only runs on Windows, so there are no events to show here. You can still explore the Configuration page.'));
    return;
  }
  if (sysmon.state === 'not_installed' || kind === 'not_found') {
    host.append(h('div', { class: 'notice notice-info', role: 'note' },
      h('strong', null, 'Sysmon is not installed yet. '), 'Install it to start recording events: ',
      h('a', { class: 'text-link', href: '/settings#setup' }, 'follow the setup guide'), '.'));
    return;
  }
  if (kind === 'access_denied' && currentView() === 'sysmon') {
    host.append(h('div', { class: 'notice notice-warning', role: 'alert' },
      h('strong', null, 'Windows is blocking access to the Sysmon log. '), eventErrorHelp('access_denied')));
    return;
  }
  if (eventsError) {
    host.append(h('div', { class: 'notice notice-error', role: 'alert' }, eventsError.message, ' ', eventErrorHelp(kind)));
    return;
  }
  if (sysmon.admin === false) {
    host.append(h('div', { class: 'notice notice-info', role: 'note' },
      'The dashboard is not running as administrator. Reading events works, but applying a configuration to Sysmon needs administrator rights.'));
  }
}

function renderStats(data) {
  const { sysmon, alerts, monitor, summary, log } = data;
  const labels = { running: 'Running', stopped: 'Stopped', not_installed: 'Not installed', unsupported: 'Unavailable' };
  $('#statSysmon').textContent = labels[sysmon.state] || 'Unknown';
  $('#statSysmonFoot').textContent = sysmon.service_name ? `Service: ${sysmon.service_name}` : 'No Sysmon service found';
  $('#statLog').textContent = log && log.records !== null ? formatNumber(log.records) : (summary ? '≥ ' + formatNumber(summary.sample_size) : '—');
  $('#statLogFoot').textContent = log && log.size_bytes ? `Log file size ${formatBytes(log.size_bytes)}` : 'Total records in the log';
  $('#statAlerts').textContent = formatNumber(alerts.total);
  const sev = alerts.by_severity;
  $('#statAlertsFoot').textContent = alerts.total ? `${alerts.by_status.new} new · ${sev.critical} critical · ${sev.high} high` : `${alerts.rules_enabled} of ${alerts.rules_total} rules turned on`;
  $('#statMonitor').textContent = monitor.running ? 'On' : 'Off';
  $('#statMonitorFoot').textContent = monitor.last_error ? 'Last check failed' : (monitor.last_run ? `Last check ${relativeTime(monitor.last_run)}` : 'Starts with the dashboard');
}

function distributionRow(name, count, max) {
  const fill = h('div', { class: 'distribution-fill' });
  fill.style.width = `${Math.max(count ? 2 : 0, (count / max) * 100)}%`;
  return h('div', { class: 'distribution-row wide-label' },
    h('span', { class: 'distribution-name' }, name),
    h('div', { class: 'distribution-track', role: 'img', 'aria-label': `${name}: ${count} events` }, fill),
    h('span', { class: 'distribution-count' }, formatNumber(count)));
}

function renderActivity(summary, eventsError, mixed) {
  const bars = clear($('#activityBars'));
  $('#activityTitle').textContent = mixed ? 'Activity by log' : 'Activity by type';
  if (eventsError || !summary) {
    $('#activityNote').textContent = 'No event data available yet.';
    $('#activityTag').textContent = '';
    bars.append(h('div', { class: 'empty-state' }, eventsError ? eventsError.message : 'No data.'));
    return;
  }
  $('#activityNote').textContent = summary.sample_size
    ? `Based on the latest ${formatNumber(summary.sample_size)} events` + (summary.oldest ? `, going back to ${formatTime(summary.oldest)}.` : '.')
    : (mixed ? 'No events in the chosen logs.' : 'The Sysmon log is empty.');
  $('#activityTag').textContent = 'SAMPLE';
  if (!summary.sample_size) {
    bars.append(h('div', { class: 'empty-state' }, 'No events recorded yet. Do something on the computer, then refresh.'));
    return;
  }
  if (mixed) {
    const rows = Object.entries(summary.counts_by_source).sort((a, b) => b[1] - a[1]);
    rows.forEach(([name, count]) => bars.append(distributionRow(name, count, rows[0][1])));
    return;
  }
  const counts = summary.counts_by_category;
  const max = Math.max(1, ...Object.values(counts));
  for (const key of CATEGORY_ORDER) bars.append(distributionRow(CATEGORY_LABELS[key], counts[key] || 0, max));
  if (summary.top_processes.length) {
    bars.append(h('p', { class: 'hint-text' }, 'Most active programs: ', summary.top_processes.slice(0, 5).map((p) => `${p.name} (${formatNumber(p.count)})`).join(', ')));
  }
}

/* Show only the parts that belong to the chosen sources. */
function renderSources(data) {
  const shown = { sysmon: data.sysmon_shown, windows: Boolean(data.windows) };
  $$('[data-for]').forEach((part) => { part.hidden = !shown[part.dataset.for]; });
  $('.stat-grid').classList.toggle('six', shown.sysmon && shown.windows);
  if (!shown.windows) return;
  const { logs, day_cap: cap } = data.windows;
  const readable = logs.filter((log) => !log.problem);
  $('.windows-panel').classList.toggle('wide', shown.sysmon);
  $('#statWinLogs').textContent = `${readable.length} of ${logs.length}`;
  $('#statWinLogsFoot').textContent = readable.length === logs.length ? 'All can be read' : 'Some cannot be read';
  const total = readable.reduce((sum, log) => sum + log.day, 0);
  $('#statWinDay').textContent = `${readable.some((log) => log.day >= cap) ? '≥ ' : ''}${formatNumber(total)}`;
  clear($('#windowsLogs')).append(...logs.map((log) => h('tr', null,
    h('td', null, h('a', { class: 'text-link', href: `/events?view=windows&log=${encodeURIComponent(log.name)}` }, log.label)),
    h('td', null, log.problem ? '—' : `${log.day >= cap ? '≥ ' : ''}${formatNumber(log.day)}`),
    h('td', { class: log.problem ? 'source-problems' : 'event-time' }, log.problem || (log.latest ? formatTime(log.latest) : 'No events')))));
  if (!logs.length) $('#windowsLogs').append(h('tr', null, h('td', { colspan: 3, class: 'empty-cell' }, 'No logs chosen.')));
}

function renderSysmon(sysmon, applied) {
  const states = {
    running: ['online', 'Sysmon is running'], stopped: ['offline', 'Sysmon is stopped'],
    not_installed: ['offline', 'Sysmon is not installed'], unsupported: ['', 'Not available on this system'],
  };
  const [cls, title] = states[sysmon.state] || ['', 'Unknown'];
  $('#serviceOrb').className = `service-orb ${cls}`;
  $('#serviceTitle').textContent = title;
  $('#serviceText').textContent = sysmon.message || '';
  const rows = [
    ['Administrator rights', sysmon.admin === null ? 'Unknown' : (sysmon.admin ? 'Yes' : 'No (needed to apply configs)')],
    ['Configuration applied', applied.applied ? (applied.matches_draft ? 'Matches your draft' : 'Draft has changed since') : 'Not applied by this dashboard'],
  ];
  const details = clear($('#serviceDetails'));
  rows.forEach(([k, v]) => details.append(h('div', null, h('span', null, k), h('strong', null, v))));
}

function renderRecent(events, eventsError) {
  const body = clear($('#recentEvents'));
  const data = sourceData();
  if (eventsError || !events.length) {
    body.append(h('tr', null, h('td', { colspan: data.windows ? 4 : 3, class: 'empty-cell' }, eventsError ? eventsError.message : 'No events yet.')));
    return;
  }
  events.forEach((event) => {
    const open = () => { location.href = `/events?record=${event.record_id}${event.source ? `&log=${encodeURIComponent(event.source)}` : ''}`; };
    const color = event.source ? data.windowsColor : data.sysmonColor;
    const row = h('tr', { class: 'clickable-row', tabindex: '0', onClick: open, onKeydown: (e) => { if (e.key === 'Enter') open(); } },
      h('td', { class: 'event-time' }, formatTime(event.time)),
      data.windows ? h('td', { class: 'nowrap' }, h('span', { class: `badge source-badge c-${color}` }, event.source ? event.log : 'Sysmon')) : null,
      h('td', null, h('span', { class: 'event-id', title: typeName(event) }, event.id), ' ', typeName(event)),
      h('td', { class: 'event-summary-cell' }, event.details));
    if (data.windows && data.colorRows) row.classList.add('src-row', 'tinted', `c-${color}`);
    body.append(row);
  });
}

function renderAlerts(alerts) {
  const host = clear($('#recentAlerts'));
  if (!alerts.recent.length) {
    host.append(h('div', { class: 'empty-state' }, alerts.rules_enabled
      ? 'No alerts yet.'
      : 'No rules are turned on. Add some on the Alerts page.'));
    return;
  }
  alerts.recent.forEach((alert) => host.append(h('a', { class: 'dashboard-alert-row', href: `/events?alert=${alert.id}` },
    h('div', null, h('strong', null, alert.rule_name), h('small', null, `${formatTime(alert.event_time)} · ${eventTypeName(alert.event_id)}`)),
    severityBadge(alert.severity))));
}

async function load() {
  if (loading) { again = true; return; }
  loading = true;
  const state = $('#refreshState');
  state.textContent = 'Updating…';
  try {
    const view = currentView();
    const data = await api(`/api/dashboard/overview${view === 'sysmon' || view === 'windows' ? `?view=${view}` : ''}`);
    $('#sourceProblems').textContent = (data.problems || []).join(' ');
    setupGuide(data.sysmon, data.events_error);
    renderSources(data);
    renderStats(data);
    renderActivity(data.summary, data.events_error, data.mixed);
    renderSysmon(data.sysmon, data.applied);
    renderRecent(data.recent_events, data.events_error);
    renderAlerts(data.alerts);
    state.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    state.textContent = 'Update failed';
    toast(friendly(error), 'error');
  } finally { loading = false; if (again) { again = false; load(); } }
}

document.addEventListener('DOMContentLoaded', () => {
  const saved = safeStorage((store) => store.getItem('overviewView'));
  $$('input[name="overviewView"]').forEach((radio) => {
    radio.checked = radio.value === (saved || 'both');
    radio.addEventListener('change', () => { safeStorage((store) => store.setItem('overviewView', radio.value)); load(); });
  });
  $('#refreshButton').addEventListener('click', load);
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
});
