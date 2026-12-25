// Shape check and shape fixer, built into the game.
//
// Check: the outline of a piece's picture in the manual's parts list is compared with the
// outline of the game's model drawn from the same kind of view (four sides tried, since the
// manual may show the piece turned). The overlap of the two outlines is the match score.
//
// Fix: the player compares the two pictures, picks one of the suggested shapes (ranked by
// how well they match the manual) or changes the shape, size, studs or mirror by hand, and
// saves. The fix is kept on the device and used everywhere the piece appears.
import { partDef, baseDef, shapeFix, setShapeFix, geometryFor, renderShape, procedurals, colorInfo } from './bricks.js';

const N = 32;                 // outlines are compared on an N x N grid
export const GOOD = 0.7, POOR = 0.6;   // match scores: at or above GOOD looks right, below POOR is flagged

// ---------- outlines ----------
const manualMasks = new Map();
function loadImage(url) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
}
// The piece in a manual picture: everything not reachable from the border through background colour.
async function manualMask(url) {
  if (manualMasks.has(url)) return manualMasks.get(url);
  const im = await loadImage(url), S = 96, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const k = Math.min(S / im.width, S / im.height);
  cx.drawImage(im, (S - im.width * k) / 2, (S - im.height * k) / 2, im.width * k, im.height * k);
  const px = cx.getImageData(0, 0, S, S).data;
  const border = [];
  for (let i = 0; i < S; i++) border.push(i, (S - 1) * S + i, i * S, i * S + S - 1);
  const med = ch => { const v = border.map(p => px[p * 4 + ch]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const bg = [med(0), med(1), med(2)];
  const near = p => Math.max(Math.abs(px[p * 4] - bg[0]), Math.abs(px[p * 4 + 1] - bg[1]), Math.abs(px[p * 4 + 2] - bg[2])) < 20 || px[p * 4 + 3] < 40;
  const seen = new Uint8Array(S * S), todo = border.filter(near);
  todo.forEach(p => { seen[p] = 1; });
  while (todo.length) {
    const p = todo.pop(), x = p % S, y = (p / S) | 0;
    for (const q of [x > 0 && p - 1, x < S - 1 && p + 1, y > 0 && p - S, y < S - 1 && p + S]) if (q !== false && !seen[q] && near(q)) { seen[q] = 1; todo.push(q); }
  }
  const mask = new Uint8Array(S * S);
  for (let p = 0; p < S * S; p++) mask[p] = seen[p] ? 0 : 1;
  const out = soften(normalise(largest(mask, S), S));
  manualMasks.set(url, out);
  return out;
}
// keep the biggest connected blob (drops specks and stray print)
function largest(mask, S) {
  const lab = new Int32Array(S * S); let best = 0, bestN = 0, id = 0;
  for (let p = 0; p < S * S; p++) {
    if (!mask[p] || lab[p]) continue;
    id++; let n = 0; const st = [p]; lab[p] = id;
    while (st.length) {
      const q = st.pop(), x = q % S; n++;
      for (const r of [x > 0 && q - 1, x < S - 1 && q + 1, q - S, q + S]) if (r !== false && r >= 0 && r < S * S && mask[r] && !lab[r]) { lab[r] = id; st.push(r); }
    }
    if (n > bestN) { bestN = n; best = id; }
  }
  const out = new Uint8Array(S * S);
  for (let p = 0; p < S * S; p++) out[p] = lab[p] === best ? 1 : 0;
  return out;
}
// scale the outline to fill an N x N grid (keeping its proportions), as coverage 0..1 per cell
function normalise(mask, S) {
  let x0 = S, y0 = S, x1 = -1, y1 = -1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (mask[y * S + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out = new Float32Array(N * N);
  if (x1 < 0) return out;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, k = N / Math.max(bw, bh), ox = (N - bw * k) / 2, oy = (N - bh * k) / 2;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (mask[y * S + x]) {
    const tx = Math.min(N - 1, ((x - x0) * k + ox) | 0), ty = Math.min(N - 1, ((y - y0) * k + oy) | 0);
    out[ty * N + tx] += k * k;
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i]);
  return out;
}
const flipX = m => { const o = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) o[y * N + x] = m[y * N + N - 1 - x]; return o; };
// soften an outline by a cell, so thin pieces seen from a slightly different angle still overlap
function soften(m) {
  const o = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < N && Y < N) v = Math.max(v, m[Y * N + X] * (dx || dy ? 0.6 : 1)); }
    o[y * N + x] = v;
  }
  return o;
}
function overlap(a, b) { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { i += Math.min(a[k], b[k]); u += Math.max(a[k], b[k]); } return u ? i / u : 0; }

// The views tried: all the way round in 30 degree steps, from low, middle and high up
// (manuals draw pieces from different angles, and the piece may be turned any way).
const D = Math.PI / 180;
export const VIEWS = [];
for (const el of [20, 40, 62]) for (let az = 15; az < 360; az += 30) VIEWS.push({ az: az * D, el: el * D });
export const view = i => VIEWS[i] || VIEWS[1];
export const turnView = i => { const v = view(i); return VIEWS.findIndex(w => w.el === v.el && Math.abs(((w.az - v.az) / D + 360) % 360 - 90) < 1); };
// How well a model matches a manual picture: best overlap over the views it could be shown from.
// Also says how well its mirror image would match (a strong hint that Left and Right are swapped).
export async function compare(geo, manualUrl, views = VIEWS.keys()) {
  const mm = await manualMask(manualUrl);
  let best = { score: 0, view: 1 }, mirrored = 0;
  for (const i of views) {
    const r = renderShape({ geo, ...VIEWS[i], size: 64, picture: false });
    const gm = soften(normalise(largest(r.mask, r.size), r.size));
    const s = overlap(gm, mm);
    if (s > best.score) best = { score: s, view: i };
    mirrored = Math.max(mirrored, overlap(flipX(gm), mm));
  }
  return { ...best, mirrored };
}

// ---------- suggestions ----------
const KEYS = ['kind', 'base', 'w', 'd', 'h', 'mirror', 'noStuds', 'topStuds', 'centerStuds', 'wedge', 'openStuds', 'supports'];
// the fields that differ from the shape read from the part's name
function diff(def, base) {
  const out = {};
  for (const k of KEYS) if ((def[k] ?? null) !== (base[k] ?? null)) out[k] = def[k] ?? null;
  return out;
}
const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
function variants(c) {
  const v = [];
  const add = (label, ch) => v.push({ label, def: { ...c, ...ch } });
  add('Mirror image', { mirror: !c.mirror });
  if (c.kind !== 'brick' || c.wedge) add('Brick', { kind: 'brick', wedge: null, h: c.h >= 3 ? c.h : 3, noStuds: false });
  if (c.kind !== 'plate' || c.wedge) add('Plate', { kind: 'plate', wedge: null, h: 1, noStuds: false });
  if (c.kind !== 'tile' || c.wedge) add('Tile (smooth)', { kind: 'tile', wedge: null, h: 1, topStuds: null });
  if (c.kind !== 'slope' && c.d >= 2) add('Slope', { kind: 'slope', h: Math.max(3, c.h), wedge: null });
  if (c.kind !== 'panel') add('Panel', { kind: 'panel', h: c.h >= 3 ? c.h : 9, supports: true, wedge: null });
  if (c.kind === 'panel') add(c.supports ? 'Panel, no side walls' : 'Panel with side walls', { supports: !c.supports });
  if (c.kind !== 'round') add('Round', { kind: 'round', d: c.w, base: c.kind === 'tile' ? 'tile' : c.kind });
  if (c.kind !== 'corner' && c.w >= 2) add('L-shaped corner', { kind: 'corner', d: c.w, base: c.kind === 'tile' ? 'tile' : c.kind });
  for (const s of ['left', 'right']) if (c.wedge !== s) add(`Wedge (${s})`, { kind: c.kind === 'tile' ? 'tile' : 'plate', wedge: s, h: 1 });
  if (!c.noStuds && c.kind !== 'tile') add('No studs', { noStuds: true });
  if (c.noStuds) add('With studs', { noStuds: false });
  if (c.d >= 2) {
    add('1 stud, centred', { topStuds: 1, centerStuds: true, noStuds: false });
    add('2 studs, centred', { topStuds: 2, centerStuds: true, noStuds: false });
    if (c.d >= 3) add('2 studs at the ends', { topStuds: 2, centerStuds: false, noStuds: false });
    if (c.topStuds) add('Studs all over', { topStuds: null, centerStuds: null });
  }
  add('Taller', { h: clampN(c.h + (c.h >= 3 ? 3 : 1), 1, 18) });
  if (c.h > 1) add('Shorter', { h: clampN(c.h - (c.h > 3 ? 3 : 1), 1, 18) });
  if (c.w < c.d) add('Wider', { w: c.w + 1 });
  if (c.w > 1) add('Narrower', { w: c.w - 1 });
  if (c.d < 16) add('Longer', { d: c.d + 1 });
  if (c.d > 1 && c.d > c.w) add('Shorter length', { d: c.d - 1 });
  // each change also tried as a mirror image
  for (const x of v.slice(1)) v.push({ label: x.label + ', mirrored', def: { ...x.def, mirror: !c.mirror } });
  return v;
}
export async function suggest(id, manualUrl, current, max = 4) {
  // try each shape from all round, at the height the current model matched best from
  const cur = procedurals(current), now = await compare(cur, manualUrl), at = view(now.view).el; cur.dispose();
  const ring = [...VIEWS.keys()].filter(i => VIEWS[i].el === at);
  const scored = [];
  for (const x of variants(current)) {
    const geo = procedurals(x.def);
    const r = await compare(geo, manualUrl, ring);
    geo.dispose();
    scored.push({ ...x, score: r.score, view: r.view });
    await new Promise(res => setTimeout(res));      // keep the page responsive
  }
  // only shapes that match clearly better than what the game draws now
  return scored.filter(x => x.score >= now.score + 0.04).sort((a, b) => b.score - a.score).slice(0, max);
}

// ---------- the fixer sheet ----------
const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const pct = s => Math.round(s * 100) + '%';
export function verdict(s) {
  return s >= GOOD ? `<span class="sgood">✓ Matches the manual (${pct(s)})</span>`
    : s >= POOR ? `<span class="sok">Close to the manual (${pct(s)})</span>`
    : `<span class="sbad">⚠ Doesn't match the manual (${pct(s)})</span>`;
}
const KINDS = [['brick', 'Brick'], ['plate', 'Plate'], ['tile', 'Tile'], ['slope', 'Slope'], ['panel', 'Panel'], ['round', 'Round'], ['corner', 'L corner'], ['wedge-left', 'Wedge L'], ['wedge-right', 'Wedge R'], ['special', 'Block']];
const STUDS = [['all', 'All over'], ['none', 'None'], ['c1', '1 centred'], ['c2', '2 centred'], ['e2', '2 at ends']];
const kindOf = d => d.wedge === 'left' || d.wedge === 'right' ? 'wedge-' + d.wedge : d.kind;
const studsOf = d => d.noStuds || (d.kind === 'tile' && !d.topStuds) ? 'none' : !d.topStuds ? 'all' : d.centerStuds || d.topStuds === 1 ? 'c' + Math.min(2, d.topStuds) : 'e2';

// Opens the fixer for one part. manualUrl may be null (no manual picture: compare by eye).
// onSaved(id) runs after a fix is saved or removed.
export function openShapeFix({ id, colorId, manualUrl, onSaved, onAccept, onClose }) {
  const base = baseDef(id);
  let def = { ...partDef(id) }, vi = 1, seq = 0, dirty = false;
  const sheet = document.createElement('div');
  sheet.className = 'findSheet shapeSheet';
  sheet.innerHTML = `<div class="sbody">
    <div class="shead"><span><b>${esc(base.name)}</b><small>${esc(colorInfo(colorId).name)} · part ${esc(id)}</small></span><button class="x" aria-label="Close">✕</button></div>
    <div class="scompare">
      <figure>${manualUrl ? `<img src="${manualUrl}" alt="">` : '<div class="nopic">No picture in the manual for this piece</div>'}<figcaption>Manual</figcaption></figure>
      <figure><img class="gimg" alt=""><figcaption>Game <button class="spin" aria-label="Turn">⟳ turn</button></figcaption></figure>
    </div>
    <div class="sscore"></div>
    ${manualUrl ? '<div class="slbl">Closer matches — tap one to try it</div><div class="ssug"><div class="swait">Looking for closer shapes…</div></div>' : ''}
    <div class="slbl">Or change it yourself</div>
    <div class="sedit">
      <div class="chips" data-f="kind">${KINDS.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>
      <div class="steps">
        <span>Width <button data-s="w" data-d="-1">−</button><b data-v="w"></b><button data-s="w" data-d="1">+</button></span>
        <span>Length <button data-s="d" data-d="-1">−</button><b data-v="d"></b><button data-s="d" data-d="1">+</button></span>
        <span>Height <button data-s="h" data-d="-1">−</button><b data-v="h"></b><button data-s="h" data-d="1">+</button></span>
      </div>
      <div class="chips" data-f="studs"><em>Studs</em>${STUDS.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}<button data-t="openStuds">Hollow</button></div>
      <div class="chips"><button data-t="mirror">⇋ Mirror image</button>${base.kind === 'panel' || def.kind === 'panel' ? '<button data-t="supports">Side walls</button>' : ''}</div>
    </div>
    <div class="sfoot"><button class="reset">Back to original</button>${onAccept ? '<button class="ok">Looks fine</button>' : ''}<button class="save primary">Save shape</button></div>
  </div>`;
  document.body.appendChild(sheet);
  const $ = s => sheet.querySelector(s);
  const close = () => { sheet.remove(); onClose?.(); };
  $('.x').onclick = close;
  sheet.addEventListener('click', e => { if (e.target === sheet) close(); });
  $('.reset').disabled = !shapeFix(id);

  async function draw() {
    const my = ++seq;
    sheet.querySelectorAll('[data-f=kind] button').forEach(b => b.classList.toggle('on', b.dataset.v === kindOf(def)));
    sheet.querySelectorAll('[data-f=studs] button[data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === studsOf(def)));
    sheet.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', !!def[b.dataset.t]));
    $('[data-v=w]').textContent = def.w; $('[data-v=d]').textContent = def.d;
    $('[data-v=h]').textContent = def.h % 3 === 0 && def.h >= 3 ? `${def.h / 3} brick${def.h > 3 ? 's' : ''}` : `${def.h} plate${def.h > 1 ? 's' : ''}`;
    const fixed = Object.keys(diff(def, base)).length > 0;
    const geo = fixed || shapeFix(id) ? procedurals(def) : geometryFor(id);
    $('.gimg').src = renderShape({ geo, colorId, ...view(vi), size: 192 }).url;
    if (manualUrl) {
      const r = await compare(geo, manualUrl);
      if (my !== seq) return;
      if (!dirty) vi = r.view, $('.gimg').src = renderShape({ geo, colorId, ...view(vi), size: 192 }).url;   // first look: the matching side
      $('.sscore').innerHTML = verdict(r.score) + (r.mirrored > r.score + 0.08 ? ' <small>Its mirror image looks closer: try ⇋.</small>' : '');
    } else $('.sscore').innerHTML = '<small>Compare it with the manual by eye, then change it below.</small>';
    if (geo !== geometryFor(id)) geo.dispose?.();
  }
  function set(ch) { def = { ...def, ...ch }; dirty = true; draw(); }
  sheet.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const f = b.closest('[data-f]')?.dataset.f;
    if (f === 'kind' && b.dataset.v) {
      const v = b.dataset.v;
      if (v.startsWith('wedge')) set({ kind: def.kind === 'tile' ? 'tile' : 'plate', wedge: v.slice(6), h: 1 });
      else set({ kind: v, wedge: null, h: v === 'plate' || v === 'tile' ? 1 : v === 'panel' ? Math.max(def.h, 9) : v === 'brick' || v === 'slope' ? Math.max(def.h, 3) : def.h,
        d: v === 'round' || v === 'corner' ? def.w : def.d, base: v === 'round' || v === 'corner' ? (def.kind === 'tile' ? 'tile' : def.kind) : def.base });
    } else if (f === 'studs' && b.dataset.v) {
      const v = b.dataset.v;
      set(v === 'all' ? { noStuds: false, topStuds: null, centerStuds: null, kind: def.kind === 'tile' ? 'plate' : def.kind }
        : v === 'none' ? { noStuds: true, topStuds: null }
        : { noStuds: false, topStuds: +v[1], centerStuds: v[0] === 'c', kind: def.kind === 'tile' ? 'plate' : def.kind });
    } else if (b.dataset.t) set({ [b.dataset.t]: !def[b.dataset.t] });
    else if (b.dataset.s) {
      const k = b.dataset.s, step = k === 'h' && def.h >= 3 && !(def.h === 3 && +b.dataset.d < 0) ? 3 : 1;
      set({ [k]: clampN(def[k] + step * +b.dataset.d, 1, k === 'h' ? 18 : 16) });
    } else if (b.classList.contains('spin')) { vi = turnView(vi); dirty = true; draw(); }
    else if (b.classList.contains('sugg')) { def = { ...sugs[+b.dataset.i].def }; vi = sugs[+b.dataset.i].view; dirty = true; draw(); }
    else if (b.classList.contains('ok')) { onAccept(id); close(); }
    else if (b.classList.contains('reset')) { setShapeFix(id, null); onSaved?.(id); close(); }
    else if (b.classList.contains('save')) {
      const fix = diff(def, base);
      setShapeFix(id, Object.keys(fix).length ? fix : null); onSaved?.(id); close();
    }
  });
  let sugs = [];
  draw();
  if (manualUrl) suggest(id, manualUrl, def).then(list => {
    sugs = list;
    const box = $('.ssug'); if (!box) return;
    if (!list.length) { box.innerHTML = '<div class="swait">None of the other shapes match the manual better.</div>'; return; }
    box.innerHTML = list.map((s, i) => {
      const geo = procedurals(s.def), url = renderShape({ geo, colorId, ...view(s.view), size: 96 }).url; geo.dispose();
      return `<button class="sugg" data-i="${i}"><img src="${url}" alt=""><span>${esc(s.label)}</span><em class="${s.score >= GOOD ? 'g' : s.score >= POOR ? 'o' : 'b'}">${pct(s.score)}</em></button>`;
    }).join('');
  }).catch(() => { const box = $('.ssug'); if (box) box.innerHTML = ''; });
  return close;
}
