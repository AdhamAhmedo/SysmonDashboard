'use strict';

(() => {
  const EXAMPLES = [['id == 1', '#4f8cff'], ['id == 3', '#22b8a6'], ['id == 8 || id == 10', '#ef5b6b'], ['id == 13', '#e5a000'], ['id == 4625', '#f472b6']]
    .map(([filter, color]) => ({ filter, color, style: 'row', on: true }));
  let rules = [];

  async function save(next) {
    try { rules = (await api('/api/colors', { method: 'PUT', body: { rules: next } })).rules; } catch (error) { toast(friendly(error), 'error'); }
    draw();
  }

  const read = () => $$('#colorList .color-rule').map((row) => ({ filter: $('.color-filter', row).value.trim(), color: $('.color-value', row).value,
    style: $('.color-style', row).value, on: $('.color-on', row).checked }));

  function draw() {
    $('#colorList').replaceChildren(...rules.map((rule, i) => {
      const changed = () => save(read());
      const button = (label, name, onClick) => h('button', { class: 'button button-ghost button-small', type: 'button', 'aria-label': name, onClick }, label);
      return h('div', { class: 'color-rule' },
        h('input', { type: 'checkbox', class: 'color-on', checked: rule.on, 'aria-label': 'Rule on', onChange: changed }),
        h('input', { class: 'text-control color-filter', value: rule.filter, 'aria-label': 'Filter', maxlength: '500', onChange: changed }),
        h('input', { type: 'color', class: 'color-value', value: rule.color, 'aria-label': 'Color', onChange: changed }),
        h('select', { class: 'select-control color-style', 'aria-label': 'Color applies to', onChange: changed },
          [['row', 'Row'], ['text', 'Text']].map(([v, t]) => h('option', { value: v, selected: rule.style === v }, t))),
        button('↑', 'Move up', () => { if (i) { const next = [...rules]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; save(next); } }),
        button('✕', 'Remove rule', () => save(rules.filter((_, n) => n !== i))));
    }));
  }

  document.addEventListener('DOMContentLoaded', async () => {
    $('#colorAdd').addEventListener('click', () => {
      const filter = $('#colorNew').value.trim();
      if (filter) save([...rules, { filter, color: '#4f8cff', style: 'row', on: true }]).then(() => { $('#colorNew').value = ''; });
    });
    $('#colorExamples').addEventListener('click', () => save([...rules, ...EXAMPLES.filter((e) => !rules.some((r) => r.filter === e.filter))]));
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
