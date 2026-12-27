// The set's instruction manual, kept on the phone and shown in a resizable panel
// over the top of the screen, so you can read a page and build underneath it.
// PDFs are stored in IndexedDB (localStorage is far too small for a 70 MB manual).
import { store } from './sets.js';
import { cutOut, references, matchPiece, matchColour } from './pieceid.js';
import { colorInfo } from './bricks.js';

const DB = 'brick-builder', STORE = 'manuals';
const PICS = '#pics2';     // stored pictures, per set (bump to redo them)
const SIZES = '#sizes1';   // each picture's piece size on the page, in PDF points
const STEPS = '#steps';    // the steps read from the manual (steps.js); keys start with this
const sizes = new Map();    // setId -> { elementId: [w, h] }
const picsP = new Map();    // setId -> Promise of { elementId: picture }
const memory = new Map();   // fallback when IndexedDB is unavailable: kept until the page closes

function db() {
  return new Promise((res, rej) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}

// Returns true if stored for good, false if only kept for this visit.
export async function saveManual(setId, file) {
  const rec = { name: file.name, blob: new Blob([await file.arrayBuffer()], { type: 'application/pdf' }) };
  memory.set(setId, rec);
  picsP.delete(setId);
  docs.delete(setId); forget?.(setId);
  try { await tx('readwrite', s => { dropDerived(s, setId); return s.put(rec, setId); }); return true; } catch { return false; }
}
async function getManual(setId) {
  if (memory.has(setId)) return memory.get(setId);
  try { const rec = await tx('readonly', s => s.get(setId)); if (rec) memory.set(setId, rec); return rec || null; }
  catch { return null; }
}
export async function deleteManual(setId) {
  memory.delete(setId); picsP.delete(setId); docs.delete(setId); forget?.(setId);
  try { await tx('readwrite', s => { dropDerived(s, setId); return s.delete(setId); }); } catch {}
}
// what was worked out from a manual goes with it
function dropDerived(s, setId) {
  s.delete(setId + PICS); s.delete(setId + SIZES);
  s.delete(IDBKeyRange.bound(setId + STEPS, setId + STEPS + '\uffff'));
}
// For steps.js: the opened PDF, and a place to keep what it reads (with the manual, in IndexedDB).
const docs = new Map();
let forget = null;
export const onManualChanged = fn => { forget = fn; };
export function manualDoc(setId) {
  if (!docs.has(setId)) docs.set(setId, (async () => {
    const rec = await getManual(setId); if (!rec) return null;
    const lib = await pdfjs();
    return lib.getDocument({ data: new Uint8Array(await rec.blob.arrayBuffer()) }).promise;
  })().catch(() => null));
  return docs.get(setId);
}
export const kv = {
  get: async k => { try { return await tx('readonly', s => s.get(k)); } catch { return memory.get(k); } },
  put: async (k, v) => { memory.set(k, v); try { await tx('readwrite', s => s.put(v, k)); } catch {} },
};
// turn the manual to a page (opening it if asked)
export function showManualPage(id, n, openIt = false) {
  store.set('bb.manualPage.' + id, String(n));
  if (setId === id && doc && !panel.hidden) { go(n); return; }
  if (openIt) { if (docFor === id && doc) pageNo = Math.min(doc.numPages, n); open(id); }
}
export const manualOpen = id => !!panel && !panel.hidden && setId === id;

let pdfjsP;
function pdfjs() {
  pdfjsP ??= import('../vendor/pdfjs/pdf.min.mjs').then(m => {
    m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  });
  return pdfjsP;
}

// ---------- the panel ----------
const $ = s => document.querySelector(s);
let panel, setId = null, doc = null, docFor = null, pageNo = 1, zoom = 1, task = null, toast = () => {};

export function initManual(opts) {
  toast = opts.toast;
  panel = document.createElement('section');
  panel.id = 'manual'; panel.hidden = true;
  panel.innerHTML = `
    <div class="mbar">
      <button data-m="prev" aria-label="Previous page">‹</button>
      <button data-m="goto" class="pg"></button>
      <button data-m="next" aria-label="Next page">›</button>
      <button data-m="zoom" class="txt">Zoom</button>
      <button data-m="close" aria-label="Close manual">✕</button>
    </div>
    <div class="mview"><canvas></canvas><div class="mempty" hidden></div></div>
    <div class="mgrip" aria-label="Drag to resize"><i></i></div>
    <input type="file" accept="application/pdf" hidden>`;
  document.body.appendChild(panel);
  const view = panel.querySelector('.mview'), input = panel.querySelector('input');

  panel.querySelector('.mbar').addEventListener('click', e => {
    const a = e.target.closest('button')?.dataset.m;
    if (a === 'prev') go(pageNo - 1);
    else if (a === 'next') go(pageNo + 1);
    else if (a === 'zoom') setZoom(zoom === 1 ? 2 : zoom === 2 ? 3 : 1);
    else if (a === 'close') close();
    else if (a === 'goto' && doc) {
      const pgBtn = panel.querySelector('.pg');
      pgBtn.innerHTML = `<input type="number" min="1" max="${doc.numPages}" value="${pageNo}" inputmode="numeric">`;
      const f = pgBtn.querySelector('input'); f.focus(); f.select();
      const done = () => go(parseInt(f.value, 10) || pageNo);
      f.addEventListener('keydown', ev => { if (ev.key === 'Enter') done(); });
      f.addEventListener('blur', done);
    }
  });
  input.addEventListener('change', async () => {
    const file = input.files[0]; input.value = '';
    if (!file || !setId) return;
    const kept = await saveManual(setId, file);
    toast(kept ? 'Manual saved with this set' : 'Manual open for this visit only (this browser would not store it)');
    doc = null; docFor = null; store.del('bb.manualPage.' + setId); pageNo = 1;
    show();
  });

  // swipe left/right to turn pages when not zoomed in; a tap on a parts-list piece finds it
  let sx = null, sy = null;
  view.addEventListener('pointerdown', e => { sx = e.clientX; sy = e.clientY; });
  view.addEventListener('pointerup', e => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (zoom === 1 && Math.abs(dx) > 50) go(pageNo + (dx < 0 ? 1 : -1));
    else if (Math.hypot(dx, dy) < 10) tapFind(e.clientX, e.clientY);
  });

  // drag the grip to give the manual more or less of the screen
  const grip = panel.querySelector('.mgrip');
  grip.addEventListener('pointerdown', e => {
    grip.setPointerCapture(e.pointerId);
    const move = ev => {
      const top = panel.getBoundingClientRect().top;
      const h = Math.min(innerHeight * 0.85, Math.max(innerHeight * 0.22, ev.clientY - top));
      panel.style.height = h + 'px';
    };
    const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); store.set('bb.manualH', panel.style.height); render(); };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up);
  });
  const h = store.get('bb.manualH'); if (h) panel.style.height = h;
  addEventListener('keydown', e => {
    if (panel.hidden || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') go(pageNo + 1);
    if (e.key === 'ArrowLeft') go(pageNo - 1);
  });
  addEventListener('resize', () => { if (!panel.hidden) render(); });
}

export function toggleManual(id) { if (!panel.hidden && setId === id) close(); else open(id); }
export function closeManual() { close(); }

function open(id) { setId = id; panel.hidden = false; $('#manualBtn')?.classList.add('on'); show(); }
function close() { if (panel) panel.hidden = true; $('#manualBtn')?.classList.remove('on'); }

async function show() {
  const empty = panel.querySelector('.mempty'), canvas = panel.querySelector('canvas');
  if (docFor !== setId) {
    doc = null;
    const rec = await getManual(setId);
    if (!rec) {
      canvas.hidden = true; empty.hidden = false;
      empty.innerHTML = `<p>No manual saved for this set yet.</p><button class="btn">Choose the manual PDF</button>
        <small>It stays on this phone, so it's there every time you build.</small>`;
      empty.querySelector('button').onclick = () => panel.querySelector('input').click();
      panel.querySelector('.pg').textContent = '–';
      return;
    }
    empty.hidden = false; canvas.hidden = true; empty.innerHTML = '<p>Opening manual…</p>';
    doc = await manualDoc(setId);       // one open copy, shared with the step reader
    if (!doc) { empty.innerHTML = '<p>Could not open the manual.</p>'; return; }
    docFor = setId;
    pageNo = Math.min(doc.numPages, parseInt(store.get('bb.manualPage.' + setId), 10) || 1);
  }
  empty.hidden = true; canvas.hidden = false;
  render();
  // get the parts list ready for tap-to-identify while the reader looks at the page
  const sid = setId;
  setTimeout(() => partPictures(sid).then(p => p && references(sid, p, partSizes(sid))).catch(() => {}), 1500);
}

function go(n) {
  if (!doc) return;
  pageNo = Math.max(1, Math.min(doc.numPages, n));
  store.set('bb.manualPage.' + setId, String(pageNo));
  render();
}

// Element numbers on the page (parts-list pages), in CSS pixels of the canvas.
let ids = [];
function tapFind(x, y) {
  const r = panel.querySelector('canvas').getBoundingClientRect(), px = x - r.left, py = y - r.top;
  // each number sits under its picture: take the first number at or below the tap, in that column
  let best = null, bestD = Infinity;
  for (const it of ids) {
    const cx = it.x + it.w / 2;
    if (px < it.x - 6 || px > it.x + Math.max(it.w * 2.2, 22)) continue;   // the picture spans right of the number's start
    if (it.y + it.h < py - 4) continue;                        // number is above the tap
    const below = it.y - py;                                   // <= 0: tap is on the number
    if (below > 110) continue;
    const d = Math.max(0, below) + Math.abs(px - cx) * 0.5;
    if (d < bestD) { bestD = d; best = it; }
  }
  if (!best) { identify(x, y); return; }
  const ev = new CustomEvent('bb:find', { detail: best.id, cancelable: true });
  if (dispatchEvent(ev)) toast(`Piece #${best.id}: open the build to find it in your tray`);
  const mark = panel.querySelector('.mmark') || panel.querySelector('.mview').appendChild(Object.assign(document.createElement('div'), { className: 'mmark' }));
  const c = panel.querySelector('canvas');
  mark.style.left = (c.offsetLeft + best.x - 6) + 'px'; mark.style.top = (c.offsetTop + best.y - 4) + 'px';
  mark.style.width = (best.w + 12) + 'px'; mark.style.height = (best.h + 8) + 'px';
  mark.classList.remove('on'); void mark.offsetWidth; mark.classList.add('on');
}

// A tap on a piece in a building step: say which piece and colour it is, from the parts list.
const escH = t => String(t ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;
let idBusy = false;
async function identify(x, y) {
  if (idBusy) return;
  const canvas = panel.querySelector('.mview canvas'), r = canvas.getBoundingClientRect();
  const k = canvas.width / r.width, cut = cutOut(canvas, (x - r.left) * k, (y - r.top) * k);
  if (!cut) return;
  idBusy = true;
  const slow = setTimeout(() => toast('Reading the parts list (only the first time)…'), 500);
  try {
    const pics = await partPictures(setId);
    if (!pics || !Object.keys(pics).length) { toast('This manual has no parts list to compare with'); return; }
    if (!cut.big) markBox(cut.box.x / k, cut.box.y / k, cut.box.w / k, cut.box.h / k);
    const list = await references(setId, pics, partSizes(setId));
    if (cut.box) cut.pt = [cut.box.w / +canvas.dataset.ppt, cut.box.h / +canvas.dataset.ppt];
    clearTimeout(slow);
    showMatches(cut, cut.big ? null : matchPiece(cut, list, setId), cut.big ? matchColour(cut.col, list) : matchColour(cut.col, list, 2));
    window.__bbLastId = { box: cut.box && { ...cut.box, k }, col: cut.col, pt: cut.box && [cut.box.w / +canvas.dataset.ppt, cut.box.h / +canvas.dataset.ppt], sizes: partSizes(setId) };   // test hook
  } finally { idBusy = false; clearTimeout(slow); }
}
function markBox(x, y, w, h) {
  const mark = panel.querySelector('.mmark') || panel.querySelector('.mview').appendChild(Object.assign(document.createElement('div'), { className: 'mmark' }));
  const c = panel.querySelector('.mview canvas');
  Object.assign(mark.style, { left: (c.offsetLeft + x - 5) + 'px', top: (c.offsetTop + y - 5) + 'px', width: (w + 10) + 'px', height: (h + 10) + 'px' });
  mark.classList.remove('on'); void mark.offsetWidth; mark.classList.add('on');
}
function showMatches(cut, pieces, colours) {
  document.querySelector('.idSheet')?.remove();
  const sheet = document.createElement('div');
  sheet.className = 'findSheet idSheet';
  const swatch = c => `<i class="csw" style="background:${colorInfo(c).hex}"></i>`;
  const pieceRows = (pieces || []).map((m, i) => `<button class="frow" data-el="${escH(m.el)}">
      <img src="${m.url}" alt=""><span><b>${escH(m.name || 'Piece #' + m.el)}</b>
      <small>${m.c != null ? swatch(m.c) + escH(colorInfo(m.c).name) + ' · ' : ''}#${escH(m.el)}</small></span>
      <em class="${m.sure ? 'sure' : i > 0 && m.score <= pieces[0].score * 0.7 ? 'dim' : ''}">${m.sure ? '✓ This one' : i === 0 ? 'Most likely' : m.score > pieces[0].score * 0.7 ? 'Possible' : 'Less likely'}</em></button>`).join('');
  const colourRows = colours.map((m, i) => `<div class="idcol"><i class="csw big" style="background:${rgb(m.col)}"></i>
      <span>${swatch(m.c)}<b>${escH(colorInfo(m.c).name)}</b>${i === 0 ? ' <small>closest</small>' : ''}</span><img src="${m.url}" alt=""></div>`).join('');
  sheet.innerHTML = `<div class="fbar"><b class="ftitle">${cut.big ? 'Colour here' : 'This piece is'}</b><button class="x" aria-label="Close">✕</button></div>
    <div class="idtap"><i class="csw big" style="background:${rgb(cut.col)}"></i>
      <small>${cut.big ? 'The colour you tapped, compared with how this manual prints each colour in the set:'
        : 'Matched against the parts list at the back of the manual, where every piece is printed in its exact colour. Tap one to take it from your tray.'}</small></div>
    ${pieces ? `<div class="flist">${pieceRows}</div>` : ''}
    ${colours.length ? `<div class="idcols">${pieces ? '<div class="fnote">Colour check: the closest colours as this manual prints them</div>' : ''}${colourRows}</div>` : ''}
    ${cut.big ? '<div class="fnote">Tip: tap a piece in the box at the top of the step (the pieces you need) to name the exact piece.</div>' : ''}`;
  document.body.appendChild(sheet);
  const close = () => sheet.remove();
  sheet.querySelector('.x').onclick = close;
  sheet.addEventListener('click', e => {
    if (e.target === sheet) return close();
    const b = e.target.closest('.frow'); if (!b) return;
    close();
    const ev = new CustomEvent('bb:find', { detail: b.dataset.el, cancelable: true });
    if (dispatchEvent(ev)) toast(`Piece #${b.dataset.el}: open the build to find it in your tray`);
  });
}

// Zoom about the middle of what's showing; back at 1x the page sits centred again.
function setZoom(z) {
  const view = panel.querySelector('.mview');
  const cx = (view.scrollLeft + view.clientWidth / 2) / Math.max(1, view.scrollWidth), cy = (view.scrollTop + view.clientHeight / 2) / Math.max(1, view.scrollHeight);
  zoom = z;
  panel.querySelector('[data-m=zoom]').textContent = z === 1 ? 'Zoom' : `Zoom ${z}×`;
  render().then(() => {
    if (z === 1) { view.scrollLeft = 0; view.scrollTop = 0; return; }
    view.scrollLeft = cx * view.scrollWidth - view.clientWidth / 2;   // keep the same spot in the middle
    view.scrollTop = cy * view.scrollHeight - view.clientHeight / 2;
  });
}
let drawSeq = 0;
// Draw the page off-screen, then swap it in. Only the latest call gets to swap, so quick taps
// (zoom, page turns) can never leave an older drawing, at the wrong size, on screen.
async function render() {
  if (!doc || panel.hidden) return;
  const my = ++drawSeq;
  panel.querySelector('.pg').textContent = `Page ${pageNo} / ${doc.numPages}`;
  const view = panel.querySelector('.mview');
  const page = await doc.getPage(pageNo);
  if (my !== drawSeq) return;
  const base = page.getViewport({ scale: 1 });
  // fit the whole page in the panel, then zoom from there
  const fit = Math.min((view.clientWidth - 8) / base.width, (view.clientHeight - 8) / base.height);
  const cssScale = fit * zoom, dpr = Math.min(devicePixelRatio || 1, 2.5);
  const vp = page.getViewport({ scale: cssScale * dpr });
  task?.cancel();
  const canvas = document.createElement('canvas');
  canvas.width = vp.width; canvas.height = vp.height;
  canvas.style.width = vp.width / dpr + 'px'; canvas.style.height = vp.height / dpr + 'px';
  task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
  const ok = await task.promise.then(() => true, () => false);   // cancelled by a newer draw: drop it
  if (!ok || my !== drawSeq) return;
  const old = panel.querySelector('.mview canvas');
  old.replaceWith(canvas); canvas.dataset.ppt = cssScale * dpr;   // canvas pixels per PDF point
  view.classList.toggle('zoomed', zoom > 1);
  const found = [];
  try {
    const lib = await pdfjs(), css = page.getViewport({ scale: cssScale }), text = await page.getTextContent();
    for (const it of text.items) {
      const id = (it.str || '').trim();
      if (!/^\d{4,8}$/.test(id)) continue;
      const t = lib.Util.transform(css.transform, it.transform), fh = Math.hypot(t[2], t[3]);
      found.push({ id, x: t[4], y: t[5] - fh, w: it.width * cssScale, h: fh });
    }
  } catch {}
  if (my !== drawSeq) return;
  ids = found;
  window.__bbManualIds = ids;   // test hook
}

// ---------- piece pictures from the parts list ----------
// The parts list at the back of a manual prints every piece as a picture, its count
// ("6x") and its element number underneath. Cut those pictures out once, keep them
// with the manual, and the tray can show exactly what the manual shows.
export function partPictures(setId) {
  if (!picsP.has(setId)) picsP.set(setId, loadPictures(setId).catch(() => null));
  return picsP.get(setId);
}
async function loadPictures(setId) {
  const key = setId + PICS;
  try {
    const saved = await tx('readonly', s => s.get(key)), sz = await tx('readonly', s => s.get(setId + SIZES));
    if (saved && sz) { sizes.set(setId, sz); return saved; }   // pictures saved before sizes were kept get cut again
  } catch {}
  const pdf = await manualDoc(setId); if (!pdf) return null;
  const out = {}, sz = {};
  let found = false;
  // parts lists are at the end: walk back from the last page until they stop
  for (let n = pdf.numPages; n >= Math.max(1, pdf.numPages - 20); n--) {
    const page = await pdf.getPage(n);
    const items = (await page.getTextContent()).items.filter(i => i.str?.trim())
      .map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5], h: Math.hypot(i.transform[2], i.transform[3]) || 6, w: i.width }));
    const ids = items.filter(i => /^\d{4,8}$/.test(i.s)), qtys = items.filter(i => /^\d{1,3}\s*[x×]$/i.test(i.s));
    if (ids.length < 3 || qtys.length < 3) { if (found) break; else continue; }
    found = true;
    const scale = 2.2, vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    for (const id of ids) {
      if (out[id.s]) continue;
      // its count sits just above the number; the picture sits above the count
      const q = qtys.filter(c => c.y > id.y && c.y - id.y < 30 && Math.abs(c.x - id.x) < 25).sort((a, b) => a.y - b.y)[0];
      const bottom = (q ? q.y + q.h : id.y + id.h) + 1;
      const above = ids.filter(o => o !== id && o.y > bottom && Math.abs(o.x - id.x) < 15).sort((a, b) => a.y - b.y)[0];
      const top = above ? above.y - 1 : bottom + 90;
      const right = ids.filter(o => o.x > id.x + 15 && o.y < top && o.y > id.y - 200).reduce((m, o) => Math.min(m, o.x), id.x + 110) - 3;
      const [x0, y0] = vp.convertToViewportPoint(id.x - 4, top), [x1, y1] = vp.convertToViewportPoint(right, bottom);
      const pic = crop(ctx, Math.max(0, x0), Math.max(0, y0), Math.min(canvas.width, x1), Math.min(canvas.height, y1));
      if (pic) { out[id.s] = pic; sz[id.s] = [lastCrop[0] / scale, lastCrop[1] / scale]; }
    }
  }
  sizes.set(setId, sz);
  try { await tx('readwrite', s => { s.put(sz, setId + SIZES); return s.put(out, key); }); } catch {}
  return out;
}
// Trim the page background off a region and scale it to 96px on the manual's own background
// (dark pieces stay readable on it).
let lastCrop = [0, 0];   // size of the last piece cut out, in canvas pixels
export const partSizes = setId => sizes.get(setId) || null;
function crop(ctx, x0, y0, x1, y1) {
  const w = Math.floor(x1 - x0), h = Math.floor(y1 - y0);
  if (w < 8 || h < 8) return null;
  const img = ctx.getImageData(Math.floor(x0), Math.floor(y0), w, h), d = img.data;
  const bg = [d[0], d[1], d[2]], diff = i => Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (diff(i) > 40) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0 || maxX - minX < 4 || maxY - minY < 4) return null;
  const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h; tmp.getContext('2d').putImageData(img, 0, 0);
  const cw = maxX - minX + 1, ch = maxY - minY + 1; lastCrop = [cw, ch];
  const S = 96, k = Math.min((S - 8) / cw, (S - 8) / ch);
  const c = document.createElement('canvas'); c.width = c.height = S;
  const cx = c.getContext('2d'); cx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`; cx.fillRect(0, 0, S, S);
  cx.drawImage(tmp, minX, minY, cw, ch, (S - cw * k) / 2, (S - ch * k) / 2, cw * k, ch * k);
  const url = c.toDataURL('image/webp', 0.85);
  return url.startsWith('data:image/webp') ? url : c.toDataURL('image/png');
}
