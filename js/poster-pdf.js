// Экспорт научного постера в PDF A1 (pdf-lib).
// RGB — для экрана: вшитые шрифты, вектор, вставки PDF остаются вектором, фото — в исходном качестве.
// CMYK — для печати: цвета фирменные CMYK, текст на белом — 100 % K, рамка — rich black 60/40/40/100,
// фото и растровые вставки переводятся в CMYK по профилю FOGRA39L (табличное преобразование), вылеты 3 мм,
// TrimBox/BleedBox и OutputIntent с ICC-профилем.
import { COLORS } from './poster-render.js';
import { PT } from './poster-text.js';
import * as assets from './poster-assets.js';
import { getMath, pathCommands, matMul } from './poster-math.js';

const MM = 72 / 25.4; // pt в мм
const FONT_FILES = { 'UB-R': 'Unbounded-Regular.ttf', 'UB-M': 'Unbounded-Medium.ttf', 'UB-K': 'Unbounded-Black.ttf', 'UM-R': 'UbuntuMono-Regular.ttf', 'UM-B': 'UbuntuMono-Bold.ttf', 'UM-I': 'UbuntuMono-Italic.ttf', 'UM-BI': 'UbuntuMono-BoldItalic.ttf' };

function loadScript(src, global) {
  if (window[global]) return Promise.resolve(window[global]);
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = () => res(window[global]); s.onerror = () => rej(new Error('Не загрузилась библиотека ' + src)); document.head.append(s); });
}
export async function libs() {
  const [PDFLib, fontkit] = await Promise.all([loadScript('./lib/pdf-lib.min.js', 'PDFLib'), loadScript('./lib/fontkit.umd.min.js', 'fontkit')]);
  return { PDFLib, fontkit };
}
const fileCache = {};
const fetchBytes = async url => (fileCache[url] ||= new Uint8Array(await (await fetch(url)).arrayBuffer()));

// ——— sRGB → CMYK (FOGRA39L) по 3D-таблице 33³ с трилинейной интерполяцией ———
let LUT = null; const N = 33;
async function lut() { if (!LUT) LUT = await fetchBytes('./assets/icc/srgb_fogra39.bin'); return LUT; }
export async function rgbaToCmyk(data, w, h) {
  const T = await lut(), out = new Uint8Array(w * h * 4), s = (N - 1) / 255, N2 = N * N;
  let alpha = null;
  for (let i = 0, j = 0; i < data.length; i += 4, j += 4) {
    if (data[i + 3] < 255) { alpha ||= new Uint8Array(w * h).fill(255); alpha[i >> 2] = data[i + 3]; }
    const fr = data[i] * s, fg = data[i + 1] * s, fb = data[i + 2] * s;
    const r0 = fr | 0, g0 = fg | 0, b0 = fb | 0, r1 = r0 < N - 1 ? r0 + 1 : r0, g1 = g0 < N - 1 ? g0 + 1 : g0, b1 = b0 < N - 1 ? b0 + 1 : b0;
    const dr = fr - r0, dg = fg - g0, db = fb - b0;
    const i000 = (r0 * N2 + g0 * N + b0) * 4, i001 = (r0 * N2 + g0 * N + b1) * 4, i010 = (r0 * N2 + g1 * N + b0) * 4, i011 = (r0 * N2 + g1 * N + b1) * 4;
    const i100 = (r1 * N2 + g0 * N + b0) * 4, i101 = (r1 * N2 + g0 * N + b1) * 4, i110 = (r1 * N2 + g1 * N + b0) * 4, i111 = (r1 * N2 + g1 * N + b1) * 4;
    for (let c = 0; c < 4; c++) {
      const c00 = T[i000 + c] + (T[i001 + c] - T[i000 + c]) * db, c01 = T[i010 + c] + (T[i011 + c] - T[i010 + c]) * db;
      const c10 = T[i100 + c] + (T[i101 + c] - T[i100 + c]) * db, c11 = T[i110 + c] + (T[i111 + c] - T[i110 + c]) * db;
      const c0 = c00 + (c01 - c00) * dg, c1 = c10 + (c11 - c10) * dg;
      out[j + c] = c0 + (c1 - c0) * dr + 0.5;
    }
  }
  return { cmyk: out, alpha };
}

function parsePath(d) {
  const out = []; const re = /([MLCZ])([^MLCZ]*)/g; let m;
  while ((m = re.exec(d))) out.push([m[1], m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : []]);
  return out;
}

/**
 * p — состояние постера, L — результат layoutPoster(p), mode 'rgb' | 'cmyk'
 * opts: { bleed (мм, только CMYK), vectorPdfInCmyk, onProgress }
 */
export async function buildPdf(p, L, mode, opts = {}) {
  const { PDFLib, fontkit } = await libs();
  const { PDFDocument, PDFName, PDFString, PDFOperator, rgb, cmyk, degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
    rectangle, clip, endPath, moveTo, lineTo, appendBezierCurve, closePath, stroke, fill, setFillingColor, setStrokingColor, setLineWidth, setDashPattern, setLineJoin, LineJoinStyle } = PDFLib;
  const progress = opts.onProgress || (() => {});
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const { W, H } = L.fr, b = mode === 'cmyk' ? (opts.bleed ?? 3) : 0;
  const pw = (W + 2 * b) * MM, ph = (H + 2 * b) * MM;
  const page = doc.addPage([pw, ph]);
  const X = x => (x + b) * MM, Y = y => ph - (y + b) * MM;
  const col = key => {
    const c = COLORS[key] || COLORS.black;
    if (mode === 'cmyk') return cmyk(...c.cmyk);
    const h = c.rgb; return rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  };
  // шрифты: вшиваем подмножества только использованных начертаний
  const fonts = {};
  const mathFk = sh => sh.bold ? (sh.italic ? 'UM-BI' : 'UM-B') : sh.italic ? 'UM-I' : 'UM-R';
  for (const it of L.items) {
    if (it.t === 'text' && !fonts[it.fk]) fonts[it.fk] = null;
    if (it.t === 'math') { const e = getMath(it.tex, it.display); if (e) for (const sh of e.shapes) if (sh.k === 't') fonts[mathFk(sh)] = fonts[mathFk(sh)] || null; }
  }
  // Unbounded — подмножеством (меньше файл); Ubuntu Mono — целиком: подмножество fontkit теряет его глифы
  for (const fk of Object.keys(fonts)) fonts[fk] = await doc.embedFont(await fetchBytes('./assets/fonts/' + FONT_FILES[fk]), { subset: fk.startsWith('UB') });
  const ops = (...o) => page.pushOperators(...o);
  const pathOps = pts => pts.map(([x, y], i) => i ? lineTo(X(x), Y(y)) : moveTo(X(x), Y(y)));
  const images = {}, srcDocs = {};
  let imgN = 0;
  const imgTotal = L.items.filter(i => i.t === 'image').length;

  for (const it of L.items) {
    switch (it.t) {
      case 'rect': {
        if (it.fill) {
          if (it.bleed) ops(pushGraphicsState(), setFillingColor(col(it.fill)), rectangle(0, 0, pw, ph), fill(), popGraphicsState());
          else ops(pushGraphicsState(), setFillingColor(col(it.fill)), rectangle(X(it.x), Y(it.y + it.h), it.w * MM, it.h * MM), fill(), popGraphicsState());
        }
        if (it.stroke) ops(pushGraphicsState(), setStrokingColor(col(it.stroke)), setLineWidth(it.lw * MM), setDashPattern([], 0), rectangle(X(it.x), Y(it.y + it.h), it.w * MM, it.h * MM), stroke(), popGraphicsState());
        break;
      }
      case 'line':
        ops(pushGraphicsState(), setStrokingColor(col(it.color)), setLineWidth(it.lw * MM), setLineJoin(LineJoinStyle.Round), setDashPattern(it.dash ? it.dash.map(v => v * MM) : [], 0), ...pathOps(it.pts), stroke(), popGraphicsState());
        break;
      case 'poly':
        ops(pushGraphicsState(), setFillingColor(col(it.fill)), ...pathOps(it.pts), closePath(), fill(), popGraphicsState());
        break;
      case 'circle': {
        page.drawCircle({ x: X(it.cx), y: Y(it.cy), size: it.r * MM, color: it.fill ? col(it.fill) : undefined, borderColor: it.stroke ? col(it.stroke) : undefined, borderWidth: it.stroke ? it.lw * MM : 0 });
        break;
      }
      case 'path': {
        const s = it.s * MM, cmds = parsePath(it.d), o = [pushGraphicsState(), setFillingColor(col(it.fill)), concatTransformationMatrix(s, 0, 0, -s, X(it.x), Y(it.y))];
        for (const [op, a] of cmds) {
          if (op === 'M') o.push(moveTo(a[0], a[1])); else if (op === 'L') o.push(lineTo(a[0], a[1]));
          else if (op === 'C') o.push(appendBezierCurve(a[0], a[1], a[2], a[3], a[4], a[5])); else o.push(closePath());
        }
        o.push(PDFOperator.of(it.evenodd ? 'f*' : 'f'), popGraphicsState());
        ops(...o);
        break;
      }
      case 'text': {
        let x = it.x, y = it.y;
        if (it.rot && it.dy) { const a = it.rot * Math.PI / 180; x += -Math.sin(a) * it.dy; y += Math.cos(a) * it.dy; }
        page.drawText(it.str, { x: X(x), y: Y(y), size: it.size, font: fonts[it.fk], color: col(it.color), rotate: it.rot ? degrees(-it.rot) : undefined });
        break;
      }
      case 'math': { // формула LaTeX: контуры MathJax в векторе
        const e = getMath(it.tex, it.display); if (!e) break;
        const sPt = it.size / 1000, a = (it.rot || 0) * Math.PI / 180;
        // единицы MathJax (ось Y вниз) → страница PDF (ось Y вверх)
        const base = matMul(matMul([1, 0, 0, -1, X(it.x), Y(it.y)], [sPt, 0, 0, sPt, 0, 0]), [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]);
        const c = col(it.color);
        for (const sh of e.shapes) {
          const M = matMul(base, sh.m);
          if (sh.k === 'p') {
            const o = [pushGraphicsState(), setFillingColor(c), concatTransformationMatrix(...M)];
            for (const cmd of pathCommands(sh.d)) {
              if (cmd[0] === 'M') o.push(moveTo(cmd[1], cmd[2])); else if (cmd[0] === 'L') o.push(lineTo(cmd[1], cmd[2]));
              else if (cmd[0] === 'C') o.push(appendBezierCurve(cmd[1], cmd[2], cmd[3], cmd[4], cmd[5], cmd[6])); else o.push(closePath());
            }
            o.push(fill(), popGraphicsState()); ops(...o);
          } else if (sh.k === 'r') ops(pushGraphicsState(), setFillingColor(c), concatTransformationMatrix(...M), rectangle(sh.x, sh.y, sh.w, sh.h), fill(), popGraphicsState());
          else if (sh.k === 'l') ops(pushGraphicsState(), setStrokingColor(c), concatTransformationMatrix(...M), setLineWidth(sh.sw), moveTo(sh.x1, sh.y1), lineTo(sh.x2, sh.y2), stroke(), popGraphicsState());
          else if (sh.k === 't') {
            // текст внутри формулы (например, кириллица в \text{}) — нашим шрифтом, без зеркалирования
            const px = M[0] * sh.x + M[2] * sh.y + M[4], py = M[1] * sh.x + M[3] * sh.y + M[5], sc = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
            page.drawText(sh.str, { x: px, y: py, size: sh.fs * sc, font: fonts[mathFk(sh)], color: c, rotate: it.rot ? degrees(-it.rot) : undefined });
          }
        }
        break;
      }
      case 'image': {
        imgN++; progress(`Изображения ${imgN}/${imgTotal}…`);
        const a = await assets.getAsset(it.asset); if (!a) break;
        const full = it.crop.x0 <= 0.0005 && it.crop.y0 <= 0.0005 && it.crop.x1 >= 0.9995 && it.crop.y1 >= 0.9995;
        if (a.kind === 'pdf' && (mode === 'rgb' || opts.vectorPdfInCmyk)) {
          // вставка PDF остаётся вектором
          srcDocs[it.asset] ||= await PDFDocument.load(a.bytes, { ignoreEncryption: true });
          const sp = srcDocs[it.asset].getPage(it.page);
          const cb = sp.getCropBox ? sp.getCropBox() : { x: 0, y: 0, ...sp.getSize() };
          const box = { left: cb.x + it.crop.x0 * cb.width, right: cb.x + it.crop.x1 * cb.width, top: cb.y + cb.height - it.crop.y0 * cb.height, bottom: cb.y + cb.height - it.crop.y1 * cb.height };
          const emb = await doc.embedPage(sp, box);
          page.drawPage(emb, { x: X(it.x), y: Y(it.y + it.h), width: it.w * MM, height: it.h * MM });
        } else if (mode === 'rgb' && a.kind === 'image') {
          const key = it.asset;
          images[key] ||= a.mime === 'image/jpeg' ? await doc.embedJpg(a.bytes) : await doc.embedPng(a.bytes);
          const im = images[key];
          if (full) page.drawImage(im, { x: X(it.x), y: Y(it.y + it.h), width: it.w * MM, height: it.h * MM });
          else {
            const fw = it.w / (it.crop.x1 - it.crop.x0), fh = it.h / (it.crop.y1 - it.crop.y0);
            ops(pushGraphicsState(), rectangle(X(it.x), Y(it.y + it.h), it.w * MM, it.h * MM), clip(), endPath());
            page.drawImage(im, { x: X(it.x - it.crop.x0 * fw), y: Y(it.y - it.crop.y0 * fh + fh), width: fw * MM, height: fh * MM });
            ops(popGraphicsState());
          }
        } else {
          // CMYK: растр 300 dpi по размеру на листе (не больше 7000 px)
          const target = Math.min(7000, Math.round(Math.max(it.w, it.h) / 25.4 * 300));
          let maxPx = target;
          if (a.kind === 'image') { const cw = (it.crop.x1 - it.crop.x0) * a.w, ch = (it.crop.y1 - it.crop.y0) * a.h; maxPx = Math.min(target, Math.max(cw, ch)); }
          const c = await assets.raster(it.asset, it.page, it.crop, maxPx);
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          const { cmyk: cm, alpha } = await rgbaToCmyk(d, c.width, c.height);
          const ctx = doc.context;
          const dict = { Type: 'XObject', Subtype: 'Image', Width: c.width, Height: c.height, ColorSpace: 'DeviceCMYK', BitsPerComponent: 8 };
          if (alpha) dict.SMask = ctx.register(ctx.flateStream(alpha, { Type: 'XObject', Subtype: 'Image', Width: c.width, Height: c.height, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
          const ref = ctx.register(ctx.flateStream(cm, dict));
          const name = page.node.newXObject('ImC', ref);
          ops(pushGraphicsState(), concatTransformationMatrix(it.w * MM, 0, 0, it.h * MM, X(it.x), Y(it.y + it.h)), drawObject(name), popGraphicsState());
        }
        break;
      }
    }
  }
  // метаданные, обрез, профиль
  doc.setTitle((p.title || 'Постер').replace(/\*\*|\*|\^|_/g, ''), { showInWindowTitleBar: true });
  doc.setAuthor((p.authors || '').replace(/\*\*|\*/g, ''));
  doc.setCreator('ЭФИР · конструктор научных постеров');
  doc.setProducer('pdf-lib');
  doc.setLanguage(p.lang === 'en' ? 'en' : 'ru-RU');
  doc.setSubject(mode === 'cmyk' ? 'A1, CMYK FOGRA39L, вылеты 3 мм' : 'A1, RGB');
  if (b) {
    page.setTrimBox(b * MM, b * MM, W * MM, H * MM);
    page.setBleedBox(0, 0, pw, ph);
  }
  if (mode === 'cmyk') {
    const ctx = doc.context;
    const icc = await fetchBytes('./assets/icc/FOGRA39L_coated.icc');
    const iccRef = ctx.register(ctx.flateStream(icc, { N: 4 }));
    const oi = ctx.obj({ Type: 'OutputIntent', S: 'GTS_PDFX', OutputConditionIdentifier: PDFString.of('FOGRA39'), OutputCondition: PDFString.of('Coated FOGRA39L (ISO 12647-2:2004)'), RegistryName: PDFString.of('http://www.color.org'), Info: PDFString.of('FOGRA39L Coated'), DestOutputProfile: iccRef });
    doc.catalog.set(PDFName.of('OutputIntents'), ctx.obj([ctx.register(oi)]));
  }
  progress('Сохраняю PDF…');
  return doc.save({ useObjectStreams: true });
}
void PT;
