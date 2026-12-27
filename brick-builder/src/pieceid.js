// Which piece (and which colour) is this, in a building step of the manual?
// The parts list at the back of a manual prints every piece once, with its element number,
// and an element number means one part in one colour. The steps are drawn by the same
// printer, in the same colours, from the same angle. So a piece cut out of a step is
// compared with every parts-list picture, by outline and by colour, and the closest
// parts-list pictures name the piece. Colours are compared as the manual prints them
// (not as real bricks look), which is what tells black from dark grey on the page.
import { lookupElement } from './importer.js';

const N = 32;   // outlines are compared on an N x N grid

// colour distance, weighted roughly as the eye sees it
export function colorDist(a, b) {
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 3;
}
const diff = (d, i, bg) => Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);

// Outline and colour of the piece pixels in `inside` (a Uint8Array over w x h).
function describe(d, w, h, inside) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside[y * w + x]) continue;
    n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (n < 30) return null;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, mask = new Float32Array(N * N);
  // colour: the most common fill colour, away from the piece's edge (outlines would darken it)
  const e = Math.max(1, Math.round(Math.min(bw, bh) / 24));
  const deep = (x, y) => inside[y * w + x] && x >= e && y >= e && x < w - e && y < h - e && inside[y * w + x - e] && inside[y * w + x + e] && inside[(y - e) * w + x] && inside[(y + e) * w + x];
  const rs = [], gs = [], bs = [];
  for (let pass = 0; pass < 2 && !rs.length; pass++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (pass ? !inside[y * w + x] : !deep(x, y)) continue;      // tiny pieces: every pixel
    const i = (y * w + x) * 4; rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]);
  }
  const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const col = [med(rs), med(gs), med(bs)];
  // detail: brightness inside the piece on a coarse grid (studs, grooves, slopes show up here)
  const M = 12, lum = new Float32Array(M * M), cnt = new Float32Array(M * M);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!inside[y * w + x]) continue;
    const i = (y * w + x) * 4, c = Math.min(M - 1, Math.floor((x - x0) * M / bw)) + M * Math.min(M - 1, Math.floor((y - y0) * M / bh));
    lum[c] += 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; cnt[c]++;
  }
  for (let c = 0; c < M * M; c++) lum[c] = cnt[c] ? lum[c] / cnt[c] : -1;
  for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) {
    // fraction of piece pixels in this grid cell
    const ax = x0 + Math.floor(gx * bw / N), bx = x0 + Math.max(Math.floor((gx + 1) * bw / N), Math.floor(gx * bw / N) + 1);
    const ay = y0 + Math.floor(gy * bh / N), by = y0 + Math.max(Math.floor((gy + 1) * bh / N), Math.floor(gy * bh / N) + 1);
    let k = 0, t = 0;
    for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) { t++; k += inside[y * w + x]; }
    mask[gy * N + gx] = t ? k / t : 0;
  }
  return { mask, lum, aspect: bw / bh, col, box: { x: x0, y: y0, w: bw, h: bh } };
}
// how alike the shading inside two pieces is (correlation over cells both cover), 0..1
function detailSim(a, b) {
  const xs = [], ys = [];
  for (let c = 0; c < a.lum.length; c++) if (a.lum[c] >= 0 && b.lum[c] >= 0) { xs.push(a.lum[c]); ys.push(b.lum[c]); }
  if (xs.length < 8) return 0;
  const mx = xs.reduce((p, q) => p + q) / xs.length, my = ys.reduce((p, q) => p + q) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { const u = xs[i] - mx, v = ys[i] - my; sxy += u * v; sxx += u * u; syy += v * v; }
  return sxx && syy ? Math.max(0, sxy / Math.sqrt(sxx * syy)) : 0;
}
function shapeSim(a, b) {
  let inter = 0, uni = 0;
  for (let i = 0; i < N * N; i++) { inter += Math.min(a.mask[i], b.mask[i]); uni += Math.max(a.mask[i], b.mask[i]); }
  const asp = Math.min(a.aspect, b.aspect) / Math.max(a.aspect, b.aspect);
  return (uni ? inter / uni : 0) * Math.sqrt(asp);
}

// ---- the parts-list pictures, described once per set ----
const refs = new Map();   // setId -> Promise<[{ el, p, c, name, url, d }]>
export function references(setId, pictures, sizes) {
  if (!refs.has(setId)) refs.set(setId, (async () => {
    const out = [];
    for (const [el, url] of Object.entries(pictures || {})) {
      const img = new Image(); img.src = url;
      try { await img.decode(); } catch { continue; }
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height), bg = [data[0], data[1], data[2]];
      const inside = new Uint8Array(c.width * c.height);
      for (let i = 0; i < inside.length; i++) inside[i] = diff(data, i * 4, bg) > 40 ? 1 : 0;
      const d = describe(data, c.width, c.height, inside); if (!d) continue;
      const hit = await lookupElement(el);
      out.push({ el, p: hit?.p, c: hit?.c, name: hit?.name, url, d, pt: sizes?.[el] || null });
    }
    return out;
  })());
  return refs.get(setId);
}

// Cut the piece under (x, y) out of a canvas (device pixels). Returns its description,
// or { big: true, col } when the tap lands inside a large built-up model.
export function cutOut(canvas, x, y) {
  const R = Math.round(Math.min(canvas.width, canvas.height) * 0.22);
  const X0 = Math.max(0, Math.round(x - R)), Y0 = Math.max(0, Math.round(y - R));
  const w = Math.min(canvas.width, Math.round(x + R)) - X0, h = Math.min(canvas.height, Math.round(y + R)) - Y0;
  if (w < 10 || h < 10) return null;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(X0, Y0, w, h).data;
  // background: the most common colour along the edges of the box
  const votes = new Map();
  const vote = i => { const k = (d[i] >> 3) + ',' + (d[i + 1] >> 3) + ',' + (d[i + 2] >> 3); votes.set(k, (votes.get(k) || 0) + 1); };
  for (let i = 0; i < w; i++) { vote(i * 4); vote(((h - 1) * w + i) * 4); }
  for (let j = 0; j < h; j++) { vote(j * w * 4); vote((j * w + w - 1) * 4); }
  const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(v => +v * 8 + 4);
  const isPiece = i => diff(d, i, top) > 48;
  // start on the piece pixel nearest the tap
  let sx = Math.round(x) - X0, sy = Math.round(y) - Y0, start = -1;
  for (let r = 0; r < 24 && start < 0; r++) for (let dy = -r; dy <= r && start < 0; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const px = sx + dx, py = sy + dy;
    if (px >= 0 && py >= 0 && px < w && py < h && isPiece((py * w + px) * 4)) { start = py * w + px; break; }
  }
  if (start < 0) return null;
  // colour right under the finger (for built-up models, where one piece can't be cut out)
  const near = [[], [], []];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const px = (start % w) + dx, py = Math.floor(start / w) + dy;
    if (px < 0 || py < 0 || px >= w || py >= h) continue;
    const i = (py * w + px) * 4; if (!isPiece(i)) continue;
    near[0].push(d[i]); near[1].push(d[i + 1]); near[2].push(d[i + 2]);
  }
  const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const tapCol = near[0].length ? near.map(med) : [d[start * 4], d[start * 4 + 1], d[start * 4 + 2]];
  // flood the piece
  const inside = new Uint8Array(w * h), stack = [start]; inside[start] = 1;
  let touchesEdge = false, count = 0;
  while (stack.length) {
    const p = stack.pop(), px = p % w, py = (p - px) / w; count++;
    if (px === 0 || py === 0 || px === w - 1 || py === h - 1) touchesEdge = true;
    for (const q of [p - 1, p + 1, p - w, p + w]) {
      if (q < 0 || q >= w * h || inside[q] || Math.abs((q % w) - px) > 1) continue;
      if (isPiece(q * 4)) { inside[q] = 1; stack.push(q); }
    }
  }
  if (touchesEdge || count > w * h * 0.5) return { big: true, col: tapCol, bg: top };
  const desc = describe(d, w, h, inside);
  if (!desc) return null;
  desc.box.x += X0; desc.box.y += Y0; desc.bg = top; desc.tapCol = tapCol;
  return desc;
}

// Best parts-list matches for a cut-out piece: outline and colour both count.
// A manual draws the pieces in each step's box at one fixed scale and the parts list at
// another, so the right piece is the one with the right size (at that ratio), outline and
// colour. The ratio starts at what LEGO manuals use and is learned per manual from clear matches.
const RATIO0 = 1.31;
const ratioKey = setId => 'bb.idratio.v1.' + setId;
export function ratioFor(setId) {
  try { const a = JSON.parse(localStorage.getItem(ratioKey(setId)) || '[]'); if (a.length >= 3) return [...a].sort((p, q) => p - q)[a.length >> 1]; } catch {}
  return RATIO0;
}
function learnRatio(setId, r) {
  try { const a = JSON.parse(localStorage.getItem(ratioKey(setId)) || '[]'); a.push(+r.toFixed(3)); localStorage.setItem(ratioKey(setId), JSON.stringify(a.slice(-15))); } catch {}
}
// cut.pt: the tapped piece's size in PDF points
export function matchPiece(cut, list, setId, max = 4) {
  const R = ratioFor(setId);
  const scored = list.map(r => {
    const s = shapeSim(cut, r.d), t = detailSim(cut, r.d), c = Math.exp(-colorDist(cut.col, r.d.col) / 25);
    let z = 1, implied = null;
    if (cut.pt && r.pt) {
      const rw = cut.pt[0] / (R * r.pt[0]), rh = cut.pt[1] / (R * r.pt[1]);
      z = Math.exp(-(Math.log(rw) ** 2 + Math.log(rh) ** 2) / (2 * 0.13 ** 2));
      implied = R * Math.sqrt(rw * rh);
    }
    return { ...r, shape: s, detail: t, colour: c, size: z, implied, score: z * c * (0.7 * s + 0.3 * t) };
  }).sort((a, b) => b.score - a.score);
  const top = scored[0], next = scored[1];
  const clear = top && top.score > 0.35 && (!next || next.score < top.score * 0.7);
  if (clear && top.implied) learnRatio(setId, top.implied);
  return scored.slice(0, max).map((m, i) => ({ ...m, sure: i === 0 && clear }));
}
// For a tap inside a built-up model: the set's colours as this manual prints them, closest first.
export function matchColour(col, list, max = 3) {
  const best = new Map();
  for (const r of list) {
    if (r.c == null) continue;
    const dist = colorDist(col, r.d.col);
    if (!best.has(r.c) || dist < best.get(r.c).dist) best.set(r.c, { c: r.c, dist, url: r.url, el: r.el, col: r.d.col });
  }
  return [...best.values()].sort((a, b) => a.dist - b.dist).slice(0, max);
}
