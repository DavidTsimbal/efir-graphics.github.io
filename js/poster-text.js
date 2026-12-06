// Текст постера: одни и те же метрики для холста и PDF, поэтому переносы строк совпадают.
// Разметка: **жирный**, *курсив*; формулы — LaTeX: $…$ (в строке) и $$…$$ (отдельной строкой),
// также \(…\) и \[…\]. Строки «- …» / «• …» — маркированный список, «1. …» — нумерованный. \$ \* — сами символы.
import { METRICS } from './poster-metrics.js';
import { getMath } from './poster-math.js';

export const PT = 25.4 / 72;            // мм в одном пункте
export const FONT_CSS = {
  'UB-R': ['Unbounded', 400, 'normal'], 'UB-M': ['Unbounded', 500, 'normal'], 'UB-K': ['Unbounded', 900, 'normal'],
  'UM-R': ['Ubuntu Mono', 400, 'normal'], 'UM-B': ['Ubuntu Mono', 700, 'normal'], 'UM-I': ['Ubuntu Mono', 400, 'italic'], 'UM-BI': ['Ubuntu Mono', 700, 'italic'],
};
export const cssFont = (fk, px) => { const [f, w, s] = FONT_CSS[fk]; return `${s} ${w} ${px}px "${f}"`; };

// ширины: cp -> ед. шрифта
const W = {};
for (const [k, m] of Object.entries(METRICS)) {
  const map = new Map();
  for (const [start, arr] of m.r) arr.forEach((w, i) => map.set(start + i, w || m.dflt));
  W[k] = map;
}
export const hasGlyph = (fk, cp) => W[fk].has(cp);
export const fontMetrics = fk => METRICS[fk];

// ширина строки в мм
export function textWidth(str, fk, sizePt) {
  const m = METRICS[fk], map = W[fk];
  let u = 0;
  for (const ch of str) u += map.get(ch.codePointAt(0)) ?? m.dflt;
  return u / m.upm * sizePt * PT;
}

const FALLBACK = { 'UB-R': 'UM-R', 'UB-M': 'UM-R', 'UB-K': 'UM-B', 'UM-B': 'UM-R', 'UM-I': 'UM-R', 'UM-BI': 'UM-B' };
// Шрифт для символа с запасным вариантом; '?' если глифа нет нигде
function resolve(fk, ch) {
  const cp = ch.codePointAt(0);
  if (cp === 32 || hasGlyph(fk, cp)) return [fk, ch, false];
  const fb = FALLBACK[fk];
  if (fb && hasGlyph(fb, cp)) return [fb, ch, false];
  if (fb && FALLBACK[fb] && hasGlyph(FALLBACK[fb], cp)) return [FALLBACK[fb], ch, false];
  if (hasGlyph('UM-R', cp)) return ['UM-R', ch, false];
  if (hasGlyph('UB-R', cp)) return ['UB-R', ch, false]; // например, ₽ есть только в Unbounded
  return [fk, '?', true];
}

// ——— Разбор разметки: сегменты текста и формул ———
// Формула, начинающаяся в позиции i строки: { open, close, display, j (позиция закрывающего), tex } или null
function scanMath(str, i) {
  const c = str[i], n = str[i + 1];
  let open = 0, close = null, display = false;
  if (c === '$' && n === '$') { open = 2; close = '$$'; display = true; }
  else if (c === '$') { open = 1; close = '$'; }
  else if (c === '\\' && n === '(') { open = 2; close = '\\)'; }
  else if (c === '\\' && n === '[') { open = 2; close = '\\]'; display = true; }
  if (!open) return null;
  let j = i + open;
  while (j < str.length) { const at = str.indexOf(close, j); if (at < 0) { j = -1; break; } if (str[at - 1] === '\\' && close === '$') { j = at + 1; continue; } j = at; break; }
  if (j < 0 || j <= i + open - 1) return null;
  const tex = str.slice(i + open, j).trim();
  return tex ? { open, close, display, j, tex } : null;
}
export function parseInline(str, opts = {}) {
  const segs = []; let bold = false, ital = false, buf = '';
  const flush = () => { if (buf) segs.push({ text: buf, bold, ital }); buf = ''; };
  const markup = opts.markup !== false;
  for (let i = 0; i < str.length; i++) {
    const c = str[i], n = str[i + 1];
    if (c === '\\' && (n === '$' || n === '*' || n === '\\')) { buf += n; i++; continue; }
    if (markup) {
      const m = scanMath(str, i);
      if (m) { flush(); segs.push({ math: m.tex, display: m.display, bold, ital }); i = m.j + m.close.length - 1; continue; }
      if (c === '*' && n === '*') { flush(); bold = !bold; i++; continue; }
      if (c === '*' && n && n !== ' ' && (ital || str.indexOf('*', i + 1) > i)) { flush(); ital = !ital; continue; }
      if (c === '*' && ital) { flush(); ital = false; continue; }
    }
    buf += c;
  }
  flush();
  return segs;
}
// Формулы в исходной строке — в том же порядке, в каком их видит вёрстка (номер = idx на листе).
// → [{ start, end (после закрывающего), tex, display }]
export function mathSpans(str) {
  const out = []; let off = 0;
  for (const line of String(str ?? '').split('\n')) {
    for (let i = 0; i < line.length; i++) {
      const c = line[i], n = line[i + 1];
      if (c === '\\' && (n === '$' || n === '*' || n === '\\')) { i++; continue; }
      const m = scanMath(line, i);
      if (m) { out.push({ start: off + i, end: off + m.j + m.close.length, tex: m.tex, display: m.display }); i = m.j + m.close.length - 1; }
    }
    off += line.length + 1;
  }
  return out;
}
export const hasMath = s => /\$|\\\(|\\\[/.test(s || '');

function fontKey(family, bold, ital, weight) {
  if (family === 'UB') return weight >= 900 ? 'UB-K' : (weight >= 500 || bold) ? 'UB-M' : 'UB-R';
  return bold && ital ? 'UM-BI' : bold ? 'UM-B' : ital ? 'UM-I' : 'UM-R';
}

// Элемент формулы для вёрстки. Шрифты TeX мельче Ubuntu Mono того же кегля, поэтому формулы чуть крупнее
const MATH_SCALE = 1.1;
function mathItem(tex, display, size0) {
  const size = size0 * MATH_SCALE, e = getMath(tex, display), em = size * PT;
  if (!e) return { math: tex, display, size, w: Math.max(1, tex.length * 0.45) * em, asc: em * 0.75, desc: em * 0.25, pending: true };
  if (e.error) return { mathError: e.error, text: (display ? '$$' : '$') + tex + (display ? '$$' : '$'), size: size0 };
  return { math: tex, display, size, w: e.w * em, asc: e.asc * em, desc: e.desc * em };
}

/**
 * Вёрстка абзацев в колонку.
 * o: { text, width (мм), size (pt), family 'UM'|'UB', weight, align, lh (интерлиньяж), upper, markup, lists }
 * → { lines: [{ y (базовая линия от верха, мм), runs: [{ x, text|math, fk, size, dy, color? }] }], height, missing, pending, errors }
 */
export function layoutText(o) {
  const size = o.size, em = size * PT, lh = (o.lh || 1.3) * em, family = o.family || 'UM', weight = o.weight || 400;
  const markup = o.markup !== false, lists = o.lists !== false;
  const tAsc = em * 0.8, tDesc = em * 0.25;
  const lines = []; let missing = 0, pending = false, errors = [], mathIdx = 0;
  let y = 0, prevDesc = null, gapBefore = 0;
  const place = (ln, asc, desc, extra = 0) => {
    y = prevDesc === null ? asc + extra : y + Math.max(lh, prevDesc + asc + em * 0.15) + gapBefore + extra;
    gapBefore = 0; ln.y = y; prevDesc = desc; lines.push(ln);
  };
  const paras = String(o.text ?? '').replace(/\r/g, '').replace(/\t/g, '    ').replace(/ /g, ' ').split('\n');
  for (const rawPara of paras) {
    let para = rawPara;
    if (!para.trim()) { if (prevDesc !== null) gapBefore += lh * 0.5; continue; }
    let label = null;
    if (lists) {
      const mb = para.match(/^\s*[-•–]\s+(.*)$/) || (para.match(/^\s*\*\s+(.*)$/)), mn = para.match(/^\s*(\d{1,3}[.)])\s+(.*)$/);
      if (mb) { label = '•'; para = mb[1]; }
      else if (mn) { label = mn[1]; para = mn[2]; }
    }
    const baseFk = fontKey(family, false, false, weight);
    const indent = label ? textWidth(label + ' ', baseFk, size) : 0;
    // элементы строки: символы и формулы; выключные формулы — отдельные строки
    const chunks = [[]];
    for (const s of parseInline(para, { markup })) {
      if (s.math !== undefined) {
        const mi = mathItem(s.math, s.display, size), idx = mathIdx++;
        if (mi.pending) pending = true;
        if (mi.mathError) {
          errors.push(mi.mathError);
          for (const ch0 of mi.text) { const [fk, ch] = resolve('UM-R', ch0); chunks[chunks.length - 1].push({ ch, fk, size, dy: 0, w: textWidth(ch, fk, size), color: 'red' }); }
          continue;
        }
        if (s.display) { chunks.push({ display: mi, idx }); chunks.push([]); continue; }
        chunks[chunks.length - 1].push({ ch: '\u0001', math: mi, idx, size: mi.size, dy: 0, w: mi.w, asc: mi.asc, desc: mi.desc });
        continue;
      }
      const fk0 = fontKey(family, s.bold, s.ital, weight);
      const text = o.upper ? s.text.toUpperCase() : s.text;
      for (const ch0 of text) {
        const [fk, ch, miss] = resolve(fk0, ch0); if (miss) missing++;
        chunks[chunks.length - 1].push({ ch, fk, size, dy: 0, w: textWidth(ch, fk, size) });
      }
    }
    let firstLine = true;
    for (const chunk of chunks) {
      if (chunk.display) { // выключная формула по центру колонки
        const mi = chunk.display, x = indent + Math.max(0, (o.width - indent - mi.w) / 2);
        place({ runs: [{ x, math: mi.math, display: true, size: mi.size, dy: 0, w: mi.w, asc: mi.asc, desc: mi.desc, idx: chunk.idx }], width: mi.w + x, asc: mi.asc, desc: mi.desc }, mi.asc, mi.desc, em * 0.25);
        gapBefore = em * 0.25; firstLine = false;
        continue;
      }
      if (!chunk.length) continue;
      // слова
      const words = []; let cur = [];
      for (const c of chunk) { if (c.ch === ' ') { if (cur.length) words.push(cur); words.push([c]); cur = []; } else cur.push(c); }
      if (cur.length) words.push(cur);
      const maxW = Math.max(1, o.width - indent);
      let line = [], lw = 0;
      const emit = () => {
        while (line.length && line[line.length - 1].ch === ' ') { lw -= line.pop().w; }
        const asc = Math.max(tAsc, ...line.map(c => c.asc || 0)), desc = Math.max(tDesc, ...line.map(c => c.desc || 0));
        place(buildLine(line, lw, firstLine ? label : null, indent, o, baseFk, size), asc, desc);
        line = []; lw = 0; firstLine = false;
      };
      for (const wd of words) {
        const ww = wd.reduce((a, c) => a + c.w, 0);
        if (wd[0].ch === ' ') { if (line.length) { line.push(wd[0]); lw += ww; } continue; }
        if (lw + ww > maxW && line.length) emit();
        if (ww > maxW) { for (const c of wd) { if (lw + c.w > maxW && line.length) emit(); line.push(c); lw += c.w; } }
        else { line.push(...wd); lw += ww; }
      }
      if (line.length) emit();
    }
  }
  const height = lines.length ? y + prevDesc : 0;
  return { lines, height, missing, pending, errors, lineH: lh };
}

function buildLine(chars, lw, label, indent, o, baseFk, size) {
  let x = indent;
  const avail = o.width - indent;
  if (o.align === 'center') x += (avail - lw) / 2;
  else if (o.align === 'right') x += avail - lw;
  const runs = [];
  if (label) runs.push({ x: x - indent, text: label, fk: baseFk, size, dy: 0 });
  let run = null;
  for (const c of chars) {
    if (c.math) { runs.push({ x, math: c.math.math, size: c.size, dy: 0, w: c.w, asc: c.asc, desc: c.desc, idx: c.idx }); run = null; x += c.w; continue; }
    if (run && run.fk === c.fk && run.size === c.size && run.dy === c.dy && run.color === c.color) { run.text += c.ch; }
    else { run = { x, text: c.ch, fk: c.fk, size: c.size, dy: c.dy, color: c.color }; runs.push(run); }
    x += c.w;
  }
  return { runs, width: lw + indent };
}

// Подбор размера: наибольший размер, при котором текст помещается в maxLines и maxH
export function fitText(o, maxSize, minSize, maxLines, maxH) {
  for (let s = maxSize; s >= minSize; s -= 1) {
    const L = layoutText({ ...o, size: s });
    if (L.lines.length <= maxLines && L.height <= maxH) return L;
  }
  return layoutText({ ...o, size: minSize });
}
