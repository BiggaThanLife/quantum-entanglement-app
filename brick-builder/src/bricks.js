// Brick catalogue, colours and geometry.
// Geometry comes from the Blender-made .glb files in assets/bricks when one exists
// for a part, and is generated here otherwise (imported sets can hold any part).
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const PLATE = 0.4;          // one plate, in studs
const GAP = 0.02, STUD_R = 0.3, STUD_H = 0.2, SLOPE_LIP = 0.3;

// Rebrickable colour ids, so imported inventories line up.
const COLORS = new Map(Object.entries({
  0: ['Black', '#1b2a34'], 1: ['Blue', '#0055bf'], 2: ['Green', '#237841'],
  4: ['Red', '#c91a09'], 14: ['Yellow', '#f2cd37'], 15: ['White', '#f4f4f4'],
  19: ['Tan', '#e4cd9e'], 25: ['Orange', '#fe8a18'], 27: ['Lime', '#bbe90b'],
  28: ['Dark Tan', '#958a73'], 29: ['Bright Pink', '#e4adc8'], 70: ['Reddish Brown', '#582a12'],
  71: ['Light Bluish Gray', '#a0a5a9'], 72: ['Dark Bluish Gray', '#6c6e68'],
  85: ['Dark Purple', '#3f3691'], 191: ['Bright Light Orange', '#f8bb3d'],
  226: ['Bright Light Yellow', '#fff03a'], 288: ['Dark Green', '#184632'],
  308: ['Dark Brown', '#352100'], 320: ['Dark Red', '#720e0f'], 321: ['Dark Azure', '#078bc9'],
  322: ['Medium Azure', '#36aebf'], 326: ['Yellowish Green', '#dfeea5'],
  378: ['Sand Green', '#a0bcac'], 379: ['Sand Blue', '#6074a1'],
  41: ['Trans-Light Blue', '#aee9ef'], 47: ['Trans-Clear', '#dcebf2'],
}).map(([id, [name, hex]]) => [Number(id), { id: Number(id), name, hex }]));

export function colorInfo(id) {
  return COLORS.get(Number(id)) || { id: Number(id), name: `Colour ${id}`, hex: '#9ba3a8' };
}
export function registerColor(id, name, hex) {
  if (hex && !hex.startsWith('#')) hex = '#' + hex;
  COLORS.set(Number(id), { id: Number(id), name, hex: hex || '#9ba3a8' });
}
export const isTrans = (id) => /^Trans/.test(colorInfo(id).name);

const PARTS = new Map();
export const getPart = (id) => PARTS.get(String(id));
export function registerPart(def) { PARTS.set(String(def.id), def); return def; }

// Shape fixes the player saved in the shape fixer ({ partId: changes }), kept on this
// device. They win over the shape read from the part's name and over Blender models.
const SHAPES_KEY = 'bb.shapes.v1';
let SHAPES = {};
try { SHAPES = JSON.parse(localStorage.getItem(SHAPES_KEY)) || {}; } catch { SHAPES = {}; }
export const shapeFix = id => SHAPES[String(id)] || null;
// the part as the game first worked it out, before any fix
export const baseDef = id => getPart(id) || partFromName(id, id);
// the part as the game draws it
export function partDef(id) { const d = baseDef(id), f = SHAPES[String(id)]; return f ? { ...d, ...f } : d; }
export function setShapeFix(id, fix) {
  id = String(id);
  if (fix && Object.keys(fix).length) SHAPES[id] = fix; else delete SHAPES[id];
  try { localStorage.setItem(SHAPES_KEY, JSON.stringify(SHAPES)); } catch {}
  geoCache.delete(id);
  for (const k of [...thumbCache.keys()]) if (k.startsWith(id + '/') || k.startsWith('model:')) thumbCache.delete(k);
}

// Work out a part's shape from its catalogue name ("Brick 1 x 2 x 2", "Plate Round 1 x 1",
// "Tile Round 1 x 1 with Bee Print", "Plant, Fern", "Bar 4L"...). Families that share a
// shape get a matching generated model; anything unrecognised becomes a plain stand-in.
export function partFromName(id, name) {
  const n = name.replace(/°/g, ' ').replace(/\s+/g, ' ').trim();
  const dm = n.match(/(\d+) x (\d+)(?: x ((?:\d+ )?\d+\/\d+|\d+))?/);
  const a = dm ? +dm[1] : 1, b = dm ? +dm[2] : 1;
  const bricksH = dm?.[3] ? dm[3].split(' ').reduce((sum, t) => sum + (t.includes('/') ? t.split('/')[0] / t.split('/')[1] : +t), 0) : null;
  const clamp = x => Math.max(1, Math.min(x, 16));
  const W = clamp(Math.min(a, b)), D = clamp(Math.max(a, b));
  const base = /^(Tile|Wedge Tile)\b/i.test(n) ? 'tile' : /^(Plate|Wedge Plate|Hinge Plate|Bracket)\b/i.test(n) ? 'plate' : 'brick';
  const H = base === 'brick' ? Math.max(1, Math.round(3 * (bricksH ?? 1))) : 1;
  const P = (kind, extra) => ({ id, name, kind, w: W, d: D, h: H, ...features(n), ...extra });

  if (/^(Plant|Flower)\b|^Plant,/i.test(n) && !/Pot\b/i.test(n)) {
    if (/Fern|Bush|Leaves \d+ x \d+/i.test(n) && dm) return { id, name, kind: 'plant', fern: true, w: W, d: D, h: 3 * (bricksH || 1) };
    return { id, name, kind: 'plant', w: 1, d: 1, h: 3 };
  }
  const wedge = n.match(/^Wedge (Plate|Tile) (\d+) x (\d+)\b.*?\b(Left|Right|Cut Corner)/i);
  if (wedge) return P(base === 'tile' ? 'tile' : 'plate', { wedge: wedge[4].toLowerCase(), notch: /\bNotch (Left|Right)\b/i.test(n) });
  if (/^Dish\b/i.test(n)) return P('dish', { h: 2 });
  if (/^Cone\b/i.test(n)) return P('cone', { h: Math.max(3, H) });
  if (/^(Bar\b|Technic Axle|Technic Pin)|Hilt|Lightsaber/i.test(n)) {
    const L = +(n.match(/(\d+)L\b/)?.[1] || n.match(/Axle (\d+)/)?.[1] || 2);
    return { id, name, kind: 'rod', w: 1, d: clamp(Math.min(L, 12)), h: 1 };
  }
  if (/^(Panel|Window|Glass for|Door|Fence)\b/i.test(n)) return P('panel');
  if (/^Slope(?: \d+)? (\d+) x (\d+)/i.test(n) && !/inverted|curved/i.test(n)) {
    const m = n.match(/^Slope(?: \d+)? (\d+) x (\d+)/i);
    return { id, name, kind: 'slope', w: +m[2], d: Math.max(2, +m[1]), h: 3 };
  }
  if (/^(Plate|Tile|Brick)\b/i.test(n) && /\bRound\b/i.test(n) && /Corner|Quarter/i.test(n)) return P('quarter', { base });
  if (/^(Plate|Tile|Brick)\b/i.test(n) && /\bRound\b/i.test(n) && W === D) return P('round', { base });
  if (/^(Plate|Tile|Brick)\b/i.test(n) && /\bCorner\b/i.test(n) && dm && W === D && W >= 2) return P('corner', { base });
  if (/^(Brick (Sloped|Curved|Wedged)|Slope Curved)/i.test(n) && D >= 2) return P('slope', { h: Math.max(H, 2) });
  if (dm && /^(Brick|Plate|Tile|Wedge Plate|Wedge Tile|Hinge Plate|Hinge Brick|Technic Brick|Bracket)\b/i.test(n)) return P(base);
  return { id, name, kind: 'special', w: Math.min(W, 6), d: Math.min(D, 8), h: 3 };
}

// Details read from a part's name, drawn on top of its basic shape.
const NUM = { one: 1, two: 2, three: 3, four: 4 };
const num = t => NUM[String(t).toLowerCase()] ?? +t;
function features(n) {
  const f = {};
  if (/^Brick\b.*\bwith Groove\b/i.test(n)) f.groove = true;                  // slot along a long side
  const side = n.match(/(\d+|One|Two|Four) (?:Center )?Studs? on (?:1 |One )?Sides?\b/i);
  if (side) f.sideStuds = num(side[1]);
  else if (/Studs? on (?:1 |One )?Side\b|\bSide Stud\b|Headlight/i.test(n)) f.sideStuds = /Studs on/i.test(n) ? -1 : 1;  // -1: fill the face
  const top = n.match(/(?:(?:with|and) (?:Only )?|Only )(\d+|One|Two|Three|Four) (?:Center )?(?:Open )?Studs?\b(?! on)/i);
  if (top && !side) { f.topStuds = num(top[1]); f.centerStuds = /Center|Jumper/i.test(n); }
  else if (/Jumper|Center Stud\b/i.test(n) && !/Studs/i.test(n)) { f.topStuds = 1; f.centerStuds = true; }
  const br = n.match(/^Bracket (\d+) x (\d+) - (\d+) x (\d+)/i);
  if (br) { f.bracket = Math.max(+br[3], +br[4]); f.inverted = /Inverted/i.test(n); }   // height of the upright, in studs
  else if (/^Bracket\b/i.test(n)) f.bracket = 2;
  if (/Door Rail/i.test(n)) f.rail = true;
  if (/\bRounded\b/i.test(n) && !/Rounded (Corners|Bottom|Sides|Edge)/i.test(n)) f.rounded = true;
  if (/Open Studs?\b|Hollow Stud/i.test(n)) f.openStuds = true;
  if (/Vertical Bar\b/i.test(n)) f.vbar = true;
  if (/Ingot|Gold Bar|Sloped Walls/i.test(n)) f.ingot = true;
  if (/Handle/i.test(n)) f.handle = true;
  if (/Side Supports?/i.test(n)) f.supports = true;
  const hole = n.match(/with (\d+) x (\d+) Opening/i);
  if (hole) f.opening = +hole[1];
  return f;
}

export async function loadCatalog() {
  const res = await fetch('assets/parts.json');
  for (const p of (await res.json()).parts) registerPart({ ...p });
}

// ---------- geometry ----------
const geoCache = new Map();
const glbGeo = new Map();

export async function loadBlenderModels() {
  // models.json: { partId: glTF JSON } made by blender/generate_bricks.py
  let models;
  try { models = await (await fetch('assets/bricks/models.json')).json(); } catch { return 0; }
  const loader = new GLTFLoader();
  await Promise.all(Object.entries(models).map(([id, gltf]) =>
    loader.parseAsync(toGLB(gltf), '').then(res => {
      let geo = null;
      res.scene.traverse(o => { if (o.isMesh && !geo) geo = o.geometry; });
      if (geo) glbGeo.set(String(id), geo);
    }).catch(() => {})));
  return glbGeo.size;
}

// Rebuild a binary .glb in memory from glTF JSON with a base64 buffer. The loader would
// otherwise fetch() the data: URI, which strict page hosts (such as claude.ai) block.
function toGLB(gltf) {
  const doc = structuredClone(gltf), buf = doc.buffers[0];
  const bin = Uint8Array.from(atob(buf.uri.split(',')[1]), c => c.charCodeAt(0));
  delete buf.uri;
  const pad4 = n => (n + 3) & ~3;
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const jLen = pad4(json.length), bLen = pad4(bin.length);
  const out = new ArrayBuffer(12 + 8 + jLen + 8 + bLen), v = new DataView(out), u = new Uint8Array(out);
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.byteLength, true);
  v.setUint32(12, jLen, true); v.setUint32(16, 0x4e4f534a, true);
  u.fill(0x20, 20, 20 + jLen); u.set(json, 20);
  v.setUint32(20 + jLen, bLen, true); v.setUint32(24 + jLen, 0x004e4942, true);
  u.set(bin, 28 + jLen);
  return out;
}

function boxGeo(w, h, d) {
  const g = new THREE.BoxGeometry(w - GAP, h - 0.005, d - GAP);
  g.translate(w / 2, h / 2, d / 2);
  return g;
}
let OPEN = false;   // draw hollow ("open") studs while building one part
let NOSTUDS = false;   // a fixed shape that has no studs at all
function studGeo(x, y, z) {
  if (NOSTUDS) return null;
  if (OPEN) {        // a tube: open-ended wall and a ring on top
    const wall = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 20, 1, true); wall.translate(x, y + STUD_H / 2, z);
    const ring = new THREE.RingGeometry(STUD_R * 0.55, STUD_R, 20); ring.rotateX(-Math.PI / 2); ring.translate(x, y + STUD_H, z);
    return fuse([wall, ring]);
  }
  const g = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 20);
  g.translate(x, y + STUD_H / 2, z);
  return g;
}
// An upright prism from an outline in the x,z plane (studs: x right, z back).
function prismXZ(pts, h) {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: h - 0.005, bevelEnabled: false, curveSegments: 16 });
  g.rotateX(-Math.PI / 2);
  return g;
}
const inPoly = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
function outline(p) {   // the part's outline when it isn't a plain rectangle
  const { w, d } = p, g = GAP / 2;
  if (w === 1 && (p.wedge === 'left' || p.wedge === 'right')) {   // 1-wide: a 45° cut across the far end
    const e = Math.min(1, d - 1);
    // +x is on your left as you look along +z toward the cut end; "Left" cuts that side
    return p.wedge === 'left' ? [[g, g], [1 - g, g], [1 - g, d - e + g], [g, d - g]] : [[g, g], [1 - g, g], [1 - g, d - g], [g, d - e + g]];
  }
  if (p.wedge === 'right') return [[g, g], [w - g, g], [1 - g, d - g], [g, d - g]];
  if (p.wedge === 'left') return [[g, g], [w - g, g], [w - g, d - g], [w - 1 + g, d - g]];
  if (p.wedge === 'cut corner') { const c = Math.ceil(w / 2); return [[g, g], [w - g, g], [w - g, d - c], [w - c, d - g], [g, d - g]]; }
  if (p.rounded) {        // straight sides, half-round ends
    const r = w / 2 - g, pts = [];
    for (let i = 0; i <= 10; i++) { const a = Math.PI + Math.PI * i / 10; pts.push([w / 2 + r * Math.cos(a), w / 2 + r * Math.sin(a)]); }
    for (let i = 0; i <= 10; i++) { const a = Math.PI * i / 10; pts.push([w / 2 + r * Math.cos(a), d - w / 2 + r * Math.sin(a)]); }
    return pts.reverse();
  }
  return null;
}
function slopeGeo(w, h, d) {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(d, 0); s.lineTo(d, SLOPE_LIP); s.lineTo(1, h); s.lineTo(0, h); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w - GAP, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);           // shape x -> world z, extrude -> world -x
  g.translate(w - GAP / 2, 0, 0);
  return g.toNonIndexed();
}

// Merge pieces of geometry made by different three.js helpers into one.
const fuse = list => mergeGeometries(list.filter(Boolean).map(g => { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); return g; }));
function studsWithin(w, d, top, keep = () => true) {
  const out = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) if (keep(i + 0.5, j + 0.5)) out.push(studGeo(i + 0.5, top, j + 0.5));
  return out;
}

// One block of a piece built in the shape fixer. x, z, w, d are in studs; y and h in plates
// (y below 0 hangs under the level the piece sits at).
//   t: 'box' | 'frame' (a hole straight through) | 'round' | 'slope' | 'cut' (a corner cut off)
//   dir: 0..3, which way a slope falls or which corner is cut
//   studs: 'none' | 'top' | 'one' (one, centred);  side: null | '+x' | '-x' | '+z' | '-z';  hollow: open studs
export function blockGeo(b) {
  const X = b.x, Z = b.z, Y = b.y * PLATE, W = b.w, D = b.d, H = Math.max(0.05, b.h * PLATE), out = [];
  const box = (x, y, z, w, h, d) => { const g = new THREE.BoxGeometry(Math.max(0.03, w - GAP), Math.max(0.03, h - 0.005), Math.max(0.03, d - GAP)); g.translate(x + w / 2, y + h / 2, z + d / 2); return g; };
  const dir = ((b.dir || 0) % 4 + 4) % 4;
  switch (b.t) {
    case 'round': { const r = Math.min(W, D) / 2 - GAP / 2, g = new THREE.CylinderGeometry(r, r, H - 0.005, 24); g.scale(W / Math.min(W, D), 1, D / Math.min(W, D)); g.translate(X + W / 2, Y + H / 2, Z + D / 2); out.push(g); break; }
    case 'frame': {           // the hole runs through the block's thinner side
      const tb = Math.min(0.3, Math.max(W, D) / 4), th = Math.min(PLATE, H / 4);
      out.push(box(X, Y, Z, W, th, D), box(X, Y + H - th, Z, W, th, D));
      if (W <= D) out.push(box(X, Y + th, Z, W, H - 2 * th, tb), box(X, Y + th, Z + D - tb, W, H - 2 * th, tb));
      else out.push(box(X, Y + th, Z, tb, H - 2 * th, D), box(X + W - tb, Y + th, Z, tb, H - 2 * th, D));
      break;
    }
    case 'slope': {           // high on one side, falling to a low lip on the other
      const lip = Math.min(H, PLATE * 0.5), along = dir % 2 ? D : W, across = dir % 2 ? W : D;
      const sh = new THREE.Shape([[0, 0], [along, 0], [along, lip], [Math.min(along, 0.5), H], [0, H]].map(([a, c]) => new THREE.Vector2(a, c)));
      const g = new THREE.ExtrudeGeometry(sh, { depth: across, bevelEnabled: false });   // falls toward +a, runs along z
      g.translate(-along / 2, 0, -across / 2); g.rotateY(-dir * Math.PI / 2); g.translate(X + W / 2, Y, Z + D / 2);
      out.push(g); break;
    }
    case 'cut': {             // a corner cut off diagonally (top view)
      const c = Math.min(W, D), pts = [[[0, 0], [W, 0], [W, D - c], [W - c, D], [0, D]], [[0, 0], [W, 0], [W, D], [c, D], [0, D - c]],
        [[0, c], [c, 0], [W, 0], [W, D], [0, D]], [[0, 0], [W - c, 0], [W, c], [W, D], [0, D]]][dir];
      const g = prismXZ(pts.map(([a, e]) => [a, e]), H); g.translate(X, Y, Z); out.push(g); break;
    }
    default: out.push(box(X, Y, Z, W, H, D));
  }
  const was = OPEN; OPEN = OPEN || !!b.hollow;
  if (b.studs === 'one') out.push(studGeo(X + W / 2, Y + H, Z + D / 2));
  else if (b.studs === 'top') {
    const before = out.length;
    for (let i = Math.ceil(X - 1e-6); i + 1 <= X + W + 1e-6; i++) for (let j = Math.ceil(Z - 1e-6); j + 1 <= Z + D + 1e-6; j++) out.push(studGeo(i + 0.5, Y + H, j + 0.5));
    if (out.length === before && W >= 0.6 && D >= 0.6) out.push(studGeo(X + W / 2, Y + H, Z + D / 2));   // off the grid: one in the middle
  }
  if (b.side) {               // studs pointing out of one face
    const alongX = b.side.endsWith('z'), span = alongX ? W : D, lo = alongX ? X : Z;
    const rows = Math.max(1, Math.floor(H + 0.25)), cols = Math.max(1, Math.floor(span + 1e-6));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const g = OPEN ? studGeo(0, -STUD_H / 2, 0) : new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 20);
      if (!g) continue;
      const u = lo + span / 2 + (c - (cols - 1) / 2), v = Y + H * (r + 0.5) / rows, o = STUD_H / 2 - 0.01;
      if (b.side === '+x') { g.rotateZ(-Math.PI / 2); g.translate(X + W + o, v, u); }
      else if (b.side === '-x') { g.rotateZ(Math.PI / 2); g.translate(X - o, v, u); }
      else if (b.side === '+z') { g.rotateX(Math.PI / 2); g.translate(u, v, Z + D + o); }
      else { g.rotateX(-Math.PI / 2); g.translate(u, v, Z - o); }
      out.push(g);
    }
  }
  OPEN = was;
  return out.filter(Boolean);
}

// where the c-th of n studs along a part's length goes
const studZ = (p, c, n) => p.centerStuds || n < 2 ? p.d / 2 + (c - (n - 1) / 2) : 0.5 + c * (p.d - 1) / (n - 1);

function procedural(p) {
  const h = p.h * PLATE, w = p.w, d = p.d, parts = [];
  OPEN = !!p.openStuds; NOSTUDS = !!p.noStuds;
  switch (p.kind) {
    case 'slope':
      parts.push(slopeGeo(w, h, d), ...studsWithin(w, 1, h));
      break;
    case 'round': { // a cylinder; studs inside its circle (tiles are smooth)
      const r = w / 2 - GAP / 2, g = new THREE.CylinderGeometry(r, r, h - 0.005, 28);
      g.translate(w / 2, h / 2, d / 2); parts.push(g);
      if (p.base !== 'tile') parts.push(...studsWithin(w, d, h, (x, z) => Math.hypot(x - w / 2, z - d / 2) <= r - 0.25 || w === 1));
      break;
    }
    case 'quarter': { // quarter circle, its corner at the origin
      const r = w - GAP, s = new THREE.Shape();
      s.moveTo(0, 0); s.lineTo(r, 0); s.absarc(0, 0, r, 0, Math.PI / 2, false); s.lineTo(0, 0);
      const g = new THREE.ExtrudeGeometry(s, { depth: h - 0.005, bevelEnabled: false, curveSegments: 16 });
      g.rotateX(Math.PI / 2); g.translate(GAP / 2, h, GAP / 2); parts.push(g);
      if (p.base !== 'tile') parts.push(...studsWithin(w, d, h, (x, z) => Math.hypot(x, z) <= r - 0.3));
      break;
    }
    case 'plant': { // stem on a round 1x1 plate, with a few leaves fanning out
      if (p.fern) {   // fronds spreading over its whole footprint
        const n = 9, L = Math.max(w, d) * 0.62;
        for (let i = 0; i < n; i++) {
          const leaf = new THREE.SphereGeometry(0.5, 10, 6);
          leaf.scale(0.32, 0.06, L); leaf.translate(0, 0, L * 0.45); leaf.rotateX(-0.35 - (i % 3) * 0.22); leaf.rotateY(i * 2 * Math.PI / n);
          leaf.scale(w / Math.max(w, d), 1, d / Math.max(w, d)); leaf.translate(w / 2, h * 0.35 + (i % 3) * 0.12, d / 2); parts.push(leaf);
        }
        const stem = new THREE.CylinderGeometry(0.4, 0.45, PLATE, 12); stem.translate(w / 2, PLATE / 2, d / 2); parts.push(stem);
        break;
      }
      const base = new THREE.CylinderGeometry(0.42, 0.42, PLATE, 16); base.translate(0.5, PLATE / 2, 0.5); parts.push(base);
      for (let i = 0; i < 5; i++) {
        const leaf = new THREE.SphereGeometry(0.5, 8, 6);
        leaf.scale(0.22, 0.75, 0.08); leaf.rotateZ(0.65); leaf.rotateY(i * 1.25);
        leaf.translate(0.5, PLATE + 0.55, 0.5); parts.push(leaf);
      }
      break;
    }
    case 'corner': { // L shape: a full row along one edge and a full column along the other
      const a = w >= 4 ? 2 : 1;
      parts.push(boxGeo(w, h, a));
      const arm = boxGeo(a, h, d - a); arm.translate(0, 0, a); parts.push(arm);
      if (p.base !== 'tile') parts.push(...studsWithin(w, d, h, (x, z) => x < a || z < a));
      break;
    }
    case 'cone': {
      const g = new THREE.CylinderGeometry(w * 0.22, w / 2 - GAP, h - 0.005, 24);
      g.translate(w / 2, h / 2, d / 2); parts.push(g, studGeo(w / 2, h, d / 2));
      break;
    }
    case 'rod': { // bar, axle or pin lying along its length
      const g = new THREE.CylinderGeometry(0.16, 0.16, d - 0.1, 12);
      g.rotateX(Math.PI / 2); g.translate(0.5, 0.2, d / 2); parts.push(g);
      break;
    }
    case 'panel': if (/^Window\b/i.test(p.name || '') && h >= PLATE * 3) {   // a window: sill, top and two posts round an opening
      parts.push(...blockGeo({ t: 'frame', x: 0, z: 0, y: 0, w, d, h: p.h, studs: 'top' }));
      break;
    } else { // a plate-thick base, a thin wall along the back, studs on top
      const t = 0.2, top = h - PLATE * 0.5;
      const base = boxGeo(w, PLATE, d);
      const wall = new THREE.BoxGeometry(t, h - 0.005, d - GAP); wall.translate(w - GAP / 2 - t / 2, h / 2, d / 2);
      parts.push(base, wall);
      if (p.supports) for (const z of [GAP / 2, d - GAP / 2 - t]) {   // side walls, wide at the bottom, narrow at the top
        const sh = new THREE.Shape([[0, PLATE], [w - GAP, PLATE], [w - GAP, top], [Math.max(0, w - GAP - 0.45), top]].map(([a, b]) => new THREE.Vector2(a, b)));
        const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false }); g.translate(GAP / 2, 0, z); parts.push(g);
      }
      if (h >= PLATE * 3 && !/Glass|Window/i.test(p.name || '')) {
        const cap = boxGeo(w, PLATE * 0.5, d); cap.translate(0, top, 0); parts.push(cap, ...studsWithin(w, d, h));
      }
      break;
    }
    case 'custom':              // built from blocks in the shape fixer
      for (const b of p.blocks || []) parts.push(...blockGeo(b));
      break;
    case 'dish': { // shallow dome with a stud on top
      const r = w / 2 - GAP, g = new THREE.SphereGeometry(r, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2);
      g.scale(1, h / r, 1); g.translate(w / 2, 0, d / 2); parts.push(g, studGeo(w / 2, h - 0.04, d / 2));
      break;
    }
    default: {
      const shape = outline(p);
      if (shape) {
        if (p.notch && w === 1) {   // a notch cut up into the bottom of the long side, near the angled end
          const g = GAP / 2, z1 = d - 0.85, z2 = d - 0.4, nh = h * 0.55, left = p.wedge === 'left';
          const bottom = left ? [[g, g], [1 - g, g], [1 - g, d - 1 + g], [g, d - g], [g, z2], [0.3, z2], [0.3, z1], [g, z1]]
                              : [[g, g], [1 - g, g], [1 - g, z1], [0.7, z1], [0.7, z2], [1 - g, z2], [1 - g, d - g], [g, d - 1 + g]];
          parts.push(prismXZ(bottom, nh));
          const top = prismXZ(shape, h - nh); top.translate(0, nh, 0); parts.push(top);
        } else parts.push(prismXZ(shape, h));
        if (p.kind !== 'tile' && !p.topStuds) parts.push(...studsWithin(w, d, h, (x, z) => inPoly(shape, x, z) && [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].every(([a, b]) => inPoly(shape, x + a, z + b))));
        else if (p.kind !== 'tile') { const n = Math.min(p.topStuds, d); for (let i = 0; i < n; i++) parts.push(studGeo(w / 2, h, studZ(p, i, n))); }
        if (p.handle) { const g = new THREE.CylinderGeometry(0.12, 0.12, 0.8, 10); g.rotateX(Math.PI / 2); g.translate(w / 2, h / 2, d + 0.3); parts.push(g); }
        break;
      }
      if (p.ingot) {               // a tile with sloped walls
        const g = new THREE.CylinderGeometry(Math.SQRT1_2 * 0.72, Math.SQRT1_2, h - 0.005, 4, 1); g.rotateY(Math.PI / 4);
        g.scale(w - GAP, 1, d - GAP); g.translate(w / 2, h / 2, d / 2); parts.push(g);
        break;
      }
      if (p.groove) {               // slot along the +x face, between a bottom lip and the top
        const g0 = h * 0.3, g1 = h * 0.62, inset = Math.min(0.25, w * 0.3);
        parts.push(boxGeo(w, g0, d));
        const top = boxGeo(w, h - g1, d); top.translate(0, g1, 0); parts.push(top);
        const mid = boxGeo(w - inset, g1 - g0 + 0.01, d); mid.translate(0, g0 - 0.005, 0); parts.push(mid);
      } else if (p.opening) {       // a frame around a square hole
        const o = p.opening, m = (w - o) / 2;
        parts.push(boxGeo(w, h, m));
        const b = boxGeo(w, h, m); b.translate(0, 0, m + o); parts.push(b);
        const l = boxGeo(m, h, o); l.translate(0, 0, m); parts.push(l);
        const r = boxGeo(m, h, o); r.translate(m + o, 0, m); parts.push(r);
      } else parts.push(boxGeo(w, h, d));
      if (p.kind !== 'tile') {
        if (p.topStuds) {           // only some studs: centred ("Center Stud"), else spread to the ends
          const n = Math.min(p.topStuds, w * d), cols = Math.min(n, d), rows = Math.ceil(n / cols);
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols && r * cols + c < n; c++)
            parts.push(studGeo(p.centerStuds || w < 2 ? w / 2 + (r - (rows - 1) / 2) : 0.5 + r, h, studZ(p, c, cols)));   // spread ones run along one edge
        } else if (p.opening) parts.push(...studsWithin(w, d, h, (x, z) => { const m = (w - p.opening) / 2; return x < m || x > w - m || z < m || z > d - m; }));
        else parts.push(...studsWithin(w, p.kind === 'special' ? Math.min(d, 1) : d, h));
      }
      if (p.sideStuds) {            // studs sticking out of the +x face
        const rows = p.sideStuds > 0 && p.sideStuds <= d ? 1 : Math.max(1, Math.floor(p.h / 2.5));
        const n = p.sideStuds > 0 ? p.sideStuds : d * rows, cols = Math.min(Math.ceil(n / rows), d);
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols && r * cols + c < n; c++) {
          const g = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 20);
          g.rotateZ(-Math.PI / 2); g.translate(w + STUD_H / 2 - 0.01, h * (r + 0.5) / rows, d / 2 + (c - (cols - 1) / 2));
          parts.push(g);
        }
      }
      if (p.bracket) {              // an upright plate on the +x edge, studs facing out (hanging down when inverted)
        const up = p.bracket, y0 = p.inverted ? -up : h, wall = boxGeo(PLATE, up, d); wall.translate(w - PLATE, y0, 0); parts.push(wall);
        for (let r = 0; r < up; r++) for (let c = 0; c < d; c++) {
          const g = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 20);
          g.rotateZ(-Math.PI / 2); g.translate(w + STUD_H / 2 - 0.01, y0 + r + 0.5, c + 0.5); parts.push(g);
        }
      }
      if (p.rail) { const r = boxGeo(0.3, PLATE * 0.6, d); r.translate(w - 0.3, h, 0); parts.push(r); }
      if (p.handle) {
        const g = new THREE.CylinderGeometry(0.12, 0.12, d * 0.8, 10);
        g.rotateX(Math.PI / 2); g.translate(w + 0.25, h / 2, d / 2); parts.push(g);
      }
    }
  }
  if (p.vbar) { const g = new THREE.CylinderGeometry(0.16, 0.16, 1.2, 12); g.translate(w / 2, h + 0.6, d / 2); parts.push(g); }
  OPEN = false; NOSTUDS = false;
  const g = fuse(parts);
  if (p.mirror) {               // its mirror image: flip across the width and turn the triangles back outward
    g.scale(-1, 1, 1); g.translate(w, 0, 0);
    const pos = g.attributes.position, nor = g.attributes.normal;
    for (let i = 0; i < pos.count; i += 3) for (const a of [pos, nor]) {
      const x = a.getX(i + 1), y = a.getY(i + 1), z = a.getZ(i + 1);
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2)); a.setXYZ(i + 2, x, y, z);
    }
  }
  return g;
}

// ---------- LDraw models ----------
// Exact part shapes from the LDraw library, converted by tools/build_ldraw.mjs into
// assets/ldraw/<name>.bin. Only the parts of the set being played are fetched.
// All meshes sit back to back in one file, models.bin; index.json says where each starts.
// A piece's bytes are fetched with a range request. If the server sends the whole file
// instead, it is kept and sliced.
let ldIndex = null, ldAt = {}, ldWhole = null;
const LD_PACK = 'assets/ldraw/models.bin';
const ldGeo = new Map(), ldRaw = new Map(), ldCells = new Map();   // ldCells: part -> Set of 'i,j' it covers
export async function loadLdrawIndex() {
  try { const j = await (await fetch('assets/ldraw/index.json')).json(); ldIndex = j.parts || {}; ldAt = j.at || {}; } catch { ldIndex = {}; }
  return Object.keys(ldIndex).length;
}
const ldName = id => ldIndex && (ldIndex[id] || ldIndex[id.replace(/(pr|pat)\d+.*$/, '')]) || null;
async function ldBytes(name) {
  const a = ldAt[name]; if (!a) return null;
  const [o, n] = a;
  if (!ldWhole) {
    const r = await fetch(LD_PACK, { headers: { Range: `bytes=${o}-${o + n - 1}` } });
    if (r.status === 206) return r.arrayBuffer();
    if (!r.ok) return null;
    ldWhole = r.arrayBuffer();                      // no range support: keep the whole file
  }
  return (await ldWhole).slice(o, o + n);
}
export const hasLdraw = id => ldGeo.has(String(id));
// Fetch and build the LDraw models for these part numbers (8 at a time).
export async function prepareParts(ids, onProgress) {
  const need = [...new Set(ids.map(String))].filter(id => !ldGeo.has(id) && ldName(id));
  let done = 0;
  const one = async id => {
    const name = ldName(id);
    if (!ldRaw.has(name)) ldRaw.set(name, ldBytes(name).catch(() => null));
    const buf = await ldRaw.get(name);
    const geo = buf && ldrawGeometry(buf, partDef(id));
    if (geo) {
      ldGeo.set(id, geo); if (geo.userData.cells) ldCells.set(id, geo.userData.cells);
      for (const k of [...thumbCache.keys()]) if (k.startsWith(id + '/') || k.startsWith('model:')) thumbCache.delete(k);
    }
    onProgress?.(++done, need.length);
  };
  const queue = [...need];
  if (queue.length) await one(queue.shift());       // the first one finds out whether ranges work
  await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await one(queue.shift()); }));
  return need.length;
}
// LDraw models have their length along x and usually their origin in the middle of the top
// face. The game wants each standing on y = 0 with its footprint from (0, 0) to (w, d), w along x.
export const __ldBuild = (buf, def) => ldrawGeometry(buf, def);   // test hook
function ldrawGeometry(buf, def) {
  const dv = new DataView(buf);
  if (buf.byteLength < 16 || dv.getUint32(0, true) !== 0x314c4242) return null;
  const nv = dv.getUint32(4, true), ni = dv.getUint32(8, true), big = dv.getUint32(12, true) & 1;
  const q = new Int16Array(buf, 16, nv * 3), off = 16 + ((nv * 6 + 3) & ~3);
  const index = big ? new Uint32Array(buf, off, ni) : new Uint16Array(buf, off, ni);
  const pos = new Float32Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) pos[i] = q[i] / 80;                // quarter LDraw units -> studs
  // LDraw stands bars and poles upright; the game lays them along their length
  const len = Math.max(def?.w || 1, def?.d || 1), ext = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9];
  for (let i = 0; i < nv * 3; i++) { const k = (i % 3) * 2; ext[k] = Math.min(ext[k], pos[i]); ext[k + 1] = Math.max(ext[k + 1], pos[i]); }
  const tall = ext[3] - ext[2];
  if (len >= 2 && (def?.h || 3) <= 3 && tall > len - 0.6 && tall > 2 * Math.max(ext[1] - ext[0], ext[5] - ext[4]))
    for (let i = 0; i < nv; i++) { const y = pos[i * 3 + 1]; pos[i * 3 + 1] = pos[i * 3 + 2]; pos[i * 3 + 2] = -y; }
  // stand it on its lowest point (not every part has its origin on its top face)
  let minY = 1e9; for (let i = 1; i < nv * 3; i += 3) minY = Math.min(minY, pos[i]);
  const bodyTop = minY + (def?.h || 3) * PLATE + 0.01;
  // which way round: compare the body (below the top face, so not the studs) with the part's width and length
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < nv; i++) if (pos[i * 3 + 1] <= bodyTop) { x0 = Math.min(x0, pos[i * 3]); x1 = Math.max(x1, pos[i * 3]); z0 = Math.min(z0, pos[i * 3 + 2]); z1 = Math.max(z1, pos[i * 3 + 2]); }
  const ex = x1 - x0, ez = z1 - z0, w = def?.w || Math.max(1, Math.round(ez)), d = def?.d || Math.max(1, Math.round(ex));
  const turn = w !== d && Math.abs(ex - d) + Math.abs(ez - w) < Math.abs(ex - w) + Math.abs(ez - d);
  const sx = (w - GAP) / w, sz = (d - GAP) / d;
  // most parts have their origin in the middle of their footprint, some on a stud: centre the
  // body, to the nearest half stud (so a side stud's few tenths don't pull it off centre)
  const cx = Math.round((x0 + x1)) / 2, cz = Math.round((z0 + z1)) / 2;
  for (let i = 0; i < nv; i++) {
    let x = pos[i * 3] - cx, z = pos[i * 3 + 2] - cz;
    if (turn) [x, z] = [z, -x];                                        // a quarter turn about the up axis
    pos[i * 3] = x * sx + w / 2; pos[i * 3 + 1] -= minY; pos[i * 3 + 2] = z * sz + d / 2;   // small gap so neighbours show a seam
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const out = toCreasedNormals(g, Math.PI / 5);                         // smooth round parts, keep edges sharp
  g.dispose(); out.computeBoundingBox();
  const cells = coveredCells(pos, index, w, d);
  out.userData.cells = cells.size ? cells : null;      // thin parts (bars, axles, glass) keep the plain footprint
  return out;
}

// Which footprint cells a model really covers, seen from above: a cell counts when most of
// five points in it lie under some part of the model (the middle counting double) (a corner tile's notch has nothing over it).
function coveredCells(pos, index, w, d) {
  const tris = [];
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k] * 3, b = index[k + 1] * 3, c = index[k + 2] * 3;
    const t = [pos[a], pos[a + 2], pos[b], pos[b + 2], pos[c], pos[c + 2]];
    if (Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) > 1e-4) tris.push(t);
  }
  const under = (x, z) => tris.some(t => {
    const s = (ax, az, bx, bz) => (x - bx) * (az - bz) - (ax - bx) * (z - bz);
    const d1 = s(t[0], t[1], t[2], t[3]), d2 = s(t[2], t[3], t[4], t[5]), d3 = s(t[4], t[5], t[0], t[1]);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  });
  const cells = new Set();
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++)
    // the middle counts double, so a cell cut on the diagonal (a wedge's point) still counts
    if ((under(i + .5, j + .5) ? 2 : 0) + [[.2, .2], [.8, .2], [.2, .8], [.8, .8]].filter(([u, v]) => under(i + u, j + v)).length >= 3) cells.add(i + ',' + j);
  return cells;
}

export function geometryFor(partId) {
  const id = String(partId);
  if (SHAPES[id]) {
    if (!geoCache.has(id)) geoCache.set(id, procedural(partDef(id)));
    return geoCache.get(id);
  }
  if (ldGeo.has(id)) return ldGeo.get(id);
  if (glbGeo.has(id)) return glbGeo.get(id);
  // printed variants ("98138pr0428") and old letter suffixes share the plain part's Blender model
  const plain = id.replace(/pr\d+.*$/, '');
  for (const alt of [plain, plain.replace(/[a-z]$/, ''), plain + 'a', plain + 'b']) if (alt !== id && glbGeo.has(alt)) return glbGeo.get(alt);
  if (!geoCache.has(id)) geoCache.set(id, procedural(partDef(id)));
  return geoCache.get(id);
}

const matCache = new Map();
export function materialFor(colorId, opts = {}) {
  const key = colorId + (opts.ghost ? 'g' : '');
  if (!matCache.has(key)) {
    const c = colorInfo(colorId), trans = isTrans(colorId);
    matCache.set(key, new THREE.MeshStandardMaterial({
      color: c.hex, roughness: 0.32, metalness: 0,
      transparent: opts.ghost || trans, opacity: opts.ghost ? 0.38 : trans ? 0.55 : 1,
      depthWrite: !opts.ghost,
    }));
  }
  return matCache.get(key);
}

// Footprint of a part on the stud grid for rotation r (0..3, quarter turns).
// The stud cells a part really covers, as world offsets from its min corner after
// rotation r (an L-shaped corner leaves its notch free; wedges skip cells they barely touch).
export function cellsCovered(p, r = 0) {
  const shape = p.kind === 'corner' || p.kind === 'custom' ? null : outline(p), a = p.kind === 'corner' ? (p.w >= 4 ? 2 : 1) : 0, out = [];
  const ov = (a0, a1, c) => Math.min(c + 1, a1) - Math.max(c, a0);
  const real = !SHAPES[p.id] && ldCells.get(String(p.id));   // the LDraw model's own footprint
  for (let i = 0; i < p.w; i++) for (let j = 0; j < p.d; j++) {
    if (real) { if (!real.has(i + ',' + j)) continue; }
    else {
      if (p.kind === 'custom' && !(p.blocks || []).some(b => b.y + b.h > 0 && ov(b.x, b.x + b.w, i) > 0.3 && ov(b.z, b.z + b.d, j) > 0.3)) continue;
      if (p.kind === 'corner' && !(i < a || j < a)) continue;
      if (shape && p.w > 1 && !inPoly(shape, i + 0.5, j + 0.5)) continue;
    }
    const m = p.mirror ? p.w - 1 - i : i;
    const [x, z] = [[m, j], [p.d - 1 - j, m], [p.w - 1 - m, p.d - 1 - j], [j, p.w - 1 - m]][((r % 4) + 4) % 4];
    out.push([x, z]);
  }
  return out;
}
export function footprint(p, r = 0) { return r % 2 ? { fw: p.d, fd: p.w } : { fw: p.w, fd: p.d }; }

// A placed piece: group whose position is the min corner of its footprint.
export function makePiece(partId, colorId, opts = {}) {
  const p = partDef(partId);
  const mesh = new THREE.Mesh(geometryFor(partId), materialFor(colorId, opts));
  mesh.castShadow = !opts.ghost; mesh.receiveShadow = true;
  const g = new THREE.Group();
  g.add(mesh);
  g.userData = { partId: String(partId), colorId, part: p, rot: 0 };
  setRotation(g, opts.rot || 0);
  return g;
}
export function setRotation(group, r) {
  const { part } = group.userData, mesh = group.children[0];
  r = ((r % 4) + 4) % 4;
  group.userData.rot = r;
  mesh.rotation.y = -r * Math.PI / 2;
  const off = [[0, 0], [part.d, 0], [part.w, part.d], [0, part.w]][r];
  mesh.position.set(off[0], 0, off[1]);
}
export function placeAt(group, x, y, z) { group.position.set(x, y * PLATE, z); }

// ---------- thumbnails ----------
let thumbR, thumbScene, thumbCam;
const thumbCache = new Map();
export function thumbnail(partId, colorId) {
  return snapshot(partId + '/' + colorId, () => makePiece(partId, colorId));
}
// Picture of a finished model from its placements ({ p, c, x, y, z, r }).
export function modelThumbnail(key, placements) {
  return snapshot('model:' + key, () => {
    const g = new THREE.Group();
    for (const b of placements) { const m = makePiece(b.p, b.c, { rot: b.r }); placeAt(m, b.x, b.y, b.z); g.add(m); }
    return g;
  });
}
function snapshot(key, build) {
  if (thumbCache.has(key)) return thumbCache.get(key);
  if (!thumbR) {
    thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbR.setSize(128, 128);
    thumbScene = new THREE.Scene();
    thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 2.2));
    const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(3, 6, 4); thumbScene.add(d);
    thumbCam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  }
  const piece = build();
  const box = new THREE.Box3().setFromObject(piece);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
  thumbScene.add(piece);
  thumbCam.position.copy(c).add(new THREE.Vector3(1, 0.95, 1.25).normalize().multiplyScalar(size * 1.75));
  thumbCam.lookAt(c);
  thumbR.render(thumbScene, thumbCam);
  thumbScene.remove(piece);
  const url = thumbR.domElement.toDataURL();
  thumbCache.set(key, url);
  return url;
}

// ---------- shape check renders ----------
// A part drawn the way manual parts lists show pieces (flat projection, seen from above at
// about 30 degrees), from one of four sides. Returns the picture and its coverage mask.
let shapeR, shapeScene, shapeCam;
export function procedurals(def) { return procedural(def); }
export function fuseGeo(list) { return list.length ? fuse(list) : null; }
const hiMat = new THREE.MeshBasicMaterial({ color: 0xffd23c, transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide });
export function renderShape({ geo, colorId = 71, az = Math.PI / 4, el = Math.PI / 6, size = 128, picture = true, highlight = null }) {
  if (!shapeR) {
    shapeR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    shapeScene = new THREE.Scene();
    shapeScene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 2.2));
    const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(3, 6, 4); shapeScene.add(d);
    shapeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  }
  shapeR.setSize(size, size, false);
  const mesh = new THREE.Mesh(geo, materialFor(colorId));
  geo.computeBoundingBox();
  const c = geo.boundingBox.getCenter(new THREE.Vector3()), r = geo.boundingBox.getSize(new THREE.Vector3()).length() / 2 || 1;
  shapeCam.position.copy(c).add(new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(r * 4));
  shapeCam.lookAt(c);
  Object.assign(shapeCam, { left: -r * 1.05, right: r * 1.05, top: r * 1.05, bottom: -r * 1.05 });
  shapeCam.updateProjectionMatrix();
  shapeScene.add(mesh);
  const hi = highlight && new THREE.Mesh(highlight, hiMat); if (hi) { hi.renderOrder = 3; shapeScene.add(hi); }
  shapeR.render(shapeScene, shapeCam);
  shapeScene.remove(mesh); if (hi) shapeScene.remove(hi);
  const gl = shapeR.getContext(), px = new Uint8Array(size * size * 4);
  gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const mask = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) mask[(size - 1 - y) * size + x] = px[(y * size + x) * 4 + 3] > 100 ? 1 : 0;
  return { mask, size, url: picture ? shapeR.domElement.toDataURL() : null };
}
