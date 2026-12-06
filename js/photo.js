// Подготовка фото: вырезание фона (нейросеть в браузере), цветокоррекция, настройка маски
import { el, section, slider, segmented, button, hint, row, toast, busy } from './ui.js';
import { clamp, smoothstep, makeCanvas, loadImage, pickFile, fileToDataURL, blurMask, raf } from './util.js';
import { exportSection } from './exporter.js';

const BG_LIBS = ['https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm', 'https://esm.sh/@imgly/background-removal@1.7.0'];

export const state = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, temperature: 0,
  expand: 0, hardness: 0, feather: 0, useMask: true, view: 'black', tolerance: 0.07,
};
const ADJ_DEFAULT = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, temperature: 0 };

let original = null;   // канвас исходника (до 3000 px)
let maskFull = null;   // Float32Array маски на размере original
let preview = null;    // {canvas, mask} уменьшенные для быстрого просмотра
let cache = null, app, fileName = 'photo';
const MAX_SIDE = /iPhone|iPad|Android/i.test(navigator.userAgent) ? 2400 : 3600;
const PREV_SIDE = 1100;

export const hasImage = () => !!original;

export async function setSource(src, name = 'photo') {
  const img = typeof src === 'string' ? await loadImage(src) : src;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.min(1, MAX_SIDE / Math.max(iw, ih));
  original = makeCanvas(iw * k, ih * k);
  original.getContext('2d').drawImage(img, 0, 0, original.width, original.height);
  maskFull = null; fileName = name.replace(/\.[^.]+$/, '');
  makePreview();
  app && app.current === 'photo' && (app.setDesignSize(preview.canvas.width, preview.canvas.height), app.requestDraw());
}

function makePreview() {
  const k = Math.min(1, PREV_SIDE / Math.max(original.width, original.height));
  const c = makeCanvas(original.width * k, original.height * k);
  c.getContext('2d').drawImage(original, 0, 0, c.width, c.height);
  preview = { canvas: c, mask: maskFull ? resampleMask(maskFull, original.width, original.height, c.width, c.height) : null };
  cache = null;
}

function resampleMask(m, w, h, W, H) {
  // билинейная интерполяция, чтобы край маски не был ступенчатым
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(h - 1, (y + 0.5) * h / H - 0.5)), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, Math.min(w - 1, (x + 0.5) * w / W - 0.5)), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      const a = m[y0 * w + x0] + (m[y0 * w + x1] - m[y0 * w + x0]) * tx, b = m[y1 * w + x0] + (m[y1 * w + x1] - m[y1 * w + x0]) * tx;
      out[y * W + x] = a + (b - a) * ty;
    }
  }
  return out;
}

// ——— Обработка ———
function adjust(data) {
  const s = state, ev = Math.pow(2, s.exposure);
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = i / 255;
  for (let i = 0; i < data.length; i += 4) {
    let r = lut[data[i]] * ev, g = lut[data[i + 1]] * ev, b = lut[data[i + 2]] * ev;
    r = (r - 0.5) * (1 + s.contrast) + 0.5; g = (g - 0.5) * (1 + s.contrast) + 0.5; b = (b - 0.5) * (1 + s.contrast) + 0.5;
    const L = clamp(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const lift = s.shadows * 0.45 * (1 - L) * (1 - L) + s.highlights * 0.45 * L * L;
    r += lift; g += lift; b += lift;
    const L2 = 0.2126 * r + 0.7152 * g + 0.0722 * b, sat = 1 + s.saturation;
    r = L2 + (r - L2) * sat; g = L2 + (g - L2) * sat; b = L2 + (b - L2) * sat;
    r += s.temperature * 0.08; b -= s.temperature * 0.08;
    data[i] = clamp(r) * 255; data[i + 1] = clamp(g) * 255; data[i + 2] = clamp(b) * 255;
  }
}

function refineMask(m, w, h) {
  const unit = Math.max(w, h) / 1000; // параметры заданы для стороны 1000 px
  let a = m;
  if (state.expand !== 0) {
    const b = blurMask(a, w, h, Math.abs(state.expand) * unit);
    a = new Float32Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = state.expand > 0 ? smoothstep(0, 0.5, b[i]) : smoothstep(0.5, 1, b[i]);
  }
  if (state.hardness > 0) {
    const d = 0.5 * (1 - state.hardness) + 0.01;
    const o = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) o[i] = smoothstep(0.5 - d, 0.5 + d, a[i]);
    a = o;
  }
  if (state.feather > 0) a = blurMask(a, w, h, state.feather * unit);
  return a;
}

function processCanvas(src, mask) {
  const c = makeCanvas(src.width, src.height), ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  const isDefault = Object.keys(ADJ_DEFAULT).every(k => state[k] === 0);
  if (!isDefault) adjust(id.data);
  if (mask && state.useMask) {
    const m = refineMask(mask, c.width, c.height);
    for (let i = 0, j = 3; i < m.length; i++, j += 4) id.data[j] = m[i] * 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

export function result(full = true) {
  if (!original) return null;
  if (full) return processCanvas(original, maskFull);
  if (!cache) cache = processCanvas(preview.canvas, preview.mask);
  return cache;
}

// ——— Вырезание фона ———
let bgLib = null;
export async function removeBackground() {
  if (!original) return toast('Сначала загрузите фото');
  try {
    busy(true, 'Загружаю нейросеть (первый раз ~40–80 МБ)…');
    if (!bgLib) { for (const u of BG_LIBS) { try { bgLib = await import(u); break; } catch (e) { console.warn('CDN недоступен', u, e); } } }
    if (!bgLib) throw new Error('не удалось загрузить библиотеку (нет доступа к CDN)');
    const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent);
    const blob = await new Promise(r => original.toBlob(r, 'image/png'));
    const maskBlob = await bgLib.removeBackground(blob, {
      model: mobile ? 'isnet_quint8' : 'isnet_fp16',
      output: { format: 'image/png' },
      progress: (key, cur, total) => busy(true, key.startsWith('fetch') ? `Загрузка модели ${Math.round(cur / Math.max(1, total) * 100)}%` : 'Вырезаю фон…'),
    });
    const img = await loadImage(URL.createObjectURL(maskBlob));
    const c = makeCanvas(original.width, original.height), x = c.getContext('2d');
    x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    // removeBackground возвращает вырезанный объект: маска = его альфа-канал
    maskFull = new Float32Array(c.width * c.height);
    for (let i = 0, j = 3; i < maskFull.length; i++, j += 4) maskFull[i] = d[j] / 255;
    makePreview(); app.requestDraw(); toast('Фон вырезан');
  } catch (e) {
    console.error(e); toast('Не удалось вырезать фон: ' + (e.message || e), 6000);
  } finally { busy(false); }
}

// Однотонный фон (студийные предметные фото): заливка от краёв по близости цвета
export function removePlainBackground() {
  if (!original) return toast('Сначала загрузите фото');
  const k = Math.min(1, 1200 / Math.max(original.width, original.height));
  const w = Math.round(original.width * k), h = Math.round(original.height * k);
  const c = makeCanvas(w, h), x = c.getContext('2d'); x.drawImage(original, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  // цвет фона — медиана пикселей рамки
  const border = [];
  for (let i = 0; i < w; i += 2) { border.push(i, (h - 1) * w + i); }
  for (let j = 0; j < h; j += 2) { border.push(j * w, j * w + w - 1); }
  const med = ch => { const v = border.map(p => d[p * 4 + ch]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const bg = [med(0), med(1), med(2)];
  // заливка учитывает плавные градиенты фона: шаг к соседу должен быть мал, а общий уход от фона — умеренным
  const tolG = (state.tolerance * 441 * 2.2) ** 2, tolL = (state.tolerance * 441 * 0.22) ** 2;
  const dist = (p, c) => { const i = p * 4, a = d[i] - c[0], b = d[i + 1] - c[1], e = d[i + 2] - c[2]; return a * a + b * b + e * e; };
  const px3 = p => [d[p * 4], d[p * 4 + 1], d[p * 4 + 2]];
  const m = new Float32Array(w * h).fill(1), seen = new Uint8Array(w * h), stack = [];
  for (const p of border) if (dist(p, bg) <= tolG * 0.5 && !seen[p]) { stack.push(p); seen[p] = 1; }
  while (stack.length) {
    const p = stack.pop(); m[p] = 0; const cp = px3(p);
    const px = p % w, py = (p / w) | 0;
    for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1])
      if (q >= 0 && !seen[q] && dist(q, cp) <= tolL && dist(q, bg) <= tolG) { seen[q] = 1; stack.push(q); }
  }
  maskFull = resampleMask(blurMask(m, w, h, 1), w, h, original.width, original.height);
  makePreview(); app.requestDraw(); toast('Однотонный фон убран — подправьте маску при необходимости');
}

// ——— Просмотр ———
function viewDraw(view) {
  const ctx = view.getContext('2d'), W = view.width, H = view.height;
  if (!original) {
    ctx.fillStyle = '#111'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#888'; ctx.font = `${Math.round(W / 22)}px "Ubuntu Mono", monospace`; ctx.textAlign = 'center';
    ctx.fillText('Загрузите фото в панели настроек', W / 2, H / 2);
    return;
  }
  if (state.view === 'checker') {
    const s = Math.max(8, W / 40);
    for (let y = 0; y < H; y += s) for (let x = 0; x < W; x += s) { ctx.fillStyle = ((x / s + y / s) & 1) ? '#bbb' : '#eee'; ctx.fillRect(x, y, s, s); }
  } else { ctx.fillStyle = state.view === 'black' ? '#000' : '#7a7a7a'; ctx.fillRect(0, 0, W, H); }
  if (state.view === 'mask') {
    const m = preview.mask ? refineMask(preview.mask, preview.canvas.width, preview.canvas.height) : null;
    const c = makeCanvas(preview.canvas.width, preview.canvas.height), x = c.getContext('2d'), id = x.createImageData(c.width, c.height);
    for (let i = 0, j = 0; i < id.data.length / 4; i++, j += 4) { const v = m ? m[i] * 255 : 255; id.data[j] = id.data[j + 1] = id.data[j + 2] = v; id.data[j + 3] = 255; }
    x.putImageData(id, 0, 0); ctx.drawImage(c, 0, 0, W, H);
    return;
  }
  ctx.drawImage(result(false), 0, 0, W, H);
}

const exportTarget = () => ({
  name: () => `${fileName}_efir`,
  size: () => ({ w: original ? original.width : 1000, h: original ? original.height : 1000 }),
  transparent: true,
  render: async scale => {
    const r = result(true);
    if (scale === 1) return r;
    const c = makeCanvas(r.width * scale, r.height * scale), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(r, 0, 0, c.width, c.height); return c;
  },
  svg: async scale => {
    const r = await exportTarget().render(scale);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${r.width}" height="${r.height}" viewBox="0 0 ${r.width} ${r.height}"><image width="${r.width}" height="${r.height}" xlink:href="${r.toDataURL('image/png')}"/></svg>`;
  },
});

// Возврат результата туда, откуда фото открыли (например, в постер)
let returnTarget = null, retBox = null;
export function setReturn(label, fn) { returnTarget = label && fn ? { label, fn } : null; renderReturn(); }
function renderReturn() {
  if (!retBox) return;
  retBox.innerHTML = '';
  if (!returnTarget) { retBox.hidden = true; return; }
  retBox.hidden = false;
  retBox.append(row(button(returnTarget.label, async () => {
    if (!original) return toast('Сначала загрузите фото');
    const t = returnTarget; busy(true, 'Передаю…'); await raf();
    try { await t.fn(result(true)); returnTarget = null; renderReturn(); } finally { busy(false); }
  }, 'primary'), button('Отмена', () => { const t = returnTarget; returnTarget = null; renderReturn(); if (t && t.cancel) t.cancel(); }, 'ghost')));
}

export function buildPanel(root, appRef) {
  app = appRef;
  retBox = el('div', { class: 'return-bar', hidden: true });
  root.append(retBox);
  const redraw = () => { cache = null; app.requestDraw(); };
  const adjCtls = [];
  const adj = (label, key, min, max) => { const c = slider(label, state, key, min, max, 0.01, redraw, v => (v > 0 ? '+' : '') + v.toFixed(2)); adjCtls.push(c); return c; };
  root.append(
    section('Фото',
      row(button('Загрузить фото', async () => {
        const f = await pickFile('image/*'); if (!f) return;
        if (/\.(raf|cr2|cr3|nef|arw|dng|orf|rw2)$/i.test(f.name)) return toast('RAW браузер не открывает — экспортируйте JPG/PNG из Lightroom или камеры', 6000);
        busy(true, 'Открываю…'); try { await setSource(await fileToDataURL(f), f.name); } catch { toast('Не удалось открыть файл'); } busy(false);
      }, 'primary')),
      hint('JPG, PNG, WebP. Фото с iPhone (HEIC) телефон обычно сам конвертирует в JPG при загрузке.'),
    ),
    section('Вырезание фона',
      row(button('✂ Вырезать фон (нейросеть)', () => removeBackground(), 'primary')),
      hint('Нейросеть работает прямо в браузере, фото никуда не отправляется. Первый запуск скачивает модель, дальше она кэшируется.'),
      row(button('Убрать однотонный фон', () => removePlainBackground())),
      slider('Допуск однотонного фона', state, 'tolerance', 0.02, 0.4, 0.01, null, v => Math.round(v * 100) + '%'),
      hint('Быстрый способ для предметных фото на белом или ровном фоне. Работает без интернета.'),
      el('label', { class: 'ctl toggle' }, Object.assign(el('input', { type: 'checkbox', checked: true }), { onchange: e => { state.useMask = e.target.checked; redraw(); } }), el('span', {}, 'Применять маску')),
    ),
    section('Маска',
      slider('Расширение / сужение', state, 'expand', -30, 30, 1, redraw, v => (v > 0 ? '+' : '') + v),
      slider('Жёсткость края', state, 'hardness', 0, 1, 0.01, redraw, v => Math.round(v * 100) + '%'),
      slider('Растушёвка', state, 'feather', 0, 40, 1, redraw),
      hint('Значения заданы для стороны 1000 px и масштабируются под размер фото.'),
    ),
    section('Цветокоррекция',
      adj('Экспозиция', 'exposure', -2, 2), adj('Контраст', 'contrast', -1, 1),
      adj('Света', 'highlights', -1, 1), adj('Тени', 'shadows', -1, 1),
      adj('Насыщенность', 'saturation', -1, 1), adj('Температура', 'temperature', -1, 1),
      button('Сбросить', () => { Object.assign(state, ADJ_DEFAULT); adjCtls.forEach(c => c.sync()); redraw(); }, 'ghost'),
    ),
    section('Просмотр',
      segmented('Фон', state, 'view', { black: 'Чёрный', gray: 'Серый', checker: 'Шахматка', mask: 'Маска' }, redraw),
      el('div', { class: 'to-layout' }, row(button('→ Отправить в макет', async () => {
        if (!original) return toast('Сначала загрузите фото');
        busy(true, 'Передаю в макет…'); await raf();
        await app.modules.layout.setImage(result(true)); busy(false); app.switchTab('layout');
      }, 'primary'))),
    ),
    exportSection(exportTarget),
  );
}

export const module = {
  id: 'photo', title: 'Фото', icon: '◐',
  get size() { return original ? { w: preview.canvas.width, h: preview.canvas.height } : { w: 1080, h: 1350 }; },
  buildPanel, draw: viewDraw, pointer: {}, exportTarget, setSource, setReturn,
  serialize: () => ({ ...state }), load: o => Object.assign(state, o),
};
