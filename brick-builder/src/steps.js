// Building steps read from an imported set's manual: where each step is, and which pieces
// its parts box asks for.
//
// LEGO manuals print each step's number large, with a box of the pieces it needs just above
// it. Each piece in the box has its count ("2x") at its bottom-left. One quick pass over the
// text finds the step numbers (one text size, counting up through the book, bigger than the
// counts and not the page numbers) and the counts that belong to each. A page's pieces are
// then cut out of the rendered page and matched against the parts list at the back
// (pieceid.js), when the page is first needed. Everything read is kept with the manual.
import { manualDoc, kv, partPictures, partSizes, onManualChanged } from './manual.js';
import { references, cutOut, matchPiece } from './pieceid.js';

const IDX = '#steps-index1', PAGE = '#steps-page1-';   // keys after the set id (manual.js clears '#steps*')
const SCALE = 2;                                         // canvas pixels per PDF point when cutting pieces out
const idxP = new Map(), pageP = new Map();
onManualChanged(id => {
  idxP.delete(id);
  for (const k of [...pageP.keys()]) if (k.startsWith(id + '|')) pageP.delete(k);
});

const mode = a => { const m = new Map(); let best = null, n = 0; for (const v of a) { const c = (m.get(v) || 0) + 1; m.set(v, c); if (c > n) { n = c; best = v; } } return best; };
const half = h => Math.round(h * 2) / 2;

async function pageText(pg) {
  return (await pg.getTextContent()).items.map(i => ({ s: (i.str || '').trim(), h: Math.hypot(i.transform[2], i.transform[3]), x: i.transform[4], y: i.transform[5], w: i.width })).filter(i => i.s);
}

// { steps: [{ n, page, x, y, labels: [{ q, x, y, w, h }] }], pages } or null without a manual.
// x, y are PDF points (y up, at the text's baseline).
export function stepIndex(setId, onProgress) {
  if (!idxP.has(setId)) idxP.set(setId, (async () => {
    const saved = await kv.get(setId + IDX); if (saved) return saved;
    const doc = await manualDoc(setId); if (!doc) return null;
    const ints = [], qty = [], texts = new Array(doc.numPages + 1);
    let next = 1, done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {      // a few pages at a time
      while (next <= doc.numPages) { const n = next++; texts[n] = await pageText(await doc.getPage(n)); onProgress?.(++done, doc.numPages); }
    }));
    for (let n = 1; n <= doc.numPages; n++) {
      for (const i of texts[n]) {
        if (/^\d{1,3}$/.test(i.s)) ints.push({ n: +i.s, page: n, h: i.h, x: i.x, y: i.y });
        else if (/^\d{1,2}\s*[x×]$/i.test(i.s)) qty.push({ q: parseInt(i.s, 10), page: n, h: i.h, x: i.x, y: i.y, w: i.w });
      }
    }
    const qh = mode(qty.map(q => half(q.h))) || 8;
    // the step numbers' text size: the one, bigger than the counts, with the most different numbers
    // (page numbers are left out: their number follows the page)
    const groups = new Map();
    for (const i of ints) if (i.h > qh * 1.4) { const k = half(i.h); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
    let best = null, bestN = 0;
    for (const a of groups.values()) {
      const off = mode(a.map(i => i.n - i.page)), pageLike = a.filter(i => i.n - i.page === off).length / a.length;
      const distinct = new Set(a.map(i => i.n)).size;
      if (pageLike < 0.5 && distinct > bestN) { best = a; bestN = distinct; }
    }
    if (!best || bestN < 3) { const out = { steps: [], pages: doc.numPages }; kv.put(setId + IDX, out); return out; }
    const seen = new Set(), steps = [];
    for (const i of best.sort((a, b) => a.page - b.page || a.n - b.n)) {
      const k = `${i.page}|${i.n}|${Math.round(i.x)}|${Math.round(i.y)}`;   // text is often drawn twice
      if (seen.has(k)) continue; seen.add(k);
      steps.push({ n: i.n, page: i.page, x: i.x, y: i.y, labels: [] });
    }
    // each count goes to the step number just below its parts box, on the same page
    for (const q of qty) {
      if (Math.abs(half(q.h) - qh) > 1) continue;      // a bigger "2x" means "build this twice"
      let to = null, d = Infinity;
      for (const s of steps) {
        if (s.page !== q.page || q.y <= s.y || q.y - s.y > 300 || q.x < s.x - 20) continue;
        const dd = (q.y - s.y) + 0.15 * (q.x - s.x);
        if (dd < d) { d = dd; to = s; }
      }
      to?.labels.push({ q: q.q, x: q.x, y: q.y, w: q.w, h: q.h });
    }
    const out = { steps, pages: doc.numPages };
    kv.put(setId + IDX, out);
    return out;
  })().catch(() => null));
  return idxP.get(setId);
}

// The pieces step i asks for: [{ el, p, c, qty, sure }], best guesses from the parts list.
export async function stepParts(setId, i) {
  const idx = await stepIndex(setId), st = idx?.steps[i];
  if (!st) return null;
  const parts = await pageParts(setId, st.page, idx);
  return parts?.[i] || [];
}
// read the pieces of the steps after i in the background, so they're ready when needed
export function readAhead(setId, i, n = 2) {
  stepIndex(setId).then(idx => {
    const pages = new Set(idx?.steps.slice(i, i + n + 1).map(s => s.page));
    for (const p of pages) pageParts(setId, p, idx);
  }).catch(() => {});
}

function pageParts(setId, page, idx) {
  const key = setId + '|' + page;
  if (!pageP.has(key)) pageP.set(key, readPage(setId, page, idx).catch(() => null));
  return pageP.get(key);
}
async function readPage(setId, page, idx) {
  const saved = await kv.get(setId + PAGE + page); if (saved) return saved;
  const doc = await manualDoc(setId), pics = await partPictures(setId);
  if (!doc || !pics || !Object.keys(pics).length) return null;
  const list = await references(setId, pics, partSizes(setId));
  const pg = await doc.getPage(page), vp = pg.getViewport({ scale: SCALE });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await pg.render({ canvasContext: ctx, viewport: vp }).promise;
  const mine = idx.steps.map((s, i) => [s, i]).filter(([s]) => s.page === page);
  // where each count is drawn, in canvas pixels; then paint the counts out, so they aren't taken for pieces
  const boxes = new Map();
  for (const [s] of mine) for (const l of s.labels) {
    const [x0, y0] = vp.convertToViewportPoint(l.x - 1, l.y + l.h * 0.85), [x1, y1] = vp.convertToViewportPoint(l.x + l.w + 1, l.y - l.h * 0.3);
    const b = { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.ceil(x1), y1: Math.ceil(y1) };
    b.bg = commonColour(ctx, b);
    boxes.set(l, b);
  }
  for (const b of boxes.values()) { ctx.fillStyle = `rgb(${b.bg})`; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); }
  const out = {};
  for (const [s, i] of mine) {
    const got = new Map();
    for (const l of s.labels) {
      const b = boxes.get(l), seed = pieceAbove(ctx, b);
      if (!seed) continue;
      const cut = cutOut(canvas, seed[0], seed[1]);
      if (!cut || cut.big) continue;
      cut.pt = [cut.box.w / SCALE, cut.box.h / SCALE];
      const m = matchPiece(cut, list, setId, 3)[0];
      if (!m) continue;
      const g = got.get(m.el) || { el: m.el, p: m.p, c: m.c, qty: 0, sure: true };
      g.qty += l.q; g.sure = g.sure && !!m.sure;
      got.set(m.el, g);
    }
    out[i] = [...got.values()];
  }
  kv.put(setId + PAGE + page, out);
  return out;
}
function commonColour(ctx, b) {
  const w = Math.max(1, b.x1 - b.x0), h = Math.max(1, b.y1 - b.y0), d = ctx.getImageData(b.x0, b.y0, w, h).data;
  return mode(Array.from({ length: w * h }, (_, k) => `${d[k * 4] >> 3 << 3},${d[k * 4 + 1] >> 3 << 3},${d[k * 4 + 2] >> 3 << 3}`));
}
// the piece drawn just above a count: the nearest non-background pixel above it and to its right
function pieceAbove(ctx, b) {
  const W = Math.round(34 * SCALE), H = Math.round(44 * SCALE);
  const X0 = Math.max(0, b.x0 - 2 * SCALE), Y0 = Math.max(0, b.y0 - H), w = Math.min(ctx.canvas.width - X0, W), h = b.y0 - Y0;
  if (w < 4 || h < 4) return null;
  const d = ctx.getImageData(X0, Y0, w, h).data, bg = b.bg.split(',').map(Number);
  const cx = b.x0 + 6 * SCALE, cy = b.y0;
  let best = null, bd = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4;
    if (Math.abs(d[k] - bg[0]) + Math.abs(d[k + 1] - bg[1]) + Math.abs(d[k + 2] - bg[2]) <= 60) continue;
    const px = X0 + x, py = Y0 + y, dd = (cy - py) + 0.6 * Math.abs(px - cx);
    if (dd < bd) { bd = dd; best = [px, py]; }
  }
  return best;
}
