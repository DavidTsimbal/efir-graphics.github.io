// Научный постер A1 (594 × 841 мм): чёрная рамка ЭФИРа, белое поле под контентом.
// Редактор: большая рабочая область с прокруткой и масштабом, блоки двигаются, тянутся за ручки,
// выравниваются и стоят строго в невидимой модульной сетке. Текст правится прямо на листе (двойной клик) или в панели.
// Формулы — LaTeX ($…$ и $$…$$), рендерятся MathJax в вектор; набираются в окне «как в MathType» (MathLive) или вручную.
import { el, section, slider, select, segmented, toggle, text, button, hint, row, toast, busy, syncAll } from './ui.js';
import { downloadBlob, pickFile, makeCanvas, debounce, raf } from './util.js';
import { TEMPLATES, placeTemplate, packGrid } from './poster-templates.js';
import { layoutPoster, frame, applyGrid, clampGrid, readingOrder, drawItems, ACCENTS, PAGE, DEFAULT_HEADER, COLORS } from './poster-render.js';
import { setOnMathReady, mathReady, hasPending } from './poster-math.js';
import { PT, cssFont, mathSpans } from './poster-text.js';
import { askFormula, preloadEditor, editorOpen } from './poster-formula.js';
import * as assets from './poster-assets.js';
import { buildPdf } from './poster-pdf.js';

const PX_MM = 96 / 25.4;           // 100 % = реальный размер на экране 96 dpi
const PAD = 60;                    // поле вокруг листа в рабочей области, px

export const state = {
  v: 1, orient: 'portrait', template: 'physics', accent: 'red', lang: 'ru', titleWeight: 500,
  label: '', title: '', authors: '', affil: '', footer: '',
  headerH: DEFAULT_HEADER.portrait, bodySize: 24,
  blocks: [], nextId: 1,
  cmykVectorPdf: false, bleed: true,
};

const TYPE_NAMES = { text: 'Текст', image: 'Изображение', table: 'Таблица', chart: 'График', qr: 'QR-код' };
const DEFAULTS = {
  text: () => ({ heading: 'Заголовок', body: 'Текст блока. Используйте короткие пункты:\n- первый\n- второй', size: state.bodySize, headSize: 32, align: 'left', style: 'plain', num: true }),
  image: () => ({ asset: null, page: 0, fit: 'contain', caption: '', captionOn: true, trim: true, placeholder: 'Изображение: PNG, JPEG или PDF' }),
  table: () => ({ data: [['Параметр', 'Значение'], ['', ''], ['', '']], header: true, grid: false, size: 20, caption: '', captionOn: true }),
  chart: () => ({ kind: 'bar', data: [['Категория', 'Серия 1'], ['A', '3'], ['B', '5'], ['C', '4']], xLabel: '', yLabel: '', legend: true, trend: false, size: 18, caption: '', captionOn: true }),
  qr: () => ({ url: '', label: 'Подробнее по ссылке', size: 20 }),
};

let app = null, ui = null, L = null;  // L — последняя вёрстка
let sel = [];                         // выделенные id; 'header' — шапка
let zoom = 0.6;                       // px на мм (CSS)
let showGrid = false;               // сетка невидима; показывается при перетаскивании или по кнопке
const blk = id => state.blocks.find(b => b.id === id);
const selBlocks = () => sel.map(blk).filter(Boolean);
const hashOf = v => { const s = JSON.stringify(v ?? null); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };

// ——— История (отмена/повтор) ———
const past = [], future = [];
let lastSnap = null;
function snap() { return JSON.stringify(state); }
function commit() {
  const s = snap();
  if (s === lastSnap) return;
  if (lastSnap !== null) { past.push(lastSnap); if (past.length > 120) past.shift(); }
  future.length = 0; lastSnap = s;
  app && app.save && app.save();
  refreshTools();
}
const commitSoon = debounce(commit, 450);
function restore(s) { Object.assign(state, JSON.parse(s)); lastSnap = s; sel = sel.filter(id => id === 'header' || blk(id)); refreshPanel(true); draw(); refreshTools(); app.save && app.save(); }
export function undo() { if (!past.length) return; future.push(snap()); restore(past.pop()); }
export function redo() { if (!future.length) return; past.push(snap()); restore(future.pop()); }

// ——— Шаблоны ———
export function applyTemplate(key = state.template, orient = state.orient) {
  const tpl = TEMPLATES[key] || TEMPLATES.physics;
  state.template = key; state.orient = orient; state.accent = tpl.accent;
  state.headerH = DEFAULT_HEADER[orient];
  Object.assign(state, tpl.header);
  const fr = frame(state);
  state.blocks = placeTemplate(tpl, fr).map(b => newBlock(b.type, b, true));
  sel = [];
  commit(); refreshPanel(true); fitWidth(); draw();
}
function newBlock(type, props = {}, fromTpl = false) {
  const b = { id: 'b' + (state.nextId++), type, ...DEFAULTS[type](), ...props };
  if (fromTpl && (type === 'text' || type === 'table' || type === 'chart')) b.tplHash = hashOf(type === 'text' ? b.body : b.data);
  return b;
}
// Смена ориентации: блоки перекладываются в колонки новой сетки в порядке чтения
export function setOrientation(o) {
  if (o === state.orient) return;
  applyGrid(state);
  const order = readingOrder(state.blocks);
  state.orient = o; state.headerH = DEFAULT_HEADER[o];
  state.blocks = packGrid(order.map(b => ({ ...b, _w: b.gh * (b.gw > 2 ? 1.3 : 1) })), frame(state));
  commit(); fitWidth(); draw();
}
export function autoLayout() {
  applyGrid(state);
  state.blocks = packGrid(readingOrder(state.blocks).map(b => ({ ...b, _w: b.gh })), frame(state));
  commit(); draw(); toast('Блоки разложены по колонкам в порядке чтения');
}

// ——— Рабочая область ———
function mount(stage) {
  if (!ui) buildStage();
  stage.append(ui.root);
  ui.root.hidden = false;
  requestAnimationFrame(() => { resize(); if (!ui.fitted) { fitWidth(); ui.fitted = true; } draw(); });
}
function unmount() { if (ui) { endEdit(); ui.root.remove(); } }

function buildStage() {
  const cv = el('canvas', { class: 'pst-cv' });
  const space = el('div', { class: 'pst-space' });
  const edit = el('textarea', { class: 'pst-edit', spellcheck: 'true', hidden: true });
  const scroll = el('div', { class: 'pst-scroll', tabindex: '0' }, cv, space, edit);
  const zoomLbl = el('span', { class: 'pst-zoom' }, '100%');
  const B = (label, title, fn, cls = '') => el('button', { type: 'button', class: 'pst-b ' + cls, title, onclick: fn }, label);
  const undoB = B('↶', 'Отменить (Ctrl+Z)', undo), redoB = B('↷', 'Повторить (Ctrl+Shift+Z)', redo);
  const bar = el('div', { class: 'pst-bar' },
    el('div', { class: 'pst-grp' }, B('−', 'Уменьшить', () => zoomBy(1 / 1.25)), zoomLbl, B('+', 'Увеличить', () => zoomBy(1.25)), B('По ширине', 'Вписать по ширине', () => { fitWidth(); draw(); }, 'txt'), B('Лист', 'Весь лист', () => { fitPage(); draw(); }, 'txt'), B('100%', 'Реальный размер', () => { setZoom(PX_MM); draw(); }, 'txt')),
    el('div', { class: 'pst-grp' }, undoB, redoB),
    el('div', { class: 'pst-grp' }, el('button', { type: 'button', class: 'pst-b txt fx', title: 'Вставить или изменить формулу (Alt+=). Курсор в формуле — откроется она', onmousedown: e => e.preventDefault(), onclick: () => formulaHere() }, 'ƒ Формула')),
    el('div', { class: 'pst-grp' },
      B('⇤', 'Выровнять по левому краю', () => align('left')), B('↔', 'По центру горизонтально', () => align('hcenter')), B('⇥', 'По правому краю', () => align('right')),
      B('⤒', 'По верху', () => align('top')), B('↕', 'По середине вертикально', () => align('vcenter')), B('⤓', 'По низу', () => align('bottom'))),
    el('div', { class: 'pst-grp' }, B('⧉', 'Дублировать (Ctrl+D)', duplicate), B('🗑', 'Удалить (Delete)', removeSelected)),
    el('div', { class: 'pst-grp' }, B('▦ Сетка', 'Показать модульную сетку (в PDF её нет)', () => { showGrid = !showGrid; draw(); }, 'txt')),
  );
  const root = el('div', { class: 'pst' }, bar, scroll);
  ui = { root, cv, space, scroll, edit, zoomLbl, undoB, redoB, fitted: false };
  scroll.addEventListener('scroll', () => draw());
  new ResizeObserver(() => { resize(); draw(); }).observe(scroll);
  bindInput();
}

function pageSize() { return PAGE[state.orient]; }
function offsets() {
  const { w, h } = pageSize(), vw = ui.scroll.clientWidth, vh = ui.scroll.clientHeight;
  return { ox: Math.max(PAD, (vw - w * zoom) / 2), oy: Math.max(PAD, (vh - h * zoom) / 2) };
}
function resize() {
  if (!ui) return;
  const { w, h } = pageSize(), { ox, oy } = offsets();
  const vw = ui.scroll.clientWidth, vh = ui.scroll.clientHeight;
  ui.space.style.width = Math.max(vw, w * zoom + ox * 2) + 'px';
  ui.space.style.height = Math.max(vh, h * zoom + oy * 2) + 'px';
  ui.space.style.marginTop = -vh + 'px';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  ui.cv.style.width = vw + 'px'; ui.cv.style.height = vh + 'px';
  if (ui.cv.width !== Math.round(vw * dpr) || ui.cv.height !== Math.round(vh * dpr)) { ui.cv.width = Math.round(vw * dpr); ui.cv.height = Math.round(vh * dpr); }
  ui.zoomLbl.textContent = Math.round(zoom / PX_MM * 100) + '%';
  positionEditor();
}
function setZoom(z, anchor) {
  z = Math.max(0.08, Math.min(10, z));
  const s = ui.scroll;
  let mm = null;
  if (anchor) { const o = offsets(); mm = { x: (s.scrollLeft + anchor.x - o.ox) / zoom, y: (s.scrollTop + anchor.y - o.oy) / zoom }; }
  zoom = z; resize();
  if (mm) { const o = offsets(); s.scrollLeft = mm.x * zoom + o.ox - anchor.x; s.scrollTop = mm.y * zoom + o.oy - anchor.y; }
}
function zoomBy(f) { setZoom(zoom * f, { x: ui.scroll.clientWidth / 2, y: ui.scroll.clientHeight / 2 }); draw(); }
function fitWidth() { if (!ui) return; const { w } = pageSize(); setZoom((ui.scroll.clientWidth - PAD * 2) / w); ui.scroll.scrollTop = 0; ui.scroll.scrollLeft = 0; }
function fitPage() { const { w, h } = pageSize(); setZoom(Math.min((ui.scroll.clientWidth - PAD * 2) / w, (ui.scroll.clientHeight - PAD * 2) / h)); }

// экран (clientX/Y) → мм листа
function toMM(e) {
  const r = ui.scroll.getBoundingClientRect(), o = offsets();
  return { x: (e.clientX - r.left + ui.scroll.scrollLeft - o.ox) / zoom, y: (e.clientY - r.top + ui.scroll.scrollTop - o.oy) / zoom };
}

// ——— Отрисовка ———
let queued = false;
function draw() {
  if (!ui || !ui.root.isConnected || queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; paint(); });
}
function paint() {
  const ctx = ui.cv.getContext('2d'), dpr = ui.cv.width / Math.max(1, ui.scroll.clientWidth);
  const { w, h } = pageSize(), o = offsets();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#1c1c1f'; ctx.fillRect(0, 0, ui.cv.width, ui.cv.height);
  L = layoutPoster(state);
  ctx.setTransform(dpr, 0, 0, dpr, (o.ox - ui.scroll.scrollLeft) * dpr, (o.oy - ui.scroll.scrollTop) * dpr);
  ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 30; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w * zoom, h * zoom); ctx.shadowBlur = 0;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w * zoom, h * zoom); ctx.clip();
  try { ctx.fontKerning = 'none'; } catch { /* */ }
  drawItems(ctx, L.items, zoom);
  ctx.restore();
  overlays(ctx);
}

function overlays(ctx) {
  const z = zoom, fr = L.fr;
  ctx.save();
  if (showGrid || (drag && (drag.mode === 'move' || drag.mode === 'resize'))) { // модульная сетка (только в редакторе)
    ctx.fillStyle = 'rgba(29,200,255,0.08)'; ctx.strokeStyle = 'rgba(0,150,200,0.28)'; ctx.lineWidth = 1;
    for (let i = 0; i < fr.cols; i++) for (let j = 0; j < fr.rows; j++) {
      const x = fr.colX(i) * z, y = fr.rowY(j) * z;
      ctx.fillRect(x, y, fr.colW * z, fr.rowH * z); ctx.strokeRect(x + 0.5, y + 0.5, fr.colW * z - 1, fr.rowH * z - 1);
    }
  }
  // пустые места, переполнение
  for (const b of state.blocks) {
    const inf = L.info.blocks[b.id] || {};
    if (b.type === 'image' && inf.empty) placeholderBox(ctx, inf.area, b.asset ? 'Загрузка…' : inf.placeholder, b.asset ? 'Если не появится — загрузите файл заново' : 'Двойной клик или перетащите файл');
    if (b.type === 'qr' && inf.empty) placeholderBox(ctx, { x: inf.qr.x, y: inf.qr.y, w: inf.qr.s, h: inf.qr.s }, 'QR-код', 'Вставьте ссылку в панели');
    if (b.type === 'chart' && (inf.empty || inf.tooSmall)) placeholderBox(ctx, b, 'График', inf.tooSmall ? 'Увеличьте блок' : 'Добавьте данные в панели');
    if (inf.overflow) {
      ctx.fillStyle = '#E0001B'; ctx.fillRect(b.x * z, (b.y + b.h) * z - 2, b.w * z, 3);
      const t = `+${inf.overflow} ${b.type === 'table' ? 'стр.' : 'строк'}`;
      ctx.font = '600 12px "Ubuntu Mono", monospace'; const tw = ctx.measureText(t).width + 10;
      ctx.fillRect((b.x + b.w) * z - tw, (b.y + b.h) * z + 2, tw, 18); ctx.fillStyle = '#fff'; ctx.fillText(t, (b.x + b.w) * z - tw + 5, (b.y + b.h) * z + 15);
    }
  }
  // выделение
  ctx.strokeStyle = '#3d7bff'; ctx.lineWidth = 1.5;
  if (sel.includes('header')) { ctx.setLineDash([6, 4]); ctx.strokeRect(fr.F * z, 6 * z, (fr.W - 2 * fr.F) * z, (fr.headerH - 10) * z); ctx.setLineDash([]); }
  const sb = selBlocks();
  for (const b of sb) ctx.strokeRect(b.x * z, b.y * z, b.w * z, b.h * z);
  if (sb.length === 1) for (const [, hx, hy] of handles(sb[0])) { ctx.fillStyle = '#fff'; ctx.fillRect(hx * z - 5, hy * z - 5, 10, 10); ctx.strokeRect(hx * z - 5, hy * z - 5, 10, 10); }
  if (sb.length > 1) { const u = union(sb); ctx.setLineDash([5, 4]); ctx.strokeRect(u.x * z - 4, u.y * z - 4, u.w * z + 8, u.h * z + 8); ctx.setLineDash([]); }
  if (hoverId && !sel.includes(hoverId)) { const b = blk(hoverId); if (b) { ctx.strokeStyle = 'rgba(61,123,255,.45)'; ctx.strokeRect(b.x * z, b.y * z, b.w * z, b.h * z); } }
  if (marquee) { ctx.fillStyle = 'rgba(61,123,255,.12)'; ctx.strokeStyle = '#3d7bff'; const m = normRect(marquee); ctx.fillRect(m.x * z, m.y * z, m.w * z, m.h * z); ctx.strokeRect(m.x * z, m.y * z, m.w * z, m.h * z); }
  ctx.restore();
}
function placeholderBox(ctx, r, title, sub) {
  const z = zoom;
  ctx.save();
  ctx.fillStyle = '#F4F6F8'; ctx.fillRect(r.x * z, r.y * z, r.w * z, r.h * z);
  ctx.strokeStyle = '#9AA3AD'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.2; ctx.strokeRect(r.x * z + 1, r.y * z + 1, r.w * z - 2, r.h * z - 2); ctx.setLineDash([]);
  const fs = Math.max(9, Math.min(22, r.w * z / 18));
  ctx.fillStyle = '#5B6570'; ctx.textAlign = 'center'; ctx.font = `500 ${fs}px "Ubuntu Mono", monospace`;
  ctx.fillText(title, (r.x + r.w / 2) * z, (r.y + r.h / 2) * z - fs * 0.3);
  ctx.font = `400 ${fs * 0.75}px "Ubuntu Mono", monospace`; ctx.fillText(sub, (r.x + r.w / 2) * z, (r.y + r.h / 2) * z + fs);
  ctx.restore();
}
const union = bs => { const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y)), x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h)); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; };
const normRect = m => ({ x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) });
function handles(b) {
  const xs = [b.x, b.x + b.w / 2, b.x + b.w], ys = [b.y, b.y + b.h / 2, b.y + b.h];
  return [['nw', xs[0], ys[0]], ['n', xs[1], ys[0]], ['ne', xs[2], ys[0]], ['e', xs[2], ys[1]], ['se', xs[2], ys[2]], ['s', xs[1], ys[2]], ['sw', xs[0], ys[2]], ['w', xs[0], ys[1]]];
}

// ——— Ввод ———
let drag = null, marquee = null, hoverId = null, spaceDown = false;
const pointers = new Map(); let pinch = null, lastTap = { t: 0, id: null }, dblHandled = 0;

function hitBlock(p) {
  for (let i = state.blocks.length - 1; i >= 0; i--) { const b = state.blocks[i]; if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b; }
  return null;
}
function hitHandle(p) {
  const sb = selBlocks(); if (sb.length !== 1) return null;
  const tol = 9 / zoom;
  for (const [k, hx, hy] of handles(sb[0])) if (Math.abs(p.x - hx) <= tol && Math.abs(p.y - hy) <= tol) return k;
  return null;
}

function bindInput() {
  const cv = ui.cv;
  cv.addEventListener('pointerdown', e => {
    if (ui.edit && !ui.edit.hidden) endEdit();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    if (pointers.size === 2) { // щипок — масштаб
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom }; drag = null; marquee = null; draw(); return;
    }
    const p = toMM(e);
    if (e.button === 1 || spaceDown) { drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, sl: ui.scroll.scrollLeft, st: ui.scroll.scrollTop }; e.preventDefault(); return; }
    const hk = hitHandle(p);
    if (hk) { const b = selBlocks()[0]; drag = { mode: 'resize', k: hk, p0: p, b0: { ...b }, moved: false }; e.preventDefault(); return; }
    const b = hitBlock(p);
    if (b) {
      // двойной тап на телефоне
      // двойное касание / двойной клик — свой детектор (надёжнее при тяжёлой перерисовке)
      const now = Date.now();
      if (lastTap.id === b.id && now - lastTap.t < (e.pointerType === 'touch' ? 350 : 450)) { lastTap = { t: 0, id: null }; dblHandled = now; dblAt(p); e.preventDefault(); return; }
      lastTap = { t: now, id: b.id };
      if (e.shiftKey || e.metaKey || e.ctrlKey) sel = sel.includes(b.id) ? sel.filter(i => i !== b.id) : [...sel.filter(i => i !== 'header'), b.id];
      else if (!sel.includes(b.id)) sel = [b.id];
      refreshPanel();
      drag = { mode: 'move', p0: p, starts: selBlocks().map(x => ({ id: x.id, gc: x.gc, gr: x.gr, gw: x.gw, gh: x.gh })), moved: false };
      e.preventDefault(); draw(); return;
    }
    if (p.y < state.headerH && p.y > 0 && p.x > 0 && p.x < pageSize().w) { sel = ['header']; refreshPanel(); draw(); drag = null; if (e.pointerType === 'touch') drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, sl: ui.scroll.scrollLeft, st: ui.scroll.scrollTop }; return; }
    if (e.pointerType === 'touch') { drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, sl: ui.scroll.scrollLeft, st: ui.scroll.scrollTop, clear: true }; return; }
    if (!e.shiftKey) sel = [];
    marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, add: e.shiftKey }; refreshPanel(); draw();
  });
  cv.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], r = ui.scroll.getBoundingClientRect();
      setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }); draw(); return;
    }
    const p = toMM(e);
    if (!drag && !marquee) {
      const h = hitHandle(p), b = h ? null : hitBlock(p);
      cv.style.cursor = h ? ({ n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' })[h] : spaceDown ? 'grab' : b ? 'move' : 'default';
      const hid = b ? b.id : null; if (hid !== hoverId) { hoverId = hid; draw(); }
      return;
    }
    if (marquee) { marquee.x1 = p.x; marquee.y1 = p.y; draw(); return; }
    if (drag.mode === 'pan') { ui.scroll.scrollLeft = drag.sl - (e.clientX - drag.sx); ui.scroll.scrollTop = drag.st - (e.clientY - drag.sy); if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) drag.clear = false; return; }
    if (drag.mode === 'move') { // перемещение строго по ячейкам сетки
      const dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      if (!drag.moved && Math.hypot(dx, dy) * zoom < 3) return;
      drag.moved = true;
      const fr = frame(state), dc = Math.round(dx / (fr.colW + fr.gutter)), dr = Math.round(dy / (fr.rowH + fr.gutter));
      // группа двигается целиком и не выходит за сетку
      const minC = Math.min(...drag.starts.map(s => s.gc)), maxC = Math.max(...drag.starts.map(s => s.gc + s.gw)), minR = Math.min(...drag.starts.map(s => s.gr)), maxR = Math.max(...drag.starts.map(s => s.gr + s.gh));
      const c = Math.max(-minC, Math.min(fr.cols - maxC, dc)), r = Math.max(-minR, Math.min(fr.rows - maxR, dr));
      for (const st of drag.starts) { const b = blk(st.id); b.gc = st.gc + c; b.gr = st.gr + r; }
      draw(); return;
    }
    if (drag.mode === 'resize') { // размер — целым числом модулей
      drag.moved = true;
      const fr = frame(state), b = blk(sel[0]), b0 = drag.b0, k = drag.k;
      let c0 = b0.gc, r0 = b0.gr, c1 = b0.gc + b0.gw, r1 = b0.gr + b0.gh; // границы в ячейках
      const edgeC = x => Math.max(0, Math.min(fr.cols, Math.round((x - fr.content.x + fr.gutter / 2) / (fr.colW + fr.gutter))));
      const edgeR = y => Math.max(0, Math.min(fr.rows, Math.round((y - fr.content.y + fr.gutter / 2) / (fr.rowH + fr.gutter))));
      if (k.includes('w')) c0 = Math.min(edgeC(p.x), c1 - 1); if (k.includes('e')) c1 = Math.max(edgeC(p.x), c0 + 1);
      if (k.includes('n')) r0 = Math.min(edgeR(p.y), r1 - 1); if (k.includes('s')) r1 = Math.max(edgeR(p.y), r0 + 1);
      Object.assign(b, { gc: c0, gr: r0, gw: c1 - c0, gh: r1 - r0 });
      draw();
    }
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (marquee) {
      const m = normRect(marquee);
      const inside = state.blocks.filter(b => b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y).map(b => b.id);
      sel = marquee.add ? [...new Set([...sel, ...inside])] : inside;
      marquee = null; refreshPanel(); draw(); return;
    }
    if (drag && drag.mode === 'pan' && drag.clear) { sel = []; refreshPanel(); draw(); }
    if (drag && drag.moved) { commit(); refreshPanel(); }
    drag = null; draw();
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => { if (hoverId) { hoverId = null; draw(); } });
  cv.addEventListener('dblclick', e => { if (Date.now() - dblHandled < 700) return; dblAt(toMM(e)); });
  ui.scroll.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); const r = ui.scroll.getBoundingClientRect(); setZoom(zoom * Math.exp(-e.deltaY * 0.0022), { x: e.clientX - r.left, y: e.clientY - r.top }); draw(); }
  }, { passive: false });
  // перетаскивание файлов
  ui.scroll.addEventListener('dragover', e => { e.preventDefault(); ui.scroll.classList.add('drop'); });
  ui.scroll.addEventListener('dragleave', () => ui.scroll.classList.remove('drop'));
  ui.scroll.addEventListener('drop', async e => {
    e.preventDefault(); ui.scroll.classList.remove('drop');
    const p = toMM(e), files = [...(e.dataTransfer.files || [])];
    for (const f of files) await addFileAt(f, p, hitBlock(p));
  });
  ui.edit.addEventListener('input', onEditInput);
  ui.edit.addEventListener('blur', () => { if (!editorOpen()) endEdit(); }); // окно формулы не закрывает правку на листе
  ui.edit.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); endEdit(); } e.stopPropagation(); });
}

// клавиатура, буфер обмена — только когда открыт постер и фокус не в поле ввода
const typing = e => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
function onKey(e) {
  if (!active()) return;
  if (e.code === 'Space' && !typing(e)) { spaceDown = e.type === 'keydown'; if (ui) ui.cv.style.cursor = spaceDown ? 'grab' : 'default'; if (spaceDown) e.preventDefault(); return; }
  if (e.type !== 'keydown' || typing(e)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
  if (mod && e.code === 'KeyD') { e.preventDefault(); duplicate(); return; }
  if (mod && e.code === 'KeyA') { e.preventDefault(); sel = state.blocks.map(b => b.id); refreshPanel(); draw(); return; }
  if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.25); return; }
  if (mod && e.key === '-') { e.preventDefault(); zoomBy(0.8); return; }
  if (mod && e.key === '0') { e.preventDefault(); fitWidth(); draw(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (selBlocks().length) { e.preventDefault(); removeSelected(); } return; }
  if (e.key === 'Escape') { sel = []; refreshPanel(); draw(); return; }
  if (e.key === 'Enter' && selBlocks().length === 1) { e.preventDefault(); const b = selBlocks()[0]; if (b.type === 'text') startEdit(b, 'body'); return; }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && selBlocks().length) {
    // стрелки — сдвиг на ячейку сетки, Shift + стрелки — размер на ячейку
    e.preventDefault(); const [dc, dr] = arrows[e.key], fr = frame(state);
    for (const b of selBlocks()) { if (e.shiftKey) { b.gw += dc; b.gh += dr; } else { b.gc += dc; b.gr += dr; } clampGrid(b, fr); }
    draw(); commitSoon();
  }
}
function onCopy(e) {
  if (!active() || typing(e) || !selBlocks().length) return;
  e.clipboardData.setData('text/plain', 'EFIR-BLOCKS:' + JSON.stringify(selBlocks()));
  e.preventDefault(); toast('Блоки скопированы');
}
async function onPaste(e) {
  if (!active() || typing(e)) return;
  const dt = e.clipboardData; if (!dt) return;
  const files = [...dt.files].filter(f => /^image\//.test(f.type) || f.type === 'application/pdf');
  const html = dt.getData('text/html'), txt = dt.getData('text/plain');
  e.preventDefault();
  if (txt && txt.startsWith('EFIR-BLOCKS:')) {
    try {
      const arr = JSON.parse(txt.slice(12)); sel = [];
      for (const b of arr) { const nb = { ...b, id: 'b' + (state.nextId++) }; Object.assign(nb, nb.gc !== undefined ? placeCopy(nb) : {}); delete nb.tplHash; state.blocks.push(nb); sel.push(nb.id); }
      commit(); refreshPanel(); draw();
    } catch { toast('Не удалось вставить блоки'); }
    return;
  }
  const one = selBlocks().length === 1 ? selBlocks()[0] : null;
  if (files.length) { await addFileAt(files[0], viewCenter(), one); return; }
  const table = html && /<table/i.test(html) ? parseHtmlTable(html) : txt && txt.includes('\t') ? parseTSV(txt) : null;
  if (table) {
    if (one && (one.type === 'table' || one.type === 'chart')) { one.data = table; commit(); refreshPanel(true); draw(); toast('Данные заменены'); }
    else addBlock('table', { data: table, caption: '' }, viewCenter());
    return;
  }
  if (txt && txt.trim()) {
    if (one && one.type === 'text') { one.body = (one.body ? one.body + '\n' : '') + txt.trim(); commit(); refreshPanel(true); draw(); }
    else addBlock('text', { heading: '', body: txt.trim() }, viewCenter());
  }
}
const active = () => app && app.current === 'poster' && ui && ui.root.isConnected;

export function parseTSV(txt) {
  const rows = txt.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map(r => r.split('\t').map(c => c.trim()));
  return trimTable(rows);
}
export function parseHtmlTable(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html'), t = doc.querySelector('table');
  if (!t) return null;
  const rows = [];
  for (const tr of t.querySelectorAll('tr')) {
    const r = [];
    for (const td of tr.querySelectorAll('td,th')) { r.push(td.textContent.replace(/\s+/g, ' ').trim()); const cs = +td.getAttribute('colspan') || 1; for (let i = 1; i < cs; i++) r.push(''); }
    rows.push(r);
  }
  return trimTable(rows);
}
function trimTable(rows) {
  rows = rows.filter(r => r.some(c => c !== ''));
  if (!rows.length) return null;
  const n = Math.max(...rows.map(r => r.length));
  let last = n - 1; while (last > 0 && rows.every(r => !r[last])) last--;
  return rows.slice(0, 60).map(r => { const a = r.slice(0, Math.min(last + 1, 16)); while (a.length < Math.min(last + 1, 16)) a.push(''); return a; });
}

function viewCenter() {
  const o = offsets(), s = ui.scroll;
  return { x: (s.scrollLeft + s.clientWidth / 2 - o.ox) / zoom, y: (s.scrollTop + s.clientHeight / 2 - o.oy) / zoom };
}

// ——— Операции (всё в ячейках сетки) ———
const DEFAULT_SPAN = { text: [2, 5], image: [2, 5], table: [2, 4], chart: [2, 6], qr: [2, 2] };
// props могут задавать ячейки (gc, gr, gw, gh) или мм (x, y, w, h) — мм переводятся в ближайшие ячейки
export function addBlock(type, props = {}, at = null) {
  const fr = frame(state);
  const p = { ...props };
  let gw = p.gw ?? (p.w !== undefined ? fr.spanW(p.w) : DEFAULT_SPAN[type][0]);
  let gh = p.gh ?? (p.h !== undefined ? fr.spanH(p.h) : DEFAULT_SPAN[type][1]);
  delete p.x; delete p.y; delete p.w; delete p.h;
  let pos = null;
  if (p.gc !== undefined && p.gr !== undefined) pos = { gc: p.gc, gr: p.gr };
  else if (props.x !== undefined && props.y !== undefined) pos = { gc: fr.toCol(props.x), gr: fr.toRow(props.y) };
  else if (at) pos = { gc: fr.toCol(at.x - (gw * (fr.colW + fr.gutter)) / 2 + fr.colW / 2), gr: fr.toRow(at.y - (gh * (fr.rowH + fr.gutter)) / 2 + fr.rowH / 2) };
  const free = pos ? null : freeSpot(gw, gh);
  if (!pos) { if (free) pos = free; else { const c = viewCenter(); pos = { gc: fr.toCol(c.x) - 1, gr: fr.toRow(c.y) - 2 }; } }
  const b = newBlock(type, { ...p, gc: pos.gc, gr: pos.gr, gw, gh });
  clampGrid(b, fr);
  state.blocks.push(b); sel = [b.id];
  applyGrid(state, fr);
  commit(); refreshPanel(true); draw();
  if (ui && free) scrollTo(b);
  return b;
}
// Свободные ячейки gw × gh: по колонкам текста сверху вниз
function freeSpot(gw, gh) {
  const fr = frame(state), busy = new Set();
  applyGrid(state, fr);
  for (const b of state.blocks) for (let c = b.gc; c < b.gc + b.gw; c++) for (let r = b.gr; r < b.gr + b.gh; r++) busy.add(c + ':' + r);
  for (let c = 0; c + gw <= fr.cols; c += 2) for (let r = 0; r + gh <= fr.rows; r++) {
    let ok = true;
    for (let i = c; i < c + gw && ok; i++) for (let j = r; j < r + gh; j++) if (busy.has(i + ':' + j)) { ok = false; break; }
    if (ok) return { gc: c, gr: r };
  }
  return null;
}
function placeCopy(b) {
  const fr = frame(state), spot = freeSpot(b.gw, b.gh);
  return spot || { gc: Math.min(fr.cols - b.gw, b.gc + 1), gr: Math.min(fr.rows - b.gh, b.gr + 1) };
}
function duplicate() {
  const sb = selBlocks(); if (!sb.length) return;
  sel = [];
  for (const b of sb) { const nb = { ...JSON.parse(JSON.stringify(b)), id: 'b' + (state.nextId++), ...placeCopy(b) }; delete nb.tplHash; state.blocks.push(nb); sel.push(nb.id); }
  commit(); refreshPanel(true); draw();
}
function removeSelected() {
  const ids = new Set(selBlocks().map(b => b.id)); if (!ids.size) return;
  state.blocks = state.blocks.filter(b => !ids.has(b.id)); sel = [];
  commit(); refreshPanel(true); draw();
}
// Выравнивание: один блок — по сетке поля, несколько — друг по другу
function align(mode) {
  const sb = selBlocks(); if (!sb.length) return toast('Выделите блоки');
  const fr = frame(state);
  const ref = sb.length === 1 ? { c0: 0, c1: fr.cols, r0: 0, r1: fr.rows } : { c0: Math.min(...sb.map(b => b.gc)), c1: Math.max(...sb.map(b => b.gc + b.gw)), r0: Math.min(...sb.map(b => b.gr)), r1: Math.max(...sb.map(b => b.gr + b.gh)) };
  for (const b of sb) {
    if (mode === 'left') b.gc = ref.c0; if (mode === 'right') b.gc = ref.c1 - b.gw; if (mode === 'hcenter') b.gc = Math.round((ref.c0 + ref.c1 - b.gw) / 2);
    if (mode === 'top') b.gr = ref.r0; if (mode === 'bottom') b.gr = ref.r1 - b.gh; if (mode === 'vcenter') b.gr = Math.round((ref.r0 + ref.r1 - b.gh) / 2);
    clampGrid(b, fr);
  }
  commit(); draw();
}
function matchSize(dim) {
  const sb = selBlocks(); if (sb.length < 2) return toast('Выделите 2 блока или больше');
  const fr = frame(state), key = dim === 'w' ? 'gw' : 'gh';
  for (const b of sb.slice(1)) { b[key] = sb[0][key]; clampGrid(b, fr); }
  commit(); draw();
}
// Высота по содержимому — округляется вверх до целого числа рядов
function fitHeight() {
  const fr = frame(state);
  for (const b of selBlocks()) {
    const inf = L && L.info.blocks[b.id]; if (!inf) continue;
    let need = null;
    if ((b.type === 'text' || b.type === 'table') && inf.contentH) need = inf.contentH + 1;
    if (b.type === 'image' && inf.dst && b.fit !== 'cover') need = inf.dst.h * b.w / inf.dst.w + (b.h - inf.area.h);
    if (need) { b.gh = Math.max(1, Math.ceil((need + fr.gutter) / (fr.rowH + fr.gutter) - 0.02)); clampGrid(b, fr); }
  }
  commit(); draw();
}
function zOrder(front) {
  const ids = new Set(sel);
  const a = state.blocks.filter(b => !ids.has(b.id)), s = state.blocks.filter(b => ids.has(b.id));
  state.blocks = front ? [...a, ...s] : [...s, ...a];
  commit(); draw();
}

// ——— Файлы ———
async function addFileAt(f, p, target, forcePage = null) {
  const name = f.name || 'file';
  if (/\.(xlsx|xls|csv|ods)$/i.test(name)) return importSheet(f, target);
  if (/\.(raf|cr2|cr3|nef|arw|dng|orf|rw2)$/i.test(name)) return toast('RAW браузер не открывает — экспортируйте JPG или PNG', 5000);
  busy(true, 'Загружаю файл…');
  try {
    const rec = await assets.addFile(f, name);
    let pageIdx = 0;
    if (rec.kind === 'pdf' && rec.pageCount > 1) pageIdx = forcePage !== null ? Math.min(forcePage, rec.pageCount - 1) : await choosePage(rec);
    if (target && target.type === 'image') { target.asset = rec.id; target.page = pageIdx; sel = [target.id]; commit(); refreshPanel(true); }
    else {
      const fr = frame(state), size = assets.sourceSize(rec.id, pageIdx) || { w: 4, h: 3 };
      const w = fr.colW * 2 + fr.gutter, gh = Math.min(fr.rows, fr.spanH(w * size.h / size.w + 14));
      addBlock('image', { asset: rec.id, page: pageIdx, gw: 2, gh, caption: '' }, p);
    }
    await assets.previewReady(rec.id, pageIdx);
    draw();
  } catch (e) { console.error(e); toast('Не удалось открыть файл: ' + e.message, 5000); } finally { busy(false); }
}
async function choosePage(rec) {
  return new Promise(res => {
    const sel0 = { p: '0' };
    const opts = Object.fromEntries([...Array(Math.min(rec.pageCount, 60)).keys()].map(i => [String(i), `Страница ${i + 1}`]));
    const close = v => { m.remove(); res(v); };
    const m = el('div', { class: 'modal' }, el('div', { class: 'modal-box narrow' },
      el('div', { class: 'modal-head' }, el('b', {}, `PDF: ${rec.pageCount} стр. — какую вставить?`)),
      el('div', { class: 'modal-pad' }, select('Страница', sel0, 'p', opts)),
      el('div', { class: 'modal-foot' }, button('Вставить', () => close(+sel0.p), 'primary'))));
    document.body.append(m);
  });
}
async function loadXLSX() {
  if (window.XLSX) return window.XLSX;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = './lib/xlsx.mini.min.js'; s.onload = res; s.onerror = () => rej(new Error('Не загрузилась библиотека Excel')); document.head.append(s); });
  return window.XLSX;
}
async function importSheet(f, target) {
  busy(true, 'Читаю таблицу…');
  try {
    const X = await loadXLSX();
    const wb = X.read(new Uint8Array(await f.arrayBuffer()), { type: 'array' });
    let name = wb.SheetNames[0];
    busy(false);
    if (wb.SheetNames.length > 1) name = await new Promise(res => {
      const s0 = { s: name }, close = () => { m.remove(); res(s0.s); };
      const m = el('div', { class: 'modal' }, el('div', { class: 'modal-box narrow' },
        el('div', { class: 'modal-head' }, el('b', {}, 'Какой лист вставить?')),
        el('div', { class: 'modal-pad' }, select('Лист', s0, 's', Object.fromEntries(wb.SheetNames.map(n => [n, n])))),
        el('div', { class: 'modal-foot' }, button('Вставить', close, 'primary'))));
      document.body.append(m);
    });
    const rows = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, blankrows: false, defval: '' }).map(r => r.map(c => String(c).trim()));
    const data = trimTable(rows);
    if (!data) return toast('Лист пустой');
    if (data.length >= 60) toast('Вставлены первые 60 строк', 4000);
    if (target && (target.type === 'table' || target.type === 'chart')) { target.data = data; commit(); refreshPanel(true); draw(); }
    else addBlock('table', { data, caption: f.name.replace(/\.[^.]+$/, '') });
  } catch (e) { console.error(e); toast('Не удалось прочитать файл: ' + e.message, 5000); } finally { busy(false); }
}

// ——— Правка текста прямо на листе ———
let editing = null;
function dblAt(p) {
  const b = hitBlock(p);
  const mb = mathAt(p, b);
  if (mb) { // двойной клик по формуле — сразу в редактор формул
    if (b) { sel = [b.id]; refreshPanel(true); } else { sel = ['header']; refreshPanel(true); }
    draw(); openFormula(modelTarget(b ? b.id : null, mb.field), mb.idx); return;
  }
  if (b) {
    sel = [b.id]; refreshPanel(true);
    if (b.type === 'text') { const inf = L.info.blocks[b.id]; startEdit(b, b.heading && inf && p.y < b.y + inf.bodyTop ? 'heading' : 'body'); }
    else if (b.type === 'image') pickInto(b);
    else focusPanel();
    draw(); return;
  }
  if (p.y < state.headerH) { sel = ['header']; refreshPanel(true); startEdit(null, 'title'); }
}
async function pickInto(b) { const f = await pickFile('image/png,image/jpeg,image/webp,image/heic,application/pdf,.pdf'); if (f) addFileAt(f, null, b); }
function focusPanel() { const t = document.querySelector('.pst-props textarea, .pst-props input'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } }
function startEdit(b, field) {
  if (!ui) return;
  const inf = b ? L.info.blocks[b.id] : null;
  editing = { id: b ? b.id : null, field };
  const e = ui.edit;
  e.value = field === 'title' ? state.title : b[field] || '';
  e.dataset.kind = field;
  e.hidden = false; positionEditor(inf); e.focus();
  if (field === 'body') e.setSelectionRange(e.value.length, e.value.length);
}
function positionEditor(inf0) {
  if (!ui || !editing || ui.edit.hidden) return;
  const e = ui.edit, o = offsets(), b = editing.id ? blk(editing.id) : null;
  if (editing.id && !b) return endEdit();
  const inf = inf0 || (b && L ? L.info.blocks[b.id] : null);
  let r, fk, size, color = '#000', bg = '#fff', lh = 1.3;
  if (editing.field === 'title') {
    const fr = frame(state); r = { x: fr.panel.x, y: fr.F, w: fr.panel.w - 50, h: state.headerH - 2 * fr.F }; fk = state.titleWeight >= 900 ? 'UB-K' : 'UB-M'; size = (L && L.info.header.titleSize) || 60; color = '#fff'; bg = '#000'; lh = 1.08;
  } else if (editing.field === 'heading') {
    r = { x: b.x, y: b.y, w: b.w, h: Math.max(16, (inf && inf.headH) || 14) }; fk = 'UB-M'; size = b.headSize || 32; lh = 1.1;
  } else {
    const br = inf && inf.bodyRect ? inf.bodyRect : { x: b.x, y: b.y, w: b.w, h: b.h };
    r = br; fk = 'UM-R'; size = b.size || state.bodySize;
  }
  Object.assign(e.style, {
    left: (o.ox + r.x * zoom) + 'px', top: (o.oy + r.y * zoom) + 'px', width: (r.w * zoom) + 'px', minHeight: (r.h * zoom) + 'px',
    font: cssFont(fk, size * PT * zoom), lineHeight: String(lh), color, background: bg,
  });
  e.style.height = 'auto'; e.style.height = Math.max(r.h * zoom, e.scrollHeight) + 'px';
}
function onEditInput() {
  if (!editing) return;
  const v = ui.edit.value;
  if (editing.field === 'title') state.title = v;
  else { const b = blk(editing.id); if (b) b[editing.field] = v; }
  draw(); positionEditor(); syncPanelFields();
}
function endEdit() {
  if (!editing || !ui) return;
  ui.edit.hidden = true; editing = null; commit(); draw();
}

// ——— Формулы: окно набора «как в MathType» ———
// Цель — поле, куда вставляем: textarea/input панели, правка на листе или поле блока (по двойному клику)
let lastField = null;
const isField = t => t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && (t.type === 'text' || !t.type)));
const posterField = t => isField(t) && ((ui && t === ui.edit) || (P && P.root.contains(t)));
const MULTILINE = new Set(['body']); // выключные формулы $$…$$ — только в тексте блока
function elTarget(t) {
  const field = t === ui?.edit && editing ? editing.field : t.dataset.field || '';
  return {
    get: () => t.value, sel: [t.selectionStart ?? t.value.length, t.selectionEnd ?? t.value.length],
    multiline: t.tagName === 'TEXTAREA' && MULTILINE.has(field),
    set(v, caret) { t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); this.focus(caret); },
    focus(caret) { if (!t.isConnected) return; t.focus(); if (caret != null) t.setSelectionRange(caret, caret); },
  };
}
function modelTarget(id, field, sel) {
  const get = () => id ? String(blk(id)?.[field] ?? '') : String(state[field] ?? '');
  const v = get();
  return {
    get, sel: sel || [v.length, v.length], multiline: MULTILINE.has(field),
    set(nv) { if (id) { const b = blk(id); if (!b) return; b[field] = nv; } else state[field] = nv; commit(); refreshPanel(true); draw(); },
    focus() {},
  };
}
function mathAt(p, b) {
  const boxes = b ? (L && L.info.blocks[b.id] || {}).mathBoxes : p.y < state.headerH ? L && L.info.header.mathBoxes : null;
  return (boxes || []).find(m => p.x >= m.x - 1 && p.x <= m.x + m.w + 1 && p.y >= m.y - 1 && p.y <= m.y + m.h + 1) || null;
}
// Кнопка «Формула»: поле с курсором → иначе текст выделенного блока
function formulaHere() {
  const a = document.activeElement;
  if (posterField(a)) return openFormula(elTarget(a));
  if (lastField && lastField.isConnected && posterField(lastField)) return openFormula(elTarget(lastField));
  const b = selBlocks().length === 1 ? selBlocks()[0] : null;
  if (b && b.type === 'text') return openFormula(modelTarget(b.id, 'body'));
  if (b && b.type !== 'qr') return toast('Поставьте курсор в подпись или ячейку таблицы в панели справа и нажмите «Формула»', 4500);
  toast('Выделите текстовый блок или поставьте курсор в поле с текстом', 4000);
}
async function openFormula(target, idx = null) {
  const v = target.get(), [a, b] = target.sel, spans = mathSpans(v);
  // курсор внутри формулы (или она выделена целиком) — правим её
  const span = idx != null ? spans[idx] : spans.find(s => (a > s.start && b < s.end) || (a <= s.start && b >= s.end && b > a && spans.filter(t => t.start >= a && t.end <= b).length === 1));
  const selTxt = !span && b > a ? v.slice(a, b).replace(/^\$+|\$+$/g, '').trim() : '';
  const r = await askFormula(span ? span.tex : selTxt, { display: span ? span.display : false, allowDisplay: target.multiline, edit: !!span, title: span ? 'Изменить формулу' : 'Новая формула' });
  if (!r) { target.focus(span ? span.end : b); return; }
  let s0 = span ? span.start : a, s1 = span ? span.end : b, ins = '';
  if (r.latex) {
    if (r.display && target.multiline) {
      const before = s0 > 0 && v[s0 - 1] !== '\n' ? '\n' : '', after = s1 < v.length && v[s1] !== '\n' ? '\n' : '';
      ins = before + '$$' + r.latex + '$$' + after;
    } else ins = '$' + r.latex + '$';
  } else if (span) { // удалили формулу — убираем и лишний пробел
    if (v[s0 - 1] === ' ' && (s1 >= v.length || /[\s.,;:!?)]/.test(v[s1]))) s0--;
  }
  target.set(v.slice(0, s0) + ins + v.slice(s1), s0 + ins.length);
}
function bindFormulaKeys() {
  document.addEventListener('focusin', e => { if (posterField(e.target)) { lastField = e.target; preloadEditor(); } });
  // Alt+= — как вставка формулы в Word; работает и в русской раскладке
  document.addEventListener('keydown', e => {
    if (!(e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'Equal') || editorOpen() || !posterField(e.target)) return;
    e.preventDefault(); e.stopPropagation(); openFormula(elTarget(e.target));
  }, true);
}

// ——— Проверка перед печатью ———
export function preflight() {
  const out = [];
  const lay = layoutPoster(state), fr = lay.fr;
  const add = (level, text, id) => out.push({ level, text, id });
  if (!state.title.trim()) add('err', 'Нет названия работы');
  if (!state.authors.trim()) add('warn', 'Не указаны авторы');
  if (lay.info.header.titleOverflow) add('warn', 'Название не помещается в шапку — сократите или увеличьте высоту шапки');
  if (lay.info.header.missing) add('warn', 'В шапке есть символы, которых нет в шрифтах (заменены на «?»)');
  if (lay.info.header.mathErrors && lay.info.header.mathErrors.length) add('err', 'Ошибка в формуле в шапке: ' + lay.info.header.mathErrors[0]);
  for (const b of state.blocks) {
    const inf = lay.info.blocks[b.id] || {}, nm = `«${(b.heading || b.caption || TYPE_NAMES[b.type]).slice(0, 30)}»`;
    if (inf.overflow) add('err', `${nm}: текст не помещается (${inf.overflow} ${b.type === 'table' ? 'стр.' : 'строк'} обрезано)`, b.id);
    if (inf.missing) add('warn', `${nm}: символы, которых нет в шрифте, заменены на «?»`, b.id);
    if (inf.mathErrors && inf.mathErrors.length) add('err', `${nm}: ошибка в формуле LaTeX — ${inf.mathErrors[0]}`, b.id);
    if (b.type === 'image' && inf.empty) add('warn', `${nm}: нет изображения — блок не попадёт в PDF`, b.id);
    if (b.type === 'image' && inf.dpi && inf.dpi < 100) add('err', `${nm}: низкое разрешение ${inf.dpi} dpi — на печати будет мыльно`, b.id);
    else if (b.type === 'image' && inf.dpi && inf.dpi < 150) add('warn', `${nm}: разрешение ${inf.dpi} dpi (лучше от 150)`, b.id);
    if (b.type === 'qr' && inf.empty) add('warn', 'QR-код без ссылки — не попадёт в PDF', b.id);
    if (b.type === 'chart' && inf.empty) add('warn', `${nm}: нет данных для графика`, b.id);
    if (b.type === 'text' && (b.size || 24) < 18) add('warn', `${nm}: шрифт ${b.size} pt мелковат для чтения с 1,5 м`, b.id);
    if (b.tplHash !== undefined && (b.type === 'text' || b.type === 'table' || b.type === 'chart') && b.tplHash === hashOf(b.type === 'text' ? b.body : b.data)) add('warn', `${nm}: остался ${b.type === 'text' ? 'текст' : 'пример данных'} шаблона`, b.id);
    const P = fr.panel;
    if (b.x < P.x - 0.5 || b.y < P.y - 0.5 || b.x + b.w > P.x + P.w + 0.5 || b.y + b.h > P.y + P.h + 0.5) add('warn', `${nm}: выходит за белое поле`, b.id);
  }
  const holes = state.blocks.find(b => /\\placeholder/.test(JSON.stringify(b)));
  if (holes || /\\placeholder/.test(state.title + state.authors + state.affil)) add('err', 'В формуле осталась пустая клетка ▢ — дважды кликните по формуле и заполните', holes && holes.id);
  for (let i = 0; i < state.blocks.length; i++) for (let j = i + 1; j < state.blocks.length; j++) {
    const a = state.blocks[i], c = state.blocks[j];
    const ox = Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x), oy = Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y);
    if (ox > 2 && oy > 2) add('warn', `Блоки перекрываются: «${(a.heading || TYPE_NAMES[a.type]).slice(0, 18)}» и «${(c.heading || TYPE_NAMES[c.type]).slice(0, 18)}»`, c.id);
  }
  if (!out.length) add('ok', 'Всё в порядке — можно выводить');
  return out;
}

// ——— Экспорт ———
// Перед экспортом: все картинки и формулы должны быть готовы
async function ensurePreviews() {
  await Promise.all(state.blocks.filter(b => b.type === 'image' && b.asset).map(b => assets.previewReady(b.asset, b.page || 0)));
  layoutPoster(state);           // запросит недостающие формулы
  if (hasPending()) { await mathReady(); layoutPoster(state); await mathReady(); }
}
const slug = () => (state.title || 'poster').replace(/[*_^{}]/g, '').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '_').slice(0, 40).replace(/^_|_$/g, '');
export async function exportPdf(mode, { skipCheck = false } = {}) {
  endEdit();
  if (!skipCheck) {
    const issues = preflight().filter(i => i.level !== 'ok');
    if (issues.length && !(await confirmIssues(issues))) return null;
  }
  busy(true, 'Готовлю PDF…'); await raf();
  try {
    await ensurePreviews();
    const lay = layoutPoster(state);
    const bytes = await buildPdf(state, lay, mode, { bleed: state.bleed ? 3 : 0, vectorPdfInCmyk: state.cmykVectorPdf, onProgress: m => busy(true, m) });
    const blob = new Blob([bytes], { type: 'application/pdf' });
    downloadBlob(blob, `${slug()}_A1_${mode === 'cmyk' ? 'CMYK_print' : 'RGB_screen'}.pdf`);
    toast(mode === 'cmyk' ? 'PDF для печати готов: CMYK, FOGRA39, вылеты 3 мм' : 'PDF для экрана готов');
    return blob;
  } catch (e) { console.error(e); toast('Ошибка PDF: ' + e.message, 6000); return null; } finally { busy(false); }
}
function confirmIssues(issues) {
  return new Promise(res => {
    const close = v => { m.remove(); res(v); };
    const m = el('div', { class: 'modal' }, el('div', { class: 'modal-box narrow' },
      el('div', { class: 'modal-head' }, el('b', {}, `Проверка: ${issues.length} ${issues.length === 1 ? 'замечание' : 'замечаний'}`)),
      el('div', { class: 'modal-pad' }, el('ul', { class: 'pf-list' }, ...issues.slice(0, 12).map(i => el('li', { class: i.level }, i.text)))),
      el('div', { class: 'modal-foot' }, button('Исправить', () => close(false), 'ghost'), button('Всё равно сохранить', () => close(true), 'primary'))));
    document.body.append(m);
  });
}
async function renderPng(dpi) {
  await ensurePreviews();
  const lay = layoutPoster(state), { W, H } = lay.fr, k = dpi / 25.4;
  const c = makeCanvas(W * k, H * k), ctx = c.getContext('2d');
  try { ctx.fontKerning = 'none'; } catch { /* */ }
  drawItems(ctx, lay.items, k);
  return c;
}
async function exportPng(dpi) {
  busy(true, 'Рисую PNG…'); await raf();
  try { const c = await renderPng(dpi); downloadBlob(await new Promise(r => c.toBlob(r, 'image/png')), `${slug()}_A1_${dpi}dpi.png`); }
  catch (e) { toast('Ошибка PNG: ' + e.message); } finally { busy(false); }
}
async function savePosterFile() {
  busy(true, 'Собираю файл постера…');
  try {
    const ids = [...new Set(state.blocks.filter(b => b.asset).map(b => b.asset))];
    const data = { app: 'efir-poster', v: 1, poster: JSON.parse(snap()), assets: await assets.exportAssets(ids) };
    downloadBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${slug()}.efir-poster.json`);
  } finally { busy(false); }
}
async function openPosterFile() {
  const f = await pickFile('.json,application/json'); if (!f) return;
  busy(true, 'Открываю постер…');
  try {
    const o = JSON.parse(await f.text());
    if (o.app !== 'efir-poster') throw new Error('это не файл постера');
    await assets.importAssets(o.assets);
    Object.assign(state, o.poster); sel = [];
    commit(); refreshPanel(true); fitWidth(); draw(); toast('Постер открыт');
  } catch (e) { toast('Не удалось открыть: ' + e.message, 5000); } finally { busy(false); }
}

// ——— Панель ———
let P = null; // ссылки на элементы панели
// Быстрые вставки LaTeX: [надпись, фрагмент; «|» — где окажется курсор]
const TEX = [['$…$', 'формула в строке', null], ['$$…$$', 'формула отдельной строкой', null],
  ['x²', 'x^{|}'], ['xᵢ', 'x_{|}'], ['a/b', '\\frac{|}{}'], ['√', '\\sqrt{|}'], ['·', '\\cdot '], ['×', '\\times '], ['±', '\\pm '], ['≈', '\\approx '],
  ['≤', '\\le '], ['≥', '\\ge '], ['°', '^\\circ'], ['α', '\\alpha'], ['β', '\\beta'], ['γ', '\\gamma'], ['Δ', '\\Delta '], ['λ', '\\lambda'], ['μ', '\\mu'],
  ['π', '\\pi'], ['ρ', '\\rho'], ['σ', '\\sigma'], ['ω', '\\omega'], ['Ω', '\\Omega'], ['∑', '\\sum_{|}^{}'], ['∫', '\\int_{|}^{}'], ['v⃗', '\\vec{|}'], ['→', '\\to '], ['∞', '\\infty'], ['текст', '\\text{|}']];

function refreshTools() { if (!ui) return; ui.undoB.disabled = !past.length; ui.redoB.disabled = !future.length; }
function syncPanelFields() { if (P) syncAll(P.headerSec); }

function refreshPanel(rebuild = false) {
  if (!P) return;
  syncAll(P.root.querySelector('.sec'));
  syncAll(P.headerSec);
  const key = sel.join(',');
  if (!rebuild && key === P.propsKey) { syncAll(P.props); return; }
  P.propsKey = key;
  buildProps();
}

function insertAtCursor(ta, s) {
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
  ta.value = ta.value.slice(0, a) + s + ta.value.slice(b); ta.selectionStart = ta.selectionEnd = a + s.length;
  ta.dispatchEvent(new Event('input')); ta.focus();
}
// внутри ли курсор формулы $…$ (нечётное число неэкранированных $ до него)
const inMath = (v, pos) => (v.slice(0, pos).replace(/\\\$/g, '').match(/\$/g) || []).length % 2 === 1;
function insertTex(ta, item) {
  const v = ta.value, a = ta.selectionStart ?? v.length, b = ta.selectionEnd ?? a, selTxt = v.slice(a, b);
  let ins, caret;
  if (item[2] === null) { // обёртки
    const disp = item[0].startsWith('$$');
    const open = disp ? (a && v[a - 1] !== '\n' ? '\n$$' : '$$') : '$', close = disp ? '$$\n' : '$';
    ins = open + selTxt + close; caret = a + open.length + selTxt.length;
  } else {
    let frag = item[1].replace('|', selTxt);
    const cur = item[1].indexOf('|');
    caret = a + (cur >= 0 ? cur + selTxt.length : frag.length);
    if (!inMath(v, a)) { frag = '$' + frag + '$'; caret += 1; }
    ins = frag;
  }
  ta.value = v.slice(0, a) + ins + v.slice(b);
  ta.selectionStart = ta.selectionEnd = caret;
  ta.dispatchEvent(new Event('input')); ta.focus();
}
// Кнопка окна формул в панели: getTa — поле по умолчанию, если курсор не стоит в другом поле этого раздела
function formulaRow(getTa, note) {
  const go = () => { const box = P && P.props, a = document.activeElement; const t = posterField(a) && box && box.contains(a) ? a : lastField && lastField.isConnected && box && box.contains(lastField) ? lastField : getTa && getTa(); if (t) openFormula(elTarget(t)); else formulaHere(); };
  return el('div', { class: 'row fx-row' }, el('button', { type: 'button', class: 'btn primary fx', onmousedown: e => e.preventDefault(), onclick: go, onpointerenter: preloadEditor }, 'ƒ Формула…'), el('span', { class: 'fx-note' }, note || 'Alt+= — из любого поля. Курсор внутри $…$ — правка этой формулы'));
}
function symbolBar(getTa) {
  return el('div', { class: 'symbols tex' }, ...TEX.map(item => el('button', { type: 'button', title: item[2] === null ? item[1] : item[1].replace('|', ''), onmousedown: e => e.preventDefault(), onclick: () => { const ta = getTa(); if (ta) insertTex(ta, item); } }, item[0])));
}

function gridEditor(b, key = 'data') {
  const wrap = el('div', { class: 'grid-ed' });
  const render = () => {
    wrap.innerHTML = '';
    const data = b[key];
    const tbl = el('table');
    data.forEach((r, ri) => {
      const tr = el('tr');
      r.forEach((c, ci) => {
        const inp = el('input', { type: 'text', value: c });
        inp.addEventListener('input', () => { b[key][ri][ci] = inp.value; draw(); commitSoon(); });
        inp.addEventListener('paste', e => {
          const t = e.clipboardData.getData('text/plain'); const h = e.clipboardData.getData('text/html');
          const tab = h && /<table/i.test(h) ? parseHtmlTable(h) : t && (t.includes('\t') || t.includes('\n')) ? parseTSV(t) : null;
          if (!tab) return;
          e.preventDefault();
          tab.forEach((row, i) => row.forEach((v, j) => {
            const R = ri + i, C = ci + j; while (b[key].length <= R) b[key].push(new Array(b[key][0].length).fill(''));
            if (C >= b[key][0].length) b[key].forEach(rr => { while (rr.length <= C) rr.push(''); });
            b[key][R][C] = v;
          }));
          commit(); draw(); render();
        });
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const nx = wrap.querySelectorAll('tr')[ri + 1]; if (nx) nx.children[ci].firstChild.focus(); } });
        tr.append(el('td', { class: ri === 0 && b.header !== false ? 'h' : '' }, inp));
      });
      tbl.append(tr);
    });
    wrap.append(el('div', { class: 'grid-scroll' }, tbl), el('div', { class: 'row' },
      button('+ строка', () => { b[key].push(new Array(b[key][0].length).fill('')); commit(); draw(); render(); }),
      button('− строка', () => { if (b[key].length > 1) b[key].pop(); commit(); draw(); render(); }),
      button('+ столбец', () => { b[key].forEach(r => r.push('')); commit(); draw(); render(); }),
      button('− столбец', () => { if (b[key][0].length > 1) b[key].forEach(r => r.pop()); commit(); draw(); render(); })));
  };
  render();
  return wrap;
}

function buildProps() {
  const box = P.props; box.innerHTML = '';
  const redraw = () => { draw(); commitSoon(); };
  const sb = selBlocks();
  if (sel.includes('header')) {
    box.append(el('div', { class: 'props-title' }, 'Шапка'), hint('Поля шапки — в разделе «Шапка» выше. Двойной клик по названию на листе — правка прямо на постере.'));
    return;
  }
  if (!sb.length) { box.append(hint('Нажмите на блок, чтобы выделить. Тяните — чтобы переместить, за белые квадраты — чтобы изменить размер. Shift — выделить несколько. Двойной клик по тексту — правка на листе.')); return; }
  if (sb.length > 1) { box.append(el('div', { class: 'props-title' }, `Выделено блоков: ${sb.length}`), hint('Выровняйте их кнопками на панели над листом или в «Расстановке».')); return; }
  const b = sb[0];
  box.append(el('div', { class: 'props-title' }, TYPE_NAMES[b.type]));
  if (b.type === 'text') {
    const body = text('Текст', b, 'body', redraw, { multiline: true, rows: 9 });
    box.append(
      text('Заголовок раздела (пусто — без заголовка)', b, 'heading', redraw),
      toggle('Нумеровать раздел (01, 02…)', b, 'num', redraw),
      body, formulaRow(() => body.querySelector('textarea')), symbolBar(() => body.querySelector('textarea')),
      hint('Формулу удобнее набрать в окне «ƒ Формула…» — как в MathType, с дробями, индексами и единицами; двойной клик по формуле на листе откроет её снова. Можно писать и LaTeX прямо в тексте: $E = mc^2$ в строке, $$\\frac{a}{b}$$ — отдельной строкой; ошибка подсветится красным. **жирный**, *курсив*. Строка «- …» — пункт списка, «1. …» — нумерованный.'),
      slider('Размер текста, pt', b, 'size', 12, 48, 1, redraw),
      slider('Размер заголовка, pt', b, 'headSize', 20, 60, 1, redraw),
      segmented('Выравнивание', b, 'align', { left: 'Влево', center: 'Центр', right: 'Вправо' }, redraw),
      segmented('Оформление', b, 'style', { plain: 'Обычный', outline: 'Рамка', tint: 'Подложка' }, redraw),
    );
  } else if (b.type === 'image') {
    const a = b.asset ? assets.peek(b.asset) : null;
    box.append(
      row(button(b.asset ? 'Заменить файл' : 'Выбрать файл', () => pickInto(b), 'primary')),
      hint('PNG, JPEG, WebP или PDF. Можно перетащить файл прямо на блок или вставить Ctrl+V (в том числе диаграмму из Excel).'),
    );
    if (a && a.kind === 'pdf' && a.pageCount > 1) box.append(select('Страница PDF', b, 'page', Object.fromEntries([...Array(Math.min(a.pageCount, 60)).keys()].map(i => [i, `${i + 1}`])), () => { b.page = +b.page; redraw(); }));
    if (a && a.kind === 'pdf') box.append(toggle('Обрезать белые поля страницы', b, 'trim', redraw));
    if (a && a.kind === 'image') box.append(row(button('✂ Фото: вырезать фон, цвет', () => editInPhoto(b))));
    box.append(
      segmented('Вписать', b, 'fit', { contain: 'Целиком', cover: 'Заполнить блок' }, redraw),
      toggle('Подпись «Рис. N.»', b, 'captionOn', redraw),
      text('Подпись', b, 'caption', redraw, { multiline: true, rows: 2 }),
      formulaRow(() => box.querySelector('textarea[data-field="caption"]'), 'Формула в подпись: Alt+= или кнопка'),
    );
    const inf = L && L.info.blocks[b.id];
    if (inf && inf.dpi) box.append(hint(`Разрешение на печати: ${inf.dpi} dpi ${inf.dpi < 150 ? '— маловато, лучше от 150' : '— хорошо'}`));
    if (a && a.kind === 'pdf') box.append(hint('PDF вставляется вектором: текст и линии останутся чёткими при любом увеличении.'));
  } else if (b.type === 'table' || b.type === 'chart') {
    if (b.type === 'chart') box.append(
      segmented('Тип', b, 'kind', { bar: 'Столбцы', line: 'Линии', scatter: 'Точки' }, redraw),
      text('Подпись оси X', b, 'xLabel', redraw), text('Подпись оси Y', b, 'yLabel', redraw),
      toggle('Легенда', b, 'legend', redraw),
      toggle('Линия тренда (МНК) для точек', b, 'trend', redraw),
    );
    box.append(
      hint(b.type === 'table' ? 'Скопируйте ячейки в Excel и вставьте: Ctrl+V в любую ячейку ниже или прямо на лист.' : 'Первая строка — названия серий, первый столбец — значения по оси X. Данные можно вставить из Excel.'),
      gridEditor(b),
      formulaRow(null, b.type === 'table' ? 'Курсор в ячейку → «Формула» (или Alt+=)' : 'Курсор в подпись оси или ячейку → «Формула»'),
      row(button('Из файла .xlsx / .csv', async () => { const f = await pickFile('.xlsx,.xls,.csv,.ods'); if (f) importSheet(f, b); })),
    );
    if (b.type === 'table') box.append(toggle('Первая строка — шапка', b, 'header', redraw), toggle('Сетка между ячейками', b, 'grid', redraw));
    box.append(
      slider('Размер текста, pt', b, 'size', 12, 36, 1, redraw),
      toggle(b.type === 'table' ? 'Подпись «Таблица N.»' : 'Подпись «Рис. N.»', b, 'captionOn', redraw),
      text('Подпись', b, 'caption', redraw, { multiline: true, rows: 2 }),
    );
  } else if (b.type === 'qr') {
    box.append(text('Ссылка', b, 'url', redraw, { placeholder: 'https://…' }), text('Подпись', b, 'label', redraw), slider('Размер подписи, pt', b, 'size', 12, 36, 1, redraw), hint('QR-код строится вектором и сканируется с печатного постера.'));
  }
  box.append(row(button('Подогнать высоту', fitHeight), button('Дублировать', duplicate), button('Удалить', removeSelected, 'ghost')));
}

async function editInPhoto(b) {
  const photo = app.modules.photo;
  busy(true, 'Открываю в «Фото»…');
  try {
    const c = await assets.fullImage(b.asset); if (!c) return toast('Файл не найден');
    const name = (assets.peek(b.asset) || {}).name || 'image';
    await photo.setSource(c, name);
    photo.setReturn('→ Вернуть в постер', async canvas => {
      const rec = await assets.addCanvas(canvas, name.replace(/\.[^.]+$/, '') + '_efir.png');
      const blk0 = blk(b.id); if (blk0) { blk0.asset = rec.id; commit(); }
      app.switchTab('poster'); await assets.previewReady(rec.id, 0); refreshPanel(true); draw();
      toast('Обработанное фото вставлено в постер');
    });
    app.switchTab('photo');
    toast('Вырежьте фон или поправьте цвет, затем «Вернуть в постер»', 4500);
  } finally { busy(false); }
}

export function buildPanel(root, appRef) {
  app = appRef;
  assets.setOnReady(() => draw());
  setOnMathReady(() => { draw(); if (P && P.propsKey !== null) syncAll(P.props); });
  const redraw = () => { draw(); commitSoon(); };
  const tplCards = el('div', { class: 'tpl-cards' }, ...Object.entries(TEMPLATES).map(([k, t]) => el('button', { type: 'button', class: 'tpl-card', 'data-k': k, onclick: () => {
    if (state.blocks.length && !confirm(`Применить шаблон «${t.name}»? Текущие блоки заменятся (отменить — Ctrl+Z).`)) return;
    applyTemplate(k, state.orient);
  } }, el('i', { class: 'tpl-ic ' + t.accent }), el('span', {}, t.name))));
  const headerSec = section('Шапка',
    text('Надпись над названием (необязательно)', state, 'label', redraw, { placeholder: 'Исследовательская работа · физика' }),
    text('Название работы', state, 'title', redraw, { multiline: true, rows: 3 }),
    text('Авторы', state, 'authors', redraw),
    text('Класс, школа, руководитель', state, 'affil', redraw, { multiline: true, rows: 2 }),
    segmented('Начертание названия', state, 'titleWeight', { 500: 'Medium', 900: 'Black' }, () => { state.titleWeight = +state.titleWeight; redraw(); }),
    slider('Высота шапки, мм', state, 'headerH', 90, 220, 1, () => { draw(); commitSoon(); }),
    text('Нижняя строка рамки (конференция, контакты — необязательно)', state, 'footer', redraw),
    hint('Название фестиваля и даты на постере нет — его можно везти на любую конференцию.'),
  );
  const props = el('div', { class: 'pst-props' });
  const pf = el('ul', { class: 'pf-list' });
  const runCheck = () => {
    pf.innerHTML = '';
    for (const i of preflight()) pf.append(el('li', { class: i.level, onclick: () => { if (i.id) { sel = [i.id]; refreshPanel(); scrollTo(blk(i.id)); draw(); } } }, i.text));
  };
  root.append(
    section('Научный постер A1',
      hint('594 × 841 мм. Выберите шаблон — блоки уже расставлены по рекомендациям для постерных докладов.'),
      tplCards,
      segmented('Ориентация', state, 'orient', { portrait: 'Книжная', landscape: 'Альбомная' }, () => { const o = state.orient; state.orient = o === 'portrait' ? 'landscape' : 'portrait'; setOrientation(o); syncAll(root); }),
      select('Акцент и маркеры разделов', state, 'accent', ACCENTS, redraw),
      segmented('Подписи', state, 'lang', { ru: 'Рис. / Таблица', en: 'Fig. / Table' }, redraw),
    ),
    headerSec,
    section('Добавить',
      el('div', { class: 'add-grid' },
        button('¶ Текст', () => addBlock('text')),
        button('▨ Фото / PDF', async () => { const f = await pickFile('image/png,image/jpeg,image/webp,image/heic,application/pdf,.pdf'); if (f) addFileAt(f, viewCenter(), null); }),
        button('▦ Таблица', () => addBlock('table')),
        button('⊞ Из Excel', async () => { const f = await pickFile('.xlsx,.xls,.csv,.ods'); if (f) importSheet(f, null); }),
        button('📈 График', () => addBlock('chart')),
        button('▣ QR-код', () => addBlock('qr')),
        button('▢ Место для фото', () => addBlock('image')),
      ),
      hint('Ctrl+V на листе: таблица из Excel станет редактируемой таблицей, скопированная диаграмма или картинка — изображением. Файлы можно перетаскивать прямо на лист.'),
    ),
    section('Выделенный блок', props),
    section('Расстановка',
      el('div', { class: 'add-grid' },
        button('⇤ Влево', () => align('left')), button('↔ Центр', () => align('hcenter')), button('⇥ Вправо', () => align('right')),
        button('⤒ Верх', () => align('top')), button('↕ Середина', () => align('vcenter')), button('⤓ Низ', () => align('bottom')),
        button('Одинаковая ширина', () => matchSize('w')), button('Одинаковая высота', () => matchSize('h')),
        button('На передний план', () => zOrder(true)), button('На задний план', () => zOrder(false)),
      ),
      row(button('Подогнать высоту под текст', fitHeight), button('Разложить по колонкам', () => { if (confirm('Разложить все блоки по колонкам в порядке чтения?')) autoLayout(); })),
      hint('Разделы стоят строго в невидимой модульной сетке: 6 × 20 модулей в книжной ориентации, 8 × 13 — в альбомной. Блоки двигаются и тянутся по модулям. Стрелки — сдвиг на модуль, Shift + стрелки — размер. Кнопка «Сетка» над листом показывает модули; в PDF её нет.'),
    ),
    section('Проверка перед печатью', row(button('Проверить постер', runCheck, 'primary')), pf),
    section('Экспорт PDF A1',
      row(button('PDF для экрана (RGB)', () => exportPdf('rgb'), 'primary'), button('PDF для печати (CMYK)', () => exportPdf('cmyk'), 'primary')),
      hint('Шрифты вшиваются, текст, таблицы, графики, QR и вставленные PDF остаются вектором. Печатная версия — CMYK по профилю FOGRA39: текст 100 % K, рамка rich black, вылеты 3 мм, метки обреза в TrimBox.'),
      toggle('Вылеты 3 мм в печатной версии', state, 'bleed', () => commitSoon()),
      toggle('PDF-вставки в печатной версии оставлять вектором (цвета останутся как в исходнике)', state, 'cmykVectorPdf', () => commitSoon()),
      row(button('PNG 150 dpi', () => exportPng(/iPhone|iPad|Android/i.test(navigator.userAgent) ? 100 : 150)), button('PNG 72 dpi', () => exportPng(72))),
      row(button('Сохранить постер (файл с картинками)', savePosterFile), button('Открыть', openPosterFile)),
      hint('Работа автоматически сохраняется в этом браузере. Чтобы перенести постер на другой компьютер, сохраните файл .efir-poster.json.'),
    ),
  );
  P = { root, headerSec, props, propsKey: null };
  document.addEventListener('keydown', onKey); document.addEventListener('keyup', onKey);
  bindFormulaKeys();
  document.addEventListener('copy', onCopy); document.addEventListener('paste', onPaste);
  // QR-генератор
  if (!window.qrcode) { const s = document.createElement('script'); s.src = './lib/qrcode.js'; s.onload = () => draw(); document.head.append(s); }
  if (!state.blocks.length) applyTemplate('physics', 'portrait');
  lastSnap = snap();
  buildProps(); refreshTools();
}
function scrollTo(b, behavior = 'smooth') {
  if (!b || !ui) return;
  const o = offsets();
  ui.scroll.scrollTo({ left: o.ox + (b.x + b.w / 2) * zoom - ui.scroll.clientWidth / 2, top: o.oy + (b.y + b.h / 2) * zoom - ui.scroll.clientHeight / 2, behavior });
}

// ——— Модуль для app.js ———
export const module = {
  id: 'poster', title: 'Постер', icon: '▤', customStage: true,
  ownHistory: true, undo: () => undo(), redo: () => redo(), // своя история блоков; общая кнопка ↶ ↷ вызывает её
  get size() { const { w, h } = PAGE[state.orient]; return { w: Math.round(w * 2), h: Math.round(h * 2) }; },
  buildPanel, mount, unmount, draw: () => draw(), pointer: {},
  exportTarget: () => ({ name: () => slug(), size: () => ({ w: PAGE[state.orient].w * 6, h: PAGE[state.orient].h * 6 }), render: async scale => renderPng(150 * scale) }),
  serialize: () => JSON.parse(snap()),
  load(o) {
    if (!o || !o.blocks) return;
    Object.assign(state, o); sel = []; lastSnap = snap(); past.length = 0; future.length = 0;
    if (P) { refreshPanel(true); syncAll(P.root); }
    draw();
  },
};
export const api = {
  template: (k, o) => applyTemplate(k, o || state.orient),
  set(fields) { Object.assign(state, fields || {}); commit(); if (P) { syncAll(P.root); refreshPanel(true); } draw(); return state; },
  get: () => JSON.parse(snap()),
  addBlock: (type, props) => addBlock(type, props, props && props.x !== undefined ? { x: props.x + (props.w || 0) / 2, y: props.y + (props.h || 0) / 2 } : null),
  update(id, props) { const b = blk(id); if (!b) return null; Object.assign(b, props); commit(); refreshPanel(true); draw(); return b; },
  remove(id) { state.blocks = state.blocks.filter(b => b.id !== id); sel = sel.filter(i => i !== id); commit(); refreshPanel(true); draw(); },
  select(ids) { sel = [].concat(ids || []); refreshPanel(true); draw(); },
  async addFile(src, name = 'file', blockId = null, page = 0) {
    const blob = src instanceof Blob ? src : await (await fetch(src)).blob();
    const f = new File([blob], name, { type: blob.type });
    await addFileAt(f, viewCenter(), blockId ? blk(blockId) : null, page);
    return state.blocks[state.blocks.length - 1];
  },
  pasteTable: (tsvOrHtml, blockId) => { const t = /<table/i.test(tsvOrHtml) ? parseHtmlTable(tsvOrHtml) : parseTSV(tsvOrHtml); if (blockId) return api.update(blockId, { data: t }); return addBlock('table', { data: t }); },
  preflight, exportPdf: (mode = 'rgb', opts) => exportPdf(mode, { skipCheck: true, ...opts }),
  buildPdfBytes: async mode => { await ensurePreviews(); return buildPdf(state, layoutPoster(state), mode, { bleed: state.bleed ? 3 : 0, vectorPdfInCmyk: state.cmykVectorPdf }); },
  png: async (dpi = 30) => (await renderPng(dpi)).toDataURL('image/png'),
  zoom: z => { setZoom(z * PX_MM); draw(); },
  layout: () => layoutPoster(state),
  // точка листа (мм) → координаты окна; для автотестов и агентов
  screenPoint(x, y) { const r = ui.scroll.getBoundingClientRect(), o = offsets(); return { x: r.left + o.ox + x * zoom - ui.scroll.scrollLeft, y: r.top + o.oy + y * zoom - ui.scroll.scrollTop }; },
  selection: () => sel.slice(),
  reveal: id => scrollTo(blk(id), 'instant'),
  undo, redo, autoLayout,
};
void COLORS;
