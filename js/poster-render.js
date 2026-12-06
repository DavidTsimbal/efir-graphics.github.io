// Вёрстка постера → список примитивов в мм. Его рисуют и холст редактора, и экспорт PDF (RGB/CMYK).
import { LYCEUM_D } from './lyceum-path.js';
import { layoutText, fitText, textWidth, PT, cssFont as cssFontPx } from './poster-text.js';
import * as assets from './poster-assets.js';
import { getMath, drawMathCanvas } from './poster-math.js';

// Цвета: RGB для экрана и электронного PDF, CMYK (0..1) для печати
export const COLORS = {
  black: { rgb: '#000000', cmyk: [0, 0, 0, 1] },          // текст и линии на белом — только K
  frame: { rgb: '#000000', cmyk: [0.6, 0.4, 0.4, 1] },    // рамка — rich black по гайду
  white: { rgb: '#FFFFFF', cmyk: [0, 0, 0, 0] },
  grey: { rgb: '#BDBDBD', cmyk: [0, 0, 0, 0.32] },        // второстепенный текст на чёрном
  mid: { rgb: '#767676', cmyk: [0, 0, 0, 0.62] },
  light: { rgb: '#D6D6D6', cmyk: [0, 0, 0, 0.2] },
  tint: { rgb: '#F1F1F1', cmyk: [0, 0, 0, 0.06] },
  cyan: { rgb: '#1DFCFF', cmyk: [0.4727, 0, 0.0828, 0] },
  blue: { rgb: '#061EDC', cmyk: [0.8281, 0.668, 0, 0] },
  red: { rgb: '#DE0304', cmyk: [0, 0.9883, 0.9688, 0] },
};
export const ACCENTS = { red: 'Красный · физика (треугольник)', blue: 'Синий · инженерия (квадрат)', cyan: 'Циан · робототехника (круг)' };
const MARKER = { red: 'triangle', blue: 'square', cyan: 'circle' };
const SERIES = { red: ['red', 'black', 'mid'], blue: ['blue', 'black', 'mid'], cyan: ['black', 'cyan', 'mid'] };

export const PAGE = { portrait: { w: 594, h: 841 }, landscape: { w: 841, h: 594 } };
export const DEFAULT_HEADER = { portrait: 130, landscape: 112 };

// Геометрия листа: рамка, белое поле и невидимая модульная сетка для разделов.
// Книжная: 6 колонок × 20 рядов, альбомная: 8 × 13; межмодульное расстояние 12 мм по обеим осям.
// Две колонки сетки = одна колонка текста.
export const GRID = { portrait: { cols: 6, rows: 20 }, landscape: { cols: 8, rows: 13 } };
export function frame(p) {
  const { w: W, h: H } = PAGE[p.orient];
  const F = 14, headerH = p.headerH || DEFAULT_HEADER[p.orient], footerH = p.footer && p.footer.trim() ? 24 : F;
  const panel = { x: F, y: headerH, w: W - 2 * F, h: H - headerH - footerH };
  const inset = 12, content = { x: panel.x + inset, y: panel.y + inset, w: panel.w - 2 * inset, h: panel.h - 2 * inset };
  const { cols, rows } = GRID[p.orient], gutter = 12;
  const colW = (content.w - gutter * (cols - 1)) / cols, rowH = (content.h - gutter * (rows - 1)) / rows;
  const colX = i => content.x + i * (colW + gutter), rowY = j => content.y + j * (rowH + gutter);
  const rect = (gc, gr, gw, gh) => ({ x: colX(gc), y: rowY(gr), w: gw * colW + (gw - 1) * gutter, h: gh * rowH + (gh - 1) * gutter });
  // ближайшая ячейка к точке/размеру в мм
  const toCol = x => Math.round((x - content.x) / (colW + gutter)), toRow = y => Math.round((y - content.y) / (rowH + gutter));
  const spanW = w => Math.max(1, Math.round((w + gutter) / (colW + gutter))), spanH = h => Math.max(1, Math.round((h + gutter) / (rowH + gutter)));
  return { W, H, F, headerH, footerH, panel, content, cols, rows, mainCols: cols / 2, gutter, colW, rowH, colX, rowY, rect, toCol, toRow, spanW, spanH };
}

// Блоки хранят позицию в ячейках сетки (gc, gr, gw, gh); мм пересчитываются из сетки
export function clampGrid(b, fr) {
  b.gw = Math.max(1, Math.min(fr.cols, Math.round(b.gw)));
  b.gh = Math.max(1, Math.min(fr.rows, Math.round(b.gh)));
  b.gc = Math.max(0, Math.min(fr.cols - b.gw, Math.round(b.gc)));
  b.gr = Math.max(0, Math.min(fr.rows - b.gh, Math.round(b.gr)));
}
export function applyGrid(p, fr = frame(p)) {
  for (const b of p.blocks) {
    if (b.gc === undefined || b.gr === undefined) { // старые проекты в мм → ячейки
      b.gc = fr.toCol(b.x ?? fr.content.x); b.gr = fr.toRow(b.y ?? fr.content.y); b.gw = fr.spanW(b.w ?? fr.colW * 2); b.gh = fr.spanH(b.h ?? fr.rowH * 4);
    }
    clampGrid(b, fr);
    Object.assign(b, fr.rect(b.gc, b.gr, b.gw, b.gh));
  }
  return fr;
}

const LABELS = { ru: { fig: 'Рис.', tab: 'Таблица' }, en: { fig: 'Fig.', tab: 'Table' } };

// Порядок чтения: по колонкам текста (две колонки сетки) сверху вниз
export const readingOrder = blocks => [...blocks].sort((a, b) => Math.floor(a.gc / 2) - Math.floor(b.gc / 2) || a.gr - b.gr || a.gc - b.gc);

// Нумерация в порядке чтения
export function numbering(p, fr) {
  const order = readingOrder(p.blocks);
  const sec = {}, fig = {}, tab = {}; let s = 0, f = 0, t = 0;
  for (const b of order) {
    if (b.type === 'text' && b.heading && b.heading.trim() && b.num !== false) sec[b.id] = ++s;
    if (((b.type === 'image' && b.asset) || b.type === 'chart') && b.captionOn !== false) fig[b.id] = ++f;
    if (b.type === 'table' && b.captionOn !== false) tab[b.id] = ++t;
  }
  return { sec, fig, tab };
}

// Текст как набор примитивов
function textItems(L, x, y, color, maxH) {
  const out = [];
  for (const ln of L.lines) {
    if (maxH !== undefined && ln.y > maxH + 0.01) break;
    for (const r of ln.runs) {
      if (r.math !== undefined) out.push({ t: 'math', tex: r.math, display: !!r.display, x: x + r.x, y: y + ln.y, size: r.size, color });
      else out.push({ t: 'text', x: x + r.x, y: y + ln.y + r.dy, str: r.text, fk: r.fk, size: r.size, color: r.color || color });
    }
  }
  return out;
}
const linesFit = (L, maxH) => L.lines.filter(l => l.y <= maxH + 0.01).length;
// Где на листе стоят формулы поля field — для двойного клика: формула откроется в редакторе
function addMathBoxes(info, field, L, x, y, maxH) {
  const out = info.mathBoxes || (info.mathBoxes = []);
  for (const ln of L.lines) {
    if (maxH !== undefined && ln.y > maxH + 0.01) break;
    for (const r of ln.runs) if (r.math !== undefined && r.idx !== undefined) out.push({ x: x + r.x, y: y + ln.y - (r.asc || 0), w: r.w || 0, h: (r.asc || 0) + (r.desc || 0), idx: r.idx, field });
  }
}

// ——— Шапка и рамка ———
function headerItems(p, fr) {
  const it = [], { W, headerH } = fr;
  it.push({ t: 'rect', x: 0, y: 0, w: W, h: fr.H, fill: 'frame', bleed: true });
  it.push({ t: 'rect', ...fr.panel, fill: 'white' });
  // текст шапки — от левого края белого поля, лого лицея — по правому краю белого поля
  const pad = fr.panel.x, right = fr.panel.x + fr.panel.w, top = fr.F, lh = p.orient === 'portrait' ? 26 : 24;
  it.push({ t: 'path', d: LYCEUM_D, x: right - lh, y: top, s: lh, fill: 'white', evenodd: true });
  const tw = right - pad - lh - 16;
  let y = top;
  if (p.label && p.label.trim()) {
    const size = 17, track = size * PT * 0.14, str = p.label.toUpperCase();
    let x = pad; const base = y + size * PT * 0.75;
    for (const ch of str) { it.push({ t: 'text', x, y: base, str: ch, fk: 'UB-R', size, color: 'cyan' }); x += textWidth(ch, 'UB-R', size) + track; }
    y += size * PT + 7;
  }
  const aL = p.authors && p.authors.trim() ? layoutText({ text: p.authors, width: tw, size: 28, family: 'UB', weight: 400, markup: true, lists: false }) : null;
  const fL = p.affil && p.affil.trim() ? layoutText({ text: p.affil, width: tw, size: 22, family: 'UM', markup: true, lists: false }) : null;
  const under = (aL ? aL.height + 8 : 0) + (fL ? fL.height + 4 : 0);
  const availT = headerH - y - under - fr.F;
  const tL = fitText({ text: p.title || '', width: tw, family: 'UB', weight: p.titleWeight || 500, markup: true, lists: false, lh: 1.08 }, p.orient === 'portrait' ? 96 : 88, 34, 3, Math.max(20, availT));
  const hinfo = {};
  it.push(...textItems(tL, pad, y, 'white')); addMathBoxes(hinfo, 'title', tL, pad, y);
  y += tL.height + 8;
  if (aL) { it.push(...textItems(aL, pad, y, 'white')); addMathBoxes(hinfo, 'authors', aL, pad, y); y += aL.height + 4; }
  if (fL) { it.push(...textItems(fL, pad, y, 'grey')); addMathBoxes(hinfo, 'affil', fL, pad, y); }
  const titleOverflow = tL.height > availT + 0.5 || tL.lines.length > 3;
  if (p.footer && p.footer.trim()) {
    const ftL = layoutText({ text: p.footer, width: right - pad, size: 18, family: 'UM', markup: true, lists: false });
    const line1 = { lines: ftL.lines.slice(0, 1) }; it.push(...textItems(line1, pad, fr.H - fr.footerH / 2 - 18 * PT * 0.55, 'grey'));
  }
  return { items: it, info: { mathBoxes: hinfo.mathBoxes || [], titleSize: tL.lines[0] && tL.lines[0].runs[0] ? tL.lines[0].runs[0].size : 0, titleOverflow, missing: tL.missing + (aL ? aL.missing : 0) + (fL ? fL.missing : 0), mathErrors: [...tL.errors, ...(aL ? aL.errors : []), ...(fL ? fL.errors : [])] } };
}

// ——— Блоки ———
function marker(shape, x, y, s, color) {
  if (shape === 'triangle') return { t: 'poly', pts: [[x, y + s], [x + s / 2, y], [x + s, y + s]], fill: color };
  if (shape === 'circle') return { t: 'circle', cx: x + s / 2, cy: y + s / 2, r: s / 2, fill: color };
  return { t: 'rect', x, y, w: s, h: s, fill: color };
}

function textBlock(b, p, num) {
  const it = [], info = {};
  const padIn = b.style === 'outline' || b.style === 'tint' ? 6 : 0;
  if (b.style === 'tint') it.push({ t: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, fill: 'tint' });
  if (b.style === 'outline') it.push({ t: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, stroke: 'black', lw: 0.5 });
  const x = b.x + padIn, w = b.w - 2 * padIn;
  let y = b.y + padIn;
  const hs = b.headSize || 32, size = b.size || p.bodySize || 24;
  if (b.heading && b.heading.trim()) {
    const ms = hs * PT * 0.6, accent = p.accent || 'blue';
    let hx = x;
    it.push(marker(MARKER[accent], hx, y + hs * PT * 0.8 - ms, ms, accent));
    hx += ms + 3.5;
    if (num) {
      const n = String(num).padStart(2, '0');
      it.push({ t: 'text', x: hx, y: y + hs * PT * 0.8, str: n, fk: 'UB-M', size: hs, color: 'black' });
      hx += textWidth(n, 'UB-M', hs) + 4;
    }
    const hL = layoutText({ text: b.heading, width: x + w - hx, size: hs, family: 'UB', weight: 500, upper: b.upper !== false, markup: true, lists: false, lh: 1.1 });
    it.push(...textItems(hL, hx, y, 'black')); addMathBoxes(info, 'heading', hL, hx, y);
    info.headH = hL.height; info.mathErrors = [...hL.errors];
    y += hL.height + 3;
    it.push({ t: 'line', pts: [[x, y], [x + w, y]], lw: 0.35, color: 'black' });
    y += 5;
    info.missing = hL.missing;
  }
  info.bodyTop = y - b.y;
  const maxH = b.y + b.h - padIn - y;
  const L = layoutText({ text: b.body || '', width: w, size, family: 'UM', align: b.align || 'left', lh: 1.3 });
  it.push(...textItems(L, x, y, 'black', maxH - size * PT * 0.25)); addMathBoxes(info, 'body', L, x, y, maxH - size * PT * 0.25);
  info.contentH = y - b.y + L.height + padIn;
  info.overflow = L.height > maxH + 0.5 ? L.lines.length - linesFit(L, maxH - size * PT * 0.25) : 0;
  info.missing = (info.missing || 0) + L.missing;
  info.mathErrors = [...(info.mathErrors || []), ...L.errors];
  info.bodyRect = { x, y, w, h: maxH };
  return { items: it, info };
}

function captionLayout(prefix, text, w, size) {
  const str = (prefix ? `**${prefix}** ` : '') + (text || '');
  return layoutText({ text: str, width: w, size, family: 'UM', lh: 1.25, lists: false });
}

// Пропорции источника картинки с учётом обрезки полей PDF
function imageGeom(b) {
  const src = b.asset ? assets.sourceSize(b.asset, b.page || 0) : null;
  if (!src) { if (b.asset) assets.preview(b.asset, b.page || 0); return null; } // файл ещё грузится из IndexedDB

  let crop = { x0: 0, y0: 0, x1: 1, y1: 1 };
  if (src.vector && b.trim !== false) { const pv = assets.preview(b.asset, b.page || 0); if (pv && pv.trim) crop = pv.trim; }
  return { src, crop, aspect: (src.w * (crop.x1 - crop.x0)) / (src.h * (crop.y1 - crop.y0)) };
}

function imageBlock(b, p, num, lang) {
  const it = [], info = {}, cs = b.capSize || 18;
  const cap = b.captionOn !== false && (b.caption || num) ? captionLayout(num ? `${LABELS[lang].fig} ${num}.` : '', b.caption, b.w, cs) : null;
  const capH = cap ? cap.height + 3 : 0;
  const area = { x: b.x, y: b.y, w: b.w, h: Math.max(5, b.h - capH) };
  info.area = area;
  const g = imageGeom(b);
  if (!g) { info.empty = true; info.placeholder = b.placeholder || 'Изображение'; }
  else {
    let dst, crop = { ...g.crop };
    if (b.fit === 'cover') {
      const ra = area.w / area.h;
      if (g.aspect > ra) { const f = ra / g.aspect, cw = (crop.x1 - crop.x0) * f, cx = (crop.x0 + crop.x1) / 2; crop.x0 = cx - cw / 2; crop.x1 = cx + cw / 2; }
      else { const f = g.aspect / ra, ch = (crop.y1 - crop.y0) * f, cy = (crop.y0 + crop.y1) / 2; crop.y0 = cy - ch / 2; crop.y1 = cy + ch / 2; }
      dst = { ...area };
    } else {
      const k = Math.min(area.w / g.aspect, area.h);
      const w = k * g.aspect, h = k;
      const ax = b.align === 'left' ? 0 : b.align === 'right' ? 1 : 0.5;
      dst = { x: area.x + (area.w - w) * ax, y: area.y + (area.h - h) / 2, w, h };
    }
    it.push({ t: 'image', asset: b.asset, page: b.page || 0, ...dst, crop, vector: !!g.src.vector });
    info.dst = dst;
    // эффективное разрешение на печати
    if (!g.src.vector) info.dpi = Math.round(g.src.w * (crop.x1 - crop.x0) / (dst.w / 25.4));
    if (cap) { const capY = Math.min(b.fit === 'cover' ? area.y + area.h + 3 : dst.y + dst.h + 3, b.y + b.h - cap.height); it.push(...textItems(cap, b.x, capY, 'black')); addMathBoxes(info, 'caption', cap, b.x, capY); }
  }
  return { items: it, info };
}

const isNum = s => /^\s*[−\-+]?\d[\d\s]*([.,]\d+)?\s*%?\s*$/.test(String(s));
export const toNum = s => parseFloat(String(s).replace(/\s/g, '').replace('−', '-').replace(',', '.'));

function tableBlock(b, p, num, lang) {
  const it = [], info = {}, size = b.size || 20, cs = b.capSize || 18;
  const data = (b.data && b.data.length ? b.data : [['']]).map(r => r.map(c => String(c ?? '')));
  const ncol = Math.max(...data.map(r => r.length));
  const rows = data.map(r => { const a = r.slice(); while (a.length < ncol) a.push(''); return a; });
  const cap = b.captionOn !== false ? captionLayout(num ? `${LABELS[lang].tab} ${num}.` : '', b.caption, b.w, cs) : null;
  let y = b.y;
  if (cap) { it.push(...textItems(cap, b.x, y, 'black')); addMathBoxes(info, 'caption', cap, b.x, y); y += cap.height + 3; }
  const padX = 2.2, padY = 1.6, header = b.header !== false;
  const numeric = [...Array(ncol).keys()].map(c => rows.slice(header ? 1 : 0).every(r => !r[c].trim() || isNum(r[c])) && rows.slice(header ? 1 : 0).some(r => r[c].trim()));
  const natural = [...Array(ncol).keys()].map(c => Math.max(8, ...rows.map((r, ri) => textWidth(r[c].replace(/\*\*/g, ''), ri === 0 && header ? 'UM-B' : 'UM-R', size))) + 2 * padX);
  const minW = [...Array(ncol).keys()].map(c => Math.max(8, ...rows.map(r => Math.max(0, ...r[c].split(/\s+/).map(wd => textWidth(wd, 'UM-B', size))))) + 2 * padX);
  const sum = natural.reduce((a, v) => a + v, 0);
  let widths;
  if (sum <= b.w) widths = natural.map(v => v * b.w / sum);
  else {
    const minSum = minW.reduce((a, v) => a + v, 0), extra = Math.max(0, b.w - minSum), flex = natural.map((v, i) => Math.max(0, v - minW[i])), fs = flex.reduce((a, v) => a + v, 0) || 1;
    widths = minW.map((v, i) => v + extra * flex[i] / fs);
    const tot = widths.reduce((a, v) => a + v, 0); widths = widths.map(v => v * b.w / tot);
  }
  const top = y, lwThick = 0.45, lwThin = 0.25;
  it.push({ t: 'line', pts: [[b.x, y], [b.x + b.w, y]], lw: lwThick, color: 'black' });
  y += lwThick / 2;
  const bottomLimit = b.y + b.h;
  let shown = 0;
  for (let ri = 0; ri < rows.length; ri++) {
    const isHead = header && ri === 0;
    const cells = rows[ri].map((c, ci) => layoutText({ text: isHead ? `**${c.replace(/\*\*/g, '')}**` : c, width: widths[ci] - 2 * padX, size, family: 'UM', align: numeric[ci] ? 'right' : (b.colAlign && b.colAlign[ci]) || 'left', lh: 1.2, lists: false }));
    const rh = Math.max(size * PT * 1.05, ...cells.map(L => L.height)) + 2 * padY;
    if (y + rh > bottomLimit + 0.5) { info.overflow = rows.length - ri; break; }
    let x = b.x;
    cells.forEach((L, ci) => { it.push(...textItems(L, x + padX, y + padY, 'black')); x += widths[ci]; });
    y += rh; shown++;
    if (isHead) it.push({ t: 'line', pts: [[b.x, y], [b.x + b.w, y]], lw: lwThin, color: 'black' });
    else if (b.grid && ri < rows.length - 1) it.push({ t: 'line', pts: [[b.x, y], [b.x + b.w, y]], lw: 0.15, color: 'light' });
  }
  it.push({ t: 'line', pts: [[b.x, y], [b.x + b.w, y]], lw: lwThick, color: 'black' });
  if (b.grid) { let x = b.x; widths.slice(0, -1).forEach(wd => { x += wd; it.push({ t: 'line', pts: [[x, top], [x, y]], lw: 0.15, color: 'light' }); }); }
  info.contentH = y - b.y + 1; info.rows = shown;
  return { items: it, info };
}

// ——— График ———
function niceTicks(min, max, n = 5) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => span / s <= n + 0.5) || 10 * mag;
  const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = []; for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks, step };
}
const fmt = (v, lang, step = 1) => { const d = Math.min(4, (String(+(+step).toPrecision(6)).split('.')[1] || '').length); const s = v.toFixed(d); return lang === 'ru' ? s.replace('.', ',').replace('-', '−') : s; };

function chartBlock(b, p, num, lang) {
  const it = [], info = {}, size = b.size || 18, cs = b.capSize || 18;
  const data = (b.data || []).map(r => r.map(c => String(c ?? '')));
  const cap = b.captionOn !== false && (b.caption || num) ? captionLayout(num ? `${LABELS[lang].fig} ${num}.` : '', b.caption, b.w, cs) : null;
  const capH = cap ? cap.height + 3 : 0;
  const area = { x: b.x, y: b.y, w: b.w, h: b.h - capH };
  if (cap) { it.push(...textItems(cap, b.x, area.y + area.h + 3, 'black')); addMathBoxes(info, 'caption', cap, b.x, area.y + area.h + 3); }
  const head = data[0] || [], body = data.slice(1).filter(r => r.some(c => c.trim()));
  const nser = Math.max(0, head.length - 1);
  const palette = SERIES[p.accent || 'blue'];
  if (!nser || !body.length) { info.empty = true; return { items: it, info }; }
  const lbl = (s, w = 200, sz = size, al = 'left') => layoutText({ text: s, width: w, size: sz, family: 'UM', align: al, lists: false });
  // легенда
  let top = area.y;
  if (b.legend !== false && nser > 1) {
    let lx = area.x + area.w;
    const parts = head.slice(1).map((name, i) => ({ L: lbl(name), i })).reverse();
    for (const { L, i } of parts) {
      const w = L.lines[0] ? L.lines[0].width : 0; lx -= w;
      it.push(...textItems(L, lx, top, 'black'));
      lx -= 6; it.push({ t: 'rect', x: lx, y: top + size * PT * 0.25, w: 4, h: 4, fill: palette[i % palette.length], stroke: palette[i % palette.length] === 'cyan' ? 'black' : undefined, lw: 0.15 });
      lx -= 8;
    }
    top += size * PT * 1.4;
  }
  const kind = b.kind || 'bar';
  const xs = body.map(r => r[0]);
  const numericX = kind === 'scatter' || (kind === 'line' && xs.every(isNum) && !xs.every(x => /^\s*\d+\s*$/.test(x)));
  const vals = body.map(r => head.slice(1).map((_, i) => toNum(r[i + 1])));
  const all = vals.flat().filter(v => isFinite(v));
  let ymin = Math.min(...all), ymax = Math.max(...all);
  if (kind === 'bar') { ymin = Math.min(0, ymin); ymax = Math.max(0, ymax); }
  const yT = niceTicks(ymin, ymax, Math.max(3, Math.round(area.h / 40)));
  const yLab = yT.ticks.map(v => fmt(v, lang, yT.step));
  const yLabW = Math.max(...yLab.map(s => textWidth(s, 'UM-R', size))) + 3;
  const yTitle = b.yLabel && b.yLabel.trim() ? lbl(b.yLabel, area.h) : null;
  const xTitle = b.xLabel && b.xLabel.trim() ? lbl(b.xLabel, area.w, size, 'center') : null;
  const plot = { x: area.x + yLabW + (yTitle ? size * PT * 1.5 : 0), y: top + 3, r: area.x + area.w - 2, b: area.y + area.h - size * PT * 1.6 - (xTitle ? size * PT * 1.4 : 0) };
  if (plot.r - plot.x < 20 || plot.b - plot.y < 20) { info.tooSmall = true; return { items: it, info }; }
  const Y = v => plot.b - (v - yT.lo) / (yT.hi - yT.lo) * (plot.b - plot.y);
  // сетка и ось Y
  yT.ticks.forEach((v, i) => {
    const yy = Y(v);
    it.push({ t: 'line', pts: [[plot.x, yy], [plot.r, yy]], lw: 0.15, color: 'light' });
    const s = yLab[i]; it.push({ t: 'text', x: plot.x - 2 - textWidth(s, 'UM-R', size), y: yy + size * PT * 0.3, str: s, fk: 'UM-R', size, color: 'black' });
  });
  if (yTitle) { const L = yTitle.lines[0]; if (L) { const w = L.width; L.runs.forEach(r => it.push(r.math !== undefined
    ? { t: 'math', tex: r.math, display: false, x: area.x + size * PT * 0.85, y: (plot.y + plot.b) / 2 + w / 2 - r.x, size: r.size, color: 'black', rot: -90 }
    : { t: 'text', x: area.x + size * PT * 0.85, y: (plot.y + plot.b) / 2 + w / 2 - r.x, str: r.text, fk: r.fk, size: r.size, color: r.color || 'black', rot: -90, dy: r.dy })); } }
  let X, xTicks = [];
  if (numericX) {
    const xv = xs.map(toNum), xT = niceTicks(Math.min(...xv), Math.max(...xv), Math.max(3, Math.round((plot.r - plot.x) / 45)));
    X = v => plot.x + (v - xT.lo) / (xT.hi - xT.lo) * (plot.r - plot.x);
    xTicks = xT.ticks.map(v => ({ x: X(v), s: fmt(v, lang, xT.step) }));
  } else {
    const band = (plot.r - plot.x) / xs.length;
    X = i => plot.x + band * (i + 0.5);
    xTicks = xs.map((s, i) => ({ x: X(i), s }));
  }
  for (const tk of xTicks) {
    const L = lbl(tk.s, 80, size, 'center'); if (!L.lines[0]) continue;
    it.push(...textItems({ lines: [L.lines[0]] }, tk.x - 40, plot.b + 1.5, 'black'));
    it.push({ t: 'line', pts: [[tk.x, plot.b], [tk.x, plot.b + 1.2]], lw: 0.25, color: 'black' });
  }
  if (xTitle) it.push(...textItems(xTitle, area.x, plot.b + size * PT * 1.6, 'black'));
  // данные
  const zeroY = Y(Math.max(yT.lo, Math.min(0, yT.hi)));
  if (kind === 'bar') {
    const band = (plot.r - plot.x) / xs.length, bw = band * 0.72 / nser;
    vals.forEach((row, i) => row.forEach((v, s) => {
      if (!isFinite(v)) return;
      const x = plot.x + band * i + band * 0.14 + bw * s, y1 = Y(v);
      const col = palette[s % palette.length];
      it.push({ t: 'rect', x, y: Math.min(y1, zeroY), w: bw * 0.92, h: Math.abs(zeroY - y1), fill: col, stroke: col === 'cyan' ? 'black' : undefined, lw: 0.15 });
    }));
  } else {
    for (let s = 0; s < nser; s++) {
      const col = palette[s % palette.length];
      const pts = vals.map((row, i) => [numericX ? X(toNum(xs[i])) : X(i), Y(row[s])]).filter(q => isFinite(q[1]) && isFinite(q[0]));
      if (kind === 'line' && pts.length > 1) it.push({ t: 'line', pts, lw: 0.6, color: col });
      for (const [px, py] of pts) it.push({ t: 'circle', cx: px, cy: py, r: kind === 'scatter' ? 1.5 : 1.2, fill: col, stroke: col === 'cyan' ? 'black' : undefined, lw: 0.15 });
      if (kind === 'scatter' && b.trend) {
        const xv = vals.map((_, i) => toNum(xs[i])), yv = vals.map(r => r[s]);
        const ok = xv.map((x, i) => [x, yv[i]]).filter(q => isFinite(q[0]) && isFinite(q[1]));
        if (ok.length > 1) {
          const n = ok.length, sx = ok.reduce((a, q) => a + q[0], 0), sy = ok.reduce((a, q) => a + q[1], 0), sxx = ok.reduce((a, q) => a + q[0] * q[0], 0), sxy = ok.reduce((a, q) => a + q[0] * q[1], 0);
          const a = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1), c = (sy - a * sx) / n;
          const x0 = Math.min(...ok.map(q => q[0])), x1 = Math.max(...ok.map(q => q[0]));
          it.push({ t: 'line', pts: [[X(x0), Y(a * x0 + c)], [X(x1), Y(a * x1 + c)]], lw: 0.35, color: col, dash: [2, 1.4] });
          const ss = ok.reduce((acc, q) => acc + (q[1] - (a * q[0] + c)) ** 2, 0), st = ok.reduce((acc, q) => acc + (q[1] - sy / n) ** 2, 0);
          const r2 = 1 - ss / (st || 1);
          const tx = v => v.replace(',', '{,}').replace('−', '-');
          const eq = `$y = ${tx(fmt(a, lang, 0.001))}x ${c < 0 ? '-' : '+'} ${tx(fmt(Math.abs(c), lang, 0.01))}$   $R^2 = ${tx(fmt(r2, lang, 0.001))}$`;
          it.push(...textItems(lbl(eq, plot.r - plot.x - 4), plot.x + 3, plot.y + 1 + s * size * PT * 1.3, col === 'cyan' ? 'black' : col));
        }
      }
    }
  }
  it.push({ t: 'line', pts: [[plot.x, plot.y], [plot.x, plot.b], [plot.r, plot.b]], lw: 0.3, color: 'black' });
  info.plot = plot;
  return { items: it, info };
}

// ——— QR ———
export function qrMatrix(text) {
  const Q = window.qrcode; if (!Q || !text) return null;
  try {
    if (Q.stringToBytesFuncs && Q.stringToBytesFuncs['UTF-8']) Q.stringToBytes = Q.stringToBytesFuncs['UTF-8'];
    const q = Q(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), m = [];
    for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); m.push(row); }
    return m;
  } catch { return null; }
}
function qrBlock(b) {
  const it = [], info = {}, size = b.size || 20;
  const side = b.w > b.h * 1.5;
  const L = b.label && (b.url || '').trim() ? layoutText({ text: b.label, width: side ? b.w - b.h - 5 : b.w, size, family: 'UM', align: side ? 'left' : 'center', lists: false }) : null;
  const q = side ? b.h : Math.max(10, Math.min(b.w, b.h - (L ? L.height + 3 : 0)));
  const qx = side ? b.x : b.x + (b.w - q) / 2, qy = b.y;
  const m = qrMatrix((b.url || '').trim());
  info.qr = { x: qx, y: qy, s: q };
  if (!m) info.empty = true;
  else {
    const n = m.length + 4, cell = q / n; // 2 модуля «тихой зоны» с каждой стороны
    for (let r = 0; r < m.length; r++) {
      let c = 0;
      while (c < m.length) {
        if (!m[r][c]) { c++; continue; }
        let e = c; while (e < m.length && m[r][e]) e++;
        it.push({ t: 'rect', x: qx + (c + 2) * cell, y: qy + (r + 2) * cell, w: (e - c) * cell + 0.02, h: cell + 0.02, fill: 'black' });
        c = e;
      }
    }
  }
  if (L) it.push(...textItems(L, side ? b.x + b.h + 5 : b.x, side ? b.y + (b.h - L.height) / 2 : qy + q + 3, 'black'));
  return { items: it, info };
}

// ——— Весь постер ———
export function layoutPoster(p) {
  const fr = applyGrid(p), lang = p.lang || 'ru';
  const nums = numbering(p, fr);
  const head = headerItems(p, fr);
  const items = [...head.items], info = { header: head.info, blocks: {} };
  for (const b of p.blocks) {
    let r;
    if (b.type === 'text') r = textBlock(b, p, nums.sec[b.id]);
    else if (b.type === 'image') r = imageBlock(b, p, nums.fig[b.id], lang);
    else if (b.type === 'table') r = tableBlock(b, p, nums.tab[b.id], lang);
    else if (b.type === 'chart') r = chartBlock(b, p, nums.fig[b.id], lang);
    else if (b.type === 'qr') r = qrBlock(b);
    else continue;
    items.push(...r.items); info.blocks[b.id] = r.info;
  }
  return { fr, items, info };
}

// ——— Холст ———
let lycPath = null;
// k — px на мм; ctx уже сдвинут к началу листа. preview(asset,page) → {canvas} | null
export function drawItems(ctx, items, k, { bleedPx = 0 } = {}) {
  const C = key => COLORS[key] ? COLORS[key].rgb : key;
  for (const it of items) {
    switch (it.t) {
      case 'rect':
        if (it.fill) { ctx.fillStyle = C(it.fill); it.bleed ? ctx.fillRect(-bleedPx, -bleedPx, it.w * k + 2 * bleedPx, it.h * k + 2 * bleedPx) : ctx.fillRect(it.x * k, it.y * k, it.w * k, it.h * k); }
        if (it.stroke) { ctx.strokeStyle = C(it.stroke); ctx.lineWidth = it.lw * k; ctx.setLineDash([]); ctx.strokeRect(it.x * k, it.y * k, it.w * k, it.h * k); }
        break;
      case 'line':
        ctx.strokeStyle = C(it.color); ctx.lineWidth = it.lw * k; ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
        ctx.setLineDash(it.dash ? it.dash.map(v => v * k) : []);
        ctx.beginPath(); it.pts.forEach(([x, y], i) => i ? ctx.lineTo(x * k, y * k) : ctx.moveTo(x * k, y * k)); ctx.stroke(); ctx.setLineDash([]);
        break;
      case 'poly':
        ctx.fillStyle = C(it.fill); ctx.beginPath(); it.pts.forEach(([x, y], i) => i ? ctx.lineTo(x * k, y * k) : ctx.moveTo(x * k, y * k)); ctx.closePath(); ctx.fill();
        break;
      case 'circle':
        ctx.beginPath(); ctx.arc(it.cx * k, it.cy * k, it.r * k, 0, Math.PI * 2);
        if (it.fill) { ctx.fillStyle = C(it.fill); ctx.fill(); }
        if (it.stroke) { ctx.strokeStyle = C(it.stroke); ctx.lineWidth = it.lw * k; ctx.stroke(); }
        break;
      case 'path':
        lycPath = lycPath || new Path2D(it.d);
        ctx.save(); ctx.translate(it.x * k, it.y * k); ctx.scale(it.s * k, it.s * k); ctx.fillStyle = C(it.fill); ctx.fill(lycPath, it.evenodd ? 'evenodd' : 'nonzero'); ctx.restore();
        break;
      case 'text':
        ctx.fillStyle = C(it.color); ctx.font = cssFontPx(it.fk, it.size * PT * k);
        if (it.rot) { ctx.save(); ctx.translate(it.x * k, it.y * k); ctx.rotate(it.rot * Math.PI / 180); ctx.fillText(it.str, 0, (it.dy || 0) * k); ctx.restore(); }
        else ctx.fillText(it.str, it.x * k, it.y * k);
        break;
      case 'math': {
        const e = getMath(it.tex, it.display);
        if (e) drawMathCanvas(ctx, e, it, k, C(it.color), (sh, px) => cssFontPx(sh.bold ? (sh.italic ? 'UM-BI' : 'UM-B') : sh.italic ? 'UM-I' : 'UM-R', px));
        break;
      }
      case 'image': {
        const pv = assets.preview(it.asset, it.page);
        if (pv && pv.canvas) {
          const c = pv.canvas, sx = it.crop.x0 * c.width, sy = it.crop.y0 * c.height, sw = (it.crop.x1 - it.crop.x0) * c.width, sh = (it.crop.y1 - it.crop.y0) * c.height;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(c, sx, sy, sw, sh, it.x * k, it.y * k, it.w * k, it.h * k);
        } else { ctx.fillStyle = '#EEE'; ctx.fillRect(it.x * k, it.y * k, it.w * k, it.h * k); }
        break;
      }
    }
  }
}
