// Экспорт: PNG / JPG / SVG / PDF, суффиксы масштаба, ZIP, превью, видео
import { el, section, multi, segmented, slider, button, hint, toast, busy } from './ui.js';
import { canvasToBlob, downloadBlob, makeCanvas, raf } from './util.js';

export const SCALES = { '0.5': '0.5x', '1': '1x', '2': '2x', '3': '3x', '4': '4x' };
const FORMATS = { png: 'PNG', jpg: 'JPG', svg: 'SVG', pdf: 'PDF' };
const MAX_PIXELS_MOBILE = 16.7e6;

export const exportSettings = { formats: ['png'], scales: ['1'], mode: 'rgb', quality: 0.95 };

const isMobile = () => /iPhone|iPad|Android/i.test(navigator.userAgent);
const suffix = s => `@${s}x`;
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const safeName = s => s.toLowerCase().split('').map(c => TR[c] ?? c).join('').replace(/[^a-z0-9_@.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'efir';

// target: { name(), size() -> {w,h,mm?}, render(scale) -> Promise<canvas>, svg?(scale) -> Promise<string>, pdfVector?(doc, w, h) }
export async function runExport(target, opts = exportSettings) {
  const files = [];
  const { w, h, mm } = target.size();
  const base = safeName(target.name());
  busy(true, 'Готовлю файлы…');
  try {
    for (const s of opts.scales) {
      const scale = parseFloat(s);
      const W = Math.round(w * scale), H = Math.round(h * scale);
      if (isMobile() && W * H > MAX_PIXELS_MOBILE && opts.formats.some(f => f !== 'svg')) {
        toast(`${W}×${H} слишком велико для телефона — пропускаю ${s}x. Экспортируйте с компьютера.`, 5000);
        continue;
      }
      let canvas = null;
      const needRaster = opts.formats.some(f => f === 'png' || f === 'jpg' || (f === 'pdf' && !target.pdfVector));
      if (needRaster) { busy(true, `Рендер ${W}×${H}…`); await raf(); canvas = await target.render(scale); }
      for (const f of opts.formats) {
        const fname = `${base}${suffix(s)}.${f}`;
        if (f === 'png') files.push([fname, await canvasToBlob(canvas, 'image/png')]);
        else if (f === 'jpg') files.push([fname, await canvasToBlob(flatten(canvas), 'image/jpeg', opts.quality)]);
        else if (f === 'svg') {
          if (!target.svg) { toast('SVG для этого режима недоступен'); continue; }
          const str = await target.svg(scale);
          files.push([fname, new Blob([str], { type: 'image/svg+xml' })]);
        } else if (f === 'pdf') files.push([fname, await makePdf(target, canvas, scale, w, h, mm)]);
      }
    }
    if (!files.length) return;
    if (files.length === 1) downloadBlob(files[0][1], files[0][0]);
    else {
      busy(true, 'Упаковываю ZIP…');
      const zip = new window.JSZip();
      files.forEach(([n, b]) => zip.file(n, b));
      downloadBlob(await zip.generateAsync({ type: 'blob' }), `${base}.zip`);
    }
    toast(`Готово: ${files.length} ${files.length === 1 ? 'файл' : 'файлов'}`);
  } catch (e) {
    console.error(e); toast('Ошибка экспорта: ' + e.message, 5000);
  } finally { busy(false); }
}

function flatten(c) {
  const o = makeCanvas(c.width, c.height), x = o.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0); return o;
}

async function makePdf(target, canvas, scale, w, h, mm) {
  const { jsPDF } = window.jspdf;
  const unit = mm ? 'mm' : 'pt';
  const pw = mm ? mm[0] : w * 0.75 * scale, ph = mm ? mm[1] : h * 0.75 * scale;
  const doc = new jsPDF({ unit, format: [pw, ph], orientation: pw > ph ? 'l' : 'p', compress: true, putOnlyUsedFonts: true });
  if (target.pdfVector) { if (target.prepare) await target.prepare(); target.pdfVector(doc, pw, ph); }
  else if (target.transparent) doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, pw, ph, undefined, 'FAST');
  else doc.addImage(flatten(canvas).toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, pw, ph, undefined, 'FAST');
  return doc.output('blob');
}

// Превью перед выводом
export async function showPreview(target, scale = 1) {
  busy(true, 'Превью…'); await raf();
  const c = await target.render(Math.min(scale, 1));
  busy(false);
  const { w, h } = target.size();
  const img = el('img', { src: c.toDataURL('image/png'), alt: 'Превью' });
  const close = () => m.remove();
  const m = el('div', { class: 'modal', onclick: e => e.target === m && close() },
    el('div', { class: 'modal-box' },
      el('div', { class: 'modal-head' }, el('b', {}, `Превью · ${w}×${h} @1x`), button('Закрыть', close, 'ghost')),
      el('div', { class: 'modal-img checker' }, img),
      el('div', { class: 'modal-foot' }, button('Скачать', () => { close(); runExport(target); }, 'primary'))));
  document.body.append(m);
}

// Секция экспорта для панели
export function exportSection(getTarget, { svgNote = '' } = {}) {
  const cm = segmented('Цвет', exportSettings, 'mode', { rgb: 'RGB', cmyk: 'CMYK' }, () => {
    if (exportSettings.mode === 'cmyk') { exportSettings.mode = 'rgb'; cm.sync(); toast('CMYK будет на следующем этапе — пока экспорт в RGB', 4000); }
  });
  return section('Экспорт',
    multi('Форматы', exportSettings, 'formats', FORMATS),
    multi('Масштаб (суффикс)', exportSettings, 'scales', SCALES),
    cm,
    svgNote ? hint(svgNote) : null,
    el('div', { class: 'row' },
      button('Превью', () => showPreview(getTarget())),
      button('Скачать', () => runExport(getTarget()), 'primary')));
}

// ——— Видео ———
function pickMime() {
  const c = ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  return c.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}

// draw(ctx, w, h, t[0..duration]) — рисует кадр. Возвращает Blob
export async function recordVideo(draw, w, h, duration, name, fps = 30) {
  if (!window.MediaRecorder) { toast('Браузер не умеет записывать видео'); return; }
  const mime = pickMime();
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  // canvas должен быть в DOM для стабильного captureStream в некоторых браузерах
  c.style.cssText = 'position:fixed;left:-99999px;top:0;width:10px;height:10px'; document.body.append(c);
  const stream = c.captureStream(fps);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.min(60e6, w * h * fps * 0.25) });
  const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(r => rec.onstop = r);
  draw(ctx, w, h, 0);
  rec.start(250);
  const t0 = performance.now();
  busy(true, `Запись видео ${w}×${h}…`);
  while (true) {
    const t = (performance.now() - t0) / 1000;
    if (t > duration) break;
    draw(ctx, w, h, t);
    busy(true, `Запись видео ${w}×${h}… ${Math.round(t / duration * 100)}%`);
    await raf();
  }
  draw(ctx, w, h, duration);
  await new Promise(r => setTimeout(r, 200));
  rec.stop(); await done; c.remove(); busy(false);
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type: mime || 'video/webm' });
  downloadBlob(blob, `${name}_${w}x${h}.${ext}`);
  toast(`Видео готово (${ext.toUpperCase()})`);
  return blob;
}

// Размеры видео: превью 720p, финал 4K — сохраняем пропорции кадра
export function videoSize(w, h, quality) {
  const long = quality === '4k' ? 3840 : quality === '1080' ? 1920 : 1280;
  const k = long / Math.max(w, h);
  const ev = v => Math.round(v * k / 2) * 2;
  return [ev(w), ev(h)];
}

export function videoSection(anim, getDrawer, name) {
  return [
    hint('Сначала посмотрите превью 720p, затем рендерьте 4K. Запись идёт в реальном времени: не сворачивайте вкладку.'),
    el('div', { class: 'row' },
      button('Видео 720p', () => { const d = getDrawer(); const [w, h] = videoSize(d.w, d.h, '720'); recordVideo(d.draw, w, h, anim.duration, name()); }),
      button('Видео 4K', () => { const d = getDrawer(); const [w, h] = videoSize(d.w, d.h, '4k'); recordVideo(d.draw, w, h, anim.duration, name()); }, 'primary')),
  ];
}
