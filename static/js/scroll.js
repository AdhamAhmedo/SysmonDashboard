'use strict';
/* Events: continuous scrolling.
   Only the rows near the view are in the page, and only the chunks of events near it are kept.
   Without search text the index of the log says how long the list is and where every row is, so
   the scroll bar covers the whole list and any part is read directly. Search text has to be read
   in order; a chunk that was dropped is then read again from its saved position. */
const Scroller = (() => {
  const CHUNK = 100;      // events read at a time
  const KEEP = 6;         // chunks kept on each side of the view
  const BEFORE = 2;       // chunks read ahead against the scroll direction...
  const AFTER = 5;        // ...and along it
  const RUN = 5;          // neighbouring chunks fetched with one request
  const PARALLEL = 2;     // requests at once
  const SPARE = 30;       // rows drawn above and below the view
  const STEP = 20;        // the drawn part moves this many rows at a time, not with every row
  const made = new Map(); // row number -> {event, node}: rows already built are used again
  const AHEAD = 250;      // read on when this close to the last known row

  let chunks = [];        // { cursor, count, events | null, loading, failed }
  let next = null;        // position after the last chunk
  let more = false;
  let paused = false;     // Stop, or an error: no reading ahead until asked
  let reading = false;    // reading the next chunk
  let filters = null;
  let generation = 0;
  let rowHeight = 33;
  let sized = false;      // row height and column widths are taken from the first real rows
  let anchor = null;      // indexed list: where it starts, so new events do not move it
  let active = 0;         // requests for chunks on the way
  let lastTop = 0;
  let heading = 1;        // 1 down, -1 up
  let drawn = '';
  let target = -1;        // the row asked for with #number, marked until the list is read again
  let frame = 0;
  let told = '';

  const wrap = () => $('#tableWrap');
  const total = () => chunks.reduce((sum, chunk) => sum + chunk.count, 0);
  const held = () => chunks.reduce((sum, chunk) => sum + (chunk.events ? chunk.events.length : 0), 0);
  const offsetOf = (index) => chunks.slice(0, index).reduce((sum, chunk) => sum + chunk.count, 0);
  function chunkAt(row) {
    let start = 0;
    for (let i = 0; i < chunks.length; i++) {
      if (row < start + chunks[i].count) return i;
      start += chunks[i].count;
    }
    return Math.max(0, chunks.length - 1);
  }

  function view() {
    const box = wrap();
    const first = Math.max(0, Math.floor(box.scrollTop / rowHeight));
    return { first, last: first + Math.ceil(box.clientHeight / rowHeight) };
  }

  /* ``size`` events from the server. A search that pauses on a long log is continued until they are all there. */
  async function read(cursor, mine, size = CHUNK) {
    let found = [], position = cursor, data;
    do {
      data = await api(eventsUrl(filters, size - found.length, position));
      if (mine !== generation) return null;
      noteNumbers(data);
      found = found.concat(data.events);
      position = data.next_cursor;
      state.highlight = data.highlight;
      showSourceProblems(data.problems);
      if (data.scan_capped) {
        state.scanned += data.scanned;
        if (view().last >= total()) updateProgress(total() + found.length);     // only when someone is waiting
      }
    } while (data.scan_capped && data.more && found.length < size && !state.stop);
    $('#searchProgress').hidden = true;
    return { events: found, next: data.next_cursor, more: data.more };
  }

  async function readOn() {
    const mine = generation;
    const chunk = { cursor: next, count: 0, events: null, loading: true };
    reading = true; state.searching = !chunks.length;
    try {
      const got = await read(next, mine);
      if (!got) return;
      Object.assign(chunk, { events: got.events, count: got.events.length, loading: false });
      if (chunk.count || !chunks.length) chunks.push(chunk);
      next = got.next; more = got.more;
      state.failed = false;
      showProblem(null);
    } catch (error) {
      if (mine !== generation) return;
      paused = true; state.failed = true;
      showProblem(error);
    }
    reading = false; state.searching = false;
    update(true);
  }

  /* The chunks worth having now, most urgent first: those in view, then ahead, then behind. */
  function wanted() {
    const { first, last } = view();
    const at = chunkAt(first);
    const end = chunkAt(Math.min(last, Math.max(0, total() - 1)));
    const list = [];
    for (let i = at; i <= end; i++) list.push(i);
    for (let step = 1; step <= AFTER; step++) {
      list.push(heading > 0 ? end + step : at - step);
      if (step <= BEFORE) list.push(heading > 0 ? at - step : end + step);
    }
    return list.filter((i) => i >= 0 && i < chunks.length);
  }

  /* Read what is missing near the view. Asked again after every answer, so after a fast scroll
     the places passed by are never read. */
  function pump() {
    while (active < PARALLEL) {
      const list = wanted();
      const missing = (i) => chunks[i] && !chunks[i].events && !chunks[i].loading && !chunks[i].failed;
      const next = list.find(missing);
      if (next === undefined) return;
      let from = next, to = next;
      while (to - from + 1 < RUN && list.includes(to + 1) && missing(to + 1)) to += 1;
      while (to - from + 1 < RUN && list.includes(from - 1) && missing(from - 1)) from -= 1;
      fetchRun(from, to);
    }
  }

  async function fetchRun(from, to) {
    const mine = generation;
    const run = chunks.slice(from, to + 1);
    run.forEach((chunk) => { chunk.loading = true; });
    active += 1;
    try {
      let { cursor } = run[0];
      if (cursor === undefined) cursor = (await findPlace(filters, from * CHUNK, anchor)).cursor;
      if (mine !== generation) return;
      const got = await read(cursor, mine, run.reduce((sum, chunk) => sum + chunk.count, 0));
      if (!got) return;
      let used = 0;
      run.forEach((chunk) => { chunk.events = got.events.slice(used, used + chunk.count); used += chunk.count; chunk.loading = false; });
      if (!got.more && !state.stop && got.events.length < used) {     // the oldest events are gone: the list ends here
        run.forEach((chunk) => { chunk.count = chunk.events.length; });
        chunks = chunks.slice(0, to + 1).filter((chunk) => chunk.count);
        more = false;
      }
      state.failed = false;
      showProblem(null);
    } catch (error) {
      if (mine !== generation) return;
      run.forEach((chunk) => { chunk.loading = false; chunk.failed = true; });
      state.failed = true;
      showProblem(error);
    }
    active -= 1;
    update(true);
  }

  /* Draw the rows in view, drop what is far away, and read what will be needed soon. */
  function update(force = false) {
    if (!filters) return;
    const rows = total();
    const { first, last } = view();
    const at = chunkAt(first);
    const end = chunkAt(Math.min(last, Math.max(0, rows - 1)));
    chunks.forEach((chunk, i) => { if (i < at - KEEP || i > end + KEEP) chunk.events = null; });
    if (!paused) pump();
    if (more && !paused && !reading && last + AHEAD >= rows) readOn();
    state.more = more;
    draw(force);
    if (!sized && $('#eventRows tr.clickable-row')) {
      const before = rowHeight;
      fixWidths(); draw(true);
      // Real rows have another height than assumed: other rows are in view now, so read those.
      if (rowHeight !== before) { update(true); return; }
    }
    const now = `${drawn}:${held()}:${reading}:${paused}:${more}`;
    if (!force && now === told) return;       // nothing changed: the list and the counts stay
    told = now;
    state.events.length = 0;
    state.events.push(...chunks.flatMap((chunk) => chunk.events || []));
    renderMeta(reading && !rows);      // reading ahead is not announced
  }

  function spacer(height, columns) {
    const cell = h('td', { colspan: columns + 1 });
    cell.style.height = `${height}px`;
    return h('tr', { class: 'spacer-row', 'aria-hidden': 'true' }, cell);
  }

  function draw(force) {
    const rows = total();
    const columns = visibleColumns();
    const body = $('#eventRows');
    if (!rows) {
      drawn = '';
      if (reading) body.replaceChildren(noteRow('Loading…', columns.length));
      else body.replaceChildren(noteRow(emptyText(), columns.length));
      return;
    }
    const { first, last } = view();
    const from = Math.max(0, Math.floor((first - SPARE) / STEP) * STEP);
    const to = Math.min(rows, Math.ceil((last + SPARE) / STEP) * STEP);
    const loaded = [];
    for (let row = from; row < to; row++) {
      const index = chunkAt(row);
      const events = chunks[index].events;
      loaded.push(events ? events[row - offsetOf(index)] || false : null);     // false: gone from the log
    }
    const waiting = last >= rows && more;       // the bottom was reached before the next rows arrived
    const key = `${from}:${to}:${rows}:${waiting}:${paused}:${loaded.filter(Boolean).length}`;
    if (!force && key === drawn) return;
    drawn = key;
    const focused = document.activeElement?.closest?.('#eventRows tr')?.dataset.row;
    const colors = rowColors();
    const nodes = [spacer(from * rowHeight, columns.length)];
    loaded.forEach((event, i) => {
      const row = from + i;
      const old = made.get(row);
      const node = event ? (old?.event === event ? old.node : eventRow(event, row + 1, columns, colors, () => open(row)))
        : noteRow(event === false ? '' : 'Loading…', columns.length);
      node.dataset.row = row;
      if (event) { made.set(row, { event, node }); if (row === target) node.classList.add('is-target'); else if (old?.node === node && old.target) node.classList.remove('is-target'); made.get(row).target = row === target; }
      node.classList.toggle('is-near', target >= 0 && row !== target && Math.abs(row - target) <= 2);
      if (!event) node.style.height = `${rowHeight}px`;
      nodes.push(node);
    });
    nodes.push(spacer((rows - to) * rowHeight, columns.length));
    if (waiting) nodes.push(noteRow(paused ? 'Stopped. Select to continue.' : 'Loading…', columns.length, paused ? () => resume() : null));
    else if (!more) nodes.push(noteRow('End', columns.length));
    body.replaceChildren(...nodes);
    revealNumbers(target >= 0);
    made.forEach((_, row) => { if (row < from || row >= to) made.delete(row); });
    if (focused !== undefined) body.querySelector(`tr[data-row="${focused}"]`)?.focus({ preventScroll: true });
  }

  /* The details, with Previous and Next through the events that are in memory around this one. */
  function open(row) {
    const index = chunkAt(row);
    let a = index, b = index;
    while (a > 0 && chunks[a - 1].events) a -= 1;
    while (b < chunks.length - 1 && chunks[b + 1].events) b += 1;
    const items = chunks.slice(a, b + 1).flatMap((chunk) => chunk.events);
    showDetail(items, row - offsetOf(a), offsetOf(a), more ? null : total());
  }

  /* Column widths must not change while rows come and go. */
  function fixWidths() {
    const table = $('.event-table');
    const sample = $('#eventRows tr.clickable-row');
    if (!sample) return;
    // every row gets the height of the tallest: the space kept for rows not drawn then fits exactly
    const heights = $$('#eventRows tr.clickable-row').map((row) => row.getBoundingClientRect().height);
    rowHeight = Math.ceil(Math.max(...heights)) || rowHeight;
    table.style.setProperty('--row-height', `${rowHeight}px`);
    table.classList.add('even-rows');
    sized = true;
    if (table.classList.contains('is-fixed')) return;
    const widths = $$('#eventHead th').map((th) => th.getBoundingClientRect().width);
    // The number column is as wide as the last number of the whole list (or just the "#" when hidden).
    const numbers = numbersShown() ? Math.max(widths[0], formatNumber(Math.max(total(), state.numbered ? state.numberTotal : 0)).length * 7 + 10) : HIDDEN_NUMBER_WIDTH;
    widths[widths.length - 1] += widths[0] - numbers;
    widths[0] = numbers;
    $$('#eventHead th').forEach((th, i) => { th.style.width = `${widths[i]}px`; });
    table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
    table.classList.add('is-fixed');
  }

  function freshTable() {
    made.clear();
    const table = $('.event-table');
    table.classList.remove('is-fixed', 'even-rows');
    table.style.width = '';
    sized = false;
    drawHead();
    $$('#eventHead th').forEach((th) => { th.style.width = ''; });
    applyWidths();
  }

  function redraw() {
    freshTable();
    draw(true);
    fixWidths();
    draw(true);
  }

  /* The list as it is now, to show it again after visiting another page. */
  const keep = () => (filters && total() ? { filters, chunks: chunks.map((c) => ({ ...c, loading: false, failed: false })), next, more, anchor, rowHeight, top: wrap().scrollTop, scanned: state.scanned, highlight: state.highlight } : null);
  function restore(kept) {
    generation += 1;
    ({ filters, chunks, next, more, anchor } = kept);
    rowHeight = kept.rowHeight || rowHeight;
    paused = false; reading = false; active = 0; drawn = ''; told = ''; target = -1; heading = 1;
    Object.assign(state, { scanned: kept.scanned, highlight: kept.highlight, capped: false, failed: false, stopped: false, stop: false, more, searching: false });
    redraw();
    wrap().scrollTop = lastTop = kept.top;
    update(true);
  }

  function resume() { paused = false; state.stop = false; state.failed = false; chunks.forEach((c) => { c.failed = false; }); update(true); }

  async function start(f) {
    generation += 1;
    const mine = generation;
    filters = f; chunks = []; next = null; more = false; paused = false; reading = false; drawn = ''; target = -1;
    anchor = null; active = 0; lastTop = 0; heading = 1;
    Object.assign(state, { scanned: 0, capped: false, failed: false, stopped: false, stop: false, more: false, searching: true });
    state.events = [];
    wrap().scrollTop = 0;
    renderStatus();
    if (!f.q) {
      try {
        const fixed = pinned(f);
        const place = await findPlace(fixed, 0);
        if (mine !== generation) return;
        if (place.done) {          // until a large log is counted, it is read in order like a search
          filters = fixed; anchor = place.anchor;
          chunks = Array.from({ length: Math.ceil(place.total / CHUNK) }, (_, i) => ({ count: Math.min(CHUNK, place.total - i * CHUNK), events: null }));
          if (chunks.length) chunks[0].cursor = place.cursor;
          state.searching = false;
          showSourceProblems(place.problems);
          showProblem(null);
          redraw();
          update(true);
          return;
        }
      } catch (error) { if (mine !== generation) return; }     // reading it says what is wrong
    }
    await readOn();
    if (mine !== generation) return;
    redraw();
    update(true);
  }

  /* Indexed list: any row is one scroll away. */
  function show(number) {
    const rows = total();
    if (!rows) return;
    if (number > rows) toast(`The list ends at #${formatNumber(rows)}.`, 'info');
    target = Math.min(number, rows) - 1;
    paused = false; state.stop = false;
    wrap().scrollTop = Math.max(0, (target - 3) * rowHeight);
    lastTop = wrap().scrollTop;
    update(true);
    $(`#eventRows tr[data-row="${target}"]`)?.focus({ preventScroll: true });
  }
  const indexed = () => Boolean(anchor);

  /* Go to row ``number``: ``cursors`` are the positions before rows 101, 201, ... */
  async function jump(cursors, number, found) {
    generation += 1;
    paused = false; reading = false; state.stop = false; state.searching = false; anchor = null; active = 0;
    const known = [null, ...cursors];
    chunks = known.map((cursor, i) => ({ cursor, count: i < known.length - 1 ? CHUNK : found - i * CHUNK, events: null }));
    chunks = chunks.filter((chunk) => chunk.count > 0);
    const last = chunks.pop();                  // read it like any new chunk, which also gives the position after it
    next = last.cursor; more = true; drawn = '';
    const mine = generation;
    await readOn();
    if (mine !== generation) return;
    target = Math.min(number, total()) - 1;
    redraw();
    wrap().scrollTop = Math.max(0, (target - 3) * rowHeight);
    update(true);
    $(`#eventRows tr[data-row="${target}"]`)?.focus({ preventScroll: true });
  }

  function stop() { paused = true; state.stop = true; generation += 1; active = 0; reading = false; state.searching = false; chunks.forEach((c) => { c.loading = false; }); update(true); }

  function setup() {
    wrap().addEventListener('scroll', () => {
      if (!filters || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const top = wrap().scrollTop;
        if (top !== lastTop) heading = top > lastTop ? 1 : -1;
        lastTop = top;
        update();
      });
    }, { passive: true });
    // the window, or the chart above the list, can change how many rows are in view
    new ResizeObserver(debounce(() => update(true), 100)).observe(wrap());
  }

  return { setup, keep, restore, start, jump, show, indexed, stop, redraw, resume, CHUNK, total, held, filters: () => filters };
})();
