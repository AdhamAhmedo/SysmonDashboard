'use strict';

const CATEGORY_ORDER = ['process', 'network', 'file', 'registry', 'system', 'other'];
let loading = false;

function setupGuide(sysmon, eventsError) {
  const host = $('#problemHost');
  clear(host);
  const kind = eventsError ? eventsError.kind : null;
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
  if (kind === 'access_denied') {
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

function renderActivity(summary, eventsError) {
  const bars = clear($('#activityBars'));
  if (eventsError || !summary) {
    $('#activityNote').textContent = 'No event data available yet.';
    $('#activityTag').textContent = '';
    bars.append(h('div', { class: 'empty-state' }, eventsError ? eventsError.message : 'No data.'));
    return;
  }
  $('#activityNote').textContent = summary.sample_size
    ? `Based on the latest ${formatNumber(summary.sample_size)} events` + (summary.oldest ? `, going back to ${formatTime(summary.oldest)}.` : '.')
    : 'The Sysmon log is empty.';
  $('#activityTag').textContent = 'SAMPLE';
  if (!summary.sample_size) {
    bars.append(h('div', { class: 'empty-state' }, 'No events recorded yet. Do something on the computer, then refresh.'));
    return;
  }
  const counts = summary.counts_by_category;
  const max = Math.max(1, ...Object.values(counts));
  for (const key of CATEGORY_ORDER) {
    const count = counts[key] || 0;
    const fill = h('div', { class: 'distribution-fill' });
    fill.style.width = `${Math.max(count ? 2 : 0, (count / max) * 100)}%`;
    bars.append(h('div', { class: 'distribution-row wide-label' },
      h('span', { class: 'distribution-name' }, CATEGORY_LABELS[key]),
      h('div', { class: 'distribution-track', role: 'img', 'aria-label': `${CATEGORY_LABELS[key]}: ${count} events` }, fill),
      h('span', { class: 'distribution-count' }, formatNumber(count))));
  }
  if (summary.top_processes.length) {
    bars.append(h('p', { class: 'hint-text' }, 'Most active programs: ', summary.top_processes.slice(0, 5).map((p) => `${p.name} (${formatNumber(p.count)})`).join(', ')));
  }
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
  if (eventsError || !events.length) {
    body.append(h('tr', null, h('td', { colspan: 3, class: 'empty-cell' }, eventsError ? eventsError.message : 'No events yet.')));
    return;
  }
  events.forEach((event) => body.append(h('tr', { class: 'clickable-row', tabindex: '0', onClick: () => { location.href = `/events?record=${event.record_id}`; },
      onKeydown: (e) => { if (e.key === 'Enter') location.href = `/events?record=${event.record_id}`; } },
    h('td', { class: 'event-time' }, formatTime(event.time)),
    h('td', null, h('span', { class: 'event-id', title: eventTypeName(event.id) }, event.id), ' ', eventTypeName(event.id)),
    h('td', { class: 'event-summary-cell' }, event.details))));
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
  if (loading) return;
  loading = true;
  const state = $('#refreshState');
  state.textContent = 'Updating…';
  try {
    const data = await api('/api/dashboard/overview');
    setupGuide(data.sysmon, data.events_error);
    renderStats(data);
    renderActivity(data.summary, data.events_error);
    renderSysmon(data.sysmon, data.applied);
    renderRecent(data.recent_events, data.events_error);
    renderAlerts(data.alerts);
    state.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    state.textContent = 'Update failed';
    toast(friendly(error), 'error');
  } finally { loading = false; }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#refreshButton').addEventListener('click', load);
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
});
