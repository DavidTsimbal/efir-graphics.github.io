// Документы: дипломы (1–3 место), сертификат участника, благодарственные письма.
// Геометрия задаётся в pt по утверждённым макетам (A4 + вылеты 3 мм) и рисуется тремя способами:
// Canvas (превью, PNG/JPG), jsPDF (векторный PDF с живым текстом), SVG (живой текст для Illustrator).
import { LOGO } from './brand.js';
import { LYCEUM_D } from './lyceum-path.js';
import { el, section, slider, select, segmented, toggle, text, button, hint, row, toast, busy, syncAll } from './ui.js';
import { makeCanvas, loadImage, downloadBlob, canvasToBlob, esc, raf } from './util.js';
import { exportSection } from './exporter.js';

const BLEED = 3 * 72 / 25.4;                   // 3 мм в pt
const LAND = { w: 858.8976, h: 612.2834 };      // 303×216 мм (A4 альбом + вылеты)
const PORT = { w: 612.2834, h: 858.8976 };
const PX_PER_PT = 150 / 72;                     // 1x = 150 dpi
const C = { white: '#FFFFFF', cyan: '#00E0F0', grey: '#9C9C9C', rule: '#6A6A6A' };
const CLOUDS = [58, 59, 60, 61, 62, 63, 64, 65];
const DIGIT_LSB = { 0: 50, 1: 9, 2: 42, 3: 36, 4: 23, 5: 34, 6: 51, 7: 9, 8: 49, 9: 47 }; // Unbounded Regular, ед./1000

export const KINDS = { diploma: 'Диплом', cert: 'Сертификат участника', letter_help: 'Письмо: помощь', letter_speaker: 'Письмо: спикер' };
const FEST_DESC = 'Фестиваля экспериментальной физики,\nинженерии и робототехники «ЭФИР»';
const PRESETS = {
  diploma: {
    label: '', sub: 'команда «Инерция»', desc: '{место} место в инженерной игре «Гравимобиль»\n' + FEST_DESC,
    role1: 'Директор Лицея НИУ ВШЭ', role2: 'Председатель жюри\nинженерной игры',
  },
  cert: {
    label: 'СЕРТИФИКАТ УЧАСТНИКА', sub: 'Лицей НИУ ВШЭ, 10 класс',
    desc: 'за участие в Фестивале экспериментальной\nфизики, инженерии и\nробототехники «ЭФИР»',
    role1: 'Директор Лицея НИУ ВШЭ', role2: 'Руководитель фестиваля\n«ЭФИР»', cloud: { img: 65, rot: 90 },
  },
  letter_help: {
    greeting: 'Уважаемая Анна Сергеевна!', highlight: '',
    body: 'Благодарим Вас за помощь в подготовке и проведении Фестиваля экспериментальной физики, инженерии и робототехники «ЭФИР», который прошёл в Лицее НИУ ВШЭ 16 января 2027 года.\n\nФестиваль складывается из сотен незаметных дел: площадки и оборудование, расписание и навигация, встреча гостей и помощь участникам. Благодаря Вашей работе всё это сложилось в один день, когда физику можно было увидеть, потрогать и запустить своими руками.\n\nСпасибо, что были в команде «ЭФИРа»!',
    role1: 'Директор Лицея НИУ ВШЭ', role2: 'Руководитель фестиваля\n«ЭФИР»', cloud: { img: 61, rot: 270 },
  },
  letter_speaker: {
    greeting: 'Уважаемый Дмитрий Андреевич!', highlight: 'Мастер-класс «Тема выступления»',
    body: 'Благодарим Вас за выступление на Фестивале экспериментальной физики, инженерии и робототехники «ЭФИР», который прошёл в Лицее НИУ ВШЭ 16 января 2027 года:\n\nВы показали участникам, что наука делается руками: за каждой формулой стоит опыт, а за каждым опытом — вопрос, который хочется задать самому. Для многих школьников Ваше выступление стало первым знакомством с настоящей исследовательской и инженерной работой.\n\nБудем рады снова видеть Вас на «ЭФИРе»!',
    role1: 'Директор Лицея НИУ ВШЭ', role2: 'Руководитель фестиваля\n«ЭФИР»', cloud: { img: 58, rot: 90 },
  },
};
const PLACE_CLOUD = { 1: { img: 63, rot: 0 }, 2: { img: 59, rot: 270 }, 3: { img: 64, rot: 180 } };
const CERT_BOX = [120, 70, 480, 560];
const LETTER_BOX = { letter_help: [395, 470, 650, 880], letter_speaker: [375, 470, 640, 890] };

export const state = {
  kind: 'diploma', place: 1, bleed: true, date: '16.01.2027',
  label: '', name: 'Мария Иванова', sub: PRESETS.diploma.sub, desc: PRESETS.diploma.desc,
  sig1: 'И. О. Фамилия', role1: PRESETS.diploma.role1, sig2: 'И. О. Фамилия', role2: PRESETS.diploma.role2,
  greeting: PRESETS.letter_speaker.greeting, highlight: PRESETS.letter_speaker.highlight, body: PRESETS.letter_speaker.body,
  cloud: { img: 63, rot: 0, scale: 1, x: 0, y: 0 },
  batch: '',
};

const isLetter = () => state.kind.startsWith('letter');
const autoLabel = () => state.kind === 'cert' ? 'СЕРТИФИКАТ УЧАСТНИКА' : state.place === 1 ? 'ДИПЛОМ ПОБЕДИТЕЛЯ' : 'ДИПЛОМ ПРИЗЁРА';

export function applyPreset(kind = state.kind, place = state.place) {
  state.kind = kind; state.place = place;
  const p = PRESETS[kind];
  for (const k of ['sub', 'desc', 'role1', 'role2', 'greeting', 'highlight', 'body']) if (p[k] !== undefined) state[k] = p[k];
  state.label = '';
  const cl = kind === 'diploma' ? PLACE_CLOUD[place] : p.cloud;
  Object.assign(state.cloud, cl, { scale: 1, x: 0, y: 0 });
}

// ——— Ресурсы ———
const cloudImgs = {};
let app = null;
export async function init() {
  await Promise.all(CLOUDS.map(async n => { cloudImgs[n] = await loadImage(`./assets/clouds/tri_${n}.png`); }));
}

// ——— Текст и измерения (общие для всех способов вывода) ———
const FAM = { U: 'Unbounded', M: 'Ubuntu Mono' };
const meas = makeCanvas(8, 8).getContext('2d');
try { meas.fontKerning = 'none'; } catch { /* старые браузеры */ }
const cssFont = (fam, w, size) => `${w} ${size}px "${FAM[fam]}"`;
function textWidth(str, fam, w, size, track = 0) {
  meas.font = cssFont(fam, w, size);
  return meas.measureText(str).width + track * Math.max(0, [...str].length - 1);
}
function wrapText(str, fam, w, size, maxW) {
  const out = [];
  for (const para of String(str).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean); let line = '';
    if (!words.length) { out.push(''); continue; }
    for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (textWidth(t, fam, w, size) > maxW && line) { out.push(line); line = wd; } else line = t; }
    out.push(line);
  }
  return out;
}
const fitSize = (str, fam, w, size, maxW) => { const tw = textWidth(str, fam, w, size); return tw > maxW ? size * maxW / tw : size; };

// ——— Геометрия страницы в pt (координаты страницы с вылетами) ———
export function pageSize() {
  const P = isLetter() ? PORT : LAND, b = state.bleed ? 0 : 2 * BLEED;
  return { w: P.w - b, h: P.h - b, full: P };
}

function geometry() {
  const s = state, items = [];
  const T = (x, y, str, fam, w, size, color = C.white, extra = {}) => items.push({ t: 'text', x, y, str, fam, w, size, color, ...extra });
  let cloudBox;
  if (!isLetter()) {
    // вертикальное Э Ф И Р
    [['Э', 66.31, 169.25], ['Ф', 44.26, 293.17], ['И', 63.90, 417.77], ['Р', 71.06, 542.75]].forEach(([ch, x, y]) => T(x, y, ch, 'U', 400, 136.15));
    const X = 513, X2 = 670.4, COLW = 810.7 - X;
    ['Фестиваль Экспериментальной', 'Физики, Инженерии', 'и Робототехники'].forEach((l, i) => T(X, [74.06, 87.06, 100.59][i], l, 'U', 500, 9.65));
    items.push({ t: 'lyc', x: 779.669, y: 66.784, s: 31.011 });
    const F_BASE = 293.17, F_MID = (189 + 295.5) / 2, GAP = (347.7 - 9.01 * 0.75) - F_BASE;
    let top;
    if (s.kind === 'diploma') {
      const d = String(s.place), size = 100 / 0.75;
      T(X - (DIGIT_LSB[d[0]] || 0) * size / 1000, F_BASE, d, 'U', 400, size);
      top = F_BASE - 100;
    } else {
      top = F_MID - 62.5; items.push({ t: 'sym', x: X, y: top, h: 125 });
    }
    T(X, top - GAP, s.date, 'U', 500, 9.65);
    const label = (s.label || autoLabel()).toUpperCase();
    T(X, 347.7, label, 'U', 400, 9.01, C.cyan, { track: 1.573 });
    T(X, 387.5, s.name, 'U', 400, fitSize(s.name, 'U', 400, 25.99, COLW));
    T(X, 407.5, s.sub, 'M', 400, 11, C.grey);
    const desc = s.desc.replace(/\{место\}/g, s.place);
    wrapText(desc, 'M', 400, 13, COLW).slice(0, 4).forEach((l, i) => T(X, 434.6 + i * 15.75, l, 'M', 400, 13));
    items.push({ t: 'rule', x0: 513.1, x1: 653.4, y: 504 }, { t: 'rule', x0: 670.4, x1: 810.7, y: 504 });
    [[X, s.sig1, s.role1], [X2, s.sig2, s.role2]].forEach(([x, n, r]) => {
      T(x, 518.6, n, 'M', 400, 11);
      wrapText(r, 'M', 400, 9, 140).slice(0, 3).forEach((l, i) => T(x, 530.6 + i * 10, l, 'M', 400, 9, C.grey));
    });
    cloudBox = CERT_BOX;
  } else {
    const W = PORT.w, LX = 48.2, LW = 564.1 - LX;
    items.push({ t: 'sym', x: 48.2, y: 48.2, h: 34 });
    [['Фестиваль', 57.8], ['Экспериментальной Физики,', 69.07], ['Инженерии и Робототехники', 80.22]].forEach(([l, y]) => T(W / 2, y, l, 'U', 500, 8.56, C.white, { align: 'c' }));
    items.push({ t: 'lyc', x: 530.107, y: 48.19, s: 34.044 });
    [['Э', 45.53], ['Ф', 194.20], ['И', 363.61], ['Р', 507.22]].forEach(([ch, x]) => T(x, 161.8, ch, 'U', 400, 75.8));
    T(48.18, 188.75, 'Лицей НИУ ВШЭ', 'U', 500, 12.23);
    T(564.1 - 12.04 * 0.027, 188.75, s.date, 'U', 500, 12.04, C.white, { align: 'r' });
    T(LX, 237.2, 'БЛАГОДАРСТВЕННОЕ ПИСЬМО', 'U', 400, 9.01, C.cyan, { track: 1.525 });
    T(LX, 273.2, s.greeting, 'U', 400, fitSize(s.greeting, 'U', 400, 18.99, LW));
    let y = 303.8;
    const paras = s.body.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    paras.forEach((p, i) => {
      for (const l of wrapText(p.replace(/\n/g, ' '), 'M', 400, 12.5, LW)) { T(LX, y, l, 'M', 400, 12.5); y += 17; }
      y += 6;
      if (i === 0 && s.highlight.trim()) {
        y += 2; T(LX, y + 2, s.highlight, 'U', 400, fitSize(s.highlight, 'U', 400, 12.5, LW), C.cyan); y += 24;
      }
    });
    items.push({ t: 'rule', x0: 48.2, x1: 195.6, y: 765.4 }, { t: 'rule', x0: 218.3, x1: 365.7, y: 765.4 });
    [[LX, s.sig1, s.role1], [218.2, s.sig2, s.role2]].forEach(([x, n, r]) => {
      T(x, 779.6, n, 'M', 400, 11);
      wrapText(r, 'M', 400, 9, 140).slice(0, 3).forEach((l, i) => T(x, 791.8 + i * 10, l, 'M', 400, 9, C.grey));
    });
    cloudBox = LETTER_BOX[s.kind];
  }
  // облако: вписываем повёрнутую картинку в бокс, затем масштаб и сдвиг
  const img = cloudImgs[s.cloud.img];
  let cloud = null;
  if (img) {
    const rot = ((s.cloud.rot % 360) + 360) % 360, sw = rot % 180 ? img.height : img.width, sh = rot % 180 ? img.width : img.height;
    const [x0, y0, x1, y1] = cloudBox, k = Math.min((x1 - x0) / sw, (y1 - y0) / sh) * s.cloud.scale;
    cloud = { img, rot, cx: (x0 + x1) / 2 + s.cloud.x, cy: (y0 + y1) / 2 + s.cloud.y, w: img.width * k, h: img.height * k, bw: sw * k, bh: sh * k };
  }
  return { items, cloud };
}

// ——— Canvas ———
function drawText(ctx, it) {
  ctx.font = cssFont(it.fam, it.w, it.size); ctx.fillStyle = it.color; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const tw = textWidth(it.str, it.fam, it.w, it.size, it.track || 0);
  let x = it.x - (it.align === 'c' ? tw / 2 : it.align === 'r' ? tw : 0);
  if (!it.track) { ctx.fillText(it.str, x, it.y); return; }
  for (const ch of it.str) { ctx.fillText(ch, x, it.y); x += ctx.measureText(ch).width + it.track; }
}
let lycPath = null;
export function render(ctx, Wpx, Hpx, { overlay = false } = {}) {
  const { w, h } = pageSize(), off = state.bleed ? 0 : -BLEED;
  const g = geometry();
  ctx.save();
  try { ctx.fontKerning = 'none'; } catch { /* */ }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, Wpx, Hpx);
  ctx.scale(Wpx / w, Hpx / h); ctx.translate(off, off);
  if (g.cloud) {
    const c = g.cloud; ctx.save(); ctx.translate(c.cx, c.cy); ctx.rotate(c.rot * Math.PI / 180);
    ctx.drawImage(c.img, -c.w / 2, -c.h / 2, c.w, c.h); ctx.restore();
  }
  for (const it of g.items) {
    if (it.t === 'text') drawText(ctx, it);
    else if (it.t === 'sym') { const k = it.h / LOGO.h; ctx.fillStyle = C.white; for (const [x, y, r] of LOGO.dots) { ctx.beginPath(); ctx.arc(it.x + x * k, it.y + y * k, r * k, 0, Math.PI * 2); ctx.fill(); } }
    else if (it.t === 'lyc') { lycPath = lycPath || new Path2D(LYCEUM_D); ctx.save(); ctx.translate(it.x, it.y); ctx.scale(it.s, it.s); ctx.fillStyle = C.white; ctx.fill(lycPath, 'evenodd'); ctx.restore(); }
    else if (it.t === 'rule') { ctx.strokeStyle = C.rule; ctx.lineWidth = 0.51; ctx.beginPath(); ctx.moveTo(it.x0, it.y); ctx.lineTo(it.x1, it.y); ctx.stroke(); }
  }
  if (overlay) {
    if (g.cloud) { ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1; ctx.strokeRect(g.cloud.cx - g.cloud.bw / 2, g.cloud.cy - g.cloud.bh / 2, g.cloud.bw, g.cloud.bh); }
    if (state.bleed) { ctx.strokeStyle = 'rgba(255,0,255,.55)'; ctx.setLineDash([]); ctx.lineWidth = 0.6; const P = pageSize().full; ctx.strokeRect(BLEED, BLEED, P.w - 2 * BLEED, P.h - 2 * BLEED); }
  }
  ctx.restore();
  return g;
}

// ——— PDF (jsPDF, вектор + живой текст) ———
let fontB64 = null;
async function fontsBase64() {
  if (fontB64) return fontB64;
  const files = { UnbR: 'Unbounded-Regular.ttf', UnbM: 'Unbounded-Medium.ttf', UMono: 'UbuntuMono-Regular.ttf' };
  fontB64 = {};
  await Promise.all(Object.entries(files).map(async ([id, f]) => {
    const buf = new Uint8Array(await (await fetch('./assets/fonts/' + f)).arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    fontB64[id] = [f, btoa(bin)];
  }));
  return fontB64;
}
function registerFonts(doc) {
  for (const [id, [file, b64]] of Object.entries(fontB64)) { doc.addFileToVFS(file, b64); doc.addFont(file, id, 'normal'); }
}
const pdfFontId = it => it.fam === 'M' ? 'UMono' : it.w >= 500 ? 'UnbM' : 'UnbR';
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
let lycCmds = null;
function parsePath(d) {
  const out = []; const re = /([MLCZ])([^MLCZ]*)/g; let m;
  while ((m = re.exec(d))) out.push([m[1], m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : []]);
  return out;
}
function cloudRaster(c) {
  // облако на чёрной подложке размером со свой бокс (без прозрачности — ровный чёрный в любом просмотрщике)
  const k = Math.min(2, 2400 / Math.max(c.bw, c.bh) / PX_PER_PT) * PX_PER_PT;
  const cv = makeCanvas(c.bw * k, c.bh * k), x = cv.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height);
  x.translate(cv.width / 2, cv.height / 2); x.rotate(c.rot * Math.PI / 180); x.drawImage(c.img, -c.w * k / 2, -c.h * k / 2, c.w * k, c.h * k);
  return cv;
}
// Рисует текущую страницу в doc (единицы doc — мм). Вызывается экспортёром и пакетной выгрузкой.
function drawPdfPage(doc) {
  const u = 25.4 / 72, off = state.bleed ? 0 : -BLEED, P = v => (v + off) * u;
  const { w, h } = pageSize(), g = geometry();
  doc.setFillColor(0, 0, 0); doc.rect(-2, -2, w * u + 4, h * u + 4, 'F');
  if (g.cloud) { const c = g.cloud; doc.addImage(cloudRaster(c), 'PNG', P(c.cx - c.bw / 2), P(c.cy - c.bh / 2), c.bw * u, c.bh * u, undefined, 'FAST'); }
  for (const it of g.items) {
    if (it.t === 'text') {
      doc.setFont(pdfFontId(it), 'normal'); doc.setFontSize(it.size); doc.setTextColor(...hexRgb(it.color));
      const tw = textWidth(it.str, it.fam, it.w, it.size, it.track || 0);
      const x = it.x - (it.align === 'c' ? tw / 2 : it.align === 'r' ? tw : 0);
      doc.text(it.str, P(x), P(it.y), it.track ? { charSpace: it.track * u } : undefined);
    } else if (it.t === 'sym') {
      const k = it.h / LOGO.h; doc.setFillColor(255, 255, 255);
      for (const [x, y, r] of LOGO.dots) doc.circle(P(it.x + x * k), P(it.y + y * k), r * k * u, 'F');
    } else if (it.t === 'lyc') {
      lycCmds = lycCmds || parsePath(LYCEUM_D); doc.setFillColor(255, 255, 255);
      const X = v => P(it.x + v * it.s), Y = v => P(it.y + v * it.s);
      for (const [op, a] of lycCmds) {
        if (op === 'M') doc.moveTo(X(a[0]), Y(a[1]));
        else if (op === 'L') doc.lineTo(X(a[0]), Y(a[1]));
        else if (op === 'C') doc.curveTo(X(a[0]), Y(a[1]), X(a[2]), Y(a[3]), X(a[4]), Y(a[5]));
        else doc.close();
      }
      doc.fillEvenOdd();
    } else if (it.t === 'rule') {
      doc.setDrawColor(...hexRgb(C.rule)); doc.setLineWidth(0.51 * u); doc.line(P(it.x0), P(it.y), P(it.x1), P(it.y));
    }
  }
  if (state.bleed) {
    try {
      const pc = doc.internal.getCurrentPageInfo().pageContext, b = BLEED; // в pt, как MediaBox
      pc.trimBox = { bottomLeftX: b, bottomLeftY: b, topRightX: w - b, topRightY: h - b };
      pc.bleedBox = { bottomLeftX: 0, bottomLeftY: 0, topRightX: w, topRightY: h };
    } catch { /* без TrimBox */ }
  }
}

// ——— SVG (живой текст) ———
async function toSVG() {
  const { w, h } = pageSize(), off = state.bleed ? 0 : -BLEED, g = geometry(), f = n => +n.toFixed(3);
  const P = v => f(v + off);
  const out = [`<g id="Фон"><rect width="${f(w)}" height="${f(h)}" fill="#000"/></g>`];
  if (g.cloud) {
    const c = g.cloud, cv = makeCanvas(c.bw * 2.5, c.bh * 2.5), x = cv.getContext('2d');
    x.translate(cv.width / 2, cv.height / 2); x.rotate(c.rot * Math.PI / 180); x.drawImage(c.img, -c.w * 1.25, -c.h * 1.25, c.w * 2.5, c.h * 2.5);
    out.push(`<g id="Облако"><image x="${P(c.cx - c.bw / 2)}" y="${P(c.cy - c.bh / 2)}" width="${f(c.bw)}" height="${f(c.bh)}" preserveAspectRatio="none" xlink:href="${cv.toDataURL('image/png')}"/></g>`);
  }
  const logos = [], texts = [], lines = [];
  const famAttr = it => it.fam === 'M' ? 'UbuntuMono-Regular, Ubuntu Mono' : it.w >= 500 ? 'Unbounded-Medium, Unbounded' : 'Unbounded-Regular, Unbounded';
  for (const it of g.items) {
    if (it.t === 'text') {
      const anchor = it.align === 'c' ? 'middle' : it.align === 'r' ? 'end' : 'start';
      texts.push(`<text x="${P(it.x)}" y="${P(it.y)}" font-family="${famAttr(it)}" font-weight="${it.fam === 'M' ? 400 : it.w}" font-size="${f(it.size)}" fill="${it.color}" text-anchor="${anchor}"${it.track ? ` letter-spacing="${f(it.track)}"` : ''}>${esc(it.str)}</text>`);
    } else if (it.t === 'sym') {
      const k = it.h / LOGO.h;
      logos.push(`<g id="Знак_ЭФИР" fill="#fff">${LOGO.dots.map(([x, y, r]) => `<circle cx="${P(it.x + x * k)}" cy="${P(it.y + y * k)}" r="${f(r * k)}"/>`).join('')}</g>`);
    } else if (it.t === 'lyc') {
      logos.push(`<path id="Лого_лицея" fill="#fff" fill-rule="evenodd" transform="translate(${P(it.x)} ${P(it.y)}) scale(${f(it.s)})" d="${LYCEUM_D}"/>`);
    } else if (it.t === 'rule') lines.push(`<line x1="${P(it.x0)}" y1="${P(it.y)}" x2="${P(it.x1)}" y2="${P(it.y)}" stroke="${C.rule}" stroke-width="0.51"/>`);
  }
  out.push(`<g id="Логотипы">${logos.join('')}</g>`, `<g id="Текст">\n${texts.join('\n')}\n</g>`, `<g id="Линии">${lines.join('')}</g>`);
  if (state.bleed) { const P0 = pageSize().full; out.push(`<g id="Обрез_3мм" display="none"><rect x="${f(BLEED)}" y="${f(BLEED)}" width="${f(P0.w - 2 * BLEED)}" height="${f(P0.h - 2 * BLEED)}" fill="none" stroke="#FF00FF" stroke-width="0.25"/></g>`); }
  const mm = 25.4 / 72;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${(w * mm).toFixed(2)}mm" height="${(h * mm).toFixed(2)}mm" viewBox="0 0 ${f(w)} ${f(h)}">
${out.join('\n')}
</svg>`;
}

// ——— Пакетная выгрузка ———
function batchRows() {
  return state.batch.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split('|').map(s => s.trim()));
}
function withRow(r, fn) {
  const keep = { name: state.name, sub: state.sub, greeting: state.greeting, highlight: state.highlight, place: state.place };
  if (isLetter()) { state.greeting = r[0]; if (r[1] !== undefined) state.highlight = r[1]; }
  else { state.name = r[0]; if (r[1] !== undefined && r[1] !== '') state.sub = r[1]; if (state.kind === 'diploma' && /^[123]$/.test(r[2] || '')) state.place = +r[2]; }
  try { return fn(); } finally { Object.assign(state, keep); }
}
async function batchPdf() {
  const rows = batchRows(); if (!rows.length) return toast('Список пуст: по строке на человека');
  busy(true, 'Собираю PDF…'); await raf();
  try {
    await fontsBase64();
    const { w, h } = pageSize(), u = 25.4 / 72, { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: [w * u, h * u], orientation: w > h ? 'l' : 'p', compress: true, putOnlyUsedFonts: true });
    registerFonts(doc);
    rows.forEach((r, i) => { if (i) doc.addPage([w * u, h * u], w > h ? 'l' : 'p'); withRow(r, () => drawPdfPage(doc)); });
    downloadBlob(doc.output('blob'), `efir_${state.kind}_${rows.length}.pdf`);
    toast(`Готово: ${rows.length} стр.`);
  } catch (e) { console.error(e); toast('Ошибка: ' + e.message, 5000); } finally { busy(false); }
}
async function batchPng() {
  const rows = batchRows(); if (!rows.length) return toast('Список пуст: по строке на человека');
  busy(true, 'Рендер PNG…');
  try {
    const zip = new window.JSZip(), { w, h } = pageSize();
    for (let i = 0; i < rows.length; i++) {
      busy(true, `PNG ${i + 1}/${rows.length}…`); await raf();
      const c = makeCanvas(w * PX_PER_PT, h * PX_PER_PT);
      withRow(rows[i], () => render(c.getContext('2d'), c.width, c.height));
      zip.file(`${String(i + 1).padStart(2, '0')}_${rows[i][0].replace(/[^a-zа-яё0-9]+/gi, '_').slice(0, 40)}.png`, await canvasToBlob(c));
    }
    downloadBlob(await zip.generateAsync({ type: 'blob' }), `efir_${state.kind}_png.zip`);
  } catch (e) { console.error(e); toast('Ошибка: ' + e.message, 5000); } finally { busy(false); }
}

// ——— Перетаскивание облака ———
let drag = null;
const pointer = {
  down(p) { drag = { p, x: state.cloud.x, y: state.cloud.y }; return true; },
  move(p) {
    if (!drag) return;
    const k = pageSize().w / (pageSize().w * PX_PER_PT); // px дизайна → pt
    state.cloud.x = drag.x + (p.x - drag.p.x) * k; state.cloud.y = drag.y + (p.y - drag.p.y) * k; app.requestDraw();
  },
  up() { drag = null; app.save && app.save(); },
  // два пальца / колесо мыши — размер облака
  pinch(k, phase) {
    if (phase === 'start') { pinchS0 = state.cloud.scale; return true; }
    state.cloud.scale = Math.max(0.3, Math.min(3, pinchS0 * k)); app.requestDraw();
    if (phase === 'end') { app.save && app.save(); syncAll(app.panels.docs); }
    return true;
  },
  wheel(p, dy) { state.cloud.scale = Math.max(0.3, Math.min(3, state.cloud.scale * Math.exp(-dy * 0.0015))); app.requestDraw(); syncAll(app.panels.docs); return true; },
};
let pinchS0 = 1;

const designSize = () => { const { w, h } = pageSize(); return { w: Math.round(w * PX_PER_PT), h: Math.round(h * PX_PER_PT) }; };
const exportTarget = () => ({
  name: () => {
    const who = isLetter() ? state.greeting : state.name;
    return `efir_${state.kind}${state.kind === 'diploma' ? '_' + state.place : ''}_${who}`.slice(0, 60);
  },
  size: () => { const s = designSize(), { w, h } = pageSize(); return { ...s, mm: [+(w * 25.4 / 72).toFixed(2), +(h * 25.4 / 72).toFixed(2)] }; },
  render: async scale => { const s = designSize(), c = makeCanvas(s.w * scale, s.h * scale); render(c.getContext('2d'), c.width, c.height); return c; },
  svg: toSVG,
  pdfVector: (doc) => { registerFonts(doc); drawPdfPage(doc); },
  prepare: fontsBase64,
});

// ——— Панель ———
let certSec, letterSec, placeCtl;
function refreshVisibility() {
  const show = (e, on) => { e.hidden = !on; e.style.display = on ? '' : 'none'; };
  show(certSec, !isLetter()); show(letterSec, isLetter()); show(placeCtl, state.kind === 'diploma');
}
export function buildPanel(root, appRef) {
  app = appRef;
  const redraw = () => app.requestDraw();
  const resize = () => { const s = designSize(); app.setDesignSize(s.w, s.h); };
  const changeTemplate = () => { applyPreset(state.kind, state.place); refreshVisibility(); syncAll(root); resize(); };
  placeCtl = segmented('Место', state, 'place', { 1: '1', 2: '2', 3: '3' }, () => { state.place = +state.place; const p = PLACE_CLOUD[state.place]; Object.assign(state.cloud, p, { x: 0, y: 0, scale: 1 }); state.label = ''; syncAll(root); redraw(); });
  certSec = section('Текст диплома / сертификата',
    text('Надпись (пусто — автоматически)', state, 'label', redraw, { placeholder: 'ДИПЛОМ ПОБЕДИТЕЛЯ' }),
    text('Имя', state, 'name', redraw),
    text('Вторая строка', state, 'sub', redraw, { placeholder: 'команда «…» / класс' }),
    text('Описание', state, 'desc', redraw, { multiline: true, rows: 3 }),
    hint('{место} подставит цифру места. Переносы строк сохраняются, длинные строки переносятся сами.'),
  );
  letterSec = section('Текст письма',
    text('Обращение', state, 'greeting', redraw),
    text('Текст', state, 'body', redraw, { multiline: true, rows: 8 }),
    hint('Абзацы разделяйте пустой строкой.'),
    text('Выделенная строка после 1-го абзаца (необязательно)', state, 'highlight', redraw, { placeholder: 'Мастер-класс «…»' }),
  );
  root.append(
    section('Шаблон',
      select('Документ', state, 'kind', KINDS, changeTemplate),
      placeCtl,
      text('Дата', state, 'date', redraw),
      toggle('Вылеты 3 мм (для типографии)', state, 'bleed', resize),
      hint('Розовая рамка на холсте — линия обреза, в файл она не попадает.'),
    ),
    certSec, letterSec,
    section('Подписи',
      row(text('Подпись 1', state, 'sig1', redraw), text('Подпись 2', state, 'sig2', redraw)),
      row(text('Должность 1', state, 'role1', redraw, { multiline: true, rows: 2 }), text('Должность 2', state, 'role2', redraw, { multiline: true, rows: 2 })),
    ),
    section('Облако',
      select('Облако', state.cloud, 'img', Object.fromEntries(CLOUDS.map(n => [n, `Трёхцветное ${n}`])), () => { state.cloud.img = +state.cloud.img; redraw(); }),
      segmented('Поворот', state.cloud, 'rot', { 0: '0°', 90: '90°', 180: '180°', 270: '270°' }, () => { state.cloud.rot = +state.cloud.rot; redraw(); }),
      slider('Размер', state.cloud, 'scale', 0.4, 2, 0.01, redraw),
      hint('Облако двигается пальцем или мышью прямо на холсте; размер — двумя пальцами или колесом мыши.'),
      button('Сбросить положение', () => { Object.assign(state.cloud, { x: 0, y: 0, scale: 1 }); syncAll(root); redraw(); }, 'ghost'),
    ),
    section('Пакет: много имён сразу',
      text('Список (по строке на человека)', state, 'batch', () => app.save && app.save(), { multiline: true, rows: 6, placeholder: 'Мария Иванова | команда «Инерция» | 1\nИван Петров | команда «Импульс» | 2\n\nДля писем: Уважаемая Анна Сергеевна! | выделенная строка' }),
      hint('Формат: Имя | вторая строка | место (для дипломов). Для писем: Обращение | выделенная строка. Пустые поля берутся из формы.'),
      row(button('PDF всем (1 файл)', batchPdf, 'primary'), button('PNG всем (ZIP)', batchPng)),
    ),
    exportSection(exportTarget, { svgNote: 'PDF — вектор с живым текстом, RGB. SVG — живой текст (нужны шрифты Unbounded Regular/Medium и Ubuntu Mono). Облако в обоих — картинка.' }),
  );
  refreshVisibility();
}

export const module = {
  id: 'docs', title: 'Документы', icon: '✉',
  get size() { return designSize(); },
  buildPanel, draw: view => render(view.getContext('2d'), view.width, view.height, { overlay: true }), pointer, exportTarget, init,
  serialize: () => JSON.parse(JSON.stringify(state)),
  load(o) { if (o && o.date === '17.01.2027') o = { ...o, date: '16.01.2027' }; const { cloud, ...rest } = o; Object.assign(state, rest); Object.assign(state.cloud, cloud || {}); /* на месте: к state.cloud привязана панель */ if (certSec) refreshVisibility(); app && app.requestDraw(); },
};
export { batchPdf, batchPng, fontsBase64, drawPdfPage, toSVG, geometry };
