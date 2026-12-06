// Мини-библиотека контролов панели настроек

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}

export function section(title, ...kids) {
  const body = el('div', { class: 'sec-body' }, ...kids);
  const head = el('button', { class: 'sec-head', type: 'button' }, title);
  const s = el('section', { class: 'sec' }, head, body);
  head.addEventListener('click', () => s.classList.toggle('collapsed'));
  return s;
}

export function slider(label, obj, key, min, max, step, onChange, fmt = v => v) {
  const out = el('span', { class: 'val' }, fmt(obj[key]));
  const inp = el('input', { type: 'range', min, max, step, value: obj[key] });
  inp.addEventListener('input', () => { obj[key] = parseFloat(inp.value); out.textContent = fmt(obj[key]); onChange && onChange(key); });
  const row = el('label', { class: 'ctl slider' }, el('span', { class: 'lbl' }, label, out), inp);
  row.sync = () => { inp.value = obj[key]; out.textContent = fmt(obj[key]); };
  return row;
}

export function select(label, obj, key, options, onChange) {
  const sel = el('select', {}, ...Object.entries(options).map(([v, t]) => el('option', { value: v }, t)));
  sel.value = obj[key];
  sel.addEventListener('change', () => { obj[key] = sel.value; onChange && onChange(key); });
  const row = el('label', { class: 'ctl' }, el('span', { class: 'lbl' }, label), sel);
  row.sync = () => { sel.value = obj[key]; };
  return row;
}

// Сегментированный выбор (кнопки)
export function segmented(label, obj, key, options, onChange) {
  const wrap = el('div', { class: 'seg' });
  const btns = Object.entries(options).map(([v, t]) => {
    const b = el('button', { type: 'button', 'data-v': v }, t);
    b.addEventListener('click', () => { obj[key] = v; sync(); onChange && onChange(key); });
    wrap.append(b); return b;
  });
  const sync = () => btns.forEach(b => b.classList.toggle('on', b.dataset.v === String(obj[key])));
  sync();
  const row = el('div', { class: 'ctl' }, label ? el('span', { class: 'lbl' }, label) : null, wrap);
  row.sync = sync;
  return row;
}

// Мультивыбор (чекбокс-кнопки) для массива значений
export function multi(label, obj, key, options, onChange, swatches) {
  const wrap = el('div', { class: 'seg multi' });
  const btns = Object.entries(options).map(([v, t]) => {
    const b = el('button', { type: 'button', 'data-v': v }, swatches ? el('i', { class: 'sw', style: `background:${swatches[v]}` }) : null, t);
    b.addEventListener('click', () => {
      const set = new Set(obj[key]);
      set.has(v) ? (set.size > 1 && set.delete(v)) : set.add(v);
      obj[key] = Object.keys(options).filter(k => set.has(k)); sync(); onChange && onChange(key);
    });
    wrap.append(b); return b;
  });
  const sync = () => btns.forEach(b => b.classList.toggle('on', obj[key].includes(b.dataset.v)));
  sync();
  const row = el('div', { class: 'ctl' }, el('span', { class: 'lbl' }, label), wrap);
  row.sync = sync;
  return row;
}

export function toggle(label, obj, key, onChange) {
  const inp = el('input', { type: 'checkbox' }); inp.checked = !!obj[key];
  inp.addEventListener('change', () => { obj[key] = inp.checked; onChange && onChange(key); });
  const row = el('label', { class: 'ctl toggle' }, inp, el('span', {}, label));
  row.sync = () => { inp.checked = !!obj[key]; };
  return row;
}

export function text(label, obj, key, onChange, { multiline = false, placeholder = '', rows = 4 } = {}) {
  const inp = multiline ? el('textarea', { rows, placeholder }) : el('input', { type: 'text', placeholder });
  inp.value = obj[key] || ''; inp.dataset.field = key;
  inp.addEventListener('input', () => { obj[key] = inp.value; onChange && onChange(key); });
  const row = el('label', { class: 'ctl' }, el('span', { class: 'lbl' }, label), inp);
  row.sync = () => { inp.value = obj[key] || ''; };
  return row;
}

export function number(label, obj, key, min, max, onChange) {
  const inp = el('input', { type: 'number', min, max, value: obj[key], inputmode: 'numeric' });
  inp.addEventListener('change', () => { obj[key] = Math.max(min, Math.min(max, parseFloat(inp.value) || min)); inp.value = obj[key]; onChange && onChange(key); });
  const row = el('label', { class: 'ctl num' }, el('span', { class: 'lbl' }, label), inp);
  row.sync = () => { inp.value = obj[key]; };
  return row;
}

export function color(label, obj, key, onChange) {
  const inp = el('input', { type: 'color', value: obj[key] });
  inp.addEventListener('input', () => { obj[key] = inp.value; onChange && onChange(key); });
  const row = el('label', { class: 'ctl color' }, el('span', { class: 'lbl' }, label), inp);
  row.sync = () => { inp.value = obj[key]; };
  return row;
}

export function button(label, onClick, cls = '') {
  return el('button', { type: 'button', class: 'btn ' + cls, onclick: onClick }, label);
}
export const row = (...kids) => el('div', { class: 'row' }, ...kids);
export const hint = t => el('p', { class: 'hint' }, t);

let toastTimer;
export function toast(msg, ms = 2600) {
  let t = document.getElementById('toast');
  if (!t) { t = el('div', { id: 'toast' }); document.body.append(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export function busy(on, msg = '') {
  let b = document.getElementById('busy');
  if (!b) { b = el('div', { id: 'busy' }, el('div', { class: 'spin' }), el('span')); document.body.append(b); }
  b.querySelector('span').textContent = msg;
  b.classList.toggle('show', on);
}

// Обновить все контролы панели (после загрузки проекта / вызова API)
export function syncAll(root) { root.querySelectorAll('.ctl').forEach(c => c.sync && c.sync()); }
