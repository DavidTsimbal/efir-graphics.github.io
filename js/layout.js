// Макеты по шаблону: на вход текст и (опционально) главное изображение.
// Слои: чёрный фон → техфон → облака → изображение → облака в hard light (по форме изображения) → текст/разметка → шум
import { LOGO, FORMATS, DIRECTIONS, FESTIVAL } from './brand.js';
import { el, section, slider, select, segmented, toggle, text, button, hint, row, toast, busy } from './ui.js';
import { rng, makeCanvas, loadImage, pickFile, fileToDataURL, noiseCanvas, esc } from './util.js';
import { generateMesh, renderCloud, getMesh } from './mesh.js';
import { exportSection } from './exporter.js';
import * as pattern from './pattern.js';

export const state = {
  format: 'insta', style: 'headline', direction: 'phys',
  title: 'Спикер', subtitle: 'Генадий Павлюк', details: '',
  header: true, place: FESTIVAL.place, date: FESTIVAL.date,
  blueprint: false, dimLabel: '',
  img: { scale: 1, x: 0, y: 0 },
  cloud: { mode: 'auto', count: 1, seed: 11, scale: 1, x: 0, y: 0, soft: 0.35, hard: 0.6, below: true, above: true },
  bg: 'grid', bgOpacity: 0.22, bgFade: true, noise: true, noiseOpacity: 0.125,
  drag: 'image',
};

let image = null, imageBox = null; // канвас изображения и bbox непрозрачной части (доли)
let app, lyceumImg = null, lyceumSVG = '';
const measure = makeCanvas(10, 10).getContext('2d');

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
  state.img = { scale: 1, x: 0, y: 0 };
  app && app.requestDraw();
}
export const getImage = () => image;
export const clearImage = () => { image = null; imageBox = null; app && app.requestDraw(); };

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

// ——— Геометрия макета (общая для Canvas и SVG) ———
function geometry(W, H) {
  const s = state, S = Math.min(W, H), m = S * 0.05, wide = W > H * 1.2;
  const items = []; // {type:'text', x,y,str,font,size,weight,fam,anchor} | {type:'line',...} | {type:'logo'} | {type:'lyceum'}
  let y = m;
  if (s.header) {
    const lh = S * 0.052;
    items.push({ type: 'logo', x: m, y: m, h: lh });
    const fs = S * 0.026, by = m + lh / 2 + fs * 0.36;
    items.push({ type: 'text', x: W * (wide ? 0.3 : 0.232), y: by, str: s.place, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' });
    items.push({ type: 'text', x: W * (wide ? 0.62 : 0.597), y: by, str: s.date, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' });
    items.push({ type: 'lyceum', x: W - m - lh, y: m, h: lh });
    y = m + lh + m * 1.3;
  }
  const textW0 = wide ? W * 0.5 - m : W - 2 * m;
  const tx = m;
  let imgTop;
  if (s.style === 'headline') {
    const lines = s.title.toUpperCase().split('\n').filter(l => l.trim());
    if (lines.length) {
      const maxW = wide ? textW0 : W - 2 * m * 1.6;
      const longest = Math.max(...lines.map(l => textW(l, font(900, 100, 'Unbounded'))));
      let size = Math.min(maxW * 100 / longest, S * (wide ? 0.16 : 0.2));
      const ch = capHeight(size);
      y += 0;
      lines.forEach((l, i) => items.push({ type: 'text', x: wide ? tx : W / 2, y: y + ch + i * size * 1.02, str: l, size, weight: 900, fam: 'Unbounded', anchor: wide ? 'start' : 'middle' }));
      y += ch + (lines.length - 1) * size * 1.02 + S * 0.045;
    }
    if (s.subtitle.trim()) {
      const fs = S * 0.043, f = font(400, fs, 'Unbounded');
      const ls = wrap(s.subtitle, f, wide ? textW0 : W - 2 * m * 2);
      ls.forEach((l, i) => items.push({ type: 'text', x: wide ? tx : W / 2, y: y + fs * 0.8 + i * fs * 1.2, str: l, size: fs, weight: 400, fam: 'Unbounded', anchor: wide ? 'start' : 'middle' }));
      y += fs * 0.8 + (ls.length - 1) * fs * 1.2 + S * 0.04;
    }
    imgTop = wide ? (s.header ? m * 2.5 + S * 0.052 : m) : y;
    if (s.details.trim() && !s.blueprint) {
      const dl = detailItems(s.details, wide ? tx : m, wide ? y + S * 0.01 : H - m * 1.2, wide ? textW0 : W * 0.42, S, wide ? 'top' : 'bottom', H);
      items.push(...dl.items);
    }
  } else { // card
    if (s.title.trim()) {
      const fs = S * (wide ? 0.065 : 0.075), f = font(400, fs, 'Unbounded');
      const ls = wrap(s.title, f, textW0);
      ls.forEach((l, i) => items.push({ type: 'text', x: tx, y: y + capHeight(fs) * 1.02 + i * fs * 1.15, str: l, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' }));
      y += capHeight(fs) + (ls.length - 1) * fs * 1.15 + S * 0.045;
    }
    if (s.subtitle.trim()) {
      const fs = S * 0.036, f = font(400, fs, 'Unbounded');
      const ls = wrap(s.subtitle, f, textW0);
      ls.forEach((l, i) => items.push({ type: 'text', x: tx, y: y + fs * 0.8 + i * fs * 1.2, str: l, size: fs, weight: 400, fam: 'Unbounded', anchor: 'start' }));
      y += fs * 0.8 + (ls.length - 1) * fs * 1.2 + S * 0.035;
    }
    if (s.details.trim()) {
      const dl = detailItems(s.details, tx, y, wide ? textW0 : W * 0.5, S, 'top', H);
      items.push(...dl.items); y = dl.bottom + S * 0.02;
    }
    imgTop = wide ? m : Math.max(y, H * 0.36);
  }

  // область и прямоугольник изображения
  let img = null;
  if (image) {
    const box = wide ? { x: W * 0.48, y: imgTop, w: W * 0.52, h: H - imgTop } : { x: 0, y: imgTop, w: W, h: H - imgTop };
    const ob = imageBox, ow = (ob.x1 - ob.x0) * image.width, oh = (ob.y1 - ob.y0) * image.height;
    // вписываем непрозрачную часть: по высоте области, но не шире 92% области
    const k = Math.min(box.h * 0.98 / oh, box.w * 0.92 / ow) * s.img.scale;
    const iw = image.width * k, ih = image.height * k;
    const cx = box.x + box.w / 2 + s.img.x * W, bottom = H + s.img.y * H;
    const x = cx - (ob.x0 + ob.x1) / 2 * iw, yy = bottom - ob.y1 * ih;
    img = { x, y: yy, w: iw, h: ih, ob: { x0: x + ob.x0 * iw, y0: yy + ob.y0 * ih, x1: x + ob.x1 * iw, y1: yy + ob.y1 * ih }, box };
  }

  // чертёжная разметка
  if (s.blueprint && img) {
    const lw = Math.max(1, S / 540), b = img.ob;
    items.push({ type: 'line', pts: [[m, b.y0], [W - m, b.y0]], w: lw });
    items.push({ type: 'line', pts: [[m, b.y1 - lw], [W - m, b.y1 - lw]], w: lw });
    const dx = m + S * 0.055;
    items.push({ type: 'line', pts: [[dx, b.y0 + S * 0.02], [dx, b.y1 - S * 0.02]], w: lw * 1.5, dash: [S * 0.025, S * 0.018] });
    items.push({ type: 'arrow', x: dx, y: b.y0 + lw, dir: 'up', s: S * 0.022 });
    items.push({ type: 'arrow', x: dx, y: b.y1 - lw * 2, dir: 'down', s: S * 0.022 });
    if (s.dimLabel.trim()) items.push({ type: 'text', x: dx - S * 0.03, y: (b.y0 + b.y1) / 2, str: s.dimLabel, size: S * 0.026, weight: 400, fam: 'Ubuntu Mono', anchor: 'middle', rotate: -90 });
    if (s.details.trim()) {
      // выноска с той стороны, где больше места
      const spaceR = W - m - b.x1, spaceL = b.x0 - (m + S * 0.1);
      const right = spaceR >= spaceL;
      const colW = S * 0.25;
      const bx = right ? Math.min(W - m - colW, Math.max(b.x1 - S * 0.05, W * 0.66)) : Math.max(m + S * 0.1, Math.min(b.x0 + S * 0.05 - colW, W * 0.34 - colW));
      const dl = detailItems(s.details, bx, b.y0 + (b.y1 - b.y0) * 0.22, colW, S, 'top', H, true);
      items.push(...dl.items);
      const y0 = dl.bottom + S * 0.05;
      const p0 = right ? [bx + S * 0.1, y0] : [bx + colW * 0.4, y0], p1 = right ? [bx - S * 0.005, y0] : [bx + colW * 0.4 + S * 0.105, y0];
      const tip = right ? [Math.min(b.x1 - S * 0.06, bx - S * 0.09), y0 + S * 0.09] : [Math.max(b.x0 + S * 0.06, p1[0] + S * 0.09), y0 + S * 0.09];
      items.push({ type: 'line', pts: [p0, p1, tip], w: lw * 1.5 });
      items.push({ type: 'arrow', x: tip[0], y: tip[1], dir: Math.atan2(tip[1] - p1[1], tip[0] - p1[0]), s: S * 0.022 });
    }
  }

  // облака
  const clouds = cloudRects(W, H, S, img, imgTop);
  return { W, H, S, m, items, img, clouds, wide };
}

function detailItems(str, x, y, maxW, S, anchor, H, compact = false) {
  const fs = S * (compact ? 0.022 : 0.024), lh = fs * 1.3;
  const fb = font(700, fs, 'Ubuntu Mono'), fr = font(400, fs, 'Ubuntu Mono');
  const rows = [];
  for (const raw of str.split('\n')) {
    if (!raw.trim()) { rows.push(null); continue; }
    const mm = raw.match(/^([^:]{1,40}:)\s*(.*)$/);
    if (mm) {
      const lw = textW(mm[1] + ' ', fb);
      if (compact) { rows.push([{ str: mm[1], f: 'b', dx: 0 }]); wrap(mm[2], fr, maxW).forEach(l => rows.push([{ str: l, f: 'r', dx: 0 }])); }
      else {
        const vl = wrap(mm[2], fr, Math.max(maxW - lw, maxW * 0.4));
        rows.push([{ str: mm[1], f: 'b', dx: 0 }, { str: vl[0] || '', f: 'r', dx: lw }]);
        vl.slice(1).forEach(l => rows.push([{ str: l, f: 'r', dx: 0 }]));
      }
    } else wrap(raw, fr, maxW).forEach(l => rows.push([{ str: l, f: 'r', dx: 0 }]));
  }
  const total = rows.length * lh;
  let yy = anchor === 'bottom' ? y - total + fs : y + fs;
  const items = [];
  for (const r of rows) {
    if (r) r.forEach(seg => items.push({ type: 'text', x: x + seg.dx, y: yy, str: seg.str, size: fs, weight: seg.f === 'b' ? 700 : 400, fam: 'Ubuntu Mono', anchor: 'start' }));
    yy += r ? lh : lh * (compact ? 0.6 : 0.9);
  }
  return { items, bottom: yy - lh + fs * 0.3 };
}

function cloudRects(W, H, S, img, imgTop) {
  const c = state.cloud, r = rng(c.seed);
  const out = [];
  const base = S * 0.95 * c.scale;
  const cx0 = img ? (img.ob.x0 + img.ob.x1) / 2 : W / 2;
  const cy0 = img ? img.ob.y0 + (img.ob.y1 - img.ob.y0) * 0.35 : (imgTop + H) / 2;
  for (let i = 0; i < c.count; i++) {
    const w = base * (i ? 0.55 + r() * 0.3 : 1), h = w * (0.9 + r() * 0.25);
    let cx = cx0, cy = cy0;
    if (i) { const a = r() * Math.PI * 2; cx = cx0 + Math.cos(a) * S * (0.35 + r() * 0.2); cy = cy0 + Math.sin(a) * S * (0.3 + r() * 0.2); }
    out.push({ x: cx - w / 2 + c.x * W, y: cy - h / 2 + c.y * H, w, h, rot: (r() - 0.5) * 0.8, seed: c.seed * 31 + i * 7 });
  }
  return out;
}

// ——— Растровые слои с кэшем ———
const cache = { cloudKey: '', cloud: null, noiseKey: '', noise: null, bgKey: '', bg: null };
function cloudLayer(g) {
  const c = state.cloud, d = DIRECTIONS[state.direction];
  const key = JSON.stringify([g.W, g.H, c, state.direction, g.clouds, c.mode === 'editor' ? JSON.stringify(getMesh().nodes) : 0]);
  if (cache.cloudKey === key) return cache.cloud;
  const L = makeCanvas(g.W, g.H), x = L.getContext('2d');
  for (const cr of g.clouds) {
    const mesh = c.mode === 'editor' ? getMesh() : generateMesh({ shape: d.shape, palette: d.palette, seed: cr.seed, rows: 6, cols: 6, aspect: cr.w / cr.h });
    const pad = 1.3, cw = cr.w * pad, ch = cr.h * pad;
    const cv = renderCloud(mesh, cw, ch, c.soft * Math.min(cw, ch) * 0.08);
    x.save(); x.translate(cr.x + cr.w / 2, cr.y + cr.h / 2); x.rotate(cr.rot); x.drawImage(cv, -cw / 2, -ch / 2); x.restore();
  }
  cache.cloudKey = key; cache.cloud = L;
  return L;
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
    if (state.bg === 'grid') { // крестики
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
  if (s.bg !== 'none') { ctx.globalAlpha = s.bgOpacity; ctx.drawImage(bgLayer(g, g.img), 0, 0); ctx.globalAlpha = 1; }
  const cl = (s.cloud.below || (s.cloud.above && image)) ? cloudLayer(g) : null;
  if (s.cloud.below) ctx.drawImage(cl, 0, 0);
  if (image) {
    ctx.drawImage(image, g.img.x, g.img.y, g.img.w, g.img.h);
    if (s.cloud.above && s.cloud.hard > 0) {
      ctx.globalCompositeOperation = 'hard-light'; ctx.globalAlpha = s.cloud.hard;
      ctx.drawImage(clippedCloud(g, cl), 0, 0);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
  }
  drawItems(ctx, g);
  if (s.noise) { ctx.globalAlpha = s.noiseOpacity; ctx.drawImage(noiseLayer(W, H), 0, 0); ctx.globalAlpha = 1; }
  if (overlay && image && s.drag === 'image') { ctx.strokeStyle = 'rgba(80,130,255,.7)'; ctx.setLineDash([8, 6]); ctx.lineWidth = Math.max(1, W / 600); const b = g.img.ob; ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); }
  if (overlay && s.drag === 'cloud') { ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.setLineDash([8, 6]); ctx.lineWidth = Math.max(1, W / 600); g.clouds.forEach(c => ctx.strokeRect(c.x, c.y, c.w, c.h)); }
  ctx.restore();
  return g;
}

function drawItems(ctx, g) {
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
  for (const it of g.items) {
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
      const a = it.dir === 'up' ? -Math.PI / 2 : it.dir === 'down' ? Math.PI / 2 : it.dir;
      ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-it.s, -it.s * 0.45); ctx.lineTo(-it.s, it.s * 0.45); ctx.closePath(); ctx.fill(); ctx.restore();
    }
  }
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
async function toSVG(scale) {
  const W = Math.round(FORMATS[state.format].w * scale), H = Math.round(FORMATS[state.format].h * scale);
  const g = geometry(W, H), s = state, f = n => +n.toFixed(2);
  const parts = [`<rect width="${W}" height="${H}" fill="#000"/>`];
  const imgTag = (c, extra = '') => `<image x="0" y="0" width="${W}" height="${H}" ${extra} xlink:href="${c.toDataURL('image/png')}"/>`;
  if (s.bg !== 'none') parts.push(`<g id="Техфон" opacity="${s.bgOpacity}">${imgTag(bgLayer(g, g.img))}</g>`);
  const cl = cloudLayer(g);
  if (s.cloud.below) parts.push(`<g id="Облака">${imgTag(cl)}</g>`);
  if (image) {
    parts.push(`<g id="Изображение"><image x="${f(g.img.x)}" y="${f(g.img.y)}" width="${f(g.img.w)}" height="${f(g.img.h)}" xlink:href="${image.toDataURL('image/png')}"/></g>`);
    if (s.cloud.above && s.cloud.hard > 0) parts.push(`<g id="Облака_hard_light" style="mix-blend-mode:hard-light" opacity="${s.cloud.hard}">${imgTag(clippedCloud(g, cl))}</g>`);
  }
  const t = [];
  for (const it of g.items) {
    if (it.type === 'text') {
      const fam = it.fam === 'Unbounded' ? `Unbounded, 'Unbounded ${it.weight === 900 ? 'Black' : 'Regular'}'` : `'Ubuntu Mono'`;
      const tr = it.rotate ? ` transform="rotate(${it.rotate} ${f(it.x)} ${f(it.y)})"` : '';
      const dy = it.rotate ? it.size * 0.3 : 0;
      t.push(`<text x="${f(it.x)}" y="${f(it.y + dy)}" font-family="${fam}" font-weight="${it.weight}" font-size="${f(it.size)}" text-anchor="${it.anchor}" fill="#fff"${tr}>${esc(it.str)}</text>`);
    } else if (it.type === 'logo') {
      const k = it.h / LOGO.h;
      t.push(`<g id="Знак" fill="#fff">${LOGO.dots.map(([x, y, r]) => `<circle cx="${f(it.x + x * k)}" cy="${f(it.y + y * k)}" r="${f(r * k)}"/>`).join('')}</g>`);
    } else if (it.type === 'lyceum') {
      t.push(lyceumSVG.replace(/<svg([^>]*)width="59" height="59"/, `<svg id="Лого_лицея"$1x="${f(it.x)}" y="${f(it.y)}" width="${f(it.h)}" height="${f(it.h)}"`));
    } else if (it.type === 'line') {
      t.push(`<polyline points="${it.pts.map(p => p.map(f).join(',')).join(' ')}" fill="none" stroke="#fff" stroke-width="${f(it.w)}"${it.dash ? ` stroke-dasharray="${it.dash.map(f).join(' ')}"` : ''}/>`);
    } else if (it.type === 'arrow') {
      const a = it.dir === 'up' ? -90 : it.dir === 'down' ? 90 : it.dir * 180 / Math.PI;
      t.push(`<polygon points="0,0 ${f(-it.s)},${f(-it.s * 0.45)} ${f(-it.s)},${f(it.s * 0.45)}" fill="#fff" transform="translate(${f(it.x)} ${f(it.y)}) rotate(${f(a)})"/>`);
    }
  }
  parts.push(`<g id="Текст_и_разметка">${t.join('\n')}</g>`);
  if (s.noise) parts.push(`<g id="Шум" opacity="${s.noiseOpacity}">${imgTag(noiseLayer(W, H))}</g>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><style>${await embeddedFonts()}</style></defs>
${parts.join('\n')}
</svg>`;
}

// ——— Просмотр и перетаскивание ———
function viewDraw(view) {
  render(view.getContext('2d'), view.width, view.height, { overlay: true });
}
let drag = null;
const pointer = {
  down(p) {
    const { w, h } = FORMATS[state.format];
    drag = { p, img: { ...state.img }, cloud: { x: state.cloud.x, y: state.cloud.y }, w, h };
    return true;
  },
  move(p) {
    if (!drag) return;
    const dx = (p.x - drag.p.x) / drag.w, dy = (p.y - drag.p.y) / drag.h;
    if (state.drag === 'image') { state.img.x = drag.img.x + dx; state.img.y = drag.img.y + dy; }
    else { state.cloud.x = drag.cloud.x + dx; state.cloud.y = drag.cloud.y + dy; }
    app.requestDraw();
  },
  up() { drag = null; app.save && app.save(); },
};

const exportTarget = () => {
  const F = FORMATS[state.format];
  return {
    name: () => `efir_${state.format}_${(state.title || 'layout').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '_').slice(0, 24)}`,
    size: () => ({ w: F.w, h: F.h, mm: F.mm }),
    render: async scale => { const c = makeCanvas(F.w * scale, F.h * scale); render(c.getContext('2d'), c.width, c.height); return c; },
    svg: toSVG,
  };
};

// ——— Панель ———
export function buildPanel(root, appRef) {
  app = appRef;
  const redraw = () => app.requestDraw();
  const cc = state.cloud;
  root.append(
    section('Шаблон',
      segmented('Носитель', state, 'format', Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, v.name.split(' (')[0]])), () => { const F = FORMATS[state.format]; app.setDesignSize(F.w, F.h); }),
      segmented('Стиль', state, 'style', { headline: 'Заголовок', card: 'Карточка' }, redraw),
      select('Направление (облако)', state, 'direction', Object.fromEntries(Object.entries(DIRECTIONS).map(([k, v]) => [k, v.name])), redraw),
      toggle('Шапка: знак, место, дата, лого лицея', state, 'header', redraw),
    ),
    section('Текст',
      text('Главный заголовок', state, 'title', redraw, { multiline: true, rows: 2 }),
      hint('В стиле «Заголовок» текст набирается капсом и растягивается на ширину. Новая строка — Enter.'),
      text('Подзаголовок', state, 'subtitle', redraw),
      text('Детали / основной текст', state, 'details', redraw, { multiline: true, placeholder: 'Автор: Артем Сорока\nНаправление: Инженерия' }),
      hint('Строки вида «Подпись: значение» получат жирную подпись (Ubuntu Mono Bold).'),
      row(text('Место', state, 'place', redraw), text('Дата', state, 'date', redraw)),
    ),
    section('Изображение',
      row(button('Загрузить', async () => { const f = await pickFile(); if (!f) return; busy(true, 'Открываю…'); await setImage(await fileToDataURL(f)); busy(false); }),
        button('✂ Вырезать фон', async () => { if (!image) return toast('Сначала загрузите изображение'); await app.modules.photo.setSource(image, 'layout_image'); app.switchTab('photo'); toast('Вырежьте фон и нажмите «Отправить в макет»', 4000); }),
        button('Паттерн', async () => { const c = pattern.renderToCanvas(pattern.state.w, pattern.state.h, { transparent: true }); await setImage(c); toast('Паттерн поставлен как изображение'); }),
        button('Убрать', clearImage, 'ghost')),
      slider('Масштаб', state.img, 'scale', 0.3, 2.5, 0.01, redraw),
      segmented('Перетаскивать на холсте', state, 'drag', { image: 'Изображение', cloud: 'Облака' }, redraw),
      toggle('Чертёжная разметка (размерные линии, выноска)', state, 'blueprint', redraw),
      text('Подпись размерной линии', state, 'dimLabel', redraw),
    ),
    section('Облака',
      segmented('Источник', cc, 'mode', { auto: 'Авто по направлению', editor: 'Из редактора облаков' }, redraw),
      slider('Количество', cc, 'count', 1, 3, 1, redraw),
      slider('Размер', cc, 'scale', 0.3, 2, 0.01, redraw),
      slider('Мягкость', cc, 'soft', 0, 1, 0.01, redraw),
      toggle('Облако на фоне', cc, 'below', redraw),
      toggle('Облако поверх изображения (hard light)', cc, 'above', redraw),
      slider('Сила hard light', cc, 'hard', 0, 1, 0.01, redraw, v => Math.round(v * 100) + '%'),
      row(button('🎲 Другие облака', () => { cc.seed = Math.floor(Math.random() * 1e5); redraw(); }, 'primary'), button('Сбросить положение', () => { cc.x = 0; cc.y = 0; redraw(); }, 'ghost')),
    ),
    section('Фон и шум',
      segmented('Техфон', state, 'bg', { none: 'Нет', grid: 'Сетка', mm: 'Миллиметровка', stars: 'Звёзды' }, redraw),
      slider('Видимость техфона', state, 'bgOpacity', 0, 1, 0.01, redraw, v => Math.round(v * 100) + '%'),
      toggle('Техфон затухает к краям', state, 'bgFade', redraw),
      toggle('Плёночный шум', state, 'noise', redraw),
      slider('Сила шума', state, 'noiseOpacity', 0, 0.3, 0.005, redraw, v => (v * 100).toFixed(1) + '%'),
    ),
    exportSection(exportTarget, { svgNote: 'SVG: текст — живой (нужны шрифты Unbounded и Ubuntu Mono), знак, лого лицея и разметка — вектор; облака, фото и шум — растр по слоям. PDF — растр, A4 в мм.' }),
  );
}

export const module = {
  id: 'layout', title: 'Макет', icon: '▣',
  get size() { const F = FORMATS[state.format]; return { w: F.w, h: F.h }; },
  buildPanel, draw: viewDraw, pointer, exportTarget, setImage, init,
  serialize: () => JSON.parse(JSON.stringify(state)),
  load(o) { Object.assign(state, o, { img: { ...state.img, ...(o.img || {}) }, cloud: { ...state.cloud, ...(o.cloud || {}) } }); app && app.requestDraw(); },
  hasImage: () => !!image,
};
