// Окно набора формулы «как в MathType»: визуальный редактор MathLive (MIT) → LaTeX.
// Клавиши MathType (Ctrl+F — дробь, Ctrl+H — степень, Ctrl+L — индекс, Ctrl+R — корень,
// Ctrl+G, буква — греческая, Tab — следующая клетка) и свои для физики: вектор, Δ, единицы СИ.
// Подход и раскладка клавиш — из «Метафизика · Уроки»; MathLive — официальный пакет npm 0.111.4.
// askFormula(latex, { display, allowDisplay, title }) → Promise<{ latex, display } | null>
// Пустая строка в ответе — формулу удалили.

const BASE = new URL('../lib/mathlive/', import.meta.url).href;
let MFE = null, loading = null;

export function loadEditor() {
  if (MFE) return Promise.resolve(MFE);
  if (loading) return loading;
  loading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = BASE + 'mathlive.min.js'; s.async = true;
    s.onload = () => {
      MFE = globalThis.MathfieldElement || null;
      if (!MFE) { loading = null; rej(new Error('Редактор формул не загрузился')); return; }
      try { MFE.fontsDirectory = BASE + 'fonts/'; MFE.soundsDirectory = null; MFE.keypressSound = null; MFE.plonkSound = null; } catch (e) { /* старая версия */ }
      res(MFE);
    };
    s.onerror = () => { loading = null; rej(new Error('Нет связи — редактор формул не загрузился')); };
    document.head.append(s);
  });
  return loading;
}
// заранее, пока человек читает панель: первая формула откроется сразу
export function preloadEditor() { if (!MFE && !loading) (globalThis.requestIdleCallback || setTimeout)(() => loadEditor().catch(() => {})); }
export const editorOpen = () => !!(ov && !ov.hidden);

const GREEK = { a: '\\alpha', b: '\\beta', g: '\\gamma', d: '\\delta', e: '\\varepsilon', z: '\\zeta', h: '\\eta', q: '\\theta', i: '\\iota', k: '\\kappa', l: '\\lambda', m: '\\mu', n: '\\nu', x: '\\xi', p: '\\pi', r: '\\rho', s: '\\sigma', t: '\\tau', u: '\\upsilon', f: '\\varphi', j: '\\phi', c: '\\chi', y: '\\psi', w: '\\omega' };
const GREEK_UP = { g: '\\Gamma', d: '\\Delta', q: '\\Theta', l: '\\Lambda', x: '\\Xi', p: '\\Pi', s: '\\Sigma', u: '\\Upsilon', f: '\\Phi', y: '\\Psi', w: '\\Omega' };
// Ctrl+K, клавиша — знаки (по физическим клавишам: работает и в русской раскладке)
const SYM_K = { KeyT: '\\times', KeyA: '\\to', KeyI: '\\infty', Comma: '\\le', Period: '\\ge', KeyD: '\\partial', Equal: '\\ne', Digit8: '\\cdot', KeyP: '\\pm', KeyE: '\\approx', KeyO: '^{\\circ}', KeyR: '\\Rightarrow' };

// [клавиши, что делает, действие]; таблица — и для обработчика, и для легенды
const KEYS = [
  ['Ctrl+F', 'дробь: числитель, Tab — знаменатель', ['ins', '\\frac{#0}{#?}'], 'ctrl+KeyF'],
  ['Ctrl+/', 'косая дробь a/b', ['ins', '#0/#?'], 'ctrl+Slash'],
  ['Ctrl+H', 'степень, верхний индекс', ['cmd', 'moveToSuperscript'], 'ctrl+KeyH'],
  ['Ctrl+L', 'нижний индекс', ['cmd', 'moveToSubscript'], 'ctrl+KeyL'],
  ['Ctrl+J', 'индекс и степень сразу', ['ins', '_{#?}^{#?}'], 'ctrl+KeyJ'],
  ['Ctrl+R', 'квадратный корень', ['ins', '\\sqrt{#0}'], 'ctrl+KeyR'],
  ['Ctrl+Shift+R', 'корень n-й степени', ['ins', '\\sqrt[#?]{#0}'], 'ctrl+shift+KeyR'],
  ['Ctrl+9 или «(»', 'круглые скобки — закроются сами', ['ins', '\\left(#0\\right)'], 'ctrl+Digit9 ctrl+Digit0'],
  ['Ctrl+[', 'квадратные скобки', ['ins', '\\left[#0\\right]'], 'ctrl+BracketLeft ctrl+BracketRight'],
  ['Ctrl+Shift+[', 'фигурные скобки', ['ins', '\\left\\{#0\\right\\}'], 'ctrl+shift+BracketLeft ctrl+shift+BracketRight'],
  ['|', 'модуль |x|', null],
  ['Ctrl+I', 'интеграл с пределами', ['ins', '\\int_{#?}^{#?}#0\\,\\mathrm{d}#?'], 'ctrl+KeyI'],
  ['Ctrl+G, буква', 'греческая: a→α, b→β, d→δ, f→φ, l→λ, m→μ, p→π, r→ρ, s→σ, t→τ, w→ω; с Shift — заглавная: D→Δ, W→Ω, S→Σ', null],
  ['Ctrl+K, T / A / R', 'знак × / стрелка → / ⇒', null],
  ['Ctrl+K, Б / Ю', '≤ / ≥ (клавиши < и >)', null],
  ['Ctrl+K, = / E / P / 8 / O / I', '≠ / ≈ / ± / · / ° / ∞', null],
  ['Tab, Shift+Tab', 'следующая / предыдущая клетка, выход из степени', null],
  ['Ctrl+Shift+V', 'вектор над буквой $\\vec F$', ['ins', '\\vec{#@}'], 'ctrl+shift+KeyV'],
  ['Ctrl+Shift+D', 'Δ перед величиной: Δt', ['ins', '\\Delta '], 'ctrl+shift+KeyD'],
  ['Ctrl+U', 'единица прямым шрифтом: 12 Н, м/с', ['unit'], 'ctrl+KeyU'],
  ['Ctrl+Shift+S', 'индекс-слово прямым шрифтом: $F_{\\text{тр}}$', ['subtext'], 'ctrl+shift+KeyS'],
  ['Ctrl+.', 'производная точкой $\\dot x$', ['ins', '\\dot{#@}'], 'ctrl+Period'],
  ['Ctrl+Shift+A', 'среднее $\\langle v\\rangle$', ['ins', '\\langle #0\\rangle'], 'ctrl+shift+KeyA'],
  ['Ctrl+Enter', 'готово — вставить формулу', null],
  ['Esc', 'отмена', null],
  ['словами', 'alpha → α, sqrt → √, -> → →, <= → ≤, deg → °, pm → ±, approx → ≈, cdot → ·', null],
];
const CODEMAP = {};
KEYS.forEach(k => { if (k[3]) k[3].split(' ').forEach(c => { CODEMAP[c] = k[2]; }); });

// Кнопки: [вставка, надпись (HTML), подсказка]
const TEMPL = [
  ['\\frac{#0}{#?}', '<span class="fe-fr"><i>a</i><i>b</i></span>', 'Дробь — Ctrl+F'], ['#@^{#?}', '<i>x</i>²', 'Степень — Ctrl+H'], ['#@_{#?}', '<i>x</i>₁', 'Индекс — Ctrl+L'],
  ['#@_{#?}^{#?}', '<i>x</i>₁²', 'Индекс и степень — Ctrl+J'], ['\\sqrt{#0}', '√<i>x</i>', 'Корень — Ctrl+R'], ['\\sqrt[#?]{#0}', 'ⁿ√<i>x</i>', 'Корень n-й степени — Ctrl+Shift+R'],
  ['\\left(#0\\right)', '( )', 'Скобки — Ctrl+9'], ['\\left|#0\\right|', '|<i>x</i>|', 'Модуль'], ['\\vec{#@}', '<i>v</i>&#x20D7;', 'Вектор — Ctrl+Shift+V'],
  ['\\Delta ', 'Δ', 'Изменение — Ctrl+Shift+D'], ['\\dot{#@}', '<i>ẋ</i>', 'Производная по времени — Ctrl+.'], ['_{\\text{#?}}', '<i>F</i><sub>тр</sub>', 'Индекс-слово — Ctrl+Shift+S'],
  ['\\overline{#@}', '<i>x̄</i>', 'Среднее (черта)'], ['\\sum_{#?}^{#?}#0', 'Σ', 'Сумма'], ['\\int_{#?}^{#?}#0\\,\\mathrm{d}#?', '∫', 'Интеграл — Ctrl+I'],
  ['\\lim_{#?\\to#?}#0', 'lim', 'Предел'], ['\\begin{cases}#0\\\\#?\\end{cases}', '{', 'Система'], ['\\begin{pmatrix}#0&#?\\\\#?&#?\\end{pmatrix}', '<span class="fe-mx">(<span>▫▫<br>▫▫</span>)</span>', 'Матрица 2×2'],
];
const SYMS = [['\\cdot', '·'], ['\\times', '×'], ['\\pm', '±'], ['\\approx', '≈'], ['\\ne', '≠'], ['\\le', '≤'], ['\\ge', '≥'], ['\\sim', '∼'], ['\\propto', '∝'],
  ['\\to', '→'], ['\\Rightarrow', '⇒'], ['\\infty', '∞'], ['^{\\circ}', '°'], ['\\angle', '∠'], ['\\perp', '⊥'], ['\\parallel', '∥'], ['\\partial', '∂'], ['\\nabla', '∇']];
const GREEKS = [['\\alpha', 'α'], ['\\beta', 'β'], ['\\gamma', 'γ'], ['\\delta', 'δ'], ['\\varepsilon', 'ε'], ['\\eta', 'η'], ['\\theta', 'θ'], ['\\lambda', 'λ'], ['\\mu', 'μ'], ['\\nu', 'ν'],
  ['\\pi', 'π'], ['\\rho', 'ρ'], ['\\sigma', 'σ'], ['\\tau', 'τ'], ['\\varphi', 'φ'], ['\\omega', 'ω'], ['\\Delta', 'Δ'], ['\\Sigma', 'Σ'], ['\\Phi', 'Φ'], ['\\Omega', 'Ω']];
const UNITS = ['м', 'см', 'мм', 'с', 'кг', 'г', 'Н', 'м/с', 'м/с²', 'км/ч', 'Н/м', 'Н·м', 'Дж', 'Вт', 'Па', 'Гц', 'рад/с', 'В', 'А', 'Ом', 'мА', '°C', '°', '%'];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const isTouch = () => matchMedia('(pointer: coarse)').matches;

let ov = null, mf = null, resolveFn = null, chord = null, state = null;

function build() {
  ov = document.createElement('div');
  ov.className = 'fe-ov'; ov.hidden = true;
  const btn = (ins, label, title, cls = '') => `<button type="button" class="${cls}" data-ins="${esc(ins)}" title="${esc(title)}">${label}</button>`;
  ov.innerHTML = `<div class="fe" role="dialog" aria-modal="true" aria-label="Формула">
    <div class="fe-head"><b class="fe-title">Формула</b><span class="fe-hint">Клавиши как в MathType: Ctrl+F — дробь, Ctrl+H — степень, Ctrl+L — индекс, Ctrl+R — корень, Ctrl+G, буква — греческая, Tab — дальше. <a href="#" data-fe="keys">Все клавиши</a></span><button type="button" class="fe-x" data-fe="cancel" title="Отмена (Esc)">✕</button></div>
    <div class="fe-tools">
      <div class="fe-row">${TEMPL.map(t => btn(t[0], t[1], t[2])).join('')}</div>
      <div class="fe-row">${SYMS.map(s => btn(s[0], s[1], s[0])).join('')}</div>
      <div class="fe-row">${GREEKS.map(s => btn(s[0] + ' ', /^\\[a-z]/.test(s[0]) ? `<i>${s[1]}</i>` : s[1], s[0])).join('')}</div>
      <div class="fe-row units"><span>Единицы:</span>${UNITS.map(u => `<button type="button" data-unit="${esc(u)}" title="${esc(u)} — прямым шрифтом">${esc(u)}</button>`).join('')}</div>
    </div>
    <div class="fe-field"><div class="fe-wait">Загружаю редактор формул…</div></div>
    <div class="fe-opts"><div class="fe-seg" data-fe="mode"><button type="button" data-disp="0">В строке текста</button><button type="button" data-disp="1">Отдельной строкой по центру</button></div></div>
    <details class="fe-latex"><summary>LaTeX — можно поправить вручную</summary><textarea spellcheck="false" rows="2"></textarea></details>
    <div class="fe-keys" hidden><table>${KEYS.map(k => `<tr><td><kbd>${esc(k[0])}</kbd></td><td>${esc(k[1]).replace(/\$([^$]+)\$/g, (_, t) => `<i>${t.replace(/\\vec |\\vec\{?|\\dot |\\text\{|\\langle |\\rangle|[{}_]/g, '')}</i>`)}</td></tr>`).join('')}</table></div>
    <div class="fe-foot"><span class="fe-err"></span><button type="button" data-fe="delete" class="fe-del" hidden>Удалить формулу</button><button type="button" data-fe="cancel">Отмена</button><button type="button" class="primary" data-fe="ok">Готово <kbd>Ctrl+Enter</kbd></button></div>
  </div>`;
  document.body.append(ov);
  const ta = ov.querySelector('.fe-latex textarea');
  ta.addEventListener('input', () => { if (mf && state) { mf.value = ta.value; state.dirty = true; err(''); } });
  ov.addEventListener('mousedown', e => { if (e.target.closest('button') && mf) e.preventDefault(); }); // фокус остаётся в формуле
  ov.addEventListener('click', e => {
    if (e.target === ov) return; // мимо окна — не закрываем, чтобы не потерять набранное
    const b = e.target.closest('button, a'); if (!b) return;
    const act = b.dataset.fe;
    if (act === 'ok') { e.preventDefault(); finish(); }
    else if (act === 'cancel') { e.preventDefault(); done(null); }
    else if (act === 'delete') { e.preventDefault(); done({ latex: '', display: state.display }); }
    else if (act === 'keys') { e.preventDefault(); const k = ov.querySelector('.fe-keys'); k.hidden = !k.hidden; }
    else if (b.dataset.disp != null) setDisplay(b.dataset.disp === '1');
    else if (!mf) return;
    else if (b.dataset.ins != null) { mf.focus(); run(['ins', b.dataset.ins]); }
    else if (b.dataset.unit != null) { mf.focus(); insertUnit(b.dataset.unit); }
  });
  document.addEventListener('keydown', onKey, true);
}

function makeField(M) {
  const host = ov.querySelector('.fe-field'); host.innerHTML = '';
  mf = new M();
  mf.className = 'fe-mf';
  try {
    mf.smartFence = true; mf.letterShapeStyle = 'tex'; mf.defaultMode = 'math';
    mf.mathVirtualKeyboardPolicy = isTouch() ? 'auto' : 'manual';
    mf.inlineShortcuts = { ...mf.inlineShortcuts, deg: '^{\\circ}', pm: '\\pm', approx: '\\approx', cdot: '\\cdot', '->': '\\to', '=>': '\\Rightarrow', '<=': '\\le', '>=': '\\ge', '!=': '\\ne', vec: '\\vec{#?}', Delta: '\\Delta', delta: '\\delta' };
  } catch (e) { /* нет свойства в этой версии */ }
  host.append(mf);
  try { mf.menuItems = mf.menuItems.filter(it => !/colou?r|background/i.test(String(it.id || ''))); } catch (e) { /* меню нет */ } // цвет в печать не идёт
  // ↵ на экранной клавиатуре формул (телефон) — «Готово»
  mf.addEventListener('change', () => { try { if (state && globalThis.mathVirtualKeyboard && globalThis.mathVirtualKeyboard.visible) finish(); } catch (e) { /* нет клавиатуры */ } });
  const ta = ov.querySelector('.fe-latex textarea');
  mf.addEventListener('input', () => { if (!state) return; state.dirty = true; err(''); if (document.activeElement !== ta) ta.value = value(); });
}
const value = () => mf ? String(mf.getValue('latex-expanded') || '').trim() : '';

function run(a) {
  if (!a || !mf) return;
  if (a[0] === 'ins') {
    let t = a[1];
    if (/#0/.test(t) && mf.selectionIsCollapsed) t = t.replace('#0', '#?'); // нет выделения — пустая клетка
    mf.executeCommand(['insert', t, { selectionMode: 'placeholder', insertionMode: 'replaceSelection' }]);
  } else if (a[0] === 'cmd') mf.executeCommand(a[1]);
  else if (a[0] === 'unit') { mf.executeCommand(['insert', '\\,']); mf.executeCommand(['switchMode', 'text']); }
  else if (a[0] === 'subtext') { mf.executeCommand('moveToSubscript'); mf.executeCommand(['switchMode', 'text']); }
}
function insertUnit(u) {
  const t = u === '°' ? '^{\\circ}' : u === '%' ? '\\,\\%' : u === '°C' ? '\\,^{\\circ}\\mathrm{C}'
    : u.endsWith('²') ? '\\,\\text{' + u.slice(0, -1) + '}^{2}' : '\\,\\text{' + u + '}'; // м/с² — степень набором TeX, а не символом шрифта
  mf.executeCommand(['insert', t]);
  mf.executeCommand(['switchMode', 'math']); // дальше снова формула: «= 5» и т. п.
}

function onKey(e) {
  if (!ov || ov.hidden) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape' && !chord) { // Esc в поле MathLive закрывает его меню — окно закрываем, только если меню не открыто
    if (document.querySelector('.ui-menu-container, .ML__menu')) return;
    e.preventDefault(); e.stopPropagation(); done(null); return;
  }
  if (ctrl && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(); return; }
  const inField = mf && (e.target === mf || (e.composedPath && e.composedPath().includes(mf)));
  if (!inField) return;
  if (chord) { // вторая клавиша аккорда Ctrl+G / Ctrl+K
    if (/^(Shift|Control|Alt|Meta)/.test(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const c = chord; chord = null; ov.classList.remove('chord');
    const letter = (e.code.match(/^Key([A-Z])$/) || [])[1];
    if (c === 'g' && letter) { const l = letter.toLowerCase(), t = e.shiftKey ? GREEK_UP[l] || GREEK[l] : GREEK[l]; if (t) mf.executeCommand(['insert', t + ' ']); }
    else if (c === 'k' && SYM_K[e.code]) mf.executeCommand(['insert', SYM_K[e.code]]);
    return;
  }
  if (e.key === 'Tab' && !ctrl && !e.altKey) { // как в MathType: к следующей клетке, из последней — за шаблон
    e.preventDefault(); e.stopPropagation();
    if (/\\placeholder/.test(mf.value)) mf.executeCommand(e.shiftKey ? 'moveToPreviousPlaceholder' : 'moveToNextPlaceholder');
    else mf.executeCommand(e.shiftKey ? 'moveToPreviousChar' : 'moveAfterParent');
    mf.focus(); return;
  }
  if (!ctrl) return;
  if (e.code === 'KeyG' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); chord = 'g'; ov.classList.add('chord'); return; }
  if (e.code === 'KeyK' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); chord = 'k'; ov.classList.add('chord'); return; }
  const act = CODEMAP['ctrl+' + (e.shiftKey ? 'shift+' : '') + e.code];
  if (act) { e.preventDefault(); e.stopPropagation(); run(act); }
}

function setDisplay(d) {
  state.display = !!d;
  ov.querySelectorAll('[data-disp]').forEach(b => b.classList.toggle('on', (b.dataset.disp === '1') === state.display));
}
function err(t) { ov.querySelector('.fe-err').textContent = t; }

function finish() {
  if (!state) return;
  if (!mf) { done({ latex: ov.querySelector('.fe-latex textarea').value.trim(), display: state.display }); return; }
  // не трогали — возвращаем исходный LaTeX как есть (сравниваем значения: событие input у MathLive приходит с задержкой)
  const cur = value(), v = state.loaded !== undefined && cur === state.loaded ? state.orig : cur;
  if (/\\placeholder/.test(v) && !state.warned) {
    state.warned = true; err('Остались пустые клетки ▢ — заполните их (Tab) или нажмите «Готово» ещё раз');
    mf.focus(); return;
  }
  done({ latex: v, display: state.display });
}
function done(r) {
  if (!ov || ov.hidden) return;
  chord = null; ov.classList.remove('chord');
  ov.hidden = true;
  try { if (globalThis.mathVirtualKeyboard) globalThis.mathVirtualKeyboard.hide(); } catch (e) { /* нет клавиатуры */ }
  const f = resolveFn; resolveFn = null; state = null;
  if (f) f(r);
}

export function askFormula(latex = '', opts = {}) {
  if (!ov) build();
  if (resolveFn) done(null);
  state = { orig: String(latex || '').trim(), display: !!opts.display, dirty: false, warned: false };
  ov.querySelector('.fe-title').textContent = opts.title || 'Формула';
  ov.querySelector('.fe-keys').hidden = true;
  ov.querySelector('.fe-opts').hidden = !opts.allowDisplay;
  ov.querySelector('.fe-del').hidden = !opts.edit;
  ov.querySelector('.fe-latex textarea').value = state.orig;
  ov.querySelector('.fe-latex').open = false;
  setDisplay(state.display && opts.allowDisplay);
  err('');
  ov.hidden = false;
  const p = new Promise(res => { resolveFn = res; });
  loadEditor().then(M => {
    if (ov.hidden) return;
    if (!mf) makeField(M);
    mf.value = state.orig;
    try { mf.executeCommand(['switchMode', 'math']); } catch (e) { /* уже формула */ }
    state.dirty = false; state.loaded = value();
    setTimeout(() => { mf.focus(); try { mf.executeCommand('moveToMathfieldEnd'); } catch (e) { /* нет команды */ } }, 30);
  }).catch(e => { // без сети: остаётся поле LaTeX
    const host = ov.querySelector('.fe-field'); host.innerHTML = `<div class="fe-wait">${esc(e.message)}. Наберите формулу в LaTeX ниже.</div>`;
    const d = ov.querySelector('.fe-latex'); d.open = true; d.querySelector('textarea').focus();
  });
  return p;
}
