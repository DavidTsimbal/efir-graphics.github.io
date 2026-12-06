// ЭФИР · Редактор — каркас: вкладки, холст, ввод, автосохранение, API для агента
import { loadFonts, FORMATS } from './brand.js';
import { el, button, toast, busy, syncAll } from './ui.js';
import { debounce, downloadBlob, pickFile } from './util.js';
import { runExport, exportSettings } from './exporter.js';
import * as pattern from './pattern.js';
import * as mesh from './mesh.js';
import * as layout from './layout.js';
import * as photo from './photo.js';
import * as docs from './docs.js';
import * as poster from './poster.js';

const VERSION = '0.4.0';
// ?mode=poster (или #poster) — режим лицеиста: только постер и обработка фото
const STUDENT = /(^|[?&])mode=poster\b/.test(location.search) || location.hash === '#poster';
const ALL = { layout: layout.module, docs: docs.module, poster: poster.module, pattern: pattern.module, cloud: mesh.module, photo: photo.module };
const modules = STUDENT ? { poster: poster.module, photo: photo.module } : ALL;
const STORE = STUDENT ? 'efir-poster-v1' : 'efir-editor-v1';

const app = {
  modules, current: STUDENT ? 'poster' : 'layout', design: { w: 1080, h: 1350 }, student: STUDENT,
  view: null, panels: {},
  requestDraw, setDesignSize, switchTab, save: null,
};

// ——— Холст ———
let drawQueued = false;
function requestDraw() {
  if (drawQueued) return; drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    try { modules[app.current].draw(app.view); } catch (e) { console.error(e); }
    saveSoon();
  });
}

function setDesignSize(w, h) { app.design = { w, h }; fitView(); requestDraw(); }

function fitView() {
  if (modules[app.current].customStage) return;
  const stage = document.getElementById('stage'), v = app.view;
  const pad = 16, aw = stage.clientWidth - pad * 2, ah = stage.clientHeight - pad * 2;
  if (aw <= 0 || ah <= 0) return;
  const { w, h } = app.design, k = Math.min(aw / w, ah / h);
  const cw = Math.max(50, Math.floor(w * k)), ch = Math.max(50, Math.floor(h * k));
  v.style.width = cw + 'px'; v.style.height = ch + 'px';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rk = Math.min(1, (cw * dpr) / w, 1600 / Math.max(w, h));
  const iw = Math.max(1, Math.round(w * rk)), ih = Math.max(1, Math.round(h * rk));
  if (v.width !== iw || v.height !== ih) { v.width = iw; v.height = ih; }
  document.getElementById('dims').textContent = `${w}×${h}`;
}

function toDesign(e) {
  const r = app.view.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * app.design.w, y: (e.clientY - r.top) / r.height * app.design.h };
}

function bindPointer() {
  const v = app.view; let active = false;
  const touches = new Map(); let pinchD0 = 0, pinching = false;
  const dist = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  v.addEventListener('pointerdown', e => {
    const p = modules[app.current].pointer;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && p.pinch) {
      // второй палец: вместо перетаскивания — масштаб
      if (active) { active = false; p.up && p.up(toDesign(e)); }
      pinchD0 = dist(); pinching = p.pinch(1, 'start');
      v.setPointerCapture(e.pointerId); e.preventDefault(); return;
    }
    if (p.down && p.down(toDesign(e))) { active = true; v.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  v.addEventListener('pointermove', e => {
    const p = modules[app.current].pointer;
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinching && touches.size === 2) { p.pinch(dist() / (pinchD0 || 1), 'move'); return; }
    p.move && p.move(toDesign(e));
  });
  const end = e => {
    touches.delete(e.pointerId);
    const p = modules[app.current].pointer;
    if (pinching) { if (touches.size < 2) { pinching = false; p.pinch(1, 'end'); } return; }
    if (!active) return; active = false; p.up && p.up(toDesign(e));
  };
  v.addEventListener('pointerup', end); v.addEventListener('pointercancel', end);
  v.addEventListener('pointerleave', () => { const p = modules[app.current].pointer; p.leave && p.leave(); });
  v.addEventListener('wheel', e => {
    const p = modules[app.current].pointer;
    if (p.wheel && p.wheel(toDesign(e), e.deltaY)) e.preventDefault();
  }, { passive: false });
}

// ——— Вкладки ———
function switchTab(id) {
  if (!modules[id]) return;
  const prev = modules[app.current], next = modules[id];
  if (prev !== next && prev.unmount) prev.unmount();
  app.current = id;
  const stage = document.getElementById('stage');
  stage.classList.toggle('custom', !!next.customStage);
  if (next.customStage) next.mount(stage);
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === id));
  Object.entries(app.panels).forEach(([k, p]) => { p.hidden = k !== id; });
  syncAll(app.panels[id]);
  if (next.customStage) { next.draw(); document.getElementById('panel').scrollTop = 0; return; }
  const s = modules[id].size; setDesignSize(s.w, s.h);
  document.getElementById('panel').scrollTop = 0;
}

// ——— Проект: сохранение ———
const serializeAll = () => ({ app: 'efir-editor', version: VERSION, tab: app.current, export: exportSettings, ...Object.fromEntries(Object.entries(modules).map(([k, m]) => [k, m.serialize()])) });
function loadAll(o) {
  if (!o || o.app !== 'efir-editor') throw new Error('Это не файл проекта ЭФИР');
  for (const [k, m] of Object.entries(modules)) if (o[k]) m.load(o[k]);
  if (o.export) Object.assign(exportSettings, o.export);
  Object.values(app.panels).forEach(syncAll);
  switchTab(o.tab || app.current);
}
const saveSoon = debounce(() => { try { localStorage.setItem(STORE, JSON.stringify(serializeAll())); } catch { /* переполнено — пропускаем */ } }, 800);
app.save = saveSoon;

async function saveProjectFile() {
  const data = serializeAll();
  downloadBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `efir_project_${new Date().toISOString().slice(0, 10)}.efir.json`);
}
async function openProjectFile() {
  const f = await pickFile('.json,application/json'); if (!f) return;
  try { loadAll(JSON.parse(await f.text())); toast('Проект открыт'); } catch (e) { toast('Не удалось открыть: ' + e.message); }
}

// ——— API для агента ———
function renderTab(id = app.current, scale = 1) {
  return modules[id].exportTarget().render(scale).then(c => c.toDataURL('image/png'));
}
window.EFIR = {
  version: VERSION,
  tabs: Object.keys(modules),
  formats: FORMATS,
  switchTab, state: serializeAll, load: o => loadAll(o),
  layout: {
    set(fields) {
      const { img, cloud, header, blueprint, noise, layers, ...rest } = fields || {};
      Object.assign(layout.state, rest);
      if (img) Object.assign(layout.state.img, img);
      if (cloud) Object.assign(layout.state.cloud, cloud);
      const visOf = { header, blueprint, noise };
      for (const [id, v] of Object.entries(visOf)) if (v !== undefined) { const l = layout.state.layers.find(x => x.id === id); if (l) l.visible = !!v; }
      if (layers) for (const [id, patch] of Object.entries(layers)) { const l = layout.state.layers.find(x => x.id === id); if (l) Object.assign(l, patch); }
      layout.refresh(); syncAll(app.panels.layout);
      if (rest.format && app.current === 'layout') switchTab('layout');
      requestDraw(); return layout.state;
    },
    setImage: async src => { await layout.setImage(src); requestDraw(); },
    clearImage: () => layout.clearImage(),
    get: () => JSON.parse(JSON.stringify(layout.state)),
    layers: () => layout.state.layers.map(l => ({ ...l })),
    addLayer: (type, opts) => layout.addLayer(type, opts),
    removeLayer: id => layout.removeLayer(id),
    moveLayer: (id, dir) => layout.moveLayer(id, dir),
    select: (id, sub) => layout.selectLayer(id, sub),
  },
  pattern: {
    set(opts) { const { anim, ...rest } = opts || {}; Object.assign(pattern.state, rest); if (anim) Object.assign(pattern.state.anim, anim); syncAll(app.panels.pattern); pattern.generate(); if (app.current === 'pattern') setDesignSize(pattern.state.w, pattern.state.h); return pattern.state; },
    setImage: src => pattern.setImage(src),
    svg: () => pattern.toSVG(1),
    stats: () => pattern.module.stats(),
  },
  cloud: {
    set(opts) { mesh.module.regenerate(opts); syncAll(app.panels.cloud); return mesh.state; },
    getMesh: () => mesh.cloneMesh(mesh.getMesh()),
    setMesh: m => mesh.setMesh(m),
    toLayout: () => mesh.sendToLayout(),
  },
  photo: {
    load: async (src, name) => { await photo.setSource(src, name); requestDraw(); },
    removeBackground: () => photo.removeBackground(),
    set(adj) { Object.assign(photo.state, adj); syncAll(app.panels.photo); requestDraw(); },
    toLayout: async () => { const r = photo.result(true); if (r) await layout.setImage(r); },
  },
  docs: {
    template(kind, place) { docs.applyPreset(kind || docs.state.kind, place || docs.state.place); syncAll(app.panels.docs); if (app.current === 'docs') switchTab('docs'); requestDraw(); return docs.state; },
    set(fields) { const { cloud, ...rest } = fields || {}; Object.assign(docs.state, rest); if (cloud) Object.assign(docs.state.cloud, cloud); syncAll(app.panels.docs); if (app.current === 'docs') switchTab('docs'); requestDraw(); return docs.state; },
    get: () => JSON.parse(JSON.stringify(docs.state)),
    batchPdf: list => { if (list) docs.state.batch = Array.isArray(list) ? list.join('\n') : list; return docs.batchPdf(); },
    batchPng: list => { if (list) docs.state.batch = Array.isArray(list) ? list.join('\n') : list; return docs.batchPng(); },
  },
  poster: poster.api,
  student: STUDENT,
  render: renderTab,
  export: (id = app.current, opts = {}) => runExport(modules[id].exportTarget(), { ...exportSettings, ...opts }),
  help: () => 'См. AGENT.md в репозитории: EFIR.layout.set({...}), EFIR.export("layout", {formats:["png","pdf"], scales:["1","2"]})',
};

// ——— Сборка интерфейса ———
async function boot() {
  busy(true, 'Загружаю шрифты…');
  await loadFonts();
  await layout.init();
  await docs.init();
  app.view = document.getElementById('view');
  if (STUDENT) { document.body.classList.add('student'); document.title = 'Научный постер A1 · Лицей НИУ ВШЭ'; }
  const panel = document.getElementById('panel'), tabs = document.getElementById('tabs');
  for (const [id, m] of Object.entries(modules)) {
    tabs.append(el('button', { type: 'button', 'data-tab': id, onclick: () => switchTab(id) }, el('i', {}, m.icon), el('span', {}, m.title)));
    const p = el('div', { class: 'panel-tab', hidden: true }); panel.append(p); app.panels[id] = p;
  }
  document.getElementById('proj').append(
    button('Сохранить', saveProjectFile, 'ghost sm'),
    button('Открыть', openProjectFile, 'ghost sm'),
    button('Сброс', () => { if (confirm('Сбросить все настройки?')) { localStorage.removeItem(STORE); location.reload(); } }, 'ghost sm'),
  );
  for (const [id, m] of Object.entries(modules)) m.buildPanel(app.panels[id], app);
  try { const saved = JSON.parse(localStorage.getItem(STORE) || 'null'); if (saved) loadAll(saved); } catch (e) { console.warn(e); }
  if (STUDENT) app.current = 'poster';
  bindPointer();
  new ResizeObserver(() => { fitView(); requestDraw(); }).observe(document.getElementById('stage'));
  switchTab(app.current);
  busy(false);
  document.body.classList.add('ready');
}
boot().catch(e => { console.error(e); busy(false); toast('Ошибка запуска: ' + e.message, 8000); });
