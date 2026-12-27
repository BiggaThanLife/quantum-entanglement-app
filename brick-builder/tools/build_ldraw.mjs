// Converts LDraw parts (https://library.ldraw.org, CC BY 2.0) into small binary meshes the
// game loads on demand: assets/ldraw/models.bin (all meshes back to back) plus
// assets/ldraw/index.json ({parts: {rebrickable id: ldraw name}, at: {ldraw name: [offset, length]}}).
//
//   node tools/build_ldraw.mjs <ldraw dir> [--sets set.json ...] [--top N]
//
// <ldraw dir> is the unzipped library (with parts/ and p/ inside). The parts converted are:
// every part of the built-in sets, every part of the sets given with --sets (JSON exported
// from the game: [{ inventory: [{ p }] }]), and the N parts that come in the most colours
// (a good stand-in for "most common"), default 2500.
//
// Each file: 'BBL1', u32 vertex count, u32 index count, u32 flags (1 = 32-bit indices),
// Int16 x,y,z per vertex in quarter LDraw units (already turned so +y is up), then indices.
// Studs use LDraw's 8-sided round primitives to keep phones fast.
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const LD = args[0];
if (!LD || !fs.existsSync(path.join(LD, 'parts'))) { console.error('usage: node tools/build_ldraw.mjs <ldraw dir> [--sets file.json ...] [--top N]'); process.exit(1); }
const APP = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(APP, 'assets', 'ldraw');
const TOP = +(args[args.indexOf('--top') + 1] || 0) || (args.includes('--top') ? 0 : 2500);

// ---------- which parts ----------
const want = new Set();
for (const p of JSON.parse(fs.readFileSync(path.join(APP, 'assets', 'parts.json'))).parts) want.add(String(p.id));
args.forEach((a, i) => {
  if (a !== '--sets') return;
  for (const set of [].concat(JSON.parse(fs.readFileSync(args[i + 1])))) for (const it of set.inventory || []) want.add(String(it.p));
});
// built-in set inventories live in sets.js
const setsSrc = fs.readFileSync(path.join(APP, 'src', 'sets.js'), 'utf8');
for (const m of setsSrc.matchAll(/\bp:\s*'([^']+)'/g)) want.add(m[1]);
const rb = JSON.parse(fs.readFileSync(path.join(APP, 'assets', 'rb', 'elements.json')));
const colours = new Map();
for (const [pi] of Object.values(rb.e)) colours.set(pi, (colours.get(pi) || 0) + 1);
const named = rb.p.map((p, i) => ({ id: p[0], name: p[1], n: colours.get(i) || 0 }))
  .filter(p => !/Sticker|Minifig|Torso|Legs|Head|Hair|Decorated|Duplo|Primo|Paper|Cardboard|Book/i.test(p.name) && !/pr\d|pat\d/.test(p.id))
  .sort((a, b) => b.n - a.n).slice(0, TOP);
for (const p of named) want.add(p.id);

// ---------- reading LDraw ----------
const exists = new Map();
const isFile = f => { if (!exists.has(f)) exists.set(f, fs.existsSync(f)); return exists.get(f); };
// Inside studs, round primitives use LDraw's 8-sided versions (a stud sits on a flat face, so
// nothing has to meet its edge). Elsewhere a part's own faces are made to meet the 16-sided
// primitives exactly, and 8-sided ones would leave cracks.
function resolve(ref, inStud) {
  const r = ref.toLowerCase().replace(/\\/g, '/');
  const lo = r.startsWith('48/') ? r.slice(3) : r;
  const tries = [path.join(LD, 'parts', r), path.join(LD, 'p', r), path.join(LD, 'parts', 's', r)];
  if (inStud) tries.unshift(path.join(LD, 'p', '8', lo));
  if (r.startsWith('8/') || r.startsWith('48/')) tries.splice(1, 0, path.join(LD, 'p', r));
  for (const f of tries) if (isFile(f)) return f;
  return null;
}
const parsed = new Map(), unresolved = new Map();
function load(file) {
  if (parsed.has(file)) return parsed.get(file);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/), out = { cw: false, cmds: [], moved: null };
  let invertNext = false;
  for (const raw of lines) {
    const t = raw.trim().split(/\s+/);
    if (t[0] === '0') {
      if (t[1] === '~Moved' && t[2] === 'to') out.moved = t[3];
      if (t[1] === 'BFC') {
        if (t.includes('CW')) out.cw = true;
        if (t.includes('CCW')) out.cw = false;
        if (t.includes('INVERTNEXT')) invertNext = true;
      }
      continue;
    }
    if (t[0] === '1' && t.length >= 15) {
      out.cmds.push({ k: 1, m: t.slice(2, 14).map(Number), ref: t.slice(14).join(' '), inv: invertNext });
      invertNext = false;
    } else if (t[0] === '3' && t.length >= 11) out.cmds.push({ k: 3, v: t.slice(2, 11).map(Number) });
    else if (t[0] === '4' && t.length >= 14) out.cmds.push({ k: 4, v: t.slice(2, 14).map(Number) });
  }
  parsed.set(file, out);
  return out;
}
// matrix as [x y z a b c d e f g h i]
const mul = (A, B) => {
  const [x, y, z, a, b, c, d, e, f, g, h, i] = A, [X, Y, Z, A1, B1, C1, D1, E1, F1, G1, H1, I1] = B;
  return [a * X + b * Y + c * Z + x, d * X + e * Y + f * Z + y, g * X + h * Y + i * Z + z,
    a * A1 + b * D1 + c * G1, a * B1 + b * E1 + c * H1, a * C1 + b * F1 + c * I1,
    d * A1 + e * D1 + f * G1, d * B1 + e * E1 + f * H1, d * C1 + e * F1 + f * I1,
    g * A1 + h * D1 + i * G1, g * B1 + h * E1 + i * H1, g * C1 + h * F1 + i * I1];
};
const det = m => m[3] * (m[7] * m[11] - m[8] * m[10]) - m[4] * (m[6] * m[11] - m[8] * m[9]) + m[5] * (m[6] * m[10] - m[7] * m[9]);
const ap = (m, x, y, z) => [m[3] * x + m[4] * y + m[5] * z + m[0], m[6] * x + m[7] * y + m[8] * z + m[1], m[9] * x + m[10] * y + m[11] * z + m[2]];
const I = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

function flatten(file, m, invert, tris, depth = 0, inStud = false) {
  inStud = inStud || /^stud/.test(path.basename(file));
  if (depth > 30) return;
  const d = load(file);
  const flip = invert !== d.cw;      // emit counter-clockwise
  const tri = (p, q, r) => { const A = ap(m, ...p), B = ap(m, ...q), C = ap(m, ...r); flip ? tris.push(A, C, B) : tris.push(A, B, C); };
  for (const c of d.cmds) {
    if (c.k === 3) tri(c.v.slice(0, 3), c.v.slice(3, 6), c.v.slice(6, 9));
    else if (c.k === 4) { const v = c.v; tri(v.slice(0, 3), v.slice(3, 6), v.slice(6, 9)); tri(v.slice(0, 3), v.slice(6, 9), v.slice(9, 12)); }
    else {
      const f = resolve(c.ref, inStud || /^stud/i.test(c.ref)); if (!f) { unresolved.set(c.ref, (unresolved.get(c.ref) || 0) + 1); continue; }
      const mm = mul(m, c.m);
      flatten(f, mm, invert !== (det(c.m) < 0) !== c.inv, tris, depth + 1, inStud);
    }
  }
}

// ---------- write ----------
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.bin')) fs.rmSync(path.join(OUT, f));   // older one-file-per-part output
const index = {}, at = {}, chunks = [];
let total = 0, made = 0, missing = 0;
const done = new Map();   // ldraw name -> file written
for (const id of want) {
  const plain = id.replace(/(pr|pat)\d+.*$/, '');
  let file = null, name = null;
  for (const c of [id, plain, plain.replace(/[a-z]$/, ''), plain + 'a', plain + 'b', plain + 'c']) {
    const f = path.join(LD, 'parts', c.toLowerCase() + '.dat');
    if (isFile(f)) { file = f; name = c.toLowerCase(); break; }
  }
  for (let hop = 0; file && load(file).moved && hop < 3; hop++) {   // follow "~Moved to"
    const n = load(file).moved.toLowerCase().replace(/\.dat$/, ''), f = path.join(LD, 'parts', n + '.dat');
    if (!isFile(f)) { file = null; break; } file = f; name = n;
  }
  if (!file) { missing++; continue; }
  if (!done.has(name)) {
    const tris = []; flatten(file, I, false, tris);
    if (tris.length < 9) { missing++; continue; }
    // weld on a quarter-LDU grid; turn so +y is up (rotate 180° about x: y -> -y, z -> -z)
    const key = new Map(), pos = [], idx = [];
    for (const [x, y, z] of tris) {
      const q = [Math.round(x * 4), Math.round(-y * 4), Math.round(-z * 4)], k = q.join(',');
      let n = key.get(k); if (n === undefined) { n = pos.length / 3; key.set(k, n); pos.push(...q); }
      idx.push(n);
    }
    const clean = [];   // drop triangles that welded flat
    for (let i = 0; i < idx.length; i += 3) if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) clean.push(idx[i], idx[i + 1], idx[i + 2]);
    const nv = pos.length / 3, big = nv > 65535;
    const head = Buffer.alloc(16); head.write('BBL1', 0); head.writeUInt32LE(nv, 4); head.writeUInt32LE(clean.length, 8); head.writeUInt32LE(big ? 1 : 0, 12);
    const P = Buffer.from(new Int16Array(pos).buffer), pad = Buffer.alloc((4 - P.length % 4) % 4);
    const X = Buffer.from((big ? new Uint32Array(clean) : new Uint16Array(clean)).buffer);
    const buf = Buffer.concat([head, P, pad, X]);
    at[name] = [total, buf.length]; chunks.push(buf);
    done.set(name, buf.length); total += buf.length; made++;
  }
  index[id] = name;
}
fs.writeFileSync(path.join(OUT, 'models.bin'), Buffer.concat(chunks));
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ parts: index, at }));
if (unresolved.size) console.log('references not found:', [...unresolved].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([r, n]) => `${r} (${n})`).join(', '));
console.log(`${made} meshes, ${(total / 1048576).toFixed(1)} MB, ${Object.keys(index).length} part numbers mapped, ${missing} not in LDraw`);
