// Общие утилиты: случайность с зерном, шум, цвет, размытие, загрузка файлов.

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function rng(seed = 1) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Градиентный 2D/3D шум (value-noise с плавной интерполяцией), детерминированный по зерну
function hash3(x, y, z, s) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise3(x, y, z = 0, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const c = (a, b, d) => hash3(xi + a, yi + b, zi + d, seed);
  const x00 = lerp(c(0, 0, 0), c(1, 0, 0), u), x10 = lerp(c(0, 1, 0), c(1, 1, 0), u);
  const x01 = lerp(c(0, 0, 1), c(1, 0, 1), u), x11 = lerp(c(0, 1, 1), c(1, 1, 1), u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}
export function fbm(x, y, z = 0, seed = 0, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f, seed + i * 17); n += a; a *= 0.5; f *= 2; }
  return s / n;
}

// Цвет
export function hex2rgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgb2hex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
export const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

// Канвас
export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
const filterSupported = (() => {
  try { const c = document.createElement('canvas').getContext('2d'); return typeof c.filter === 'string' && (c.filter = 'blur(2px)', c.filter === 'blur(2px)'); }
  catch { return false; }
})();

// Тройное боксовое размытие RGBA (премультиплицированное) — запасной путь для Safari без ctx.filter
function boxBlurRGBA(data, w, h, r) {
  const tmp = new Float32Array(data.length);
  const src = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255; src[i] = data[i] * a; src[i + 1] = data[i + 1] * a; src[i + 2] = data[i + 2] * a; src[i + 3] = data[i + 3];
  }
  const pass = (inp, out, horiz) => {
    const len = horiz ? w : h, lines = horiz ? h : w, d = 2 * r + 1;
    for (let l = 0; l < lines; l++) {
      for (let ch = 0; ch < 4; ch++) {
        let acc = 0;
        const idx = k => { const kk = Math.min(len - 1, Math.max(0, k)); return (horiz ? (l * w + kk) : (kk * w + l)) * 4 + ch; };
        for (let k = -r; k <= r; k++) acc += inp[idx(k)];
        for (let k = 0; k < len; k++) {
          out[idx(k)] = acc / d;
          acc += inp[idx(k + r + 1)] - inp[idx(k - r)];
        }
      }
    }
  };
  for (let i = 0; i < 3; i++) { pass(src, tmp, true); pass(tmp, src, false); }
  for (let i = 0; i < data.length; i += 4) {
    const a = src[i + 3]; const k = a > 0 ? 255 / a : 0;
    data[i] = src[i] * k; data[i + 1] = src[i + 1] * k; data[i + 2] = src[i + 2] * k; data[i + 3] = a;
  }
}

// Размыть канвас на radius px, вернуть новый канвас
export function blurCanvas(src, radius) {
  if (radius < 0.5) return src;
  const out = makeCanvas(src.width, src.height);
  const ctx = out.getContext('2d');
  if (filterSupported) {
    ctx.filter = `blur(${radius}px)`;
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
    return out;
  }
  // Медленный путь: размываем уменьшенную копию
  const k = Math.max(1, radius / 6);
  const sw = Math.max(1, Math.round(src.width / k)), sh = Math.max(1, Math.round(src.height / k));
  const small = makeCanvas(sw, sh); const sc = small.getContext('2d');
  sc.drawImage(src, 0, 0, sw, sh);
  const id = sc.getImageData(0, 0, sw, sh);
  boxBlurRGBA(id.data, sw, sh, Math.max(1, Math.round(radius / k / 1.7)));
  sc.putImageData(id, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, src.width, src.height);
  return out;
}

// Размытие одноканального массива (маски) 0..1
export function blurMask(arr, w, h, r) {
  if (r < 1) return arr;
  r = Math.round(r);
  const a = Float32Array.from(arr), b = new Float32Array(arr.length), d = 2 * r + 1;
  for (let it = 0; it < 3; it++) {
    for (let y = 0; y < h; y++) {
      let acc = 0; const row = y * w;
      for (let k = -r; k <= r; k++) acc += a[row + clamp(k, 0, w - 1)];
      for (let x = 0; x < w; x++) { b[row + x] = acc / d; acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += b[clamp(k, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = acc / d; acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
    }
  }
  return a;
}

// Файлы
export function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.decoding = 'async'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
export function fileToDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
export function pickFile(accept = 'image/*') {
  return new Promise(res => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => res(inp.files[0] || null);
    inp.click();
  });
}
export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export const canvasToBlob = (c, type = 'image/png', q = 0.95) => new Promise(r => c.toBlob(r, type, q));
export function debounce(fn, ms = 60) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const raf = () => new Promise(r => requestAnimationFrame(r));
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Попиксельный цветной шум (как Figma Noise · Multi), прозрачность задаётся отдельно
export function noiseCanvas(w, h, seed = 7) {
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const id = ctx.createImageData(c.width, c.height), d = id.data, r = rng(seed);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r() * 255; d[i + 1] = r() * 255; d[i + 2] = r() * 255; d[i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}
