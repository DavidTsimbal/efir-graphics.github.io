// Формулы LaTeX: MathJax 3 (SVG без кэша шрифтов) → набор контуров.
// Контуры рисуются и на холсте, и в PDF, поэтому формулы остаются векторными.
// Единицы MathJax: 1000 на em, начало координат — базовая линия, ось Y вниз.

const cache = new Map();   // key -> { w, asc, desc (em), shapes, error } | 'pending'
let mjP = null, onReady = () => {}, queue = new Set();
export const setOnMathReady = fn => { onReady = fn; };

function load() {
  if (mjP) return mjP;
  mjP = new Promise((res, rej) => {
    window.MathJax = {
      startup: { typeset: false, ready: () => { window.MathJax.startup.defaultReady(); window.MathJax.startup.promise.then(res); } },
      svg: { fontCache: 'none', mtextInheritFont: false, merrorInheritFont: false, mtextFont: 'Ubuntu Mono', merrorFont: 'Ubuntu Mono', unknownFamily: 'Ubuntu Mono' },
      tex: {
        packages: { '[+]': ['ams', 'newcommand', 'noundefined', 'boldsymbol', 'cancel', 'mhchem', 'physics', 'braket', 'textmacros', 'gensymb'] },
        // команды, которые пишет редактор формул MathLive; пустая клетка \placeholder{} — квадратик (её ловит проверка перед печатью)
        macros: { mleft: '\\left', mright: '\\right', placeholder: ['\\square', 2, ''], differentialD: '\\mathrm{d}', capitalDifferentialD: '\\mathrm{D}', exponentialE: '\\mathrm{e}', imaginaryI: '\\mathrm{i}', imaginaryJ: '\\mathrm{j}' },
      },
      options: { enableMenu: false },
    };
    const s = document.createElement('script');
    s.src = new URL('../lib/mathjax/tex-svg-full.js', import.meta.url).href;
    s.onerror = () => rej(new Error('Не загрузился MathJax'));
    document.head.append(s);
  });
  return mjP;
}

const keyOf = (tex, display) => (display ? 'D|' : 'I|') + tex;

// Готовая формула или null (тогда она ставится в очередь и потом вызовется onReady)
export function getMath(tex, display = false) {
  const k = keyOf(tex, display), c = cache.get(k);
  if (c && c !== 'pending') return c;
  if (!c) { cache.set(k, 'pending'); queue.add(k); schedule(); }
  return null;
}
export const hasPending = () => [...cache.values()].some(v => v === 'pending');

let scheduled = false;
function schedule() {
  if (scheduled) return; scheduled = true;
  load().then(() => {
    scheduled = false;
    for (const k of [...queue]) { queue.delete(k); cache.set(k, compile(k.slice(2), k[0] === 'D')); }
    onReady();
  }).catch(e => { scheduled = false; console.warn(e); for (const k of [...queue]) { queue.delete(k); cache.set(k, { w: 1, asc: 0.7, desc: 0.2, shapes: [], error: 'MathJax не загрузился' }); } onReady(); });
}
// Дождаться всех формул (перед экспортом)
export async function mathReady() {
  for (let i = 0; i < 20 && hasPending(); i++) { await load(); await new Promise(r => setTimeout(r, 30)); if (queue.size) schedule(); }
}

// ——— Разбор SVG ———
const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
function parseTransform(t) {
  let M = [1, 0, 0, 1, 0, 0];
  const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g; let m;
  while ((m = re.exec(t || ''))) {
    const a = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let T;
    if (m[1] === 'matrix') T = a;
    else if (m[1] === 'translate') T = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (m[1] === 'scale') T = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else { const r = (a[0] || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); T = [c, s, -s, c, 0, 0]; if (a.length === 3) T = mul(mul([1, 0, 0, 1, a[1], a[2]], T), [1, 0, 0, 1, -a[1], -a[2]]); }
    M = mul(M, T);
  }
  return M;
}

function compile(tex, display) {
  let node;
  try { node = window.MathJax.tex2svg(tex, { display }); } catch (e) { return { w: 1, asc: 0.7, desc: 0.2, shapes: [], error: String(e.message || e) }; }
  const svg = node.querySelector('svg');
  const err = svg.querySelector('[data-mml-node="merror"]');
  const vb = (svg.getAttribute('viewBox') || '0 -750 1000 1000').split(/\s+/).map(Number);
  const shapes = [];
  const walk = (el, M) => {
    for (const ch of el.children) {
      const tag = ch.tagName.toLowerCase();
      let T = M;
      if (ch.hasAttribute('transform')) T = mul(M, parseTransform(ch.getAttribute('transform')));
      if (tag === 'g') walk(ch, T);
      else if (tag === 'svg') { // вложенный svg (растяжимые элементы)
        const x = +ch.getAttribute('x') || 0, y = +ch.getAttribute('y') || 0;
        walk(ch, mul(T, [1, 0, 0, 1, x, y]));
      } else if (tag === 'path') { const d = ch.getAttribute('d'); if (d) shapes.push({ k: 'p', d, m: T }); }
      else if (tag === 'rect') { if (!ch.hasAttribute('data-background')) shapes.push({ k: 'r', x: +ch.getAttribute('x') || 0, y: +ch.getAttribute('y') || 0, w: +ch.getAttribute('width') || 0, h: +ch.getAttribute('height') || 0, m: T }); }
      else if (tag === 'line') shapes.push({ k: 'l', x1: +ch.getAttribute('x1') || 0, y1: +ch.getAttribute('y1') || 0, x2: +ch.getAttribute('x2') || 0, y2: +ch.getAttribute('y2') || 0, sw: +(ch.getAttribute('stroke-width') || 40), m: T });
      else if (tag === 'text') {
        const fs = parseFloat(ch.getAttribute('font-size')) || 884, v = ch.getAttribute('data-variant') || '';
        shapes.push({ k: 't', str: ch.textContent, fs, x: +ch.getAttribute('x') || 0, y: +ch.getAttribute('y') || 0, m: T, bold: /bold/.test(v), italic: /italic/.test(v) });
      }
    }
  };
  walk(svg, [1, 0, 0, 1, -vb[0], 0]);
  return { w: vb[2] / 1000, asc: -vb[1] / 1000, desc: (vb[1] + vb[3]) / 1000, shapes, error: err ? (err.getAttribute('data-mjx-error') || 'Ошибка в формуле') : null };
}

// ——— Холст ———
// it: { x, y (мм, базовая линия), size (pt), rot? }, k — px на мм
export function drawMathCanvas(ctx, entry, it, k, color, fontCss) {
  const s = it.size * (25.4 / 72) / 1000 * k; // px на единицу MathJax
  ctx.save();
  ctx.translate(it.x * k, it.y * k);
  if (it.rot) ctx.rotate(it.rot * Math.PI / 180);
  ctx.scale(s, s);
  ctx.fillStyle = color; ctx.strokeStyle = color;
  for (const sh of entry.shapes) {
    ctx.save(); ctx.transform(...sh.m);
    if (sh.k === 'p') { sh.p2d ||= new Path2D(sh.d); ctx.fill(sh.p2d); }
    else if (sh.k === 'r') ctx.fillRect(sh.x, sh.y, sh.w, sh.h);
    else if (sh.k === 'l') { ctx.lineWidth = sh.sw; ctx.beginPath(); ctx.moveTo(sh.x1, sh.y1); ctx.lineTo(sh.x2, sh.y2); ctx.stroke(); }
    else if (sh.k === 't') { ctx.scale(1, 1); ctx.font = fontCss(sh, sh.fs); ctx.fillText(sh.str, sh.x, sh.y); }
    ctx.restore();
  }
  ctx.restore();
}

// ——— PDF: путь SVG → абсолютные команды M L C Z ———
export function pathCommands(d) {
  const tok = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const out = []; let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, qx = 0, qy = 0, prev = '';
  const num = () => parseFloat(tok[i++]);
  const isCmd = t => /[a-zA-Z]/.test(t);
  while (i < tok.length) {
    if (isCmd(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === 'Z') { out.push(['Z']); x = sx; y = sy; prev = 'Z'; continue; }
    if (C === 'M') { let nx = num(), ny = num(); if (rel) { nx += x; ny += y; } out.push(['M', nx, ny]); x = sx = nx; y = sy = ny; cmd = rel ? 'l' : 'L'; prev = 'M'; continue; }
    if (C === 'L') { let nx = num(), ny = num(); if (rel) { nx += x; ny += y; } out.push(['L', nx, ny]); x = nx; y = ny; prev = 'L'; continue; }
    if (C === 'H') { let nx = num(); if (rel) nx += x; out.push(['L', nx, y]); x = nx; prev = 'L'; continue; }
    if (C === 'V') { let ny = num(); if (rel) ny += y; out.push(['L', x, ny]); y = ny; prev = 'L'; continue; }
    if (C === 'C' || C === 'S') {
      let x1, y1;
      if (C === 'C') { x1 = num(); y1 = num(); if (rel) { x1 += x; y1 += y; } }
      else { x1 = prev === 'C' ? 2 * x - cx : x; y1 = prev === 'C' ? 2 * y - cy : y; }
      let x2 = num(), y2 = num(), nx = num(), ny = num();
      if (rel) { x2 += x; y2 += y; nx += x; ny += y; }
      out.push(['C', x1, y1, x2, y2, nx, ny]); cx = x2; cy = y2; x = nx; y = ny; prev = 'C'; continue;
    }
    if (C === 'Q' || C === 'T') {
      let x1, y1;
      if (C === 'Q') { x1 = num(); y1 = num(); if (rel) { x1 += x; y1 += y; } }
      else { x1 = prev === 'Q' ? 2 * x - qx : x; y1 = prev === 'Q' ? 2 * y - qy : y; }
      let nx = num(), ny = num(); if (rel) { nx += x; ny += y; }
      // квадратичная → кубическая
      out.push(['C', x + 2 / 3 * (x1 - x), y + 2 / 3 * (y1 - y), nx + 2 / 3 * (x1 - nx), ny + 2 / 3 * (y1 - ny), nx, ny]);
      qx = x1; qy = y1; x = nx; y = ny; prev = 'Q'; continue;
    }
    i++; // неизвестная команда — пропускаем число
  }
  return out;
}
export { mul as matMul };
