// Макеты по шаблону: на вход текст и (опционально) главное изображение.
// Макет состоит из слоёв: порядок и видимость меняются в панели «Слои».
// Любой блок можно выделить на холсте, перетащить и масштабировать (ручка, колесо, два пальца).
// Shift+клик — несколько объектов; Shift при перетаскивании — строго по горизонтали или вертикали; Alt+клик — объект ниже.
// В постах (Instagram, квадрат) шапка, заголовок и подзаголовок стоят по шаблону, а фото двигается только по вертикали
// и не поднимается до уровня текста.
import { LOGO, FORMATS, DIRECTIONS, FESTIVAL } from './brand.js';
import { el, section, slider, select, segmented, toggle, text, button, hint, row, toast, busy, syncAll } from './ui.js';
import { rng, makeCanvas, loadImage, pickFile, fileToDataURL, noiseCanvas, esc, clamp } from './util.js';
import { generateMesh, renderCloud, cloneMesh } from './mesh.js';
import { exportSection } from './exporter.js';
import * as pattern from './pattern.js';

// ——— Слои ———
const BASE_LAYERS = () => [
  { id: 'bg', type: 'bg', name: 'Техфон', visible: true },
  { id: 'cloud', type: 'cloud', name: 'Облака', visible: true },
  { id: 'image', type: 'image', name: 'Изображение', visible: true },
  { id: 'cloudHL', type: 'cloudHL', name: 'Облака · hard light', visible: true },
  { id: 'blueprint', type: 'blueprint', name: 'Чертёжная разметка', visible: false },
  { id: 'header', type: 'header', name: 'Шапка', visible: true },
  { id: 'title', type: 'title', name: 'Заголовок', visible: true, dx: 0, dy: 0, size: 1 },
  { id: 'subtitle', type: 'subtitle', name: 'Подзаголовок', visible: true, dx: 0, dy: 0, size: 1 },
  { id: 'details', type: 'details', name: 'Основной текст', visible: true, dx: 0, dy: 0, size: 1 },
  { id: 'noise', type: 'noise', name: 'Шум', visible: true },
];
const TYPE_ICON = { bg: '#', cloud: '☁', cloudHL: '☁', image: '▨', blueprint: '⊢', header: '⁘', title: 'T', subtitle: 't', details: '¶', text: '¶', dim: '↕', callout: '↘', noise: '░' };
const MOVABLE = new Set(['cloud', 'cloudHL', 'image', 'title', 'subtitle', 'details', 'text', 'dim', 'callout']);
const REMOVABLE = new Set(['text', 'dim', 'callout']);
const POSTS = new Set(['insta', 'square']);           // форматы постов — с ограничениями шаблона
const LOCKED = new Set(['header', 'title', 'subtitle']);
const isPost = () => POSTS.has(state.format) && state.postLock !== false; // ограничения можно снять в «Продвинутых настройках»
const locked = id => isPost() && LOCKED.has(id);
const canMove = l => !!l && MOVABLE.has(l.type) && !locked(l.id);

export const state = {
  format: 'insta', style: 'headline', direction: 'phys',
  title: 'Спикер', subtitle: 'Генадий Павлюк', details: '',
  place: FESTIVAL.place, date: FESTIVAL.date, dimLabel: '',
  img: { scale: 1, x: 0, y: 0 },
  cloud: { mode: 'auto', mesh: null, meshAspect: 1, count: 1, seed: 11, scale: 1, x: 0, y: 0, soft: 0.35, hard: 0.6, items: [] },
  bg: 'grid', bgOpacity: 0.22, bgFade: true, noiseOpacity: 0.125,
  postLock: true, // ограничения шаблона поста
  layers: BASE_LAYERS(),
  nextId: 1,
};

let image = null, imageBox = null; // канвас изображения и bbox непрозрачной части (доли)
let app, lyceumImg = null, lyceumSVG = '';
let sels = [];           // выделение: [{ id, sub }] (sub — номер облака)
const same = (a, b) => !!a && !!b && a.id === b.id && (a.sub || 0) === (b.sub || 0);
const isSel = h => sels.some(s => same(s, h));
let showGrid = (() => { try { return localStorage.getItem('efir-layout-grid') === '1'; } catch { return false; } })();
let lastG = null;        // последняя геометрия просмотра (для попаданий)
const measure = makeCanvas(10, 10).getContext('2d');
const L = id => state.layers.find(l => l.id === id);
const vis = id => { const l = L(id); return !!(l && l.visible); };

export async function init() {
  [lyceumImg, lyceumSVG] = await Promise.all([loadImage('./assets/logo/lyceum.svg'), fetch('./assets/logo/lyceum.svg').then(r => r.text())]);
}

export async function setImage(src) {
  let img = src;
  if (typeof src === 'string') img = await loadImage(src);
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.min(1, 3600 / Math.max(iw, ih));
  image = makeCanvas(iw * k, ih * k); image.getContext('2d').drawImage(img, 0, 0, image.width, image.height);
  imageBox = opaqueBox(image);
  Object.assign(state.img, { scale: 1, x: 0, y: 0 }); // на месте: к state.img привязаны ползунки
  app && app.requestDraw();
}
export const getImage = () => image;
export const clearImage = () => { image = null; imageBox = null; sels = sels.filter(x => x.id !== 'image'); app && app.requestDraw(); };

// Облако из редактора облаков → макет
export function setCloudMesh(mesh, aspect = 1, softness) {
  state.cloud.mode = 'custom'; state.cloud.mesh = cloneMesh(mesh); state.cloud.meshAspect = aspect;
  if (softness !== undefined) state.cloud.soft = clamp(softness * 0.75, 0, 1);
  const cl = L('cloud'); if (cl) cl.visible = true;
  app && app.requestDraw();
  refreshPanel();
}

function opaqueBox(c) {
  const k = Math.min(1, 300 / Math.max(c.width, c.height));
  const s = makeCanvas(c.width * k, c.height * k), x = s.getContext('2d'); x.drawImage(c, 0, 0, s.width, s.height);
  const d = x.getImageData(0, 0, s.width, s.height).data;
  let x0 = s.width, y0 = s.height, x1 = 0, y1 = 0;
  for (let y = 0; y < s.height; y++) for (let xx = 0; xx < s.width; xx++) if (d[(y * s.width + xx) * 4 + 3] > 20) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < x0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  return { x0: x0 / s.width, y0: y0 / s.height, x1: (x1 + 1) / s.width, y1: (y1 + 1) / s.height };
}

// ——— Текст ———
const font = (w, size, fam) => `${w} ${size}px "${fam}"`;
function textW(str, f) { measure.font = f; return measure.measureText(str).width; }
let capK = null;
function capHeight(size) {
  if (!capK) { measure.font = font(900, 100, 'Unbounded'); const m = measure.measureText('НЕ'); capK = (m.actualBoundingBoxAscent || 72) / 100; }
  return capK * size;
}
function wrap(str, f, maxW) {
  const out = [];
  for (const para of String(str).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean); let line = '';
    if (!words.length) { out.push(''); continue; }
    for (const w of words) { const t = line ? line + ' ' + w : w; if (textW(t, f) > maxW && line) { out.push(line); line = w; } else line = t; }
    out.push(line);
  }
  return out;
}

// «Подпись: значение» → жирная подпись Ubuntu Mono
function detailItems(str, x, y, maxW, S, anchor = 'top', compact = false, k = 1) {
  const fs = S * (compact ? 0.022 : 0.024) * k, lh = fs * 1.3;
  const fb = font(700, fs, 'Ubuntu Mono'), fr = font(400, fs, 'Ubuntu Mono');
  const rows = [];
  for (const raw of String(str).split('\n')) {
    if (!raw.trim()) { rows.push(null); continue; }
    const mm = raw.match(/^([^:]{1,40}:)\s*(.*)$/);
    if (mm) {
      const lw = textW(mm[1] + ' ', fb);
      if (compact || !mm[2]) { rows.push([{ str: mm[1], f: 'b', dx: 0 }]); if (mm[2]) wrap(mm[2], fr, maxW).forEach(l => rows.push([{ str: l, f: 'r', dx: 0 }])); }
      else {
        const vl = wrap(mm[2], fr, Math.max(maxW - lw, maxW * 0.4));
        rows.push([{ str: mm[1], f: 'b', dx: 0 }, { str: vl[0] || '', f: 'r', dx: lw }]);
        vl.slice(1).forEach(l => rows.push([{ str: l, f: 'r', dx: 0 }]));
      }
    } else wrap(raw, fr, maxW).forEach(l => rows.push([{ str: l, f: 'r', dx: 0 }]));
  }
  const total = rows.reduce((a, r) => a + (r ? lh : lh * (compact ? 0.6 : 0.9)), 0);
  let yy = anchor === 'bottom' ? y - total + fs : y + fs;
  const items = [];
  for (const r of rows) {
    if (r) r.forEach(seg => seg.str && items.push({ type: 'text', x: x + seg.dx, y: yy, str: seg.str, size: fs, weight: seg.f === 'b' ? 700 : 400, fam: 'Ubuntu Mono', anchor: 'start' }));
    yy += r ? lh : lh * (compact ? 0.6 : 0.9);
  }
  return items;
}

// ——— Габариты элементов ———
function itemBox(it) {
  if (it.type === 'text') {
    const w = textW(it.str, font(it.weight, it.size, it.fam));
    if (it.rotate) { const a = it.rotate * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); const hw = (w * c + it.size * s) / 2, hh = (w * s + it.size * c) / 2; return [it.x - hw, it.y - hh, it.x + hw, it.y + hh]; }
    const x0 = it.anchor === 'middle' ? it.x - w / 2 : it.anchor === 'end' ? it.x - w : it.x;
    return [x0, it.y - it.size * 0.8, x0 + w, it.y + it.size * 0.22];
  }
  if (it.type === 'logo' || it.type === 'lyceum') return [it.x, it.y, it.x + (it.type === 'logo' ? it.h * LOGO.w / LOGO.h : it.h), it.y + it.h];
  if (it.type === 'line') { const xs = it.pts.map(p => p[0]), ys = it.pts.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
  if (it.type === 'arrow') return [it.x - it.s, it.y - it.s, it.x + it.s, it.y + it.s];
  return null;
}
function unionBox(items, pad = 0) {
  let b = null;
  for (const it of items) { const r = itemBox(it); if (!r) continue; b = b ? [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])] : r; }
  return b && [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
}
function shift(items, dx, dy) {
  for (const it of items) {
    if (it.pts) it.pts = it.pts.map(([x, y]) => [x + dx, y + dy]);
    else { it.x += dx; it.y += dy; }
  }
  return items;
}

// ——— Геометрия макета (общая для Canvas и SVG) ———
function geometry(W, H) {
  const s = state, S = Math.min(W, H), m = S * 0.05, wide = W > H * 1.2;
  const blocks = {}; // id -> { items, box, handles? }
  const put = (id, items, extra = {}) => {
    const l = L(id); if (l && (l.dx || l.dy) && !locked(id)) shift(items, l.dx * W, l.dy * H);
    blocks[id] = { items, box: unionBox(items, S * 0.008), ...extra };
  };
  let y = m;
  if (vis('header')) {
    const lh = S * 0.052, fs = S * 0.026, by = m + lh / 2 + fs * 0.36;
    put('header', [
      { type: 'logo', x: m, y: m, h: lh },
      { type: 'text', x: W * (wide ? 0.3 : 0.232), y: by, str: s.place, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' },
      { type: 'text', x: W * (wide ? 0.62 : 0.597), y: by, str: s.date, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' },
      { type: 'lyceum', x: W - m - lh, y: m, h: lh },
    ]);
    y = m + lh + m * 1.3;
  }
  const textW0 = wide ? W * 0.5 - m : W - 2 * m, tx = m;
  let imgTop;
  const kT = locked('title') ? 1 : (L('title') || {}).size || 1, kS = locked('subtitle') ? 1 : (L('subtitle') || {}).size || 1, kD = (L('details') || {}).size || 1;
  if (s.style === 'headline') {
    const lines = s.title.toUpperCase().split('\n').filter(l => l.trim());
    if (lines.length && vis('title')) {
      const maxW = wide ? textW0 : W - 2 * m * 1.6;
      const longest = Math.max(...lines.map(l => textW(l, font(900, 100, 'Unbounded'))));
      const size = Math.min(maxW * 100 / longest, S * (wide ? 0.16 : 0.2)) * kT;
      const ch = capHeight(size);
      put('title', lines.map((l, i) => ({ type: 'text', x: wide ? tx : W / 2, y: y + ch + i * size * 1.02, str: l, size, weight: 900, fam: 'Unbounded', anchor: wide ? 'start' : 'middle' })));
      y += ch + (lines.length - 1) * size * 1.02 + S * 0.045;
    }
    if (s.subtitle.trim() && vis('subtitle')) {
      const fs = S * 0.043 * kS, f = font(400, fs, 'Unbounded');
      const ls = wrap(s.subtitle, f, wide ? textW0 : W - 2 * m * 2);
      put('subtitle', ls.map((l, i) => ({ type: 'text', x: wide ? tx : W / 2, y: y + fs * 0.8 + i * fs * 1.2, str: l, size: fs, weight: 400, fam: 'Unbounded', anchor: wide ? 'start' : 'middle' })));
      y += fs * 0.8 + (ls.length - 1) * fs * 1.2 + S * 0.04;
    }
    imgTop = wide ? (vis('header') ? m * 2.5 + S * 0.052 : m) : y;
  } else { // карточка
    if (s.title.trim() && vis('title')) {
      const fs = S * (wide ? 0.065 : 0.075) * kT, f = font(400, fs, 'Unbounded');
      const ls = wrap(s.title, f, textW0);
      put('title', ls.map((l, i) => ({ type: 'text', x: tx, y: y + capHeight(fs) * 1.02 + i * fs * 1.15, str: l, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' })));
      y += capHeight(fs) + (ls.length - 1) * fs * 1.15 + S * 0.045;
    }
    if (s.subtitle.trim() && vis('subtitle')) {
      const fs = S * 0.036 * kS, f = font(400, fs, 'Unbounded');
      const ls = wrap(s.subtitle, f, textW0);
      put('subtitle', ls.map((l, i) => ({ type: 'text', x: tx, y: y + fs * 0.8 + i * fs * 1.2, str: l, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' })));
      y += fs * 0.8 + (ls.length - 1) * fs * 1.2 + S * 0.035;
    }
    if (s.details.trim() && vis('details')) {
      const items = detailItems(s.details, tx, y, wide ? textW0 : W * 0.5, S, 'top', false, kD);
      const b = unionBox(items); y = (b ? b[3] : y) + S * 0.02;
      put('details', items);
    }
    imgTop = wide ? m : Math.max(y, H * 0.36);
  }

  // изображение
  let img = null, imgBase = null, imgEff = null, barrier = 0;
  if (image && vis('image')) {
    const box = wide ? { x: W * 0.48, y: imgTop, w: W * 0.52, h: H - imgTop } : { x: 0, y: imgTop, w: W, h: H - imgTop };
    const ob = imageBox, ow = (ob.x1 - ob.x0) * image.width, oh = (ob.y1 - ob.y0) * image.height;
    const k0 = Math.min(Math.max(box.h, H * 0.3) * 0.98 / oh, box.w * 0.92 / ow);
    const place = (sc, sx, sy) => {
      const k = k0 * sc, iw = image.width * k, ih = image.height * k;
      const cx = box.x + box.w / 2 + sx * W, bottom = H + sy * H;
      const x = cx - (ob.x0 + ob.x1) / 2 * iw, yy = bottom - ob.y1 * ih;
      return { x, y: yy, w: iw, h: ih, ob: { x0: x + ob.x0 * iw, y0: yy + ob.y0 * ih, x1: x + ob.x1 * iw, y1: yy + ob.y1 * ih }, box };
    };
    let sc = s.img.scale, sx = s.img.x, sy = s.img.y;
    if (isPost()) {
      // фото — только по вертикали и ниже текста: верх объекта не выше низа шапки, заголовка, подзаголовка
      // (в «Карточке» — и основного текста на его месте по шаблону); вставки и сноски не считаются
      sx = 0;
      for (const id of ['header', 'title', 'subtitle', ...(s.style === 'card' ? ['details'] : [])]) {
        const b = blocks[id]; if (!b || !b.box) continue;
        const l = L(id); barrier = Math.max(barrier, b.box[3] - (id === 'details' && l ? (l.dy || 0) * H : 0));
      }
      if (barrier) barrier += S * 0.012;
      const unit = oh * k0 / H, bF = barrier / H, yMin = c => bF + unit * c - 1;
      if (sy < yMin(sc)) { if (sy < 0) sy = Math.min(0, yMin(sc)); if (sy < yMin(sc)) sc = Math.max(0.05, (1 + sy - bF) / unit); }
      sy = Math.min(sy, unit * sc - 0.05); // хоть что-то от фото остаётся в кадре
      imgEff = { scale: sc, x: 0, y: sy, unit, bF };
    }
    img = place(sc, sx, sy);
    imgBase = place(1, 0, 0); // облака стоят относительно места фото по шаблону и не ездят вместе с ним
    blocks.image = { items: [], box: [img.ob.x0, img.ob.y0, img.ob.x1, img.ob.y1] };
  }
  const bp = vis('blueprint') && img;

  // основной текст в стиле «Заголовок»
  let calloutSide = null;
  if (s.style === 'headline' && s.details.trim() && vis('details')) {
    if (bp) {
      const b = img.ob, spaceR = W - m - b.x1, spaceL = b.x0 - (m + S * 0.1);
      calloutSide = spaceR >= spaceL ? 'right' : 'left';
      const colW = S * 0.25;
      const bx = calloutSide === 'right' ? Math.min(W - m - colW, Math.max(b.x1 - S * 0.05, W * 0.66)) : Math.max(m + S * 0.1, Math.min(b.x0 + S * 0.05 - colW, W * 0.34 - colW));
      put('details', detailItems(s.details, bx, b.y0 + (b.y1 - b.y0) * 0.22, colW, S, 'top', true, kD));
    } else {
      put('details', detailItems(s.details, wide ? tx : m, wide ? y + S * 0.01 : H - m * 1.2, wide ? textW0 : W * 0.42, S, wide ? 'top' : 'bottom', false, kD));
    }
  }

  // чертёжная разметка: линии по габаритам объекта + выноска от основного текста
  if (bp) {
    const lw = Math.max(1, S / 540), b = img.ob, items = [];
    items.push({ type: 'line', pts: [[m, b.y0], [W - m, b.y0]], w: lw });
    items.push({ type: 'line', pts: [[m, b.y1 - lw], [W - m, b.y1 - lw]], w: lw });
    const dx = m + S * 0.055;
    items.push({ type: 'line', pts: [[dx, b.y0 + S * 0.02], [dx, b.y1 - S * 0.02]], w: lw * 1.5, dash: [S * 0.025, S * 0.018] });
    items.push({ type: 'arrow', x: dx, y: b.y0 + lw, dir: -Math.PI / 2, s: S * 0.022 });
    items.push({ type: 'arrow', x: dx, y: b.y1 - lw * 2, dir: Math.PI / 2, s: S * 0.022 });
    if (s.dimLabel.trim()) items.push({ type: 'text', x: dx - S * 0.03, y: (b.y0 + b.y1) / 2, str: s.dimLabel, size: S * 0.026, weight: 400, fam: 'Ubuntu Mono', anchor: 'middle', rotate: -90 });
    const db = blocks.details && blocks.details.box;
    if (db && calloutSide) items.push(...leader(db, calloutSide === 'right' ? [Math.min(b.x1 - S * 0.06, db[0] - S * 0.09), db[3] + S * 0.13] : [Math.max(b.x0 + S * 0.06, db[0] + S * 0.25), db[3] + S * 0.13], S));
    blocks.blueprint = { items, box: null };
  }

  // облака
  const clouds = cloudRects(W, H, S, imgBase, imgTop);
  if (clouds.length) blocks.cloud = { items: [], box: null, clouds };

  // дополнительные слои: текст, измерительные стрелки, сноски
  for (const l of state.layers) {
    if (!l.visible) continue;
    if (l.type === 'text' && l.content.trim()) {
      const items = detailItems(l.content, l.x * W, l.y * H, l.w * W, S, 'top', false, l.size);
      blocks[l.id] = { items, box: unionBox(items, S * 0.008) };
    } else if (l.type === 'dim') blocks[l.id] = dimItems(l, W, H, S);
    else if (l.type === 'callout') blocks[l.id] = calloutItems(l, W, H, S);
  }
  return { W, H, S, m, blocks, img, clouds, wide, imgEff, barrier };
}

// Выноска: полка под текстом + наклонная линия к стрелке
function leader(box, tip, S) {
  const lw = Math.max(1, S / 540) * 1.5, y0 = box[3] + S * 0.035;
  const left = tip[0] < box[0] + S * 0.05;
  const shelf = left ? [[box[0] + S * 0.1, y0], [box[0] - S * 0.005, y0]] : [[box[0] - S * 0.005, y0], [box[0] + S * 0.1, y0]];
  const p1 = shelf[1];
  return [
    { type: 'line', pts: [shelf[0], p1, tip], w: lw },
    { type: 'arrow', x: tip[0], y: tip[1], dir: Math.atan2(tip[1] - p1[1], tip[0] - p1[0]), s: S * 0.022 },
  ];
}
function dimItems(l, W, H, S) {
  const A = [l.a[0] * W, l.a[1] * H], B = [l.b[0] * W, l.b[1] * H];
  const lw = Math.max(1, S / 540) * 1.5, ang = Math.atan2(B[1] - A[1], B[0] - A[0]), len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const ux = (B[0] - A[0]) / len, uy = (B[1] - A[1]) / len, nx = -uy, ny = ux;
  const ah = S * 0.022 * (l.size || 1), items = [];
  items.push({ type: 'line', pts: [[A[0] + ux * ah * 0.6, A[1] + uy * ah * 0.6], [B[0] - ux * ah * 0.6, B[1] - uy * ah * 0.6]], w: lw, dash: l.dashed ? [S * 0.025, S * 0.018] : null });
  items.push({ type: 'arrow', x: A[0], y: A[1], dir: ang + Math.PI, s: ah });
  items.push({ type: 'arrow', x: B[0], y: B[1], dir: ang, s: ah });
  if (l.ticks) {
    const t = S * 0.03;
    items.push({ type: 'line', pts: [[A[0] - nx * t, A[1] - ny * t], [A[0] + nx * t, A[1] + ny * t]], w: lw * 0.8 });
    items.push({ type: 'line', pts: [[B[0] - nx * t, B[1] - ny * t], [B[0] + nx * t, B[1] + ny * t]], w: lw * 0.8 });
  }
  if (l.label && l.label.trim()) {
    let deg = ang * 180 / Math.PI; if (deg > 90) deg -= 180; if (deg < -90) deg += 180;
    // подпись по умолчанию слева от вертикальной стрелки и над горизонтальной
    let px = nx, py = ny;
    if (Math.abs(px) > Math.abs(py) ? px > 0 : py > 0) { px = -px; py = -py; }
    const off = S * 0.03 * (l.size || 1) * (l.flip ? -1 : 1);
    items.push({ type: 'text', x: (A[0] + B[0]) / 2 + px * off, y: (A[1] + B[1]) / 2 + py * off, str: l.label, size: S * 0.026 * (l.size || 1), weight: 400, fam: 'Ubuntu Mono', anchor: 'middle', rotate: deg || 0.0001 });
  }
  return { items, box: unionBox(items, S * 0.015), handles: { a: A, b: B } };
}
function calloutItems(l, W, H, S) {
  const items = detailItems(l.text || ' ', l.p[0] * W, l.p[1] * H, S * 0.3 * (l.size || 1), S, 'top', true, l.size || 1);
  const tb = unionBox(items) || [l.p[0] * W, l.p[1] * H, l.p[0] * W + S * 0.1, l.p[1] * H + S * 0.03];
  const tip = [l.tip[0] * W, l.tip[1] * H];
  items.push(...leader(tb, tip, S));
  return { items, box: unionBox(items, S * 0.01), handles: { tip } };
}

function cloudItem(i) { const it = state.cloud.items; while (it.length <= i) it.push({ dx: 0, dy: 0, s: 1 }); return it[i]; }
function cloudRects(W, H, S, img, imgTop) {
  const c = state.cloud, r = rng(c.seed);
  if (!vis('cloud') && !vis('cloudHL')) return [];
  const out = [];
  const base = S * 0.95 * c.scale;
  const cx0 = img ? (img.ob.x0 + img.ob.x1) / 2 : W / 2;
  const cy0 = img ? img.ob.y0 + (img.ob.y1 - img.ob.y0) * 0.35 : (imgTop + H) / 2;
  // места для дополнительных облаков — внутри кадра; каждое новое встаёт туда, где дальше всего от уже стоящих
  const SLOTS = [[0.8, 0.32], [0.2, 0.8], [0.82, 0.8], [0.18, 0.36], [0.85, 0.56], [0.15, 0.58]]; // по бокам: по центру их закрывают заголовок и фото
  const centers = [[cx0, cy0]];
  for (let i = 0; i < c.count; i++) {
    const o = c.items[i] || { dx: 0, dy: 0, s: 1 }; // только чтение: запись — когда облако двигают
    let w = base * (i ? 0.5 + r() * 0.25 : 1), h = w * (0.9 + r() * 0.25);
    if (c.mode === 'custom') h = w / (c.meshAspect || 1);
    w *= o.s; h *= o.s;
    let cx = cx0, cy = cy0;
    const jx = (r() - 0.5) * 0.06, jy = (r() - 0.5) * 0.06, rot = (r() - 0.5) * 0.8;
    if (i) {
      let best = null, bestD = -1;
      for (const [sx, sy] of SLOTS) {
        const px = sx * W, py = sy * H, d = Math.min(...centers.map(([qx, qy]) => Math.hypot(px - qx, py - qy)));
        if (d > bestD) { bestD = d; best = [px, py]; }
      }
      cx = best[0] + jx * W; cy = best[1] + jy * H;
      centers.push([cx, cy]);
    }
    cx += (c.x + o.dx) * W; cy += (c.y + o.dy) * H;
    out.push({ x: cx - w / 2, y: cy - h / 2, w, h, rot: c.mode === 'custom' && i === 0 ? 0 : rot, seed: c.seed * 31 + i * 7, i });
  }
  return out;
}

// ——— Растровые слои с кэшем ———
const cache = { cloudKey: '', cloud: null, noiseKey: '', noise: null, bgKey: '', bg: null };
function cloudLayer(g) {
  const c = state.cloud, d = DIRECTIONS[state.direction];
  const key = JSON.stringify([g.W, g.H, c.mode, c.soft, c.seed, state.direction, g.clouds, c.mode === 'custom' && c.mesh ? c.mesh.nodes : 0]);
  if (cache.cloudKey === key) return cache.cloud;
  const Lc = makeCanvas(g.W, g.H), x = Lc.getContext('2d');
  for (const cr of g.clouds) {
    const mesh = c.mode === 'custom' && c.mesh ? c.mesh : generateMesh({ shape: d.shape, palette: d.palette, seed: cr.seed, rows: 6, cols: 6, aspect: cr.w / cr.h });
    const pad = 1.3, cw = cr.w * pad, ch = cr.h * pad;
    const cv = renderCloud(mesh, cw, ch, c.soft * Math.min(cw, ch) * 0.08);
    x.save(); x.translate(cr.x + cr.w / 2, cr.y + cr.h / 2); x.rotate(cr.rot); x.drawImage(cv, -cw / 2, -ch / 2); x.restore();
  }
  cache.cloudKey = key; cache.cloud = Lc;
  return Lc;
}
function noiseLayer(W, H) {
  const key = `${W}x${H}`;
  if (cache.noiseKey !== key) { cache.noise = noiseCanvas(W, H, 2027); cache.noiseKey = key; }
  return cache.noise;
}
function bgLayer(g, img) {
  const key = JSON.stringify([g.W, g.H, state.bg, state.bgFade, img && img.ob]);
  if (cache.bgKey === key) return cache.bg;
  const c = makeCanvas(g.W, g.H), x = c.getContext('2d'), S = g.S, u = S / 1080;
  x.strokeStyle = '#9A9A9A'; x.fillStyle = '#fff';
  if (state.bg === 'grid' || state.bg === 'mm') {
    const step = state.bg === 'grid' ? 27 * u : 16.56 * u;
    for (let i = 0, X = 0; X <= g.W; i++, X += step) { x.lineWidth = (state.bg === 'mm' && i % 5 === 0 ? 0.9 : 0.5) * u; x.globalAlpha = state.bg === 'mm' && i % 5 ? 0.5 : 1; x.beginPath(); x.moveTo(X, 0); x.lineTo(X, g.H); x.stroke(); }
    for (let i = 0, Y = 0; Y <= g.H; i++, Y += step) { x.lineWidth = (state.bg === 'mm' && i % 5 === 0 ? 0.9 : 0.5) * u; x.globalAlpha = state.bg === 'mm' && i % 5 ? 0.5 : 1; x.beginPath(); x.moveTo(0, Y); x.lineTo(g.W, Y); x.stroke(); }
    x.globalAlpha = 1;
    if (state.bg === 'grid') {
      const r = rng(5); x.lineWidth = 2 * u;
      for (let i = 0; i < Math.round(g.W * g.H / (300000 * u * u)); i++) {
        const cx = Math.round(r() * g.W / step) * step, cy = Math.round(r() * g.H / step) * step, a = step * 1.1;
        x.beginPath(); x.moveTo(cx - a, cy); x.lineTo(cx + a, cy); x.moveTo(cx, cy - a); x.lineTo(cx, cy + a); x.stroke();
      }
    }
  } else if (state.bg === 'stars') {
    const step = 100 * u;
    for (let Y = 66 * u, j = 0; Y < g.H; Y += step, j++) for (let X = (j % 2 ? 40 : 140) * u; X < g.W; X += step * (j % 2 ? 1 : 2)) { x.beginPath(); x.arc(X, Y, 1.6 * u, 0, Math.PI * 2); x.fill(); }
  }
  if (state.bgFade) {
    const cx = img ? (img.ob.x0 + img.ob.x1) / 2 : g.W / 2, cy = img ? (img.ob.y0 + img.ob.y1) / 2 : g.H * 0.6;
    const gr = x.createRadialGradient(cx, cy, 0, cx, cy, S * 0.65);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.6, 'rgba(0,0,0,.7)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.globalCompositeOperation = 'destination-in'; x.fillStyle = gr; x.fillRect(0, 0, g.W, g.H); x.globalCompositeOperation = 'source-over';
  }
  cache.bgKey = key; cache.bg = c;
  return c;
}

// Облако, обрезанное по альфе изображения (для слоя hard light)
function clippedCloud(g, cl) {
  const c = makeCanvas(g.W, g.H), x = c.getContext('2d');
  x.drawImage(cl, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(image, g.img.x, g.img.y, g.img.w, g.img.h);
  return c;
}

// ——— Отрисовка ———
export function render(ctx, W, H, { overlay = false } = {}) {
  const g = geometry(W, H), s = state;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  for (const l of s.layers) {
    if (!l.visible) continue;
    switch (l.type) {
      case 'bg': if (s.bg !== 'none') { ctx.globalAlpha = s.bgOpacity; ctx.drawImage(bgLayer(g, g.img), 0, 0); ctx.globalAlpha = 1; } break;
      case 'cloud': if (g.clouds.length) ctx.drawImage(cloudLayer(g), 0, 0); break;
      case 'image': if (g.img) ctx.drawImage(image, g.img.x, g.img.y, g.img.w, g.img.h); break;
      case 'cloudHL':
        if (g.img && g.clouds.length && s.cloud.hard > 0) {
          ctx.globalCompositeOperation = 'hard-light'; ctx.globalAlpha = s.cloud.hard;
          ctx.drawImage(clippedCloud(g, cloudLayer(g)), 0, 0);
          ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
        }
        break;
      case 'noise': ctx.globalAlpha = s.noiseOpacity; ctx.drawImage(noiseLayer(W, H), 0, 0); ctx.globalAlpha = 1; break;
      default: if (g.blocks[l.id]) drawItems(ctx, g.blocks[l.id].items);
    }
  }
  if (overlay && showGrid) drawGrid(ctx, g);
  if (overlay) drawSelection(ctx, g);
  ctx.restore();
  return g;
}

function drawItems(ctx, items) {
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
  for (const it of items) {
    if (it.type === 'text') {
      ctx.font = font(it.weight, it.size, it.fam); ctx.textAlign = it.anchor === 'middle' ? 'center' : it.anchor === 'end' ? 'right' : 'left'; ctx.textBaseline = 'alphabetic';
      if (it.rotate) { ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rotate * Math.PI / 180); ctx.fillText(it.str, 0, it.size * 0.3); ctx.restore(); }
      else ctx.fillText(it.str, it.x, it.y);
    } else if (it.type === 'logo') {
      const k = it.h / LOGO.h;
      for (const [x, y, r] of LOGO.dots) { ctx.beginPath(); ctx.arc(it.x + x * k, it.y + y * k, r * k, 0, Math.PI * 2); ctx.fill(); }
    } else if (it.type === 'lyceum') {
      lyceumImg && ctx.drawImage(lyceumImg, it.x, it.y, it.h, it.h);
    } else if (it.type === 'line') {
      ctx.lineWidth = it.w; ctx.setLineDash(it.dash || []); ctx.beginPath();
      it.pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke(); ctx.setLineDash([]);
    } else if (it.type === 'arrow') {
      ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.dir);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-it.s, -it.s * 0.45); ctx.lineTo(-it.s, it.s * 0.45); ctx.closePath(); ctx.fill(); ctx.restore();
    }
  }
}

// ——— Сетка (только на экране, в экспорт не попадает) ———
function drawGrid(ctx, g) {
  const { W, H, m } = g, cols = g.wide ? 12 : 6, gut = m * 0.5, cw = (W - 2 * m - gut * (cols - 1)) / cols, u = Math.max(1, W / 1080);
  ctx.save();
  ctx.fillStyle = 'rgba(74,246,255,.07)';
  for (let i = 0; i < cols; i++) ctx.fillRect(m + i * (cw + gut), 0, cw, H);
  ctx.strokeStyle = 'rgba(74,246,255,.35)'; ctx.lineWidth = u;
  ctx.beginPath();
  for (let y = m; y <= H - m + 0.5; y += cw + gut) { ctx.moveTo(m, y); ctx.lineTo(W - m, y); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(74,246,255,.8)'; ctx.strokeRect(m, m, W - 2 * m, H - 2 * m);
  ctx.setLineDash([6 * u, 6 * u]); ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
  ctx.restore();
}

// ——— Выделение ———
function selBoxOf(g, s) {
  if (!s) return null;
  if (s.id === 'cloud' || s.id === 'cloudHL') { const c = g.clouds[s.sub || 0]; return c && [c.x, c.y, c.x + c.w, c.y + c.h]; }
  const b = g.blocks[s.id]; return b && b.box;
}
function selHandles(g) {
  const out = {};
  if (sels.length !== 1) return out; // у группы ручек нет: тянуть, колесо, два пальца
  const s = sels[0], box = selBoxOf(g, s);
  if (!box) return out;
  const l = L(s.id === 'cloudHL' ? 'cloud' : s.id);
  if (!l) return out;
  if (l.type === 'dim') Object.assign(out, g.blocks[l.id].handles);
  else if (l.type === 'callout') out.tip = g.blocks[l.id].handles.tip;
  if (l.type !== 'dim') out.scale = [box[2], box[3]];
  return out;
}
function drawSelection(ctx, g) {
  if (!sels.length) return;
  const u = Math.max(1, g.W / 700);
  ctx.save();
  if (g.barrier && isSel({ id: 'image' })) { // граница, выше которой фото в посте не поднимается
    ctx.strokeStyle = 'rgba(255,92,92,.9)'; ctx.lineWidth = 1.5 * u; ctx.setLineDash([10 * u, 6 * u]);
    ctx.beginPath(); ctx.moveTo(0, g.barrier); ctx.lineTo(g.W, g.barrier); ctx.stroke();
  }
  ctx.strokeStyle = '#3d7bff'; ctx.lineWidth = 1.5 * u; ctx.setLineDash([6 * u, 4 * u]);
  for (const s of sels) { const box = selBoxOf(g, s); if (box) ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]); }
  ctx.setLineDash([]);
  for (const [k, [x, y]] of Object.entries(selHandles(g))) {
    const r = 7 * u;
    ctx.fillStyle = k === 'scale' ? '#3d7bff' : '#fff'; ctx.strokeStyle = '#3d7bff'; ctx.lineWidth = 2 * u;
    if (k === 'scale') { ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.strokeRect(x - r, y - r, r * 2, r * 2); }
    else { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  }
  ctx.restore();
}

// ——— SVG ———
let fontCSS = null;
async function embeddedFonts() {
  if (fontCSS !== null) return fontCSS;
  const files = [['Unbounded', 400, 'Unbounded-Regular.ttf'], ['Unbounded', 900, 'Unbounded-Black.ttf'], ['Ubuntu Mono', 400, 'UbuntuMono-Regular.ttf'], ['Ubuntu Mono', 700, 'UbuntuMono-Bold.ttf']];
  try {
    const parts = await Promise.all(files.map(async ([fam, w, f]) => {
      const buf = new Uint8Array(await (await fetch('./assets/fonts/' + f)).arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return `@font-face{font-family:'${fam}';font-weight:${w};src:url(data:font/ttf;base64,${btoa(bin)}) format('truetype');}`;
    }));
    fontCSS = parts.join('');
  } catch { fontCSS = ''; }
  return fontCSS;
}

function svgItems(items) {
  const f = n => +n.toFixed(2), t = [];
  for (const it of items) {
    if (it.type === 'text') {
      const fam = it.fam === 'Unbounded' ? `Unbounded, 'Unbounded ${it.weight === 900 ? 'Black' : 'Regular'}'` : `'Ubuntu Mono'`;
      const tr = it.rotate ? ` transform="rotate(${f(it.rotate)} ${f(it.x)} ${f(it.y)})"` : '';
      const dy = it.rotate ? it.size * 0.3 : 0;
      t.push(`<text x="${f(it.x)}" y="${f(it.y + dy)}" font-family="${fam}" font-weight="${it.weight}" font-size="${f(it.size)}" text-anchor="${it.anchor}" fill="#fff"${tr}>${esc(it.str)}</text>`);
    } else if (it.type === 'logo') {
      const k = it.h / LOGO.h;
      t.push(`<g id="Знак" fill="#fff">${LOGO.dots.map(([x, y, r]) => `<circle cx="${f(it.x + x * k)}" cy="${f(it.y + y * k)}" r="${f(r * k)}"/>`).join('')}</g>`);
    } else if (it.type === 'lyceum') {
      t.push(lyceumSVG.replace(/<\?xml[^>]*>/, '').replace(/<svg([^>]*)width="59" height="59"/, `<svg id="Лого_лицея"$1x="${f(it.x)}" y="${f(it.y)}" width="${f(it.h)}" height="${f(it.h)}"`));
    } else if (it.type === 'line') {
      t.push(`<polyline points="${it.pts.map(p => p.map(f).join(',')).join(' ')}" fill="none" stroke="#fff" stroke-width="${f(it.w)}"${it.dash ? ` stroke-dasharray="${it.dash.map(f).join(' ')}"` : ''}/>`);
    } else if (it.type === 'arrow') {
      t.push(`<polygon points="0,0 ${f(-it.s)},${f(-it.s * 0.45)} ${f(-it.s)},${f(it.s * 0.45)}" fill="#fff" transform="translate(${f(it.x)} ${f(it.y)}) rotate(${f(it.dir * 180 / Math.PI)})"/>`);
    }
  }
  return t.join('\n');
}

async function toSVG(scale) {
  const W = Math.round(FORMATS[state.format].w * scale), H = Math.round(FORMATS[state.format].h * scale);
  const g = geometry(W, H), s = state, f = n => +n.toFixed(2);
  const parts = [`<rect width="${W}" height="${H}" fill="#000"/>`];
  const imgTag = c => `<image x="0" y="0" width="${W}" height="${H}" xlink:href="${c.toDataURL('image/png')}"/>`;
  const gid = name => name.replace(/[^0-9a-zа-яё_]+/gi, '_');
  for (const l of s.layers) {
    if (!l.visible) continue;
    switch (l.type) {
      case 'bg': if (s.bg !== 'none') parts.push(`<g id="Техфон" opacity="${s.bgOpacity}">${imgTag(bgLayer(g, g.img))}</g>`); break;
      case 'cloud': if (g.clouds.length) parts.push(`<g id="Облака">${imgTag(cloudLayer(g))}</g>`); break;
      case 'image': if (g.img) parts.push(`<g id="Изображение"><image x="${f(g.img.x)}" y="${f(g.img.y)}" width="${f(g.img.w)}" height="${f(g.img.h)}" xlink:href="${image.toDataURL('image/png')}"/></g>`); break;
      case 'cloudHL': if (g.img && g.clouds.length && s.cloud.hard > 0) parts.push(`<g id="Облака_hard_light" style="mix-blend-mode:hard-light" opacity="${s.cloud.hard}">${imgTag(clippedCloud(g, cloudLayer(g)))}</g>`); break;
      case 'noise': parts.push(`<g id="Шум" opacity="${s.noiseOpacity}">${imgTag(noiseLayer(W, H))}</g>`); break;
      default: if (g.blocks[l.id]) parts.push(`<g id="${gid(l.name)}">${svgItems(g.blocks[l.id].items)}</g>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><style>${await embeddedFonts()}</style></defs>
${parts.join('\n')}
</svg>`;
}

// ——— Просмотр и ввод на холсте ———
// Холст просмотра меньше дизайна: переводим координаты дизайна в пиксели просмотра
let viewK = 1;
function viewDraw(view) {
  const F = FORMATS[state.format];
  viewK = view.width / F.w;
  lastG = render(view.getContext('2d'), view.width, view.height, { overlay: true });
}
// Пост: фото упирается в текст. Перед жестом берём его фактическое место, во время жеста — не пускаем за границу.
function normImg() {
  const e = lastG && lastG.imgEff; if (!e) return;
  state.img.scale = e.scale; state.img.y = e.y; state.img.x = 0;
}
function clampImg() {
  const e = lastG && lastG.imgEff; if (!e || !isPost()) return;
  const im = state.img; im.x = 0;
  im.scale = Math.min(im.scale, Math.max(0.05, (1 + Math.max(im.y, 0) - e.bF) / e.unit)); // крупнее — только если фото опущено
  im.y = clamp(im.y, e.bF + e.unit * im.scale - 1, e.unit * im.scale - 0.05);
}
const toV = p => ({ x: p.x * viewK, y: p.y * viewK });
const inBox = (p, b, pad = 0) => b && p.x >= b[0] - pad && p.x <= b[2] + pad && p.y >= b[1] - pad && p.y <= b[3] + pad;

function hitAll(p) { // все объекты под точкой, сверху вниз
  const g = lastG, out = []; if (!g) return out;
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const l = state.layers[i];
    // hard light — эффект поверх изображения: клик по нему выбирает изображение, облако — из-под него или из списка
    if (!l.visible || !canMove(l) || l.type === 'cloudHL') continue;
    if (l.type === 'cloud') {
      for (let k = g.clouds.length - 1; k >= 0; k--) { const c = g.clouds[k]; if (inBox(p, [c.x + c.w * 0.15, c.y + c.h * 0.15, c.x + c.w * 0.85, c.y + c.h * 0.85])) out.push({ id: 'cloud', sub: k }); }
      continue;
    }
    const b = g.blocks[l.id]; if (b && inBox(p, b.box)) out.push({ id: l.id });
  }
  return out;
}
const hitTest = p => hitAll(p)[0] || null;

// Текущий масштаб и смещение объекта (для перетаскивания и масштаба)
function snapshotOf(s) {
  const l = s && L(s.id); if (!l) return null;
  if (s.id === 'image') { normImg(); return { ...state.img }; }
  if (s.id === 'cloud') return { ...cloudItem(s.sub || 0) };
  if (l.type === 'text') return { x: l.x, y: l.y, size: l.size };
  if (l.type === 'dim') return { a: [...l.a], b: [...l.b], size: l.size || 1 };
  if (l.type === 'callout') return { p: [...l.p], tip: [...l.tip], size: l.size || 1 };
  return { dx: l.dx || 0, dy: l.dy || 0, size: l.size || 1 };
}
function applyMove(s, s0, dx, dy) { // dx, dy — доли ширины и высоты
  const l = L(s.id); if (!l || !s0 || locked(s.id)) return;
  if (s.id === 'image') { state.img.x = isPost() ? 0 : s0.x + dx; state.img.y = s0.y + dy; clampImg(); }
  else if (s.id === 'cloud') { const o = cloudItem(s.sub || 0); o.dx = s0.dx + dx; o.dy = s0.dy + dy; }
  else if (l.type === 'text') { l.x = s0.x + dx; l.y = s0.y + dy; }
  else if (l.type === 'dim') { l.a = [s0.a[0] + dx, s0.a[1] + dy]; l.b = [s0.b[0] + dx, s0.b[1] + dy]; }
  else if (l.type === 'callout') { l.p = [s0.p[0] + dx, s0.p[1] + dy]; l.tip = [s0.tip[0] + dx, s0.tip[1] + dy]; }
  else { l.dx = s0.dx + dx; l.dy = s0.dy + dy; }
}
function applyScale(s, s0, k) {
  const l = L(s.id); if (!l || !s0 || locked(s.id)) return;
  if (s.id === 'image') { state.img.scale = clamp(s0.scale * k, 0.1, 6); clampImg(); }
  else if (s.id === 'cloud') cloudItem(s.sub || 0).s = clamp(s0.s * k, 0.1, 6);
  else l.size = clamp(s0.size * k, 0.2, 5);
}
const scaleAll = (snaps, k) => { sels.forEach((s, i) => applyScale(s, snaps[i], k)); propsSync(); };

let drag = null, pinch0 = null;
const pointer = {
  down(p) {
    const F = FORMATS[state.format], vp = toV(p), tol = 16 * Math.max(1, lastG ? lastG.W / 700 : 1);
    // ручки выделенного объекта
    if (sels.length === 1 && lastG) {
      for (const [k, h] of Object.entries(selHandles(lastG))) {
        if (Math.hypot(h[0] - vp.x, h[1] - vp.y) <= tol) {
          const box = selBoxOf(lastG, sels[0]);
          drag = { kind: k, p, s0: snapshotOf(sels[0]), c: [(box[0] + box[2]) / 2 / viewK, (box[1] + box[3]) / 2 / viewK], F };
          return true;
        }
      }
    }
    const hits = hitAll(vp);
    let hit = hits[0] || null;
    if (p.alt && hits.length > 1) { const i = hits.findIndex(h => isSel(h)); hit = hits[(i + 1) % hits.length]; } // Alt+клик — объект ниже
    let toggleOff = null;
    if (p.shift || p.mod) { // Shift+клик — добавить в выделение или убрать (убираем на отпускании, если не тянули)
      if (hit && isSel(hit)) toggleOff = hit;
      else if (hit) sels.push(hit);
    } else if (!hit) sels = [];
    else if (!isSel(hit) || p.alt) sels = [hit];
    refreshPanel();
    drag = hit && isSel(hit) ? { kind: 'move', p, F, snaps: sels.map(snapshotOf), toggleOff, moved: false } : null;
    app.requestDraw();
    return true;
  },
  move(p) {
    if (!drag) {
      if (lastG && app.view) { const h = hitTest(toV(p)); app.view.style.cursor = h ? (h.id === 'image' && isPost() ? 'ns-resize' : 'move') : 'default'; }
      return;
    }
    const { F } = drag, l = sels[0] && L(sels[0].id);
    if (drag.kind === 'move') {
      let dx = p.x - drag.p.x, dy = p.y - drag.p.y;
      if (Math.hypot(dx, dy) > 2) drag.moved = true;
      if (p.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } // строго по горизонтали или вертикали
      sels.forEach((s, i) => applyMove(s, drag.snaps[i], dx / F.w, dy / F.h));
    } else if (drag.kind === 'scale') {
      const d0 = Math.hypot(drag.p.x - drag.c[0], drag.p.y - drag.c[1]) || 1, d1 = Math.hypot(p.x - drag.c[0], p.y - drag.c[1]);
      applyScale(sels[0], drag.s0, d1 / d0); propsSync();
    } else if (drag.kind === 'a' || drag.kind === 'b') {
      let q = [p.x / F.w, p.y / F.h];
      if (p.shift) { // стрелка строго горизонтальная или вертикальная
        const o = l[drag.kind === 'a' ? 'b' : 'a'];
        if (Math.abs(p.x - o[0] * F.w) > Math.abs(p.y - o[1] * F.h)) q[1] = o[1]; else q[0] = o[0];
      }
      l[drag.kind] = q;
    } else if (drag.kind === 'tip') {
      let q = [p.x / F.w, p.y / F.h];
      if (p.shift) { const o = drag.s0.tip; if (Math.abs(q[0] - o[0]) * F.w > Math.abs(q[1] - o[1]) * F.h) q[1] = o[1]; else q[0] = o[0]; }
      l.tip = q;
    }
    app.requestDraw();
  },
  up() {
    if (drag && drag.toggleOff && !drag.moved) { sels = sels.filter(s => !same(s, drag.toggleOff)); refreshPanel(); app.requestDraw(); }
    drag = null; app.save && app.save(); app.commit && app.commit();
  },
  leave() { if (app.view) app.view.style.cursor = 'default'; },
  wheel(p, dy) {
    if (!sels.length) return false;
    scaleAll(sels.map(snapshotOf), Math.exp(-dy * 0.0015)); app.requestDraw(); return true;
  },
  pinch(ratio, phase) {
    if (!sels.length) return false;
    if (phase === 'start') { pinch0 = sels.map(snapshotOf); drag = null; return true; }
    if (pinch0) { scaleAll(pinch0, ratio); app.requestDraw(); }
    if (phase === 'end') { pinch0 = null; app.commit && app.commit(); }
    return true;
  },
};

// Клавиши макета: Esc — снять выделение, Delete — удалить вставку, стрелки — сдвиг (с Shift — крупнее), Ctrl+A — всё, Ctrl+' — сетка
function onKey(e) {
  if (!app || app.current !== 'layout') return;
  const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === 'Quote') { e.preventDefault(); setGrid(!showGrid); return; }
  if (mod && e.code === 'KeyA') { e.preventDefault(); sels = state.layers.filter(l => l.visible && canMove(l) && l.type !== 'cloudHL' && l.type !== 'cloud' && lastG && lastG.blocks[l.id]).map(l => ({ id: l.id })); refreshPanel(); app.requestDraw(); return; }
  if (e.key === 'Escape' && sels.length) { sels = []; refreshPanel(); app.requestDraw(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && sels.length) {
    const rm = sels.filter(s => { const l = L(s.id); return l && REMOVABLE.has(l.type); });
    if (rm.length) { e.preventDefault(); rm.forEach(s => removeLayer(s.id)); }
    return;
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && sels.length) {
    e.preventDefault(); const F = FORMATS[state.format], st = e.shiftKey ? 10 : 1, [ax, ay] = arrows[e.key];
    sels.forEach(s => applyMove(s, snapshotOf(s), ax * st / F.w, ay * st / F.h));
    app.requestDraw();
  }
}
export function setGrid(on) {
  showGrid = !!on; try { localStorage.setItem('efir-layout-grid', showGrid ? '1' : '0'); } catch { /* приватный режим */ }
  if (gridCtl) gridCtl.sync(); app && app.requestDraw();
}

const exportTarget = () => {
  const F = FORMATS[state.format];
  return {
    name: () => `efir_${state.format}_${(state.title || 'layout').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '_').slice(0, 24)}`,
    size: () => ({ w: F.w, h: F.h, mm: F.mm }),
    render: async scale => { const c = makeCanvas(F.w * scale, F.h * scale); render(c.getContext('2d'), c.width, c.height); return c; },
    svg: toSVG,
  };
};

// ——— Операции со слоями (для панели и API) ———
export function addLayer(type, opts = {}) {
  const n = state.nextId++;
  const count = state.layers.filter(l => l.type === type).length + 1;
  const presets = {
    text: { name: `Текст ${count + 1}`, content: 'Подпись: текст', x: 0.08, y: 0.55, w: 0.42, size: 1 },
    dim: { name: `Измерительная стрелка ${count}`, a: [0.12, 0.45], b: [0.12, 0.85], label: '', dashed: true, ticks: true, flip: false, size: 1 },
    callout: { name: `Сноска ${count}`, p: [0.62, 0.5], tip: [0.5, 0.66], text: 'Автор:\nИмя Фамилия', size: 1 },
  };
  const l = { id: `${type}${n}`, type, visible: true, ...presets[type], ...opts };
  const noiseIdx = state.layers.findIndex(x => x.type === 'noise');
  state.layers.splice(noiseIdx >= 0 ? noiseIdx : state.layers.length, 0, l);
  sels = [{ id: l.id }];
  refreshPanel(); app && app.requestDraw();
  return l;
}
export function removeLayer(id) {
  const i = state.layers.findIndex(l => l.id === id);
  if (i < 0 || !REMOVABLE.has(state.layers[i].type)) return false;
  state.layers.splice(i, 1); sels = sels.filter(x => x.id !== id);
  refreshPanel(); app && app.requestDraw(); return true;
}
export function moveLayer(id, dir) { // dir: +1 выше, -1 ниже
  const i = state.layers.findIndex(l => l.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= state.layers.length) return;
  [state.layers[i], state.layers[j]] = [state.layers[j], state.layers[i]];
  refreshPanel(); app && app.requestDraw();
}
export function selectLayer(id, sub = 0, add = false) {
  const l = L(id);
  if (l && locked(id)) { toast('В постах шапка, заголовок и подзаголовок стоят по шаблону. Снять ограничения — «Продвинутые настройки» внизу панели', 4500); return; }
  const h = l && MOVABLE.has(l.type) ? { id: l.type === 'cloudHL' ? 'cloud' : id, sub } : null;
  if (add && h) sels = isSel(h) ? sels.filter(x => !same(x, h)) : [...sels, h];
  else sels = h ? [h] : [];
  refreshPanel(); app && app.requestDraw();
}

// ——— Панель ———
let layersBox, propsBox, panelRoot, gridCtl = null;
// Прокси, чтобы переключатели в «Шаблоне» управляли видимостью слоёв
const gridFlag = { get on() { return showGrid; }, set on(v) { showGrid = !!v; } };
const flags = {
  get header() { return vis('header'); }, set header(v) { L('header').visible = v; },
  get blueprint() { return vis('blueprint'); }, set blueprint(v) { L('blueprint').visible = v; },
  get noise() { return vis('noise'); }, set noise(v) { L('noise').visible = v; },
};

function refreshPanel() {
  if (!layersBox) return;
  layersBox.innerHTML = '';
  [...state.layers].reverse().forEach(l => {
    const on = sels.some(x => x.id === l.id || (x.id === 'cloud' && l.id === 'cloudHL'));
    const rowEl = el('div', { class: 'layer' + (on ? ' on' : '') + (l.visible ? '' : ' off') },
      el('button', { type: 'button', class: 'eye', title: l.visible ? 'Скрыть' : 'Показать', onclick: () => { l.visible = !l.visible; refreshPanel(); app.requestDraw(); } }, l.visible ? '●' : '○'),
      el('button', { type: 'button', class: 'lname', title: locked(l.id) ? 'Стоит по шаблону поста' : 'Shift+клик — добавить к выделению', onclick: e => selectLayer(l.id, 0, e.shiftKey || e.ctrlKey || e.metaKey) }, el('i', {}, locked(l.id) ? '🔒' : TYPE_ICON[l.type] || '·'), l.name),
      el('button', { type: 'button', class: 'lbtn', title: 'Выше', onclick: () => moveLayer(l.id, +1) }, '↑'),
      el('button', { type: 'button', class: 'lbtn', title: 'Ниже', onclick: () => moveLayer(l.id, -1) }, '↓'),
      REMOVABLE.has(l.type) ? el('button', { type: 'button', class: 'lbtn', title: 'Удалить', onclick: () => removeLayer(l.id) }, '×') : el('span', { class: 'lbtn ph' }));
    layersBox.append(rowEl);
  });
  buildProps();
  panelRoot && syncAll(panelRoot);
}

let propCtls = [];
const imgSlider = () => { clampImg(); panelRoot && syncAll(panelRoot); app.requestDraw(); };
function propsSync() { propCtls.forEach(c => c.sync && c.sync()); }
function buildProps() {
  propsBox.innerHTML = ''; propCtls = [];
  const redraw = () => app.requestDraw();
  const add = (...c) => { c.forEach(x => x && (propCtls.push(x), propsBox.append(x))); };
  if (!sels.length) { propsBox.append(hint('Нажмите на элемент на холсте или в списке. Тяните, чтобы переместить, с Shift — строго по горизонтали или вертикали. Shift+клик — выделить несколько; Alt+клик — объект ниже (например, облако под фото). Синий квадрат в углу, колесо мыши или два пальца — масштаб.' + (isPost() ? ' В постах шапка, заголовок и подзаголовок стоят по шаблону, фото двигается только вверх-вниз и не заходит на уровень текста. Снять ограничения — «Продвинутые настройки» внизу панели.' : ''))); return; }
  if (sels.length > 1) {
    propsBox.append(el('div', { class: 'props-title' }, `Выделено объектов: ${sels.length}`),
      hint('Тяните любой из них — двигаются все; с Shift — строго по горизонтали или вертикали. Колесо мыши или два пальца — масштаб каждого. Стрелки — сдвиг на 1 px, с Shift — на 10 px. Shift+клик — убрать объект из выделения.'));
    return;
  }
  const sel = sels[0], l = L(sel.id);
  propsBox.append(el('div', { class: 'props-title' }, sel.id === 'cloud' ? `Облако ${(sel.sub || 0) + 1}` : l.name));
  if (sel.id === 'image') add(slider('Масштаб', state.img, 'scale', 0.1, 4, 0.01, imgSlider), button('Сбросить положение', () => { Object.assign(state.img, { scale: 1, x: 0, y: 0 }); propsSync(); redraw(); }, 'ghost'),
    isPost() ? hint('В посте фото двигается только по вертикали и не поднимается выше красной линии — низа шапки, заголовка и подзаголовка.') : null);
  else if (sel.id === 'cloud') {
    const o = cloudItem(sel.sub || 0);
    add(slider('Масштаб облака', o, 's', 0.1, 4, 0.01, redraw), button('Сбросить облако', () => { Object.assign(o, { dx: 0, dy: 0, s: 1 }); propsSync(); redraw(); }, 'ghost'));
  } else if (l.type === 'text') {
    add(text('Текст', l, 'content', redraw, { multiline: true }), slider('Размер', l, 'size', 0.2, 5, 0.01, redraw), slider('Ширина колонки', l, 'w', 0.1, 0.95, 0.01, redraw, v => Math.round(v * 100) + '%'),
      hint('Строки «Подпись: значение» получают жирную подпись.'));
  } else if (l.type === 'dim') {
    add(text('Подпись', l, 'label', redraw), toggle('Пунктир', l, 'dashed', redraw), toggle('Засечки на концах', l, 'ticks', redraw), toggle('Подпись с другой стороны', l, 'flip', redraw), slider('Размер стрелок и подписи', l, 'size', 0.3, 3, 0.01, redraw),
      hint('Тяните белые кружки, чтобы задать концы стрелки.'));
  } else if (l.type === 'callout') {
    add(text('Текст сноски', l, 'text', redraw, { multiline: true }), slider('Размер', l, 'size', 0.3, 3, 0.01, redraw), hint('Белый кружок — остриё стрелки. Тяните сноску, чтобы переставить текст.'));
  } else {
    add(slider('Размер', l, 'size', 0.2, 5, 0.01, redraw), button('Вернуть на место', () => { l.dx = 0; l.dy = 0; l.size = 1; propsSync(); redraw(); }, 'ghost'));
  }
}

export function buildPanel(root, appRef) {
  app = appRef; panelRoot = root;
  document.addEventListener('keydown', onKey);
  const redraw = () => app.requestDraw();
  const cc = state.cloud;
  layersBox = el('div', { class: 'layers' }); propsBox = el('div', { class: 'props' });
  const advanced = section('Продвинутые настройки',
    toggle('Ограничения шаблона поста', state, 'postLock', () => { sels = sels.filter(x => !locked(x.id)); refreshPanel(); redraw(); }),
    hint('Для Instagram и квадрата: шапка, заголовок и подзаголовок стоят по шаблону, фото двигается только по вертикали и не поднимается до уровня текста. Выключите, чтобы двигать и масштабировать всё свободно. Включите обратно — элементы вернутся на места по шаблону.'),
  );
  advanced.classList.add('collapsed', 'advanced');
  root.append(
    section('Шаблон',
      segmented('Носитель', state, 'format', Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, v.name.split(' (')[0]])), () => { const F = FORMATS[state.format]; sels = sels.filter(x => !locked(x.id)); app.setDesignSize(F.w, F.h); refreshPanel(); }),
      segmented('Стиль', state, 'style', { headline: 'Заголовок', card: 'Карточка' }, redraw),
      select('Направление (облако)', state, 'direction', Object.fromEntries(Object.entries(DIRECTIONS).map(([k, v]) => [k, v.name])), redraw),
      toggle('Шапка: знак, место, дата, лого лицея (без неё макет поднимается)', flags, 'header', () => { refreshPanel(); redraw(); }),
      toggle('Чертёжная разметка у изображения', flags, 'blueprint', () => { refreshPanel(); redraw(); }),
      (gridCtl = toggle('Сетка поверх макета (Ctrl+\') — в экспорт не попадает', gridFlag, 'on', () => setGrid(gridFlag.on))),
    ),
    section('Слои',
      layersBox,
      el('div', { class: 'row' },
        button('+ Текст', () => addLayer('text')),
        button('+ Стрелка', () => addLayer('dim')),
        button('+ Сноска', () => addLayer('callout'))),
      propsBox,
    ),
    section('Текст',
      text('Главный заголовок', state, 'title', redraw, { multiline: true, rows: 2 }),
      hint('В стиле «Заголовок» текст набирается капсом и растягивается на ширину. Новая строка — Enter.'),
      text('Подзаголовок', state, 'subtitle', redraw),
      text('Основной текст', state, 'details', redraw, { multiline: true, placeholder: 'Автор: Артем Сорока\nНаправление: Инженерия' }),
      hint('Строки «Подпись: значение» получают жирную подпись. Ещё блок текста — «+ Текст» в слоях.'),
      row(text('Место', state, 'place', redraw), text('Дата', state, 'date', redraw)),
      text('Подпись размерной линии (чертёжная разметка)', state, 'dimLabel', redraw),
    ),
    section('Изображение',
      row(button('Загрузить', async () => { const f = await pickFile(); if (!f) return; busy(true, 'Открываю…'); await setImage(await fileToDataURL(f)); busy(false); }),
        button('✂ Вырезать фон', async () => { if (!image) return toast('Сначала загрузите изображение'); await app.modules.photo.setSource(image, 'layout_image'); app.switchTab('photo'); toast('Вырежьте фон и нажмите «Отправить в макет»', 4000); }),
        button('Паттерн', async () => { const c = pattern.renderToCanvas(pattern.state.w, pattern.state.h, { transparent: true }); await setImage(c); toast('Паттерн поставлен как изображение'); }),
        button('Убрать', clearImage, 'ghost')),
      slider('Масштаб', state.img, 'scale', 0.1, 4, 0.01, imgSlider),
      hint('Фото и облака двигаются раздельно.'),
    ),
    section('Облака',
      segmented('Источник', cc, 'mode', { auto: 'Авто по направлению', custom: 'Из редактора облаков' }, () => {
        if (cc.mode === 'custom' && !cc.mesh) { cc.mode = 'auto'; syncAll(root); toast('Сначала нажмите «Отправить в макет» во вкладке «Облака»', 4000); }
        redraw();
      }),
      slider('Количество', cc, 'count', 1, 6, 1, redraw),
      row(button('+ Облако', () => addCloud(+1)), button('− Облако', () => addCloud(-1), 'ghost')),
      slider('Размер всех облаков', cc, 'scale', 0.3, 2.5, 0.01, redraw),
      slider('Мягкость', cc, 'soft', 0, 1, 0.01, redraw),
      slider('Сила hard light', cc, 'hard', 0, 1, 0.01, redraw, v => Math.round(v * 100) + '%'),
      row(button('🎲 Другие облака', () => {
        cc.seed = Math.floor(Math.random() * 1e5);
        if (cc.mode === 'custom') { // форма из редактора облаков одна — для новых форм переходим на «Авто», облако из редактора сохраняется
          cc.mode = 'auto'; syncAll(root);
          toast('Источник — «Авто по направлению». Облако из редактора сохранено: вернуть — «Из редактора облаков»', 5000);
        }
        redraw();
      }, 'primary'), button('Сбросить положение', () => { cc.x = 0; cc.y = 0; cc.items = []; propsSync(); redraw(); }, 'ghost')),
      hint('Облака не зависят от фото: двигаете фото — облака остаются на месте. Каждое облако выделяется на холсте (под фото — Alt+клик или в списке слоёв), тянется и масштабируется отдельно.'),
    ),
    section('Фон и шум',
      segmented('Техфон', state, 'bg', { none: 'Нет', grid: 'Сетка', mm: 'Миллиметровка', stars: 'Звёзды' }, redraw),
      slider('Видимость техфона', state, 'bgOpacity', 0, 1, 0.01, redraw, v => Math.round(v * 100) + '%'),
      toggle('Техфон затухает к краям', state, 'bgFade', redraw),
      toggle('Плёночный шум', flags, 'noise', () => { refreshPanel(); redraw(); }),
      slider('Сила шума', state, 'noiseOpacity', 0, 0.3, 0.005, redraw, v => (v * 100).toFixed(1) + '%'),
    ),
    exportSection(exportTarget, { svgNote: 'SVG: слои в том же порядке, что и в панели. Текст живой (шрифты вшиты), знак, лого лицея, стрелки и сноски — вектор; облака, фото и шум — растр. PDF — растр, A4 в мм.' }),
    advanced,
  );
  refreshPanel();
}

export const refresh = () => refreshPanel();
// Добавить или убрать облако; новое сразу выделено рамкой, чтобы было видно, где оно
export function addCloud(d = 1) {
  const c = state.cloud, n = clamp(c.count + d, 1, 6);
  if (n === c.count) { toast(d > 0 ? 'Больше шести облаков не помещается' : 'Одно облако остаётся всегда', 2500); return; }
  c.count = n; c.items.length = Math.min(c.items.length, n);
  if (!vis('cloud')) { const l = L('cloud'); if (l) l.visible = true; }
  sels = d > 0 ? [{ id: 'cloud', sub: n - 1 }] : sels.filter(x => x.id !== 'cloud' || (x.sub || 0) < n);
  panelRoot && syncAll(panelRoot); refreshPanel(); app && app.requestDraw();
}
export const selection = () => sels.map(x => ({ ...x }));
export const geometryNow = () => lastG && { barrier: lastG.barrier, img: lastG.img && { ...lastG.img.ob }, clouds: lastG.clouds.map(c => ({ x: c.x, y: c.y, w: c.w, h: c.h })), blocks: Object.fromEntries(Object.entries(lastG.blocks).map(([k, b]) => [k, b.box])), W: lastG.W, H: lastG.H };

// Миграция проектов v0.1 (флаги header/blueprint/noise/below/above → слои)
function migrate(o) {
  if (o.layers) return o;
  const layers = BASE_LAYERS();
  const set = (id, v) => { if (v !== undefined) layers.find(l => l.id === id).visible = !!v; };
  set('header', o.header); set('blueprint', o.blueprint); set('noise', o.noise);
  if (o.cloud) { set('cloud', o.cloud.below); set('cloudHL', o.cloud.above); if (o.cloud.mode === 'editor') o.cloud.mode = 'auto'; }
  return { ...o, layers };
}

export const module = {
  id: 'layout', title: 'Макет', icon: '▣',
  get size() { const F = FORMATS[state.format]; return { w: F.w, h: F.h }; },
  buildPanel, draw: viewDraw, pointer, exportTarget, setImage, init, setCloudMesh,
  serialize: () => JSON.parse(JSON.stringify(state)),
  load(o) {
    o = migrate(o);
    if (o.date === '17.01.2027') o = { ...o, date: FESTIVAL.date }; // дата фестиваля перенесена на 16.01.2027
    const { header, blueprint, noise, drag, img, cloud, ...rest } = o; void header; void blueprint; void noise; void drag;
    // img и cloud обновляем на месте: к этим объектам привязаны ползунки и кнопки панели
    Object.assign(state, rest);
    Object.assign(state.img, img || {});
    Object.assign(state.cloud, cloud || {}, { items: (cloud && cloud.items) || [] });
    if (!state.layers.find(l => l.id === 'noise')) state.layers = BASE_LAYERS();
    sels = sels.filter(x => L(x.id)); refreshPanel(); app && app.requestDraw();
  },
  hasImage: () => !!image,
  // для общей отмены: картинка не входит в serialize, поэтому храним ссылку на неё
  historyExtra: () => ({ image, imageBox }),
  restoreExtra(x) { image = x ? x.image : null; imageBox = x ? x.imageBox : null; },
};
