// Облака: gradient mesh (как в Illustrator) — сетка узлов с цветом и прозрачностью,
// гладкая бикубическая интерполяция (Catmull-Rom), рендер на WebGL.
import { CLOUD_PALETTES, SHAPES, DIRECTIONS } from './brand.js';
import { el, section, slider, select, segmented, toggle, number, button, hint, row, color as colorCtl, toast } from './ui.js';
import { rng, fbm, noise3, hex2rgb, rgb2hex, clamp, lerp, smoothstep, makeCanvas, blurCanvas } from './util.js';
import { exportSection, videoSection } from './exporter.js';

// ——— Модель ———
// mesh = { rows, cols, nodes: [{x,y,c:[r,g,b],a}] } — x,y нормированы 0..1 в рамке облака

export function generateMesh(o = {}) {
  const p = { rows: 6, cols: 6, shape: 'blob', palette: 'csk', seed: 1, irregular: 0.35, warp: 0.3, contrast: 0.55, darkEdge: 0.5, brightness: 0.6, aspect: 1, ...o };
  const { rows, cols } = p;
  const pal = (CLOUD_PALETTES[p.palette] || CLOUD_PALETTES.csk).hues.map(h => h.map(hex2rgb));
  const R = rng(p.seed);
  const nodes = [];
  const rot = R() * Math.PI * 2;
  const cores = [];
  const nCores = pal.length > 1 ? pal.length : 1 + Math.floor(R() * 2);
  for (let i = 0; i < nCores; i++) {
    const a = rot + i / nCores * Math.PI * 2 + (R() - 0.5) * 0.8, rr = pal.length > 1 ? 0.35 + R() * 0.25 : R() * 0.4;
    cores.push({ u: Math.cos(a) * rr, v: Math.sin(a) * rr * (p.shape === 'triangle' ? 0.6 : 1) + (p.shape === 'triangle' ? 0.25 : 0), s: R() * 0.3, h: i % pal.length });
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let u = c / (cols - 1) * 2 - 1, v = r / (rows - 1) * 2 - 1;
    let x, y;
    if (p.shape === 'circle' || p.shape === 'blob') {
      x = u * Math.sqrt(1 - v * v / 2); y = v * Math.sqrt(1 - u * u / 2);
      if (p.shape === 'blob') {
        const th = Math.atan2(y, x) + rot;
        const k = 1 + p.irregular * (fbm(Math.cos(th) * 1.1 + 5, Math.sin(th) * 1.1 + 5, 0, p.seed, 3) - 0.5) * 2.2;
        x *= k; y *= k;
      }
    } else if (p.shape === 'triangle') {
      const wf = lerp(0.1, 1, (v + 1) / 2); x = u * wf * 1.05; y = v * 0.95 + 0.05;
    } else { x = u * 0.92; y = v * 0.92; }
    const border = r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
    if (!border) {
      const cell = 2 / Math.max(rows, cols);
      x += (noise3(c * 1.7, r * 1.7, 1, p.seed + 3) - 0.5) * p.warp * cell * 1.6;
      y += (noise3(c * 1.7, r * 1.7, 9, p.seed + 7) - 0.5) * p.warp * cell * 1.6;
    } else if (p.shape !== 'blob') {
      // лёгкая неровность контура геометрических фигур
      const k = 1 + (noise3(c * 2.3, r * 2.3, 4, p.seed) - 0.5) * p.irregular * 0.35; x *= k; y *= k;
    }
    // цвет узла: яркие ядра (по одному на оттенок) + шум, к краю темнее; оттенки смешиваются плавно
    const nx = c / (cols - 1), ny = r / (rows - 1);
    const d = Math.hypot(u, v);
    let I = 0, wsum = 0, col = [0, 0, 0];
    const dk = [];
    cores.forEach(k => { const dd = (u - k.u) ** 2 + (v - k.v) ** 2; const w = Math.exp(-dd / 0.16) + 1e-4; dk.push(w); I = Math.max(I, Math.exp(-dd / (0.16 + k.s * 0.4))); });
    const n = fbm(nx * 2.6 + 11, ny * 2.6 + 11, 4, p.seed + 10, 3);
    I = clamp(0.06 + I * 0.94 + (n - 0.5) * p.contrast * 1.8);
    I *= 1 - p.darkEdge * smoothstep(0.35, 1.15, d);
    const dark = clamp(1 - I * (0.5 + p.brightness * 0.8));
    cores.forEach((k, ci) => {
      const ramp = pal[k.h], tpos = (border ? 1 : dark) * (ramp.length - 1), i0 = Math.floor(tpos), i1 = Math.min(ramp.length - 1, i0 + 1);
      const rc = ramp[i0].map((ch, q) => lerp(ch, ramp[i1][q], tpos - i0));
      col = col.map((v0, q) => v0 + rc[q] * dk[ci]); wsum += dk[ci];
    });
    col = col.map(v0 => v0 / wsum);
    nodes.push({ x, y, c: col, a: border ? 0 : 1 });
  }
  // вписываем в рамку с полями (под размытие), сохраняя пропорции
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  nodes.forEach(n => { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); });
  const k = 0.88 / Math.max(x1 - x0, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const ax = p.aspect > 1 ? 1 / p.aspect : 1, ay = p.aspect < 1 ? p.aspect : 1; // aspect = ширина/высота рамки
  nodes.forEach(n => { n.x = 0.5 + (n.x - cx) * k * ax; n.y = 0.5 + (n.y - cy) * k * ay; });
  return { rows, cols, nodes };
}

const at = (m, r, c) => m.nodes[r * m.cols + c];
const cr = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);

// значение узла как вектор [x,y,r,g,b,a]; за краем — экстраполяция позиции и повтор цвета
function nodeVec(m, r, c) {
  const rr = clamp(r, 0, m.rows - 1), cc = clamp(c, 0, m.cols - 1);
  const n = at(m, rr, cc);
  let x = n.x, y = n.y;
  if (rr !== r || cc !== c) {
    const n2 = at(m, clamp(rr - (r - rr), 0, m.rows - 1), clamp(cc - (c - cc), 0, m.cols - 1));
    x = 2 * n.x - n2.x; y = 2 * n.y - n2.y;
  }
  return [x, y, n.c[0], n.c[1], n.c[2], n.a];
}

// Точка поверхности в параметрах сетки (U вдоль колонок, V вдоль рядов)
export function evalAt(m, U, V) {
  const c = clamp(Math.floor(U), 0, m.cols - 2), r = clamp(Math.floor(V), 0, m.rows - 2);
  const u = U - c, v = V - r;
  const rowsV = [];
  for (let k = -1; k <= 2; k++) {
    const a = nodeVec(m, r + k, c - 1), b = nodeVec(m, r + k, c), d = nodeVec(m, r + k, c + 1), e = nodeVec(m, r + k, c + 2);
    rowsV.push(a.map((_, i) => cr(a[i], b[i], d[i], e[i], u)));
  }
  return rowsV[0].map((_, i) => cr(rowsV[0][i], rowsV[1][i], rowsV[2][i], rowsV[3][i], v));
}

export function resample(m, rows, cols) {
  const nodes = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const v = evalAt(m, c / (cols - 1) * (m.cols - 1), r / (rows - 1) * (m.rows - 1));
    const border = r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
    nodes.push({ x: v[0], y: v[1], c: [clamp(v[2], 0, 255), clamp(v[3], 0, 255), clamp(v[4], 0, 255)], a: border ? at(m, clamp(Math.round(r / (rows - 1) * (m.rows - 1)), 0, m.rows - 1), clamp(Math.round(c / (cols - 1) * (m.cols - 1)), 0, m.cols - 1)).a : clamp(v[5], 0, 1) });
  }
  return { rows, cols, nodes };
}

export const cloneMesh = m => ({ rows: m.rows, cols: m.cols, nodes: m.nodes.map(n => ({ x: n.x, y: n.y, c: n.c.slice(), a: n.a })) });

// ——— WebGL-рендер ———
let gl, glCanvas, prog, buf, maxTex = 4096;
const VS = `attribute vec2 p; attribute vec4 col; uniform vec4 tr; varying vec4 vc;
void main(){ vec2 q = (p * tr.xy + tr.zw); gl_Position = vec4(q.x*2.0-1.0, 1.0-q.y*2.0, 0.0, 1.0); vc = col; }`;
const FS = `precision highp float; varying vec4 vc;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
void main(){ vec4 c = clamp(vc, 0.0, 1.0); float a = c.a; vec3 rgb = c.rgb;
  float n = (h(gl_FragCoord.xy) - 0.5) / 255.0; rgb += n; a = clamp(a + n, 0.0, 1.0);
  gl_FragColor = vec4(rgb * a, a); }`;

function initGL() {
  if (gl) return true;
  glCanvas = makeCanvas(16, 16);
  gl = glCanvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true, alpha: true });
  if (!gl) return false;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  buf = gl.createBuffer();
  maxTex = Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
  return true;
}

function tessellate(m, S) {
  const pr = m.rows - 1, pc = m.cols - 1;
  // предвычисляем сетку точек (pr*S+1) x (pc*S+1)
  const NR = pr * S + 1, NC = pc * S + 1, pts = new Array(NR * NC);
  for (let i = 0; i < NR; i++) for (let j = 0; j < NC; j++) pts[i * NC + j] = evalAt(m, j / S, i / S);
  const out = new Float32Array(pr * pc * S * S * 6 * 6);
  let o = 0;
  const push = v => { out[o++] = v[0]; out[o++] = v[1]; out[o++] = v[2] / 255; out[o++] = v[3] / 255; out[o++] = v[4] / 255; out[o++] = v[5]; };
  for (let i = 0; i < NR - 1; i++) for (let j = 0; j < NC - 1; j++) {
    const a = pts[i * NC + j], b = pts[i * NC + j + 1], c = pts[(i + 1) * NC + j], d = pts[(i + 1) * NC + j + 1];
    push(a); push(b); push(c); push(b); push(d); push(c);
  }
  return out;
}

// Рендер облака в 2D-канвас W×H (прозрачный фон). softness — радиус размытия в px
export function renderCloud(m, W, H, softness = 0, opts = {}) {
  W = Math.max(1, Math.round(W)); H = Math.max(1, Math.round(H));
  const out = makeCanvas(W, H);
  if (!initGL()) { toast('WebGL недоступен'); return out; }
  const S = opts.quality === 'low' ? 6 : Math.max(8, Math.min(20, Math.round(Math.max(W, H) / (Math.max(m.rows, m.cols) * 18))));
  const data = tessellate(m, S);
  const tile = maxTex;
  const octx = out.getContext('2d');
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
  const lp = gl.getAttribLocation(prog, 'p'), lc = gl.getAttribLocation(prog, 'col');
  gl.enableVertexAttribArray(lp); gl.enableVertexAttribArray(lc);
  gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(lc, 4, gl.FLOAT, false, 24, 8);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const utr = gl.getUniformLocation(prog, 'tr');
  for (let ty = 0; ty < H; ty += tile) for (let tx = 0; tx < W; tx += tile) {
    const tw = Math.min(tile, W - tx), th = Math.min(tile, H - ty);
    if (glCanvas.width !== tw || glCanvas.height !== th) { glCanvas.width = tw; glCanvas.height = th; }
    gl.viewport(0, 0, tw, th);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    // p (0..1 облака) -> координаты тайла 0..1
    gl.uniform4f(utr, W / tw, H / th, -tx / tw, -ty / th);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
    octx.drawImage(glCanvas, 0, 0, tw, th, tx, ty, tw, th);
  }
  if (softness > 0.5) return blurCanvas(out, softness);
  return out;
}

// ——— Состояние модуля ———
export const state = {
  w: 1600, h: 1400, rows: 6, cols: 6, shape: 'blob', palette: 'csk', seed: 7,
  irregular: 0.4, warp: 0.35, contrast: 0.55, brightness: 0.6, darkEdge: 0.5, softness: 0.25,
  bg: 'gray', showMesh: true, preset: 'all',
  anim: { type: 'loop', duration: 6, amount: 0.5 },
};
let mesh = generateMesh({ ...state, aspect: 1600 / 1400 });
let selected = -1, dragging = -1, app;
export const getMesh = () => mesh;
export const setMesh = m => { mesh = cloneMesh(m); app && app.requestDraw(); };
const softPx = (W, H) => state.softness * Math.min(W, H) * 0.06;

function regenerate() { mesh = generateMesh({ ...state, aspect: state.w / state.h }); selected = -1; app.requestDraw(); refreshNode(); }

// Кадр анимации: возмущаем сетку
export function animatedMesh(m, t, a = state.anim) {
  const T = a.duration, amt = a.amount;
  const out = cloneMesh(m);
  let alpha = 1;
  if (a.type === 'appear') alpha = clamp(t / (T * 0.8));
  if (a.type === 'disappear') alpha = 1 - clamp((t - T * 0.2) / (T * 0.8));
  if (a.type === 'loop') alpha = clamp(t / (T * 0.25)) * (1 - clamp((t - T * 0.75) / (T * 0.25)));
  const flow = a.type === 'flow' || a.type === 'loop';
  const ph = t / T * Math.PI * 2;
  out.nodes.forEach((n, i) => {
    const r = Math.floor(i / m.cols), c = i % m.cols;
    const border = r === 0 || c === 0 || r === m.rows - 1 || c === m.cols - 1;
    if (flow && !border) {
      // переливание: цвет берём из соседней области поверхности, точка дышит
      const U = clamp(c + Math.sin(ph + r * 0.9) * amt * 0.9, 0, m.cols - 1), V = clamp(r + Math.cos(ph + c * 0.8) * amt * 0.9, 0, m.rows - 1);
      const v = evalAt(m, U, V);
      n.c = [clamp(v[2], 0, 255), clamp(v[3], 0, 255), clamp(v[4], 0, 255)];
      n.x += Math.sin(ph + i * 1.3) * amt * 0.012; n.y += Math.cos(ph + i * 0.7) * amt * 0.012;
    }
    n.a *= alpha;
  });
  return out;
}

let playing = false, playStart = 0;
function viewDraw(view) {
  const ctx = view.getContext('2d'), W = view.width, H = view.height;
  ctx.fillStyle = state.bg === 'gray' ? '#5f5f5f' : '#000'; ctx.fillRect(0, 0, W, H);
  const t = playing ? ((performance.now() - playStart) / 1000) % state.anim.duration : null;
  const m = t === null ? mesh : animatedMesh(mesh, t);
  ctx.drawImage(renderCloud(m, W, H, softPx(W, H), { quality: playing ? 'low' : 'high' }), 0, 0);
  if (state.showMesh && !playing) drawMeshOverlay(ctx, W, H);
  if (playing) app.requestDraw();
}

function drawMeshOverlay(ctx, W, H) {
  ctx.save(); ctx.strokeStyle = 'rgba(80,130,255,.9)'; ctx.lineWidth = 1;
  const steps = 12;
  for (let r = 0; r < mesh.rows; r++) { ctx.beginPath(); for (let k = 0; k <= (mesh.cols - 1) * steps; k++) { const v = evalAt(mesh, k / steps, r); k ? ctx.lineTo(v[0] * W, v[1] * H) : ctx.moveTo(v[0] * W, v[1] * H); } ctx.stroke(); }
  for (let c = 0; c < mesh.cols; c++) { ctx.beginPath(); for (let k = 0; k <= (mesh.rows - 1) * steps; k++) { const v = evalAt(mesh, c, k / steps); k ? ctx.lineTo(v[0] * W, v[1] * H) : ctx.moveTo(v[0] * W, v[1] * H); } ctx.stroke(); }
  const hs = Math.max(4, W / 220);
  mesh.nodes.forEach((n, i) => {
    ctx.fillStyle = i === selected ? '#fff' : 'rgba(80,130,255,1)';
    ctx.fillRect(n.x * W - hs, n.y * H - hs, hs * 2, hs * 2);
    if (i === selected) { ctx.strokeStyle = '#2b5bff'; ctx.lineWidth = 2; ctx.strokeRect(n.x * W - hs - 2, n.y * H - hs - 2, hs * 2 + 4, hs * 2 + 4); }
  });
  ctx.restore();
}

function hitNode(p) {
  const tol = Math.max(18, state.w / 45);
  let best = -1, bd = tol;
  mesh.nodes.forEach((n, i) => { const d = Math.hypot(n.x * state.w - p.x, n.y * state.h - p.y); if (d < bd) { bd = d; best = i; } });
  return best;
}
const pointer = {
  down(p) {
    if (!state.showMesh) return false;
    const i = hitNode(p); selected = i; dragging = i; refreshNode(); app.requestDraw(); return i >= 0;
  },
  move(p) { if (dragging < 0) return; const n = mesh.nodes[dragging]; n.x = p.x / state.w; n.y = p.y / state.h; app.requestDraw(); },
  up() { dragging = -1; },
};

// ——— Панель узла ———
const nodeUI = { color: '#ffffff', alpha: 1 };
let nodeBox;
function refreshNode() {
  if (!nodeBox) return;
  nodeBox.innerHTML = '';
  if (selected < 0) { nodeBox.append(hint('Нажмите на узел сетки, чтобы перекрасить или сдвинуть его.')); return; }
  const n = mesh.nodes[selected];
  nodeUI.color = rgb2hex(n.c); nodeUI.alpha = n.a;
  const swatches = el('div', { class: 'swatches' });
  const pal = CLOUD_PALETTES[state.palette] || CLOUD_PALETTES.csk;
  [...new Set(Object.values(CLOUD_PALETTES).flatMap(p => p.hues.flat()))].forEach(hex => {
    swatches.append(el('button', { type: 'button', class: 'swatch', style: `background:${hex}`, title: hex, onclick: () => { n.c = hex2rgb(hex); nodeUI.color = hex; app.requestDraw(); refreshNode(); } }));
  });
  nodeBox.append(
    colorCtl('Цвет узла', nodeUI, 'color', () => { n.c = hex2rgb(nodeUI.color); app.requestDraw(); }),
    swatches,
    slider('Непрозрачность узла', nodeUI, 'alpha', 0, 1, 0.01, () => { n.a = nodeUI.alpha; app.requestDraw(); }, v => Math.round(v * 100) + '%'),
  );
  void pal;
}

// ——— Экспорт ———
const exportTarget = () => ({
  name: () => `efir_cloud_${state.preset}_${state.seed}`,
  size: () => ({ w: state.w, h: state.h }),
  transparent: true,
  render: async scale => renderCloud(mesh, state.w * scale, state.h * scale, softPx(state.w * scale, state.h * scale)),
  svg: async scale => {
    const c = renderCloud(mesh, state.w * scale, state.h * scale, softPx(state.w * scale, state.h * scale));
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${state.w * scale}" height="${state.h * scale}" viewBox="0 0 ${state.w} ${state.h}">\n<image width="${state.w}" height="${state.h}" xlink:href="${c.toDataURL('image/png')}"/>\n</svg>`;
  },
});

// Облако из редактора → макет (копия сетки; правки здесь потом не меняют макет, пока не отправите снова)
export function sendToLayout() {
  if (!app) return;
  app.modules.layout.setCloudMesh(mesh, state.w / state.h, state.softness);
  app.switchTab('layout');
  toast('Облако в макете. Выделите его на холсте, чтобы подвинуть или масштабировать', 4500);
}

// ——— Панель ———
export function buildPanel(root, appRef) {
  app = appRef;
  const ctls = [];
  const r = c => (ctls.push(c), c);
  const applyPreset = () => {
    const d = DIRECTIONS[state.preset]; if (!d) return;
    state.shape = d.shape; state.palette = d.palette; ctls.forEach(c => c.sync && c.sync()); regenerate();
  };
  const wN = number('Ширина, px', state, 'w', 100, 8000, () => { app.setDesignSize(state.w, state.h); }),
    hN = number('Высота, px', state, 'h', 100, 8000, () => { app.setDesignSize(state.w, state.h); });
  nodeBox = el('div');
  root.append(
    section('Автоматическое облако',
      r(select('Направление', state, 'preset', { robo: 'Робототехника — круг, циан', eng: 'Инженерия — квадрат, синий', phys: 'Физика — треугольник, красный', all: 'Общее — пятно, ЦСК', custom: 'Своё' }, applyPreset)),
      r(select('Форма', state, 'shape', SHAPES, () => { state.preset = 'custom'; regenerate(); })),
      r(select('Окраска', state, 'palette', Object.fromEntries(Object.entries(CLOUD_PALETTES).map(([k, v]) => [k, v.name])), () => { state.preset = 'custom'; regenerate(); })),
      row(button('🎲 Новое облако', () => { state.seed = Math.floor(Math.random() * 1e6); regenerate(); }, 'primary'), button('→ Отправить в макет', sendToLayout)),
      r(slider('Плотность сетки', state, 'rows', 4, 10, 1, () => { state.cols = state.rows; regenerate(); })),
      r(slider('Неровность контура', state, 'irregular', 0, 1, 0.01, regenerate)),
      r(slider('Искривление сетки', state, 'warp', 0, 1, 0.01, regenerate)),
      r(slider('Контраст пятен', state, 'contrast', 0, 1, 0.01, regenerate)),
      r(slider('Яркость', state, 'brightness', 0, 1, 0.01, regenerate)),
      r(slider('Тёмный край', state, 'darkEdge', 0, 1, 0.01, regenerate)),
    ),
    section('Ручное редактирование',
      toggle('Показывать сетку', state, 'showMesh', () => app.requestDraw()),
      nodeBox,
      row(button('+ ряд/колонка', () => { mesh = resample(mesh, Math.min(14, mesh.rows + 1), Math.min(14, mesh.cols + 1)); selected = -1; refreshNode(); app.requestDraw(); }),
        button('− ряд/колонка', () => { mesh = resample(mesh, Math.max(3, mesh.rows - 1), Math.max(3, mesh.cols - 1)); selected = -1; refreshNode(); app.requestDraw(); })),
      slider('Мягкость (размытие)', state, 'softness', 0, 1, 0.01, () => app.requestDraw()),
      row(button('→ Отправить в макет', sendToLayout, 'primary')),
      segmented('Фон просмотра', state, 'bg', { gray: 'Серый', black: 'Чёрный' }, () => app.requestDraw()),
    ),
    section('Размер холста', row(wN, hN)),
    section('Анимация',
      select('Тип', state.anim, 'type', { appear: 'Проявление', flow: 'Переливание', disappear: 'Исчезновение', loop: 'Проявление → переливание → исчезновение' }),
      slider('Длительность, с', state.anim, 'duration', 2, 20, 0.5),
      slider('Сила переливания', state.anim, 'amount', 0.1, 1, 0.05),
      row(button('▶ Превью', e => { playing = !playing; playStart = performance.now(); e.target.textContent = playing ? '■ Стоп' : '▶ Превью'; app.requestDraw(); })),
      ...videoSection(state.anim, () => ({ w: state.w, h: state.h, draw: (ctx, w, h, t) => { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); const c = renderCloud(animatedMesh(mesh, t), w, h, softPx(w, h), { quality: w > 2000 ? 'low' : 'high' }); ctx.drawImage(c, 0, 0); } }), () => 'efir_cloud_anim'),
    ),
    exportSection(exportTarget, { svgNote: 'Браузеры не поддерживают mesh-градиенты в SVG, поэтому облако вшивается в SVG растром нужного масштаба. PNG — с прозрачностью.' }),
  );
  refreshNode();
}

export const module = {
  id: 'cloud', title: 'Облака', icon: '☁',
  get size() { return { w: state.w, h: state.h }; },
  buildPanel, draw: viewDraw, pointer, exportTarget,
  serialize: () => ({ ...state, anim: { ...state.anim }, mesh: cloneMesh(mesh) }),
  load(o) { const { mesh: m, anim, ...rest } = o; Object.assign(state, rest); if (anim) Object.assign(state.anim, anim); /* на месте: к state.anim привязана панель */ mesh = m ? cloneMesh(m) : generateMesh({ ...state, aspect: state.w / state.h }); selected = -1; refreshNode(); app && app.requestDraw(); },
  regenerate: (opts = {}) => { Object.assign(state, opts); regenerate(); },
  sendToLayout,
};
