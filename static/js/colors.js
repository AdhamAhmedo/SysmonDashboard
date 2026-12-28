'use strict';
/* Settings: event color rules. The upper rule wins, so the order can be changed by dragging. */
(() => {
  const BUILT_IN = [['id == 1', '#4f8cff'], ['id == 3', '#22b8a6'], ['id == 8 || id == 10', '#ef5b6b'], ['id == 13', '#e5a000'], ['id == 4625', '#f472b6']]
    .map(([filter, color]) => ({ filter, color, style: 'row', strength: 40, on: true, builtin: true }));
  let rules = [];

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

  /* Color, strength and Row/Text, for a saved rule and for a new one. */
  function controls(rule, name, set) {
    return [
      h('input', { type: 'color', class: 'color-value', value: rule.color, 'aria-label': 'Color', onChange: (e) => set({ color: e.target.value }) }),
      h('input', { type: 'range', class: 'color-strength', min: '10', max: '100', step: '10', value: String(rule.strength ?? 100), 'aria-label': 'Color intensity', title: 'Color intensity: 100 is exactly the chosen color', onChange: (e) => set({ strength: Number(e.target.value) }) }),
      h('span', { class: 'style-choice', role: 'radiogroup', 'aria-label': 'Color applies to' }, [['row', 'Row', 'Color the whole line'], ['text', 'Text', 'Color the letters only']].map(([v, t, tip]) =>
        h('label', { title: tip }, h('input', { type: 'radio', name, value: v, checked: rule.style === v, onChange: () => set({ style: v }) }), ` ${t}`))),
    ];
  }

  function draw() {
    $('#builtinColors').checked = rules.some((r) => r.builtin);
    $('#colorList').replaceChildren(...(rules.length ? rules.map((rule, i) => {
      const row = h('div', { class: 'color-rule', onDragover: (e) => e.preventDefault(),
        onDrop: (e) => { e.preventDefault(); const from = e.dataTransfer.getData('text/color-rule'); if (from !== '') move(Number(from), i); } },
        h('button', { class: 'drag-handle', type: 'button', draggable: 'true', title: 'Drag to reorder (or use the arrow keys)', 'aria-label': `Move rule ${i + 1}`,
          onDragstart: (e) => { e.dataTransfer.setData('text/color-rule', String(i)); e.dataTransfer.setDragImage(row, 10, 10); },
          onKeydown: (e) => { const way = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (way) { e.preventDefault(); move(i, i + way); } } }, '⠿'),
        h('label', { class: 'rule-switch' }, h('input', { type: 'checkbox', role: 'switch', class: 'color-on', checked: rule.on, onChange: (e) => change(i, { on: e.target.checked }) }), rule.on ? ' On' : ' Off'),
        h('input', { class: 'text-control color-filter', value: rule.filter, 'aria-label': 'Filter', maxlength: '500', onChange: (e) => change(i, { filter: e.target.value.trim() }) }),
        ...controls(rule, `style${i}`, (part) => change(i, part)),
        h('button', { class: 'button button-ghost button-small color-delete', type: 'button', 'aria-label': 'Remove rule', onClick: async () => {
          if (await confirmAction({ title: 'Remove this color rule?', message: rule.filter, confirmLabel: 'Remove', danger: true })) save(rules.filter((_, n) => n !== i));
        } }, 'Remove'));
      if (rule.on) paintRow(row, rule);
      return row;
    }) : [h('p', { class: 'muted' }, 'No color rules.')]));
  }

  async function addRule() {
    const saved = (await api('/api/searches').catch(() => ({ searches: [] }))).searches || [];
    const texts = saved.map((s) => [s.name, new URLSearchParams(s.query).get('q') || (/^[a-z_]+=[^= ]/.test(s.query) ? '' : s.query)]).filter(([, q]) => q);
    const rule = { filter: '', color: '#4f8cff', style: 'row', strength: 100, on: true };
    const dialog = h('dialog', { class: 'modal color-modal', 'aria-labelledby': 'colorTitle' });
    const close = () => { dialog.close(); dialog.remove(); };
    const sample = h('div', { class: 'color-sample' }, 'Preview: Process Create · C:\\Windows\\System32\\cmd.exe');
    const warning = h('p', { class: 'color-warning', role: 'status' });
    const show = (part = {}) => {
      Object.assign(rule, part);
      sample.className = 'color-sample';
      paintRow(sample, rule);
      const same = rules.filter((r) => r.color.toLowerCase() === rule.color.toLowerCase());
      warning.textContent = same.length ? `This color is already used by: ${same.map((r) => r.filter).join(', ')}` : '';
    };
    const filter = h('input', { class: 'text-control', id: 'colorNew', maxlength: '500', placeholder: 'For example: id == 3', onInput: (e) => { rule.filter = e.target.value.trim(); } });
    const pick = h('select', { class: 'select-control full-width', id: 'colorSaved', 'aria-label': 'Use a saved search', onChange: (e) => { if (e.target.value) filter.value = rule.filter = e.target.value; } },
      h('option', { value: '' }, 'Use a saved search…'), texts.map(([name, q]) => h('option', { value: q }, name)));
    const inputs = controls(rule, 'newStyle', show);
    inputs[0].addEventListener('input', (e) => show({ color: e.target.value }));
    inputs[1].addEventListener('input', (e) => show({ strength: Number(e.target.value) }));
    const others = rules.map((r) => { const line = h('li', null, r.filter); paintRow(line, r); return line; });
    dialog.append(h('h2', { id: 'colorTitle' }, 'New color rule'),
      h('label', { class: 'field-label', for: 'colorNew' }, 'Filter (as in the search box)'), filter, ...(texts.length ? [pick] : []),
      h('div', { class: 'color-tools' }, inputs), sample, warning,
      ...(others.length ? [h('span', { class: 'field-label' }, 'Your rules'), h('ul', { class: 'color-others' }, others)] : []),
      h('div', { class: 'modal-actions' }, h('button', { class: 'button button-secondary', type: 'button', onClick: close }, 'Cancel'),
        h('button', { class: 'button button-primary', type: 'button', id: 'colorSave', onClick: async () => {
          if (!rule.filter) { filter.focus(); return; }
          if (await save([...rules, rule])) close();
        } }, 'Add rule')));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dialog);
    show();
    dialog.showModal();
    filter.focus();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    $('#colorAdd').addEventListener('click', addRule);
    document.addEventListener('click', (e) => $$('.card-menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }));
    // built-in rules go below the user's own, so those win
    $('#builtinColors').addEventListener('change', (e) => save(e.target.checked
      ? [...rules, ...BUILT_IN.filter((b) => !rules.some((r) => r.filter === b.filter))] : rules.filter((r) => !r.builtin)));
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
    try { rules = (await api('/api/colors')).rules; draw(); } catch (error) { toast(friendly(error), 'error'); }
  });
})();
