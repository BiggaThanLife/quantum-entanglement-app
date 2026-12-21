// Brick catalogue, colours and geometry.
// Geometry comes from the Blender-made .glb files in assets/bricks when one exists
// for a part, and is generated here otherwise (imported sets can hold any part).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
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
  41: ['Trans-Light Blue', '#aee9ef'], 47: ['Trans-Clear', '#fcfcfc'],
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

// Work out a part's shape from its catalogue name ("Brick 1 x 2 x 2", "Plate 6 x 8",
// "Slope 45° 2 x 2", "Tile 1 x 2 with Groove"). Anything else becomes a "special"
// stand-in so a set still imports completely.
export function partFromName(id, name) {
  const n = name.replace(/°/g, ' ').replace(/\s+/g, ' ');
  let m = n.match(/^(Brick|Plate|Tile)(?: Round)? (\d+) x (\d+)(?: x (\d+))?/i);
  if (m) {
    const kind = m[1].toLowerCase(), w = +m[2], d = +m[3];
    let h = kind === 'brick' ? 3 : 1;
    if (kind === 'brick' && m[4]) h = 3 * +m[4];
    return { id, name, kind, w: Math.min(w, d), d: Math.max(w, d), h };
  }
  m = n.match(/^Slope(?: \d+)? (\d+) x (\d+)/i);
  if (m && !/inverted|curved/i.test(n)) return { id, name, kind: 'slope', w: +m[2], d: Math.max(2, +m[1]), h: 3 };
  m = n.match(/(\d+) x (\d+)/);
  const w = m ? Math.min(+m[1], 6) : 1, d = m ? Math.min(+m[2], 8) : 1;
  return { id, name, kind: 'special', w: Math.min(w, d), d: Math.max(w, d), h: 3 };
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
function studGeo(x, y, z) {
  const g = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 20);
  g.translate(x, y + STUD_H / 2, z);
  return g;
}
function slopeGeo(w, h, d) {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(d, 0); s.lineTo(d, SLOPE_LIP); s.lineTo(1, h); s.lineTo(0, h); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w - GAP, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);           // shape x -> world z, extrude -> world -x
  g.translate(w - GAP / 2, 0, 0);
  return g.toNonIndexed();
}

function procedural(p) {
  const h = p.h * PLATE, parts = [];
  if (p.kind === 'slope') {
    parts.push(slopeGeo(p.w, h, p.d));
    for (let i = 0; i < p.w; i++) parts.push(studGeo(i + 0.5, h, 0.5).toNonIndexed());
    return mergeGeometries(parts.map(g => { g.deleteAttribute('uv'); return g; }));
  }
  parts.push(boxGeo(p.w, h, p.d));
  if (p.kind !== 'tile') {
    const rows = p.kind === 'special' ? Math.min(p.d, 1) : p.d;
    for (let i = 0; i < p.w; i++) for (let j = 0; j < rows; j++) parts.push(studGeo(i + 0.5, h, j + 0.5));
  }
  return mergeGeometries(parts);
}

export function geometryFor(partId) {
  const id = String(partId);
  if (glbGeo.has(id)) return glbGeo.get(id);
  if (!geoCache.has(id)) geoCache.set(id, procedural(getPart(id) || partFromName(id, id)));
  return geoCache.get(id);
}

const matCache = new Map();
export function materialFor(colorId, opts = {}) {
  const key = colorId + (opts.ghost ? 'g' : '');
  if (!matCache.has(key)) {
    const c = colorInfo(colorId), trans = isTrans(colorId);
    matCache.set(key, new THREE.MeshStandardMaterial({
      color: c.hex, roughness: 0.32, metalness: 0,
      transparent: opts.ghost || trans, opacity: opts.ghost ? 0.38 : trans ? 0.6 : 1,
      depthWrite: !opts.ghost,
    }));
  }
  return matCache.get(key);
}

// Footprint of a part on the stud grid for rotation r (0..3, quarter turns).
export function footprint(p, r = 0) { return r % 2 ? { fw: p.d, fd: p.w } : { fw: p.w, fd: p.d }; }

// A placed piece: group whose position is the min corner of its footprint.
export function makePiece(partId, colorId, opts = {}) {
  const p = getPart(partId) || partFromName(partId, partId);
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
