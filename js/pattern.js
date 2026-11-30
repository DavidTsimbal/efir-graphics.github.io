// Паттерн: решётка из знака ЭФИР. Точки не смещаются и не меняют размер —
// показываются или скрываются целиком; соседние знаки делят крайние точки.
import { LOGO, DOT_COLORS, DOT_COLOR_NAMES, sizeRank } from './brand.js';
import { el, section, slider, select, segmented, multi, toggle, number, button, hint, row, toast } from './ui.js';
import { rng, fbm, hex2rgb, luma, makeCanvas, loadImage, pickFile, fileToDataURL, clamp } from './util.js';
import { exportSection, videoSection } from './exporter.js';

export const state = {
  w: 1080, h: 1350, cols: 12, fit: 'bleed', bg: 'black',
  source: 'noise', noiseScale: 2.2, noiseThr: 0.52, seed: 3,
  imageThr: 0.5, invert: false, tone: true, multiScale: false, depth: 2,
  colorMode: 'zones', color: 'white', colors: ['cyan', 'blue', 'red'], sprinkle: 0.25,
  brushMode: 'off', brushSize: 70, brushColor: 'auto',
  anim: { type: 'reveal-linear', dir: 'ltr', duration: 4, density: 0.55, speed: 1, allDots: true },
};
const PRESETS = {
  '1080x1350': 'Пост 4:5 · 1080×1350', '1080x1080': 'Квадрат · 1080×1080', '1080x1920': 'Сторис · 1080×1920',
  '1920x1080': '16:9 · 1920×1080', '2362x2362': 'Принт 20×20 см · 300 dpi', custom: 'Свой размер',
};

let dots = [];              // {x,y,r,on,c,key}
const overrides = new Map(); // key -> {on, c}
let imgSampler = null;      // {w,h,data, src}
let app;                    // ссылка на приложение (requestDraw, stage)

// ——— Генерация ———
function sampler() {
  const s = state;
  if (s.source === 'full') return () => ({ level: 4, rgb: null });
  if (s.source === 'noise') {
    const k = s.noiseScale / Math.max(s.w, s.h);
    return (x, y) => {
      const v = fbm(x * k, y * k, 0, s.seed, 4);
      // уровни для тонального режима: чем выше значение над порогом, тем больше точек
      const d = (v - s.noiseThr) / 0.12;
      return { level: d <= 0 ? 0 : clamp(Math.ceil(d * 4), 1, 4), rgb: null };
    };
  }
  if (s.source === 'image' && imgSampler) {
    const { w, h, data } = imgSampler;
    // cover
    const k = Math.max(s.w / w, s.h / h), ox = (s.w - w * k) / 2, oy = (s.h - h * k) / 2;
    return (x, y) => {
      const ix = Math.floor((x - ox) / k), iy = Math.floor((y - oy) / k);
      if (ix < 0 || iy < 0 || ix >= w || iy >= h) return { level: 0, rgb: null };
      const i = (iy * w + ix) * 4;
      if (data[i + 3] < 40) return { level: 0, rgb: null };
      let L = luma(data[i], data[i + 1], data[i + 2]);
      if (s.invert) L = 1 - L;
      const d = (L - s.imageThr) / Math.max(0.05, (1 - s.imageThr));
      return { level: d <= 0 ? 0 : clamp(Math.ceil(d * 4), 1, 4), rgb: [data[i], data[i + 1], data[i + 2]] };
    };
  }
  return () => ({ level: 4, rgb: null });
}

const isOn = (r, level) => state.tone ? (level > 0 && sizeRank(r) >= 4 - level) : level > 0;

function tileDots(ox, oy, s) {
  return LOGO.dots.map(([x, y, r]) => ({ x: ox + x * s, y: oy + y * s, r: r * s, br: r }));
}

export function generate() {
  const s = state, f = sampler();
  const colorOf = colorPicker();
  const map = new Map();
  const W = s.w, H = s.h;
  let scale, ox0, oy0, nx, ny, start = 0;
  if (s.fit === 'inside') {
    scale = W / (s.cols * LOGO.stepX + (LOGO.w - LOGO.stepX));
    ny = Math.max(1, Math.floor((H - (LOGO.h - LOGO.stepY) * scale) / (LOGO.stepY * scale)));
    nx = s.cols;
    ox0 = 0; oy0 = (H - (ny * LOGO.stepY + LOGO.h - LOGO.stepY) * scale) / 2;
  } else {
    scale = W / (s.cols * LOGO.stepX);
    nx = s.cols + 1; ny = Math.ceil(H / (LOGO.stepY * scale)) + 1;
    ox0 = -(LOGO.w - LOGO.stepX) / 2 * scale; oy0 = (H - ny * LOGO.stepY * scale) / 2 - (LOGO.h - LOGO.stepY) / 2 * scale;
    start = -1; nx += 1; ny += 1;
  }
  const emit = (ox, oy, sc, depth) => {
    const td = tileDots(ox, oy, sc);
    const states = td.map(d => isOn(d.br, f(d.x, d.y).level));
    const mixed = states.some(Boolean) && !states.every(Boolean);
    if (s.multiScale && mixed && depth < s.depth) {
      const hs = sc / 2;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++)
        emit(ox + i * LOGO.stepX * hs, oy + j * LOGO.stepY * hs, hs, depth + 1);
      return;
    }
    td.forEach((d, k) => {
      if (d.x + d.r < 0 || d.y + d.r < 0 || d.x - d.r > W || d.y - d.r > H) return;
      const key = `${Math.round(d.x * 2)}_${Math.round(d.y * 2)}_${Math.round(d.r * 10)}`;
      if (map.has(key)) { if (states[k]) map.get(key).on = true; return; }
      const smp = f(d.x, d.y);
      map.set(key, { x: d.x, y: d.y, r: d.r, on: states[k], c: colorOf(d.x, d.y, smp.rgb), key });
    });
  };
  const sx = LOGO.stepX * scale, sy = LOGO.stepY * scale;
  for (let j = start; j < ny; j++) for (let i = start; i < nx; i++) emit(ox0 + i * sx, oy0 + j * sy, scale, 0);
  let list = [...map.values()];
  if (s.multiScale) list = removeOverlaps(list);
  // применяем кисть
  for (const d of list) { const o = overrides.get(d.key); if (o) { d.on = o.on; if (o.c) d.c = o.c; } }
  dots = list;
  app && app.requestDraw();
}

function removeOverlaps(list) {
  list.sort((a, b) => b.r - a.r);
  const cell = 40, grid = new Map(), out = [];
  const k = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const d of list) {
    let hit = false;
    const cx = Math.floor(d.x / cell), cy = Math.floor(d.y / cell), rr = Math.ceil((d.r * 2 + 30) / cell);
    for (let j = -rr; j <= rr && !hit; j++) for (let i = -rr; i <= rr && !hit; i++) {
      const arr = grid.get(`${cx + i},${cy + j}`); if (!arr) continue;
      for (const e of arr) if (Math.hypot(e.x - d.x, e.y - d.y) < (e.r + d.r) * 0.92) { hit = true; break; }
    }
    if (hit) continue;
    out.push(d); const kk = k(d.x, d.y); if (!grid.has(kk)) grid.set(kk, []); grid.get(kk).push(d);
  }
  return out;
}

function colorPicker() {
  const s = state, cols = s.colors.map(c => DOT_COLORS[c]);
  const hashR = (x, y) => { const r = rng((Math.round(x * 7) * 73856093) ^ (Math.round(y * 7) * 19349663) ^ s.seed * 83492791); r(); return r(); };
  if (s.colorMode === 'single') return () => DOT_COLORS[s.color];
  if (s.colorMode === 'random') return (x, y) => cols[Math.floor(hashR(x, y) * cols.length) % cols.length];
  if (s.colorMode === 'zones') {
    const k = 3.2 / Math.max(s.w, s.h);
    return (x, y) => {
      if (hashR(x, y) < s.sprinkle * 0.5) return cols[Math.floor(hashR(y, x) * cols.length) % cols.length];
      const v = fbm(x * k, y * k, 5, s.seed + 101, 3);
      return cols[clamp(Math.floor((v - 0.25) / 0.5 * cols.length), 0, cols.length - 1)];
    };
  }
  if (s.colorMode === 'image') {
    const pal = s.colors.map(c => [c, hex2rgb(DOT_COLORS[c])]);
    return (x, y, rgb) => {
      if (!rgb) return cols[0];
      let best = pal[0], bd = 1e9;
      const sum = rgb[0] + rgb[1] + rgb[2] + 1;
      for (const p of pal) {
        const ps = p[1][0] + p[1][1] + p[1][2] + 1;
        // сравниваем цветность (нормированные каналы), чтобы яркость не решала
        const d = (rgb[0] / sum - p[1][0] / ps) ** 2 + (rgb[1] / sum - p[1][1] / ps) ** 2 + (rgb[2] / sum - p[1][2] / ps) ** 2;
        if (d < bd) { bd = d; best = p; }
      }
      return DOT_COLORS[best[0]];
    };
  }
  return () => '#fff';
}

// ——— Анимация ———
function animParams(d, W, H) {
  const a = state.anim, T = a.duration;
  const span = T * 0.7;
  const hr = rng((Math.round(d.x * 3) * 92821) ^ (Math.round(d.y * 3) * 68917) ^ 1234); hr();
  const rnd = hr();
  let pos;
  switch (a.dir) {
    case 'rtl': pos = 1 - d.x / W; break;
    case 'ttb': pos = d.y / H; break;
    case 'btt': pos = 1 - d.y / H; break;
    case 'center': pos = Math.hypot(d.x - W / 2, d.y - H / 2) / Math.hypot(W / 2, H / 2); break;
    default: pos = d.x / W;
  }
  return { pos: clamp(pos), rnd, span };
}

function dotFrame(d, t, W, H) {
  // возвращает [alpha, color]
  const a = state.anim; const p = animParams(d, W, H);
  const cols = state.colors.map(c => DOT_COLORS[c]);
  switch (a.type) {
    case 'reveal-linear': { const t0 = p.pos * p.span; return [clamp((t - t0) / 0.18), d.c]; }
    case 'reveal-chaos': { const t0 = p.rnd * p.span; return [clamp((t - t0) / 0.12), d.c]; }
    case 'shimmer': { const v = 0.5 + 0.5 * Math.sin((t * (0.8 + p.rnd * 1.6) + p.rnd * 7) * Math.PI * 2 / 1.5); return [v > 0.25 ? 1 : 0.15 + v * 2, d.c]; }
    case 'flow-linear': { const ph = p.pos * 2 - t / a.duration * 2; const i = ((Math.floor(ph * cols.length) % cols.length) + cols.length) % cols.length; return [1, cols[i]]; }
    case 'blink-random': {
      // точки включаются и выключаются в случайных местах; цикл замкнут по длительности
      const rate = 2 * a.speed, N = Math.max(1, Math.round(a.duration * rate));
      const step = ((Math.floor(t * rate + p.rnd * N) % N) + N) % N;
      const r = rng(step * 7919 + Math.round(p.rnd * 1e6)); r();
      return [r() < a.density ? 1 : 0, d.c];
    }
    case 'blink-zones': {
      // загораются и гаснут целые области: поле шума движется по кругу → бесшовный цикл
      const k = 2.4 / Math.max(W, H), ang = t / a.duration * Math.PI * 2 * Math.max(1, Math.round(a.speed)), R = 1.2;
      const v = fbm(d.x * k + Math.cos(ang) * R + 7, d.y * k + Math.sin(ang) * R + 7, 3, state.seed + 77, 3);
      return [v > 1 - a.density * 0.9 - 0.05 ? 1 : 0, d.c];
    }
    case 'blink-wave': {
      // волна: полоса включённых точек проходит по направлению и гасит точки за собой
      const ph = ((p.pos - t / a.duration * Math.max(1, Math.round(a.speed))) % 1 + 1) % 1;
      return [ph < a.density * 0.6 ? 1 : 0, d.c];
    }
    case 'flow-chaos': { const step = Math.floor(t * (1 + p.rnd * 3) + p.rnd * 10); const r = rng(step * 7919 + Math.round(p.rnd * 1e6)); r(); return [1, cols[Math.floor(r() * cols.length) % cols.length]]; }
  }
  return [1, d.c];
}

// ——— Отрисовка ———
export function draw(ctx, W, H, t = null) {
  const sx = W / state.w, sy = H / state.h;
  ctx.save();
  if (state.bg === 'black') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); } else ctx.clearRect(0, 0, W, H);
  ctx.scale(sx, sy);
  const blink = t !== null && state.anim.type.startsWith('blink') && state.anim.allDots;
  for (const d of dots) {
    if (!d.on && !blink) continue;
    let alpha = 1, c = d.c;
    if (t !== null) { [alpha, c] = dotFrame(d, t, state.w, state.h); if (alpha <= 0) continue; }
    ctx.globalAlpha = alpha; ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

let playing = false, playStart = 0;
function viewDraw(view) {
  const ctx = view.getContext('2d');
  const loop = state.anim.type.startsWith('blink') || state.anim.type.startsWith('flow') || state.anim.type === 'shimmer';
  const t = playing ? ((performance.now() - playStart) / 1000) % (state.anim.duration + (loop ? 0 : 0.8)) : null;
  draw(ctx, view.width, view.height, t === null ? null : Math.min(t, state.anim.duration));
  if (state.brushMode !== 'off' && cursor) {
    const k = view.width / state.w;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cursor.x * k, cursor.y * k, state.brushSize * k, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  if (playing) app.requestDraw();
}

// ——— Кисть ———
let cursor = null, painting = false;
function paintAt(p) {
  const r2 = state.brushSize ** 2, on = state.brushMode === 'paint';
  const bc = state.brushColor === 'auto' ? null : DOT_COLORS[state.brushColor];
  for (const d of dots) {
    if ((d.x - p.x) ** 2 + (d.y - p.y) ** 2 > r2) continue;
    d.on = on; if (bc && on) d.c = bc;
    overrides.set(d.key, { on, c: on ? (bc || d.c) : null });
  }
}
const pointer = {
  down(p) { if (state.brushMode === 'off') return false; painting = true; paintAt(p); app.requestDraw(); return true; },
  move(p) { cursor = p; if (painting) paintAt(p); if (state.brushMode !== 'off') app.requestDraw(); },
  up() { painting = false; },
  leave() { cursor = null; app.requestDraw(); },
};

// ——— Экспорт ———
const exportTarget = () => ({
  name: () => `efir_pattern_${state.w}x${state.h}`,
  size: () => ({ w: state.w, h: state.h }),
  render: async scale => { const c = makeCanvas(state.w * scale, state.h * scale); draw(c.getContext('2d'), c.width, c.height); return c; },
  svg: async scale => toSVG(scale),
  pdfVector: (doc, pw, ph) => {
    const k = pw / state.w;
    if (state.bg === 'black') { doc.setFillColor(0, 0, 0); doc.rect(0, 0, pw, ph, 'F'); }
    for (const d of dots) { if (!d.on) continue; const [r, g, b] = hex2rgb(d.c); doc.setFillColor(r, g, b); doc.circle(d.x * k, d.y * k, d.r * k, 'F'); }
  },
});

export function toSVG(scale = 1) {
  const f = n => +n.toFixed(2);
  const byColor = {};
  for (const d of dots) if (d.on) (byColor[d.c] ||= []).push(`<circle cx="${f(d.x)}" cy="${f(d.y)}" r="${f(d.r)}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${f(state.w * scale)}" height="${f(state.h * scale)}" viewBox="0 0 ${state.w} ${state.h}">
${state.bg === 'black' ? `<rect width="${state.w}" height="${state.h}" fill="#000"/>` : ''}
${Object.entries(byColor).map(([c, arr]) => `<g fill="${c}">\n${arr.join('\n')}\n</g>`).join('\n')}
</svg>`;
}

// Для макетов: паттерн как картинка
export function renderToCanvas(w, h, { transparent = false } = {}) {
  const c = makeCanvas(w, h), bg = state.bg;
  if (transparent) state.bg = 'transparent';
  draw(c.getContext('2d'), w, h); state.bg = bg; return c;
}

// ——— Изображение-источник ———
export async function setImage(src) {
  const img = typeof src === 'string' ? await loadImage(src) : src;
  const k = Math.min(1, 600 / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const c = makeCanvas((img.naturalWidth || img.width) * k, (img.naturalHeight || img.height) * k);
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
  imgSampler = { w: c.width, h: c.height, data: x.getImageData(0, 0, c.width, c.height).data, thumb: c.toDataURL('image/jpeg', 0.7) };
  state.source = 'image';
  generate();
}

// ——— Панель ———
export function buildPanel(root, appRef) {
  app = appRef;
  const regen = () => generate();
  const sizeSel = { preset: `${state.w}x${state.h}` in PRESETS ? `${state.w}x${state.h}` : 'custom' };
  const wNum = number('Ширина, px', state, 'w', 50, 12000, () => { app.setDesignSize(state.w, state.h); regen(); });
  const hNum = number('Высота, px', state, 'h', 50, 12000, () => { app.setDesignSize(state.w, state.h); regen(); });
  const thumb = el('div', { class: 'thumb' });
  const showThumb = () => { thumb.innerHTML = ''; if (imgSampler) thumb.append(el('img', { src: imgSampler.thumb })); };

  root.append(
    section('Размер',
      select('Формат', sizeSel, 'preset', PRESETS, () => {
        if (sizeSel.preset !== 'custom') { const [w, h] = sizeSel.preset.split('x').map(Number); state.w = w; state.h = h; wNum.sync(); hNum.sync(); app.setDesignSize(w, h); regen(); }
      }),
      row(wNum, hNum),
      slider('Знаков по ширине', state, 'cols', 2, 48, 1, regen),
      segmented('Края', state, 'fit', { bleed: 'В край', inside: 'Целые знаки' }, regen),
      segmented('Фон', state, 'bg', { black: 'Чёрный', transparent: 'Прозрачный' }, () => app.requestDraw()),
    ),
    section('Источник',
      segmented('', state, 'source', { full: 'Сплошной', noise: 'Генерация', image: 'Изображение' }, () => { if (state.source === 'image' && !imgSampler) loadImg(); else regen(); }),
      slider('Масштаб пятен (генерация)', state, 'noiseScale', 0.5, 8, 0.1, regen),
      slider('Заполнение (генерация)', state, 'noiseThr', 0.3, 0.75, 0.01, regen, v => Math.round((0.75 - v) / 0.45 * 100) + '%'),
      row(button('🎲 Новый вариант', () => { state.seed = Math.floor(Math.random() * 1e6); regen(); }), button('Загрузить фото', () => loadImg())),
      thumb,
      slider('Порог (изображение)', state, 'imageThr', 0, 0.95, 0.01, regen),
      toggle('Инвертировать', state, 'invert', regen),
      toggle('Тональный режим: в светлых местах больше точек знака', state, 'tone', regen),
      toggle('Несколько масштабов (дробление знаков на границах)', state, 'multiScale', regen),
      slider('Глубина дробления', state, 'depth', 1, 3, 1, regen),
    ),
    section('Цвет',
      segmented('Режим', state, 'colorMode', { single: 'Один', random: 'Случайно', zones: 'Зонами', image: 'Из фото' }, regen),
      select('Один цвет', state, 'color', DOT_COLOR_NAMES, regen),
      multi('Набор цветов', state, 'colors', DOT_COLOR_NAMES, regen, DOT_COLORS),
      slider('Вкрапления (зонами)', state, 'sprinkle', 0, 1, 0.05, regen),
    ),
    section('Кисть',
      segmented('', state, 'brushMode', { off: 'Выкл', paint: 'Рисовать', erase: 'Стирать' }, () => app.requestDraw()),
      slider('Размер кисти', state, 'brushSize', 10, 400, 5),
      select('Цвет кисти', state, 'brushColor', { auto: 'Как у паттерна', ...DOT_COLOR_NAMES }),
      button('Сбросить правки кистью', () => { overrides.clear(); regen(); }, 'ghost'),
      hint('Кисть включает и выключает точки знаков на месте — без смещений и новых размеров.'),
    ),
    section('Анимация',
      select('Тип', state.anim, 'type', { 'reveal-linear': 'Линейное проявление', 'reveal-chaos': 'Хаотичное проявление', 'flow-linear': 'Линейное переливание', 'flow-chaos': 'Хаотичное переливание', shimmer: 'Мерцание', 'blink-random': 'Вкл/выкл точек: случайно', 'blink-zones': 'Вкл/выкл точек: областями', 'blink-wave': 'Вкл/выкл точек: волной' }),
      slider('Доля включённых точек (вкл/выкл)', state.anim, 'density', 0.1, 0.95, 0.01, null, v => Math.round(v * 100) + '%'),
      slider('Скорость (вкл/выкл)', state.anim, 'speed', 0.25, 4, 0.25, null, v => v + '×'),
      toggle('Вкл/выкл по всей решётке, а не только в форме паттерна', state.anim, 'allDots'),
      select('Направление', state.anim, 'dir', { ltr: 'Слева направо', rtl: 'Справа налево', ttb: 'Сверху вниз', btt: 'Снизу вверх', center: 'Из центра' }),
      slider('Длительность, с', state.anim, 'duration', 1, 15, 0.5),
      row(button('▶ Превью', e => { playing = !playing; playStart = performance.now(); e.target.textContent = playing ? '■ Стоп' : '▶ Превью'; app.requestDraw(); })),
      ...videoSection(state.anim, () => ({ w: state.w, h: state.h, draw: (ctx, w, h, t) => draw(ctx, w, h, t) }), () => 'efir_pattern_anim'),
    ),
    exportSection(exportTarget, { svgNote: 'SVG и PDF — чистый вектор: круги, сгруппированные по цвету.' }),
  );
  async function loadImg() {
    const f = await pickFile(); if (!f) return;
    await setImage(await fileToDataURL(f)); showThumb(); toast('Изображение переведено в паттерн');
  }
  generate();
}

export const module = {
  id: 'pattern', title: 'Паттерн', icon: '⁘',
  get size() { return { w: state.w, h: state.h }; },
  buildPanel, draw: viewDraw, pointer, exportTarget,
  serialize: () => ({ ...state, anim: { ...state.anim }, overrides: [...overrides] }),
  load(o) { const { overrides: ov, anim, ...rest } = o; Object.assign(state, rest); if (anim) Object.assign(state.anim, anim); overrides.clear(); (ov || []).forEach(([k, v]) => overrides.set(k, v)); generate(); },
  stats: () => ({ dots: dots.length, visible: dots.filter(d => d.on).length }),
};
