// Файлы постера: картинки (PNG/JPEG, остальное конвертируется) и PDF.
// Оригиналы хранятся в IndexedDB, чтобы постер переживал перезагрузку страницы.
import { makeCanvas } from './util.js';

const DB = 'efir-poster', STORE = 'assets';
const mem = new Map();      // id -> { id, kind, name, mime, bytes, w, h, pages:[{w,h}] }
const previews = new Map(); // `${id}:${page}` -> { canvas|bitmap, trim }
const pending = new Map();
let onReady = () => {};
export const setOnReady = fn => { onReady = fn; };

function idb() {
  return new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('нет IndexedDB'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbPut(rec) {
  try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(rec, rec.id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  catch (e) { console.warn('IndexedDB: не сохранено', e); }
}
async function idbGet(id) {
  try { const db = await idb(); return await new Promise((res, rej) => { const r = db.transaction(STORE).objectStore(STORE).get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); }); }
  catch { return null; }
}

const uid = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ——— pdf.js (подгружается при первом PDF) ———
let pdfjsP = null;
export function pdfjs() {
  if (!pdfjsP) pdfjsP = import('../lib/pdfjs/pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href; return m; });
  return pdfjsP;
}
const pdfDocs = new Map();
async function pdfDoc(id) {
  if (!pdfDocs.has(id)) {
    const a = await getAsset(id);
    pdfDocs.set(id, (await pdfjs()).getDocument({ data: a.bytes.slice(0), isEvalSupported: false }).promise);
  }
  return pdfDocs.get(id);
}

// ——— Добавление ———
const isJpeg = b => b[0] === 0xFF && b[1] === 0xD8;
const isPng = b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47;
const isPdf = b => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export async function addFile(blob, name = 'file') {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (isPdf(bytes)) {
    const id = uid();
    const rec = { id, kind: 'pdf', name, mime: 'application/pdf', bytes };
    mem.set(id, rec);
    const doc = await pdfDoc(id);
    rec.pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 60); i++) { const p = await doc.getPage(i); const v = p.getViewport({ scale: 1 }); rec.pages.push({ w: v.width, h: v.height }); }
    rec.pageCount = doc.numPages;
    await idbPut(rec);
    return rec;
  }
  let finalBytes = bytes, mime = isJpeg(bytes) ? 'image/jpeg' : isPng(bytes) ? 'image/png' : null;
  const img = await decode(blob);
  if (!mime) {
    // WebP, HEIC (Safari), GIF… → PNG или JPEG, которые понимает PDF
    const c = makeCanvas(img.width, img.height), x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const opaque = !hasAlpha(x, c.width, c.height);
    mime = opaque ? 'image/jpeg' : 'image/png';
    finalBytes = new Uint8Array(await (await new Promise(r => c.toBlob(r, mime, 0.93))).arrayBuffer());
  }
  const id = uid();
  const rec = { id, kind: 'image', name, mime, bytes: finalBytes, w: img.width, h: img.height };
  mem.set(id, rec);
  await idbPut(rec);
  return rec;
}
export async function addCanvas(canvas, name = 'image.png') {
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  return addFile(blob, name);
}
function hasAlpha(ctx, w, h) {
  const k = Math.min(1, 200 / Math.max(w, h)), c = makeCanvas(w * k, h * k), x = c.getContext('2d');
  x.drawImage(ctx.canvas, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}
async function decode(blob) {
  try { return await createImageBitmap(blob); }
  catch {
    return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Формат не поддерживается')); i.src = URL.createObjectURL(blob); });
  }
}

// ——— Доступ ———
export async function getAsset(id) {
  if (mem.has(id)) return mem.get(id);
  const rec = await idbGet(id);
  if (rec) { rec.bytes = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes); mem.set(id, rec); }
  return rec;
}
export const peek = id => mem.get(id) || null;
export function putRecord(rec) { mem.set(rec.id, rec); return idbPut(rec); }

// Превью для холста (до 2200 px по длинной стороне); для PDF — с автоопределением полей
export function preview(id, page = 0) {
  const key = `${id}:${page}`;
  if (previews.has(key)) return previews.get(key);
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const a = await getAsset(id);
      if (!a) { previews.set(key, { missing: true }); return; }
      let canvas;
      if (a.kind === 'pdf') canvas = await renderPdfPage(id, page, 2200);
      else {
        const img = await decode(new Blob([a.bytes], { type: a.mime }));
        const k = Math.min(1, 2200 / Math.max(img.width, img.height));
        canvas = makeCanvas(img.width * k, img.height * k); canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      previews.set(key, { canvas, trim: a.kind === 'pdf' ? findTrim(canvas) : null });
    })().catch(e => { console.warn(e); previews.set(key, { missing: true }); }).finally(() => { pending.delete(key); onReady(); }));
  }
  return null;
}

// То же, но с ожиданием загрузки
export async function previewReady(id, page = 0) {
  const r = preview(id, page); if (r) return r;
  const key = `${id}:${page}`;
  if (pending.has(key)) await pending.get(key);
  return previews.get(key) || null;
}

// Рендер страницы PDF в канвас с длинной стороной maxPx (белый фон)
export async function renderPdfPage(id, page, maxPx, crop = null) {
  const doc = await pdfDoc(id), p = await doc.getPage(page + 1);
  const v0 = p.getViewport({ scale: 1 });
  const cw = crop ? (crop.x1 - crop.x0) : 1, ch = crop ? (crop.y1 - crop.y0) : 1;
  const scale = maxPx / Math.max(v0.width * cw, v0.height * ch);
  const v = p.getViewport({ scale });
  const c = makeCanvas(v.width * cw, v.height * ch), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  const transform = crop ? [1, 0, 0, 1, -crop.x0 * v.width, -crop.y0 * v.height] : undefined;
  await p.render({ canvasContext: x, viewport: v, transform, background: 'rgb(255,255,255)' }).promise;
  return c;
}

// Поля страницы: ищем непустую область (доли страницы), с небольшим запасом
function findTrim(c) {
  const k = Math.min(1, 500 / Math.max(c.width, c.height)), s = makeCanvas(c.width * k, c.height * k), x = s.getContext('2d');
  x.drawImage(c, 0, 0, s.width, s.height);
  const d = x.getImageData(0, 0, s.width, s.height).data;
  let x0 = s.width, y0 = s.height, x1 = -1, y1 = -1;
  for (let yy = 0; yy < s.height; yy++) for (let xx = 0; xx < s.width; xx++) {
    const i = (yy * s.width + xx) * 4;
    if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  }
  if (x1 < 0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  const pad = 4;
  return { x0: Math.max(0, (x0 - pad) / s.width), y0: Math.max(0, (y0 - pad) / s.height), x1: Math.min(1, (x1 + 1 + pad) / s.width), y1: Math.min(1, (y1 + 1 + pad) / s.height) };
}

// Растр для экспорта: нужная часть источника (crop — доли) с длинной стороной до maxPx
export async function raster(id, page, crop, maxPx) {
  const a = await getAsset(id);
  if (a.kind === 'pdf') return renderPdfPage(id, page, maxPx, crop);
  const img = await decode(new Blob([a.bytes], { type: a.mime }));
  const sx = crop.x0 * img.width, sy = crop.y0 * img.height, sw = (crop.x1 - crop.x0) * img.width, sh = (crop.y1 - crop.y0) * img.height;
  const k = Math.min(1, maxPx / Math.max(sw, sh));
  const c = makeCanvas(sw * k, sh * k), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

// Исходное изображение целиком (для «Фото»)
export async function fullImage(id) {
  const a = await getAsset(id);
  if (!a) return null;
  if (a.kind === 'pdf') return renderPdfPage(id, 0, 3000);
  const img = await decode(new Blob([a.bytes], { type: a.mime }));
  const c = makeCanvas(img.width, img.height); c.getContext('2d').drawImage(img, 0, 0); return c;
}

// Размер источника в «пикселях» (PDF — в pt страницы)
export function sourceSize(id, page = 0) {
  const a = mem.get(id); if (!a) return null;
  if (a.kind === 'pdf') { const p = a.pages && a.pages[page]; return p ? { w: p.w, h: p.h, vector: true } : null; }
  return { w: a.w, h: a.h };
}

// Сериализация для файла постера
export async function exportAssets(ids) {
  const out = {};
  for (const id of ids) {
    const a = await getAsset(id); if (!a) continue;
    let bin = ''; const b = a.bytes;
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    const { bytes, ...meta } = a; void bytes;
    out[id] = { ...meta, b64: btoa(bin) };
  }
  return out;
}
export async function importAssets(obj) {
  for (const [id, a] of Object.entries(obj || {})) {
    const bin = atob(a.b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const { b64, ...meta } = a; void b64;
    await putRecord({ ...meta, id, bytes });
    previews.delete(`${id}:0`);
  }
}
export function forgetPreview(id) { for (const k of [...previews.keys()]) if (k.startsWith(id + ':')) previews.delete(k); }
