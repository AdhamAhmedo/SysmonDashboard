'use strict';
/* Events: the chart over time.
   The chart shows a period (the last 24 hours unless another is chosen). A part of it can be
   selected: the list then shows that part only, and the rest of the chart stays visible, dimmed.
   Zoom, the arrows and the presets move the chart only; selecting is what changes the list. */

let timelineRequest = 0;
let dragged = null;           // the bar where a drag across the chart began
let chartRange = null;        // null = last 24 hours, {preset: '7d' | '30d' | 'all'}, or {from, to} in ms
let chartData = null;         // what is shown: {from, to, first, last} in ms
let selectionKey = '';
let drawnBars = '';           // what the bars on screen were built from
let chartBusy = false;        // an answer is still on its way
const MINUTE = 60000;
const moves = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
const DAY = 86400000;
const PRESETS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };

function spanText(ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const [size, name] = [[86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']].find(([s]) => seconds >= s);
  const count = seconds / size < 10 ? Math.round((seconds / size) * 10) / 10 : Math.round(seconds / size);
  return `${formatNumber(count)} ${name}${count === 1 ? '' : 's'}`;
}
const dayLabel = (date) => date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
const clockLabel = (date, seconds) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: 'h23' });
const limitOf = (data) => Math.max(Date.now(), data.last);

/* The selected part (the time filter), or null. An open end is null. */
function selection(f = readFilters()) {
  if (!timeActive(f)) return null;
  const params = timeParams(new URLSearchParams(), f);
  const read = (name) => (params.has(name) ? Date.parse(params.get(name)) : null);
  if (params.has('since_minutes')) return { from: Date.now() - Number(params.get('since_minutes')) * MINUTE, to: null };
  return { from: read('from'), to: read('to') };
}

const currentPreset = () => (chartRange?.from !== undefined ? chartRange.label || 'chosen' : chartRange?.preset || '24h');

let keepView = false;    // a selection made on the chart itself never moves it

function zoomTo(start, endExclusive) {
  // The chart stays where it is, and keeps the name of its period.
  if (chartData) chartRange = { from: chartData.from, to: chartData.to, label: currentPreset() };
  $('#timeMode').value = 'custom';
  $('#fromTime').value = toLocalInput(start);
  $('#toTime').value = toLocalInput(new Date(endExclusive.getTime() - 1));
  showTimeInputs();
  startOver('select');
}

function chartMessage(text) {
  const note = $('#timelineNote');
  note.textContent = text; note.className = 'chart-message';
  $('#timelineMax').textContent = ''; $('#timelineHalf').textContent = '';
  clear($('#timelineMarks')); clear($('#timelineTicks'));
}

/* ---------- labels under the chart and lines between days ---------- */
const STEPS = [1000, 5000, 15000, 30000, MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE, 60 * MINUTE, 180 * MINUTE, 360 * MINUTE, 720 * MINUTE];

/* Local clock times between two moments, a whole number of steps after each midnight. */
function clockTimes(from, to, step) {
  const found = [];
  for (let day = new Date(new Date(from).setHours(0, 0, 0, 0)); day <= to; day.setDate(day.getDate() + 1)) {
    const next = new Date(day); next.setDate(next.getDate() + 1);
    for (let k = 0; ; k++) {
      const time = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, k * step);
      if (time >= next || time > to) break;
      if (time >= from) found.push(time);
    }
  }
  return found;
}
function calendarTimes(from, to, months, days) {
  const found = [];
  const start = new Date(from);
  let time = months ? new Date(start.getFullYear(), months >= 12 ? 0 : start.getMonth(), 1) : new Date(new Date(from).setHours(0, 0, 0, 0));
  while (time <= to) {
    if (time >= from) found.push(new Date(time));
    if (months) time.setMonth(time.getMonth() + months); else time.setDate(time.getDate() + days);
  }
  return found;
}
/* {ticks: [{time, text, major}], lines: [time]} for a chart from ``from`` to ``to`` that is ``width`` pixels wide. */
function timeScale(from, to, width) {
  const span = to - from;
  const room = Math.max(3, Math.floor(width / 96));
  const midnight = (t) => t.getHours() === 0 && t.getMinutes() === 0 && t.getSeconds() === 0;
  let ticks;
  const step = STEPS.find((s) => span / s <= room);
  if (step) {
    ticks = clockTimes(from, to, step).map((time) => ({ time, major: midnight(time), text: midnight(time) ? dayLabel(time) : clockLabel(time, step < MINUTE) }));
    // The day must be readable even when no midnight is near the left edge.
    if (!ticks.some((t) => t.major && t.time - from < span * 0.2)) {
      ticks = ticks.filter((t) => t.time - from > span * 0.16);
      ticks.unshift({ time: new Date(from), major: true, text: dayLabel(new Date(from)) });
    }
  } else {
    const days = [1, 2, 7, 14].find((d) => span / (d * DAY) <= room);
    const months = days ? 0 : [1, 3, 6, 12, 24, 60].find((m) => span / (m * 30 * DAY) <= room) || 120;
    ticks = calendarTimes(from, to, months, days).map((time) => ({ time, major: months > 0 && time.getMonth() === 0,
      text: months ? time.toLocaleDateString('en-US', months >= 12 ? { year: 'numeric' } : { month: 'short', year: 'numeric' }) : dayLabel(time) }));
  }
  let lines;
  if (span <= 62 * DAY) lines = calendarTimes(from, to, 0, 1);
  else lines = calendarTimes(from, to, span <= 1100 * DAY ? 1 : 12, 0);
  return { ticks, lines };
}

/* ---------- drawing ---------- */
const inView = (sel, domain) => (sel.from ?? -Infinity) < domain.to && (sel.to ?? Infinity) >= domain.from;
function drawMarks(domain, sel) {
  const span = domain.to - domain.from;
  const at = (time) => Math.max(0, Math.min(100, ((time - domain.from) / span) * 100));
  const place = (node, percent) => { node.style.left = `${percent}%`; return node; };
  const width = $('#eventTimeline').clientWidth || 720;
  const { ticks, lines } = timeScale(domain.from, domain.to, width);
  const marks = lines.map((time) => place(h('i', { class: 'tl-line' }), at(time.getTime())));
  if (sel && !inView(sel, domain)) {
    const earlier = (sel.to ?? Infinity) < domain.from;
    marks.push(h('button', { type: 'button', class: earlier ? 'tl-side is-jump' : 'tl-side is-jump is-after', onClick: showSelection }, earlier ? '‹ selection is earlier' : 'selection is later ›'));
  } else if (sel) {
    const from = at(sel.from ?? domain.from), to = at(sel.to ?? domain.to);
    const box = place(h('span', { class: 'tl-selection', 'aria-hidden': 'true' }), from);
    box.style.width = `${to - from}%`;
    marks.push(box);
    // How much is left out on each side, where there is room to say it.
    if (((from / 100) * width) > 120) marks.push(place(h('span', { class: 'tl-side' }, `‹ ${spanText((from / 100) * span)} before`), 0));
    if (((100 - to) / 100) * width > 120) marks.push(h('span', { class: 'tl-side is-after' }, `${spanText(((100 - to) / 100) * span)} after ›`));
  }
  clear($('#timelineMarks')).append(...marks);
  clear($('#timelineTicks')).append(...ticks.map(({ time, text, major }) => {
    const percent = at(time.getTime());
    const label = place(h('span', { class: major ? 'tl-tick is-major' : 'tl-tick' }, text), percent);
    if (percent < 5) label.classList.add('is-first'); else if (percent > 95) label.classList.add('is-last');
    return label;
  }));
}

/* Is the bar at ``start`` outside the selection, so that it is dimmed? */
function isOutside(sel, start, width) {
  return Boolean(sel && ((sel.from !== null && start + width <= sel.from) || (sel.to !== null && start > sel.to)));
}

/* A new selection: the same bars stay on screen, only what is dimmed and marked changes. */
function paintSelection(sel) {
  const chart = $('#eventTimeline');
  $$('.timeline-bar', chart).forEach((node, i) => {
    node.classList.toggle('is-outside', node.tagName === 'BUTTON' && isOutside(sel, Date.parse(chart.bars[i].start), chart.width * 1000, chart.domain));
  });
  showControls(sel);
  drawMarks(chart.domain, sel);
}

function timelineBars(data, sel) {
  const colors = rowColors();
  const width = data.bucket_seconds * 1000;
  const totals = data.bars.map((bar) => Object.values(bar.counts).reduce((a, b) => a + b, 0));
  const max = Math.max(1, ...totals);       // the tallest bar fills the chart
  const nodes = data.bars.map((bucket, index) => {
    const start = Date.parse(bucket.start);
    const count = totals[index];
    const first = Date.parse(data.bars[0].start);
    const outside = isOutside(sel, start, width, { from: first, to: first + data.bars.length * width });
    if (!count) return h('span', { class: 'timeline-bar is-empty', 'data-index': index });     // nothing to open
    const sysmon = bucket.counts.sysmon || 0;
    const detail = windowsOn() ? ` (Sysmon ${formatNumber(sysmon)}, Windows ${formatNumber(count - sysmon)})` : '';
    const label = `${dayLabel(new Date(start))} ${clockLabel(new Date(start), data.bucket_seconds < 60)}, ${spanText(width)}: ${formatNumber(count)} events${detail}`;
    const parts = [['windows', count - sysmon], ['sysmon', sysmon]].filter(([, n]) => n).map(([name, n]) => {
      const part = h('span', { class: `bar-part${windowsOn() ? ` c-${colors[name]}` : ''}` });
      part.style.flexGrow = n;
      return part;
    });
    const stack = h('span', { class: 'tl-stack' }, parts);
    stack.style.height = `${(count / max) * 100}%`;
    stack.style.minHeight = `${parts.length * 5}px`;       // a few events beside many must still be seen
    return h('button', { class: `timeline-bar${outside ? ' is-outside' : ''}`, type: 'button', title: label, 'aria-label': label, 'data-index': index,
      // one click selects the period (a double click also zooms: see setupChartDrag)
      onClick: (e) => { if (e.detail < 2) { keepView = true; zoomTo(new Date(start), new Date(start + width)); } } }, stack);
  });
  return { nodes, max };
}

/* The period the chart should show; null = everything. */
function chosenView() {
  if (chartRange && chartRange.from !== undefined) return chartRange;
  if (chartRange?.preset === 'all') return null;
  const size = PRESETS[chartRange?.preset || '24h'];
  return { from: Date.now() - size, to: Date.now(), size };
}

/* A time chosen elsewhere (the time box, a link) that the chart does not show is brought into view. */
function followSelection(f, sel) {
  const key = sel ? [f.mode, f.at, f.tol, f.from, f.to].join('|') : '';
  if (key === selectionKey) return;
  selectionKey = key;
  if (keepView) { keepView = false; return; }
  if (!sel || sel.from === null) return;
  const to = sel.to ?? Date.now();
  const view = chosenView();
  if (!view) return;
  if (sel.from >= view.from - 1000 && to <= view.to + 1000 && to - sel.from > (view.to - view.from) / 200) return;
  const pad = Math.max(to - sel.from, 5 * MINUTE);
  chartRange = { from: sel.from - pad, to: to + pad };
}

async function loadTimeline(moving = false) {
  const mine = ++timelineRequest;
  const f = readFilters();
  const sel = selection(f);
  followSelection(f, sel);
  const chart = $('#eventTimeline');
  // Selecting on the chart changes the list, not the chart: nothing is counted or built again.
  if (moving === 'select' && chartData && drawnBars && !chartBusy) { paintSelection(sel); return; }
  chartBusy = true;
  const ask = (view) => {
    const params = sourceParams(typeParams(new URLSearchParams(), f), f);      // no time: the whole view is counted
    if (view) { params.set('from', new Date(view.from).toISOString()); params.set('to', new Date(view.to).toISOString()); }
    params.set('buckets', String(Math.max(12, Math.min(120, Math.round((chart.clientWidth || 720) / 18)))));
    params.set('offset', String(-new Date().getTimezoneOffset() * 60));
    if (sel) params.set('align', [sel.from, sel.to].filter((t) => t !== null).map((t) => Math.round(t / 1000)).join(','));
    if (moving) params.set('counted', '1');       // only the view moved: no need to read the logs again
    return api(`/api/events/timeline?${params}`);
  };
  try {
    let view = chosenView();
    let data = await ask(view);
    // Nothing that recent: show the same length of time up to the last event.
    if (view?.size && !data.total && data.done && data.last && Date.parse(data.last) < view.from) {
      const last = Date.parse(data.last) + 1;
      view = { from: last - view.size, to: last };
      data = await ask(view);
    }
    if (mine !== timelineRequest) return;
    chartBusy = false;
    const known = Boolean(data.first);
    // +1: browsers drop the server's microseconds.
    chartData = known ? { first: Date.parse(data.first), last: Date.parse(data.last) + 1,
      from: view ? view.from : Date.parse(data.first), to: view ? view.to : Date.parse(data.last) + 1 } : null;
    showControls(sel);
    if (!data.bars.length || (!data.total && !known)) {
      chart.replaceChildren(); drawnBars = '';
      chartMessage(data.done ? 'No events in this period.' : 'Counting events…');
    } else {
      const { nodes, max } = timelineBars(data, sel);
      // The same counts again (a refresh, a new search): the bars stay as they are.
      const now = JSON.stringify([data.bars, data.bucket_seconds, windowsOn() && rowColors()]);
      const changed = now !== drawnBars || !chart.querySelector('.timeline-bar');
      drawnBars = now;
      if (changed) chart.replaceChildren(...nodes); else $('.chart-mark', chart)?.remove();
      const origin = Date.parse(data.bars[0].start);
      if (changed && moving === true && moves()) animateMove(chart, chart.domain, { from: origin, to: origin + data.bars.length * data.bucket_seconds * 1000 });
      chart.bars = data.bars; chart.width = data.bucket_seconds;
      chart.domain = { from: origin, to: origin + data.bars.length * data.bucket_seconds * 1000 };
      // the moment of the alert that was opened here
      const moment = state.marked ? Date.parse(state.marked.time) : NaN;
      if (moment >= chart.domain.from && moment <= chart.domain.to) {
        const line = h('span', { class: 'chart-mark', 'aria-hidden': 'true' });
        line.style.left = `${((moment - chart.domain.from) * 100) / (chart.domain.to - chart.domain.from)}%`;
        chart.append(line);
      }
      $('#timelineNote').className = data.total ? 'sr-only' : 'chart-message';
      $('#timelineNote').textContent = data.total
        ? `Each bar is ${spanText(data.bucket_seconds * 1000)}. Click a bar, or drag across several, to show those events. ${formatNumber(data.total)} events shown in the chart.`
        : 'No events in this period.';
      $('#timelineMax').textContent = data.total ? formatNumber(max) : '';
      $('#timelineHalf').textContent = data.total && max > 1 ? formatNumber(Math.round(max / 2)) : '';
      paintSelection(sel);
    }
    if (!data.done) drawnBars = '';        // still counting: the next selection reads the chart again
    if (!data.done) setTimeout(() => { if (mine === timelineRequest) loadTimeline(); }, 700);
  } catch (error) { if (mine === timelineRequest) { chartBusy = false; chart.replaceChildren(); drawnBars = ''; chartMessage('The chart is unavailable right now.'); } }
}

/* Zoom in spreads out from the centre, zoom out draws in from the sides, and moving along slides sideways. */
function animateMove(chart, before, after) {
  const ratio = before ? (after.to - after.from) / (before.to - before.from) : 1;
  const way = ratio < 0.9 ? 'in' : ratio > 1.1 ? 'out' : 'pan';
  chart.dataset.moved = way;
  // moving along: what was on screen stays where it was at first, and glides to its new place
  const shift = before ? Math.max(-100, Math.min(100, ((after.from - before.from) / (after.to - after.from)) * 100)) : 0;
  const start = { in: 'scaleX(.35)', out: 'scaleX(1.6)', pan: `translateX(${shift}%)` }[way];
  chart.animate([{ transform: start, opacity: .35 }, { transform: 'none', opacity: 1 }], { duration: way === 'pan' ? 380 : 300, easing: 'cubic-bezier(.22, .8, .3, 1)' });
}

/* The chart cannot zoom further: the selection (or the chart) says so by moving, without words. */
function cannotZoom() {
  const chart = $('#eventTimeline');
  chart.dataset.limit = String(Number(chart.dataset.limit || 0) + 1);
  const target = $('.tl-selection') || chart;
  const shake = moves() ? [0, -6, 6, -4, 4, 0] : [0, 0, 0, 0, 0, 0];
  target.animate(shake.map((x, i) => ({ transform: `translateX(${x}px)`, boxShadow: `inset 0 0 0 ${i && i < 5 ? 2 : 0}px #8cc2ff` })), { duration: 380 });
}

/* A drag over columns without events: the words drift up from the label's place and fade. */
function nothingHere(parent, left) {
  $('.drag-none', parent)?.remove();
  const note = h('div', { class: 'drag-range drag-none', role: 'status' }, 'Nothing to select here');
  note.style.left = left;
  parent.append(note);
  setTimeout(() => note.remove(), 1000);
}

/* ---------- the controls under the chart ---------- */
function showControls(sel) {
  const known = Boolean(chartData);
  const preset = currentPreset();
  $('#rangePreset').value = preset;
  $('#rangePreset option[value="chosen"]').hidden = preset !== 'chosen';
  $('#rangeBack').disabled = !known || chartData.from <= chartData.first;
  $('#rangeForward').disabled = !known || chartData.to >= limitOf(chartData) - 1000;
  $('#zoomIn').disabled = !known || chartData.to - chartData.from <= MINUTE;
  $('#zoomOut').disabled = !known || (chartData.from <= chartData.first && chartData.to >= chartData.last);
  const text = $('#rangeText');
  if (known) {
    const from = new Date(chartData.from), to = new Date(chartData.to);
    const sameDay = from.toDateString() === to.toDateString();
    const seconds = to - from < 10 * MINUTE;
    text.textContent = `${dayLabel(from)} ${clockLabel(from, seconds)} – ${sameDay ? '' : `${dayLabel(to)} `}${clockLabel(to, seconds)} · ${spanText(to - from)}`;
  } else text.textContent = '';
  $('#deselect').hidden = !sel;
  $('#selectionText').textContent = sel && sel.from !== null ? `${spanText((sel.to ?? Date.now()) - sel.from)} selected` : (sel ? 'Time selected' : '');
}

/* The chart goes to the selection, keeping its zoom (or wide enough to hold all of it). */
function showSelection() {
  const sel = selection();
  if (!chartData || !sel) return;
  const start = sel.from ?? chartData.first, end = sel.to ?? Date.now();
  const span = Math.max(chartData.to - chartData.from, (end - start) * 1.2);
  const to = Math.min((start + end) / 2 + span / 2, Math.max(limitOf(chartData), end));
  moveChart(to - span, to);
}
function moveChart(from, to) {
  if (from <= chartData.first && to >= chartData.last && chartData.last - chartData.first >= (to - from) / 2) {
    chartRange = { preset: 'all' };
    Object.assign(chartData, { from: chartData.first, to: chartData.last });
  } else {
    chartRange = { from, to };
    Object.assign(chartData, { from, to });       // a second click moves on from here, not from what is still drawn
  }
  loadTimeline(true);
}
/* factor 0.5 zooms in, 2 zooms out: around ``at`` (a double click) or the selection, else keeping the latest end, else the middle. */
function zoomChart(factor, at = null) {
  if (!chartData) return;
  const { from, to } = chartData;
  const sel = selection();
  const chosen = sel && sel.from !== null && inView(sel, chartData) ? { from: sel.from, to: sel.to ?? Date.now() } : null;
  let span = Math.max((to - from) * factor, MINUTE, chosen ? chosen.to - chosen.from : 0);
  let end;
  if (at !== null) {       // the double-clicked column: stay inside what is shown
    span = Math.max((to - from) * factor, MINUTE);
    if (to - from <= MINUTE) { cannotZoom(); return; }
    moveChart(Math.max(from, Math.min(at - span / 2, to - span)), Math.max(from, Math.min(at - span / 2, to - span)) + span);
    return;
  }
  if (chosen) end = (chosen.from + chosen.to) / 2 + span / 2;
  else if (to >= chartData.last - 1000) end = to;
  else end = (from + to) / 2 + span / 2;
  const whole = chartData.last - chartData.first;
  if (factor > 1 && span >= whole && whole >= to - from) { moveChart(chartData.first, chartData.last); return; }
  end = Math.min(end, Math.max(limitOf(chartData), to));
  if (factor < 1 && Math.abs(end - to) < 1000 && Math.abs(end - span - from) < 1000) { cannotZoom(); return; }
  moveChart(end - span, end);
}
function panChart(way) {
  if (!chartData) return;
  const span = chartData.to - chartData.from;
  let from = chartData.from + (span / 2) * way;
  from = way < 0 ? Math.max(from, chartData.first) : Math.min(from, limitOf(chartData) - span);
  moveChart(from, from + span);
}

function setupChartControls() {
  $('#rangeBack').addEventListener('click', () => panChart(-1));
  $('#rangeForward').addEventListener('click', () => panChart(1));
  $('#zoomIn').addEventListener('click', () => zoomChart(0.5));
  $('#zoomOut').addEventListener('click', () => zoomChart(2));
  $('#rangePreset').addEventListener('change', (e) => {
    chartRange = e.target.value === '24h' ? null : { preset: e.target.value };
    loadTimeline(true);
  });
  $('#rangeDay').addEventListener('change', (e) => {
    const [year, month, day] = e.target.value.split('-').map(Number);
    if (!year || year < 1990) return;          // still being typed
    const start = new Date(year, month - 1, day), end = new Date(year, month - 1, day + 1);
    chartRange = null; chartData = null;
    zoomTo(start, end);
  });
  $('#deselect').addEventListener('click', () => {
    $('#timeMode').value = ''; $('#rangeDay').value = '';
    showTimeInputs();
    startOver('select');
  });
}

function setupChartDrag() {
  const chart = $('#eventTimeline');
  // By position along the chart, so gaps and short bars count; outside the chart means its first or last bar.
  const barAt = (e) => {
    const bars = $$('.timeline-bar', chart);
    const found = bars.findIndex((bar) => e.clientX < bar.getBoundingClientRect().right + 0.5);
    const index = found < 0 ? bars.length - 1 : found;
    const start = Date.parse(chart.bars?.[index]?.start);
    return Number.isNaN(start) ? null : { index, start, end: start + chart.width * 1000 };
  };
  const span = (bar) => ({ from: Math.min(dragged.start, bar.start), to: Math.max(dragged.end, bar.end) });
  const moved = (e) => Math.abs(e.clientX - dragged.x) > 4;
  const tip = h('div', { class: 'drag-range', hidden: true, role: 'status' });
  chart.parentNode.append(tip);
  const clear_ = () => { tip.hidden = true; $$('.timeline-bar', chart).forEach((bar) => bar.classList.remove('is-picked')); };
  const show = (to) => {
    const { from, to: end } = span(to);
    const picked = $$('.timeline-bar', chart).filter((bar, i) => {
      const start = Date.parse(chart.bars[i].start);
      const on = start >= from && start < end;
      bar.classList.toggle('is-picked', on);
      return on;
    });
    if (!picked.length) return;
    const first = new Date(from), sameDay = first.toDateString() === new Date(end - 1).toDateString();
    const text = (d) => (chart.width >= 86400 ? dayLabel(d) : `${sameDay ? '' : `${dayLabel(d)} `}${clockLabel(d, chart.width < 60)}`);
    tip.textContent = `${text(first)} – ${text(new Date(chart.width >= 86400 ? end - 1 : end))}`;
    tip.hidden = false;
    const box = tip.parentNode.getBoundingClientRect();
    const middle = (picked[0].getBoundingClientRect().left + picked[picked.length - 1].getBoundingClientRect().right) / 2 - box.left;
    tip.style.left = `${Math.max(tip.offsetWidth / 2, Math.min(box.width - tip.offsetWidth / 2, middle))}px`;
  };
  // a double click on a column is the zoom-in button, centred on it. On empty space there is nothing to
  // zoom into, unless several columns are selected: then it zooms to them.
  chart.addEventListener('click', (e) => {
    const bar = e.detail === 2 && chartData && barAt(e);
    if (!bar) return;
    const column = chart.querySelectorAll('.timeline-bar')[chart.bars.findIndex((b) => Date.parse(b.start) === bar.start)];
    if (!column?.classList.contains('is-empty')) { zoomChart(0.5, (bar.start + bar.end) / 2); return; }
    const sel = selection();
    if (!sel || sel.from === null || sel.to === null || sel.to - sel.from < (bar.end - bar.start) * 1.5) return;
    const pad = Math.max((sel.to - sel.from) * 0.1, (MINUTE - (sel.to - sel.from)) / 2);
    moveChart(sel.from - pad, sel.to + pad);
  });
  chart.addEventListener('pointerdown', (e) => { const bar = e.button === 0 && barAt(e); dragged = bar ? { ...bar, x: e.clientX } : null; });
  addEventListener('pointermove', (e) => { if (dragged) { const bar = barAt(e); if (bar && moved(e)) show(bar); else clear_(); } });
  addEventListener('pointercancel', () => { dragged = null; clear_(); });
  addEventListener('pointerup', (e) => {
    if (!dragged) return;
    const bar = barAt(e);
    const range = bar && moved(e) ? span(bar) : null;
    const oneColumn = bar && bar.start === dragged.start;
    const left = tip.style.left;
    dragged = null; clear_();
    if (!range) return;        // a plain click: the bar handles it
    const picked = $$('.timeline-bar', chart).filter((_, i) => { const t = Date.parse(chart.bars[i].start); return t >= range.from && t < range.to; });
    if (picked.every((node) => node.classList.contains('is-empty'))) { nothingHere(tip.parentNode, left); return; }
    if (oneColumn) return;     // released on the column it began on: a click
    keepView = true;
    zoomTo(new Date(range.from), new Date(range.to));
  });
}
