'use strict';
/* Settings: event color rules. The upper rule wins, so the order can be changed by dragging. */
(() => {
  let builtins = [];
  let rules = [];
  let opened = null;       // the rule whose menu stays open while it is changed

  async function save(next) {
    let saved = true;
    try { rules = (await api('/api/colors', { method: 'PUT', body: { rules: next } })).rules; } catch (error) { saved = false; toast(friendly(error), 'error'); }
    draw();
    return saved;
  }

  const change = (i, part) => save(rules.map((rule, n) => (n === i ? { ...rule, ...part } : rule)));
  function move(from, to) {
    if (to < 0 || to >= rules.length || from === to) return;
    const next = [...rules];
    next.splice(to, 0, ...next.splice(from, 1));
    save(next).then(() => $$('#colorList .drag-handle')[to]?.focus());
  }

  /* Row color, text color and intensity: in a rule's menu and in the pop-up. ``live`` follows the pointer. */
  function controls(rule, live, done) {
    const color = (key, label, first) => {
      const use = h('input', { type: 'checkbox', class: `use-${key}`, checked: Boolean(rule[key]) });
      const swatch = h('input', { type: 'color', class: `swatch-input ${key}-color`, value: rule[key] || first, 'aria-label': label });
      const set = (value, end) => {
        // one of the two colors must stay
        if (!value && !rule[key === 'row' ? 'text' : 'row']) { use.checked = true; return; }
        use.checked = Boolean(value);
        (end ? done : live)({ [key]: value });
      };
      use.addEventListener('change', () => set(use.checked ? swatch.value : '', true));
      swatch.addEventListener('input', () => set(swatch.value, false));
      swatch.addEventListener('change', () => set(swatch.value, true));
      return h('div', { class: 'color-line' }, h('label', null, use, ` ${label}`), swatch);
    };
    const range = h('input', { type: 'range', class: 'color-strength', min: '10', max: '100', step: '10', value: String(rule.strength ?? 100), 'aria-label': 'Color intensity' });
    range.addEventListener('input', () => live({ strength: Number(range.value) }));
    range.addEventListener('change', () => done({ strength: Number(range.value) }));
    return [color('row', 'Row color', '#4f8cff'), color('text', 'Text color', '#ffffff'),
      h('div', { class: 'color-line' }, h('span', null, 'Intensity'), range)];
  }

  function ruleBox(rule, i) {
    const box = h('div', { class: 'color-rule', onDragover: (e) => e.preventDefault(),
      onDrop: (e) => { e.preventDefault(); const from = e.dataTransfer.getData('text/color-rule'); if (from !== '') move(Number(from), i); } });
    const paint = (part = {}) => { if (rule.on) paintRow(box, Object.assign(rule, part)); };
    const menu = h('details', { class: 'card-menu rule-menu', open: opened === i });
    const act = (label, onClick, extra = '') => h('button', { class: `button button-ghost button-small ${extra}`, type: 'button', onClick: () => { menu.open = false; onClick(); } }, label);
    menu.addEventListener('toggle', () => { if (menu.open) opened = i; else if (opened === i) opened = null; });
    menu.append(h('summary', { 'aria-label': `Actions for rule ${i + 1}` }, '⋮'), h('div', { class: 'card-menu-list color-menu' },
      h('label', { class: 'rule-switch' }, h('input', { type: 'checkbox', role: 'switch', class: 'color-on', checked: rule.on, onChange: (e) => change(i, { on: e.target.checked }) }), ' On'),
      controls(rule, paint, (part) => change(i, part)),
      act('Edit', () => editRule(i)),
      act('Remove', async () => {
        if (await confirmAction({ title: 'Remove this color rule?', message: rule.filter, confirmLabel: 'Remove', danger: true })) save(rules.filter((_, n) => n !== i));
      }, 'is-danger')));
    box.append(h('button', { class: 'drag-handle', type: 'button', draggable: 'true', title: 'Drag to reorder (or use the arrow keys)', 'aria-label': `Move rule ${i + 1}`,
      onDragstart: (e) => { e.dataTransfer.setData('text/color-rule', String(i)); e.dataTransfer.setDragImage(box, 10, 10); },
      onKeydown: (e) => { const way = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (way) { e.preventDefault(); move(i, i + way); } } }, '⠿'),
      h('code', { class: 'color-filter' }, rule.filter), ...(rule.on ? [] : [h('span', { class: 'color-off' }, 'Off')]), menu);
    paint();
    return box;
  }

  function draw() {
    $('#builtinColors').checked = rules.some((r) => r.builtin);
    $('#colorList').replaceChildren(...(rules.length ? rules.map(ruleBox) : [h('p', { class: 'muted' }, 'No color rules.')]));
  }

  /* The pop-up: a new rule, or rule ``index`` to change. */
  async function editRule(index = -1) {
    const saved = (await api('/api/searches').catch(() => ({ searches: [] }))).searches || [];
    const texts = saved.map((s) => [s.name, new URLSearchParams(s.query).get('q') || (/^[a-z_]+=[^= ]/.test(s.query) ? '' : s.query)]).filter(([, q]) => q);
    const rule = index < 0 ? { filter: '', row: '#4f8cff', text: '', strength: 100, on: true } : { ...rules[index] };
    const dialog = h('dialog', { class: 'modal color-modal', 'aria-labelledby': 'colorTitle' });
    const close = () => { dialog.close(); dialog.remove(); };
    const sample = h('div', { class: 'color-sample' }, 'Preview: Process Create · C:\\Windows\\System32\\cmd.exe');
    const warning = h('p', { class: 'color-warning', role: 'status' });
    const rest = rules.filter((_, n) => n !== index);
    const others = rest.map((r) => { const line = h('li', null, r.filter); paintRow(line, r); return line; });
    const show = (part = {}) => {
      Object.assign(rule, part);
      paintRow(sample, rule);
      // the rule that has the same color pulses, so it is found at once
      const same = rest.map((r) => ['row', 'text'].some((k) => rule[k] && r[k].toLowerCase() === rule[k].toLowerCase()));
      others.forEach((line, n) => line.classList.toggle('is-same', same[n]));
      others[same.indexOf(true)]?.scrollIntoView({ block: 'nearest' });
      warning.textContent = same.includes(true) ? `This color is already used by: ${rest.filter((_, n) => same[n]).map((r) => r.filter).join(', ')}` : '';
    };
    const filter = h('input', { class: 'text-control', id: 'colorNew', maxlength: '500', value: rule.filter, placeholder: 'For example: id == 3', onInput: (e) => { rule.filter = e.target.value.trim(); } });
    const pick = h('select', { class: 'select-control full-width', id: 'colorSaved', 'aria-label': 'Use a saved search', onChange: (e) => { if (e.target.value) filter.value = rule.filter = e.target.value; } },
      h('option', { value: '' }, 'Use a saved search…'), texts.map(([name, q]) => h('option', { value: q }, name)));
    dialog.append(h('h2', { id: 'colorTitle' }, index < 0 ? 'New color rule' : 'Edit color rule'),
      h('label', { class: 'field-label', for: 'colorNew' }, 'Filter (as in the search box)'), filter, ...(texts.length ? [pick] : []),
      h('div', { class: 'color-tools' }, controls(rule, show, show)), sample, warning,
      ...(others.length ? [h('span', { class: 'field-label' }, 'Your rules'), h('ul', { class: 'color-others', tabindex: '0', 'aria-label': 'Your rules' }, others)] : []),
      h('div', { class: 'modal-actions' }, h('button', { class: 'button button-secondary', type: 'button', onClick: close }, 'Cancel'),
        h('button', { class: 'button button-primary', type: 'button', id: 'colorSave', onClick: async () => {
          if (!rule.filter) { filter.focus(); return; }
          // a changed built-in rule is the user's own from then on
          const next = index < 0 ? [...rules, rule] : rules.map((r, n) => (n === index ? { ...rule, builtin: false } : r));
          if (await save(next)) close();
        } }, index < 0 ? 'Add rule' : 'Save')));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dialog);
    dialog.showModal();
    show();        // once it is open, so the list can scroll to the rule with the same color
    filter.focus();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    $('#colorAdd').addEventListener('click', () => editRule());
    document.addEventListener('click', (e) => $$('.card-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }));
    // built-in rules go below the user's own, so those win
    $('#builtinColors').addEventListener('change', (e) => save(e.target.checked
      ? [...rules, ...builtins.filter((b) => !rules.some((r) => r.filter === b.filter))] : rules.filter((r) => !r.builtin)));
    $('#colorExport').addEventListener('click', () => {
      const link = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ format: 'sysmon-dashboard-colors', rules }, null, 2)], { type: 'application/json' })), download: 'sysmon-colors.json' });
      link.click();
      URL.revokeObjectURL(link.href);
    });
    $('#colorImport').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      let data = null;
      try { data = JSON.parse(await file.text()); } catch (error) { /* reported below */ }
      if (!data || data.format !== 'sysmon-dashboard-colors' || !Array.isArray(data.rules)) { toast('This is not a color rule file.', 'error'); return; }
      save([...rules, ...data.rules.filter((n) => !rules.some((r) => r.filter === n.filter))]);
    });
    try { ({ rules, builtins } = await api('/api/colors')); draw(); } catch (error) { toast(friendly(error), 'error'); }
  });
})();
