// Turn an instruction manual (PDF), a Rebrickable parts CSV, or a set number into
// a set inventory the game can sort and build.
//
// What a manual gives us: building-instruction PDFs end with a parts list where each
// piece is printed as "3x" over a picture and its 4-7 digit element ID below. We read
// that text with pdf.js and pair each element ID with the nearest count above it.
// The cover also carries the set number. Element IDs encode part *and* colour, but
// turning them into shapes needs a lookup table: the Rebrickable API (free key) does it.
import { store } from './sets.js';
import { partFromName, getPart, registerPart, registerColor, colorInfo } from './bricks.js';

const API = 'https://rebrickable.com/api/v3/lego';
export const getKey = () => store.get('bb.rbKey') || '';
export const setKey = (k) => store.set('bb.rbKey', k.trim());

// ---------- PDF ----------
export async function readManual(file, log) {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  log(`${doc.numPages} pages`);
  const elements = new Map(), numberHits = new Map();
  let textPages = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const items = (await page.getTextContent()).items
      .filter(i => i.str?.trim()).map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }));
    if (items.length) textPages++;
    const qtys = [], ids = [];
    for (const it of items) {
      let m;
      if ((m = it.s.match(/^(\d{1,3})\s*[x×]$/i))) qtys.push({ ...it, q: +m[1] });
      else if ((m = it.s.match(/^(\d{1,3})\s*[x×]\s+(\d{4,7})$/i))) ids.push({ ...it, id: m[2], q: +m[1] });
      else if (/^\d{4,7}$/.test(it.s)) ids.push({ ...it, id: it.s });
      for (const sm of it.s.matchAll(/\b(\d{4,6})(?:-\d)?\b/g)) {
        if (n <= 3 || n > doc.numPages - 3) numberHits.set(sm[1], (numberHits.get(sm[1]) || 0) + 1);
      }
    }
    if (qtys.length >= 3 && ids.length >= 3) {     // looks like a parts-list page
      for (const e of ids) {
        let q = e.q;
        if (!q) {
          let best = null, bestScore = Infinity;
          for (const c of qtys) {
            const dy = c.y - e.y, dx = Math.abs(c.x - e.x);
            if (dy <= 0 || dy > 140 || dx > 70) continue; // the count sits above the element ID
            const score = dy + 2 * dx;
            if (score < bestScore) { bestScore = score; best = c; }
          }
          q = best ? best.q : 1;
        }
        elements.set(e.id, (elements.get(e.id) || 0) + q);
      }
      log(`page ${n}: parts list, ${ids.length} element IDs`);
    }
  }
  // Covers usually print the set number as artwork, so text hits are often just the
  // copyright year: skip anything that looks like a year, and trust a "21369-1" filename first.
  const fromName = file.name.match(/(?:^|\D)(\d{4,6})-\d+(?:\D|$)/)?.[1];
  const setNumbers = [...numberHits].filter(([k]) => !elements.has(k) && !/^(19|20)\d\d$/.test(k))
    .sort((a, b) => b[1] - a[1]).map(([k]) => k);
  if (fromName) setNumbers.unshift(fromName);
  setNumbers.splice(5);
  if (!textPages) log('No text layer in this PDF (scanned pages), so pieces cannot be read from it.');
  log(`found ${elements.size} different elements, ${[...elements.values()].reduce((a, b) => a + b, 0)} pieces`);
  if (setNumbers.length) log(`set number candidates: ${setNumbers.join(', ')}`);
  return { elements: [...elements].map(([id, qty]) => ({ id, qty })), setNumbers, title: file.name.replace(/\.pdf$/i, '') };
}

// ---------- CSV (Rebrickable "Export parts" → CSV: Part,Color,Quantity,Is Spare) ----------
export function readCSV(text) {
  const rows = text.trim().split(/\r?\n/).map(l => l.split(',').map(s => s.trim().replace(/^"|"$/g, '')));
  const head = rows.shift().map(h => h.toLowerCase());
  const col = (...names) => head.findIndex(h => names.includes(h));
  const ip = col('part', 'part_num', 'part num', 'design id'), ic = col('color', 'color_id', 'colour'),
    iq = col('quantity', 'qty', 'count'), is = col('is spare', 'is_spare');
  if (ip < 0 || ic < 0) throw new Error('CSV needs Part and Color columns');
  const out = [];
  for (const r of rows) {
    if (is >= 0 && /^(true|t|1|yes)$/i.test(r[is])) continue;
    if (!r[ip]) continue;
    out.push({ p: r[ip], c: Number(r[ic]) || 0, qty: iq >= 0 ? Number(r[iq]) || 1 : 1 });
  }
  return out;
}

// ---------- Rebrickable ----------
async function api(path) {
  let res;
  try { res = await fetch(API + path, { headers: { Authorization: 'key ' + getKey() } }); }
  catch {
    throw new Error("can't reach rebrickable.com from here. Pages hosted on claude.ai block outside connections, "
      + 'so use an instruction manual PDF instead: its parts list is matched offline.');
  }
  if (res.status === 429) { await sleep(3000); return api(path); }
  if (!res.ok) throw new Error(`Rebrickable ${res.status} for ${path}`);
  return res.json();
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function setFromNumber(num, log) {
  const setNum = /-\d+$/.test(num) ? num : num + '-1';
  const info = await api(`/sets/${setNum}/`);
  log(`${info.name} (${info.year}), ${info.num_parts} parts`);
  const inventory = [], parts = [], colors = [];
  let next = `/sets/${setNum}/parts/?page_size=500&inc_part_details=1`;
  while (next) {
    const page = await api(next);
    for (const r of page.results) {
      if (r.is_spare) continue;
      collect(r.part, r.color, r.quantity, inventory, parts, colors);
    }
    next = page.next ? page.next.replace(API, '') : null;
  }
  return { name: info.name, setNum, inventory: merge(inventory), parts, colors };
}

export async function setFromElements(elements, log) {
  const inventory = [], parts = [], colors = [];
  let i = 0;
  for (const e of elements) {
    try {
      const r = await api(`/elements/${e.id}/`);
      collect(r.part, r.color, e.qty, inventory, parts, colors);
    } catch (err) { log(`element ${e.id}: ${err.message}`); }
    if (++i % 10 === 0) log(`looked up ${i}/${elements.length}`);
    await sleep(1050); // Rebrickable allows about one request a second
  }
  return { inventory: merge(inventory), parts, colors };
}

// ---------- offline tables (assets/rb, built by tools/build_rebrickable_data.py) ----------
let rb = null;
function rbData() {
  rb ??= Promise.all(['elements', 'colors', 'sets'].map(n =>
    fetch(`assets/rb/${n}.json`).then(r => r.ok ? r.json() : null).catch(() => null)))
    .then(([elements, colors, sets]) => ({ elements, colors, sets }));
  return rb;
}
// Element ID (the number printed in a manual's parts list) -> { p, c, name }, or null.
export async function lookupElement(id) {
  const { elements: table } = await rbData();
  const hit = table?.e[String(id)];
  return hit ? { p: table.p[hit[0]][0], c: hit[1], name: table.p[hit[0]][1] } : null;
}
// Element IDs for a part in a colour (several can exist), built once on first use.
let byPart = null;
export async function elementsFor(p, c) {
  if (!byPart) {
    const { elements: table } = await rbData();
    byPart = new Map();
    if (table) for (const [el, [pi, col]] of Object.entries(table.e)) {
      const k = table.p[pi][0] + '/' + col;
      if (!byPart.has(k)) byPart.set(k, []);
      byPart.get(k).push(el);
    }
  }
  return byPart.get(p + '/' + c) || [];
}
export async function offlineAvailable() { return !!(await rbData()).elements; }

// Name of a set from its number ("21369" or "21369-1"), or null.
export async function setName(num) {
  const { sets } = await rbData();
  const s = sets?.[/-\d+$/.test(num) ? num : num + '-1'];
  return s ? s[0] : null;
}

// Match a manual's element IDs against the bundled table. No network, no key.
export async function setFromElementsOffline(elements, log) {
  const { elements: table, colors } = await rbData();
  if (!table) return null;
  const colorOf = new Map((colors || []).map(([id, name, rgb]) => [id, { id, name, rgb }]));
  const inventory = [], parts = [], cols = [], missing = [];
  for (const e of elements) {
    const hit = table.e[e.id];
    if (!hit) { missing.push(e); continue; }
    const [part_num, name] = table.p[hit[0]];
    const color = colorOf.get(hit[1]) || { id: hit[1], name: `Colour ${hit[1]}`, rgb: '9ba3a8' };
    collect({ part_num, name }, color, e.qty, inventory, parts, cols);
  }
  log(`matched ${elements.length - missing.length} of ${elements.length} element types offline`);
  if (missing.length) log(`not in the table: ${missing.map(m => m.id).join(', ')}`);
  return { inventory: merge(inventory), parts, colors: cols, missing };
}

export async function nameParts(inventory, log) {
  // CSV rows only carry part numbers: fetch names (and so shapes) for unknown parts.
  const parts = [];
  const unknown = [...new Set(inventory.map(i => i.p))].filter(p => !getPart(p));
  for (let i = 0; i < unknown.length; i += 50) {
    const batch = unknown.slice(i, i + 50);
    const page = await api(`/parts/?part_nums=${encodeURIComponent(batch.join(','))}&page_size=100`);
    for (const p of page.results) parts.push(partFromName(p.part_num, p.name));
    log(`named ${Math.min(i + 50, unknown.length)}/${unknown.length} parts`);
  }
  return parts;
}

function collect(part, color, qty, inventory, parts, colors) {
  const def = getPart(part.part_num) || partFromName(part.part_num, part.name);
  parts.push(def);
  colors.push({ id: color.id, name: color.name, hex: color.rgb });
  inventory.push({ p: def.id, c: color.id, qty });
}
function merge(inv) {
  const m = new Map();
  for (const i of inv) { const k = i.p + '/' + i.c; m.set(k, { ...i, qty: (m.get(k)?.qty || 0) + i.qty }); }
  return [...m.values()];
}

// Register an imported set's parts and colours so the renderer knows them.
export function registerSetAssets(set) {
  // shapes are worked out again from the names, so sets imported earlier pick up new shape families
  for (const p of set.parts || []) if (!getPart(p.id)) registerPart(partFromName(p.id, p.name));
  for (const c of set.colors || []) if (colorInfo(c.id).name.startsWith('Colour ')) registerColor(c.id, c.name, c.hex);
}

export function makeImportedSet({ name, inventory, parts = [], colors = [], source }) {
  const uniq = (arr, k) => [...new Map(arr.map(a => [a[k], a])).values()];
  const set = {
    id: 'imp-' + Date.now().toString(36), name, imported: true, source,
    blurb: `${inventory.reduce((n, i) => n + i.qty, 0)} pieces · from ${source}`,
    inventory, parts: uniq(parts, 'id'), colors: uniq(colors, 'id'),
  };
  registerSetAssets(set);
  return set;
}
