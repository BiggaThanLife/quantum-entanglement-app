// Phase 2: build. Sets with instructions are built step by step: pick the right piece
// from the sorted tray and tap its see-through ghost. Sets without instructions
// (imported from a parts list) open in free build: tap the baseplate to drop pieces.
import * as THREE from 'three';
import { stage, newScene, enableOrbit, pick, rayToPlane, sound } from './stage.js';
import { makePiece, placeAt, setRotation, materialFor, footprint, cellsCovered, partDef, geometryFor, colorInfo, thumbnail, PLATE } from './bricks.js';
import { compare, openShapeFix, POOR } from './shapefix.js';
import { inventoryOf } from './sets.js';
import { lookupElement, elementsFor } from './importer.js';
import { partPictures, manualDoc, showManualPage, manualOpen } from './manual.js';
import { stepIndex, stepParts, readAhead } from './steps.js';

const partOf = id => partDef(id);
const key = (p, c) => p + '/' + c;

export const PLATE_SIZES = [16, 24, 32, 40, 48, 64];
function defaultPlate(set, inv, started) {
  const count = [...inv.values()].reduce((s, i) => s + i.qty, 0);
  const byCount = Math.ceil(Math.sqrt(count) * 2.2 / 2) * 2;
  if (started) return Math.ceil(Math.max(16, Math.min(32, byCount)) / 8) * 8;   // the size before this was a choice
  const longest = Math.max(0, ...[...inv.values()].map(i => { const p = partDef(i.p); return Math.max(p.w, p.d); }));
  return Math.ceil(Math.max(16, Math.min(32, byCount), Math.min(48, longest * 2 + 4)) / 8) * 8;
}
// Resize a free build's baseplate: workbench pieces move with the plate's edge. Returns the
// smallest size the pieces on the plate allow, if newN is too small, else null.
export function resizePlate(prog, newN) {
  const oldN = prog.plateN || 32, free = prog.free || [];
  let need = 16;
  for (const b of free) {
    const { fw, fd } = footprint(partDef(b.p), b.r), bench = b.x >= oldN;
    need = Math.max(need, b.z + fd, bench ? 0 : b.x + fw);
  }
  if (newN < need) return Math.ceil(need / 8) * 8;
  for (const b of free) if (b.x >= oldN) b.x += newN - oldN;
  prog.plateN = newN;
  return null;
}

export function startBuild({ set, prog, ui, onExit }) {
  const scene = newScene(0x2b3a4a);
  const guided = !!set.steps?.length && !prog.freeBuild;
  const solid = new THREE.Group(); scene.add(solid);
  const ghosts = new THREE.Group(); scene.add(ghosts);
  const anims = [];
  let selected = null;
  let isteps = null;     // the manual's steps bar (imported sets), set up below

  // ---- inventory bookkeeping ----
  const inv = new Map(inventoryOf(set).map(i => [key(i.p, i.c), { p: i.p, c: Number(i.c), qty: i.qty }]));
  const used = new Map();
  const use = (p, c, n = 1) => used.set(key(p, c), (used.get(key(p, c)) || 0) + n);
  const left = k => inv.get(k).qty - (used.get(k) || 0);

  function addSolid(b, animate) {
    const g = makePiece(b.p, b.c, { rot: b.r });
    placeAt(g, b.x, b.y, b.z);
    g.userData.b = b;
    solid.add(g);
    if (animate) { const y = g.position.y; g.position.y += 3; anims.push({ g, y, t: 0 }); }
    return g;
  }
  stage.onFrame = (t) => {
    for (let i = anims.length - 1; i >= 0; i--) {
      const a = anims[i]; a.t = Math.min(1, a.t + 0.12);
      a.g.position.y = a.y + 3 * (1 - a.t) ** 2;
      if (a.t >= 1) anims.splice(i, 1);
    }
    const pulse = 0.25 + 0.2 * Math.sin(t / 180);
    ghosts.children.forEach(g => {
      const m = g.children[0].material;
      if (g.userData.match) m.opacity = pulse + 0.2;
    });
  };

  // ---- ground ----
  let extent;
  const BENCH = 8;      // free build: a tan workbench strip beside the baseplate, for sub-assemblies
  let plateN = 0;
  if (guided) {
    const box = new THREE.Box3();
    for (const step of set.steps) for (const b of step) {
      const { fw, fd } = footprint(partOf(b.p), b.r);
      box.expandByPoint(new THREE.Vector3(b.x, b.y * PLATE, b.z));
      box.expandByPoint(new THREE.Vector3(b.x + fw, (b.y + partOf(b.p).h) * PLATE, b.z + fd));
    }
    extent = box;
  } else {
    // baseplate size: chosen in the ⋯ menu, else from the piece count and the longest piece
    // (so a frame of long plates fits with room around it); whole 8 x 8 plates, so the grid
    // matches what you see. Saved, because workbench pieces sit just past the plate's edge.
    plateN = prog.plateN || defaultPlate(set, inv, !!(prog.free || []).length);
    if (prog.plateN !== plateN) { prog.plateN = plateN; ui.save(); }
    extent = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(plateN + BENCH, 4, plateN));
  }
  const size = extent.getSize(new THREE.Vector3()), center = extent.getCenter(new THREE.Vector3());
  const floor = new THREE.Mesh(new THREE.CircleGeometry(Math.max(size.x, size.z) * 1.4 + 6, 48),
    new THREE.MeshStandardMaterial({ color: 0x3b4d60, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(center.x, -0.01, center.z); floor.receiveShadow = true;
  scene.add(floor);
  let base = null;
  const occ = new Map(); // free build: "x,y,z" (plates) -> index in placedFree
  if (!guided) {
    const n = plateN;
    base = new THREE.Group();
    // a baseplate made of the same procedural plate geometry, outside the set's inventory
    for (let x = 0; x < n; x += 8) for (let z = 0; z < n; z += 8) {
      const g = makePiece('Plate 8 x 8', 2); placeAt(g, x, 0, z); base.add(g);
    }
    for (let z = 0; z < n; z += 8) { const g = makePiece('Plate 8 x 8', 19); placeAt(g, n, 0, z); base.add(g); }   // the workbench
    scene.add(base);
  }
  // fit the model's bounding sphere into the narrower field of view (phones are tall)
  const cam = stage.camera, radius = size.length() / 2 + 1;
  const vfov = THREE.MathUtils.degToRad(cam.fov), hfov = 2 * Math.atan(Math.tan(vfov / 2) * cam.aspect);
  const camDist = radius / Math.sin(Math.min(vfov * 0.7, hfov) / 2);
  cam.position.copy(center).add(new THREE.Vector3(0.55, 0.65, 0.85).normalize().multiplyScalar(camDist));
  const controls = enableOrbit(center);
  // free build: a button that swings the camera between the model and the workbench
  let benchBtn = null;
  if (!guided) {
    const home = { pos: cam.position.clone(), target: center.clone() };
    const benchView = { target: new THREE.Vector3(plateN + BENCH / 2, 0, 6) };
    benchView.pos = benchView.target.clone().add(new THREE.Vector3(0.35, 0.8, 0.75).normalize().multiplyScalar(17));
    let atBench = false, tween = 0;
    const fly = (to) => {
      const p0 = cam.position.clone(), t0 = controls.target.clone(), start = performance.now(), id = ++tween;
      const step = (now) => {
        if (id !== tween) return;
        const k = Math.min(1, (now - start) / 450), e = k * k * (3 - 2 * k);
        cam.position.lerpVectors(p0, to.pos, e); controls.target.lerpVectors(t0, to.target, e); controls.update();
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    benchBtn = document.createElement('button');
    benchBtn.className = 'benchBtn';
    const label = () => { benchBtn.textContent = atBench ? '🏠 Model' : '🛠 Workbench'; };
    const placeBtn = () => { benchBtn.style.bottom = (ui.bottom.offsetHeight + 10) + 'px'; };
    label(); document.body.appendChild(benchBtn); requestAnimationFrame(placeBtn); addEventListener('resize', placeBtn);
    benchBtn.onclick = () => { atBench = !atBench; fly(atBench ? benchView : home); label(); sound('tick'); };
    benchBtn.cleanup = () => { removeEventListener('resize', placeBtn); tween++; benchBtn.remove(); };
  }
  stage.sun.position.set(center.x + 10, 30, center.z + 14);
  stage.sun.target.position.copy(center);

  // ---- tray ----
  ui.bottom.innerHTML = `<div class="row tray"></div><div class="tools"></div>`;
  const tray = ui.bottom.querySelector('.tray'), tools = ui.bottom.querySelector('.tools');
  // The tray opens on colour folders; tapping one shows just that colour's pieces.
  let openColor = null;
  function stepNeeds() { // piece keys still needed in the current guided step
    return new Set(guided ? ghosts.children.map(g => key(g.userData.b.p, g.userData.b.c)) : []);
  }
  function renderTray() {
    const keepScroll = tray.dataset.open === String(openColor) ? tray.scrollLeft : 0;
    tray.innerHTML = '';
    const entries = [...inv.entries()].filter(([k]) => left(k) > 0);
    if (!entries.length) { tray.innerHTML = '<div class="sub" style="margin:8px">Tray empty: every piece is used.</div>'; return; }
    const byColor = new Map();
    for (const e of entries) { if (!byColor.has(e[1].c)) byColor.set(e[1].c, []); byColor.get(e[1].c).push(e); }
    if (openColor !== null && !byColor.has(openColor)) openColor = null;
    const needs = stepNeeds();
    const add = (cls, html, title, onClick) => {
      const el = document.createElement('div');
      el.className = 'bin ' + cls; el.innerHTML = html; el.title = title;
      el.addEventListener('click', onClick); tray.appendChild(el); return el;
    };
    const findChip = add('find', '<div class="ico">🔍</div><div class="nm">Find</div>', 'Find a piece', () => openFind());
    if (pics.size) add('find check', `<div class="ico">🧩</div><div class="nm">${checking ? 'Checking…' : 'Check shapes'}</div>`, 'Check the pieces against the manual', () => checkShapes());
    if (openColor === null) {
      const folders = [...byColor].sort((a, b) => colorInfo(a[0]).name.localeCompare(colorInfo(b[0]).name));
      for (const [c, list] of folders) {
        const ci = colorInfo(c), pcs = list.reduce((n, [k]) => n + left(k), 0);
        const need = list.some(([k]) => needs.has(k)), sel = selected && inv.get(selected)?.c === c;
        const el = add('folder' + (need ? ' need' : '') + (sel ? ' sel' : ''),
          `<div class="sw" style="background:${ci.hex}"></div><div class="ct">${pcs} pcs</div><div class="nm">${ci.name}</div>`,
          `${ci.name}: ${list.length} kinds`, () => { openColor = c; renderTray(); });
        el.dataset.color = c;
      }
    } else {
      const ci = colorInfo(openColor);
      add('back', `<div class="arrow">‹</div><div class="sw" style="background:${ci.hex}"></div><div class="nm">All colours</div>`,
        'Back to all colours', () => { openColor = null; renderTray(); });
      tray.insertBefore(tray.lastChild, findChip);   // back chip first, then Find (and Check shapes)
      const list = byColor.get(openColor).sort((a, b) => (needs.has(b[0]) - needs.has(a[0])) || partOf(a[1].p).name.localeCompare(partOf(b[1].p).name));
      for (const [k, it] of list) {
        const warn = scores.get(it.p) < POOR;
        const el = add((selected === k ? 'sel' : '') + (needs.has(k) ? ' need' : '') + (warn ? ' warn' : ''),
          `<img src="${picOf(it.p, it.c)}" alt="">${warn ? '<i class="wmark" title="Looks different from the manual">⚠</i>' : ''}<div class="ct">×${left(k)}</div><div class="nm">${partOf(it.p).name}</div>`,
          `${ci.name} ${partOf(it.p).name}`, () => { selected = selected === k ? null : k; onSelect(); });
        el.dataset.k = k;
      }
    }
    tray.dataset.open = String(openColor);
    tray.scrollLeft = keepScroll;
  }
  // Pictures cut from the manual's parts list, when this set has a manual: they show the
  // piece exactly as the manual draws it. Falls back to a render of the 3D model.
  const pics = new Map();   // inventory key -> picture
  const picOf = (p, c) => pics.get(key(p, c)) || thumbnail(p, c);
  partPictures(set.id).then(async found => {
    if (!found) return;
    for (const [el, url] of Object.entries(found)) {
      const hit = await lookupElement(el);
      if (hit && inv.has(key(hit.p, hit.c)) && !pics.has(key(hit.p, hit.c))) pics.set(key(hit.p, hit.c), url);
    }
    if (pics.size && !closed) renderTray();
  });
  let closed = false;

  // ---- shape check: compare every piece with its picture in the manual, and fix shapes ----
  // part id -> how well the model matches the manual picture (0..1), kept between visits
  const SCORE_KEY = 'bb.shapescore.v1.' + set.id;
  const scores = new Map(Object.entries((() => { try { return JSON.parse(localStorage.getItem(SCORE_KEY)) || {}; } catch { return {}; } })()));
  const saveScores = () => { try { localStorage.setItem(SCORE_KEY, JSON.stringify(Object.fromEntries(scores))); } catch {} };
  if (window.__bb) window.__bb.scores = scores;   // test hook
  let checking = false;
  async function checkShapes() {
    if (checking) return;
    checking = true; renderTray();
    const todo = [], seen = new Set();
    for (const [k, it] of inv) if (pics.has(k) && !seen.has(it.p)) { seen.add(it.p); todo.push([k, it]); }
    let n = 0;
    for (const [k, it] of todo) {
      if (closed) return;
      if (!scores.has(it.p)) scores.set(it.p, (await compare(geometryFor(it.p), pics.get(k))).score);
      if (++n % 4 === 0 || n === todo.length) {
        ui.callout(`<span class="grow">Checking the pieces against the manual… <b>${n} / ${todo.length}</b></span>`);
        await new Promise(r => setTimeout(r));
      }
    }
    checking = false; saveScores();
    renderTray(); guided ? showStep() : freeTools();
    showChecked(todo);
  }
  function showChecked(todo) {
    const bad = todo.filter(([, it]) => scores.get(it.p) < POOR).sort((a, b) => scores.get(a[1].p) - scores.get(b[1].p));
    closeFind();
    sheet = document.createElement('div');
    sheet.className = 'findSheet';
    sheet.innerHTML = `<div class="fbar"><b class="ftitle">🧩 Shape check</b><button class="x" aria-label="Close">✕</button></div>
      <div class="fhint">${bad.length ? `<b>${bad.length}</b> of ${todo.length} pieces look different from their picture in the manual. Tap one to compare and fix it. Pieces are marked ⚠ in the tray.`
        : `All ${todo.length} pieces that have a picture in the manual match it.`}</div>
      <div class="flist">${bad.map(([k, it]) => `<button class="frow" data-k="${esc(k)}"><img src="${pics.get(k)}" alt=""><img src="${thumbnail(it.p, it.c)}" alt="">
        <span><b>${esc(partOf(it.p).name)}</b><small>${esc(colorInfo(it.c).name)} · ${Math.round(scores.get(it.p) * 100)}% match</small></span><em>Fix</em></button>`).join('')}</div>`;
    document.body.appendChild(sheet);
    sheet.querySelector('.x').onclick = closeFind;
    sheet.addEventListener('click', e => {
      if (e.target === sheet) return closeFind();
      const b = e.target.closest('.frow'); if (!b) return;
      closeFind(); openFixer(b.dataset.k, () => showChecked(todo));
    });
  }
  function openFixer(k, after) {
    const it = inv.get(k);
    openShapeFix({ id: it.p, colorId: it.c, manualUrl: pics.get(k) || null,
      onSaved: id => {
        const b = picked?.b; scores.delete(id); refreshPart(id); ui.toast('Shape saved: every one of these pieces now uses it');
        saveScores();
        if (pics.has(k)) compare(geometryFor(id), pics.get(k)).then(r => { scores.set(id, r.score); saveScores(); renderTray(); });
        if (b) pickPiece(b);
      },
      onAccept: id => { scores.set(id, 1); saveScores(); renderTray(); ui.toast('OK: no more warnings for this piece'); if (picked?.b.p === id) pickPiece(picked.b); },
      onClose: after });
  }
  // redraw every copy of a part after its shape changed
  function refreshPart(id) {
    id = String(id);
    if (picked?.b.p === id) unpick();
    if (preview && !preview.userData.group) clearPreview();
    for (const grp of [solid, ghosts]) grp.children.forEach(g => {
      if (g.userData.partId !== id) return;
      g.children[0].geometry = geometryFor(id); g.userData.part = partOf(id); setRotation(g, g.userData.rot);
    });
    if (!guided) rebuildOcc();
    renderTray();
  }

  // open the folder holding a piece (used by Hint, Find and the step list)
  function revealInTray(k, flash) {
    openColor = inv.get(k).c; renderTray();
    const el = tray.querySelector(`[data-k="${CSS.escape(k)}"]`);
    el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    if (flash && el) { el.classList.add('found'); setTimeout(() => el.classList.remove('found'), 2400); }
  }
  // pick a piece for the player: select it and show it in its folder
  function choose(k) {
    selected = k; onSelect(); revealInTray(k, true);
  }

  // ---- Find: by the number printed in the manual, a part number, or words ----
  const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  async function search(q) {
    const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (!words.length) return { hits: [] };
    let note = '';
    const exact = new Set();
    for (const w of words) if (/^\d{4,8}$/.test(w)) {
      const el = await lookupElement(w);
      if (el) {
        const k = key(el.p, el.c);
        if (inv.has(k)) exact.add(k);
        else note = `${w} is a ${colorInfo(el.c).name} ${el.name}, which isn't in this set.`;
      }
    }
    const hits = [...exact];
    for (const [k, it] of inv) {
      if (exact.has(k)) continue;
      const text = `${it.p} ${partOf(it.p).name} ${colorInfo(it.c).name}`.toLowerCase().replace(/(\d) x (\d)/g, '$1x$2');
      if (words.every(w => text.includes(w.replace(/(\d) ?x ?(\d)/g, '$1x$2')))) hits.push(k);
    }
    return { hits: hits.slice(0, 40), note };
  }
  let sheet = null;
  function closeFind() { sheet?.remove(); sheet = null; }
  function openFind(prefill = '') {
    closeFind();
    sheet = document.createElement('div');
    sheet.className = 'findSheet';
    sheet.innerHTML = `<div class="fbar"><input type="search" placeholder="Number from the manual, or words: brown corner" enterkeyhint="search" autocomplete="off"><button class="x" aria-label="Close">✕</button></div>
      <div class="fhint">Tip: the parts list at the back of the manual prints a number under each piece, like 4211613. You can also tap that number in the manual.</div>
      <div class="flist"></div>`;
    document.body.appendChild(sheet);
    const input = sheet.querySelector('input'), list = sheet.querySelector('.flist');
    sheet.querySelector('.x').onclick = closeFind;
    sheet.addEventListener('click', e => { if (e.target === sheet) closeFind(); });
    let seq = 0;
    input.addEventListener('input', async () => {
      const my = ++seq, { hits, note } = await search(input.value);
      if (my !== seq) return;
      const rows = await Promise.all(hits.map(async k => {
        const it = inv.get(k), n = left(k), els = (await elementsFor(it.p, it.c)).slice(0, 2).join(', ');
        return `<button class="frow" data-k="${esc(k)}" ${n > 0 ? '' : 'disabled'}><img src="${picOf(it.p, it.c)}" alt="">
          <span><b>${esc(partOf(it.p).name)}</b><small>${esc(colorInfo(it.c).name)}${els ? ' · #' + els : ''}</small></span>
          <em>${n > 0 ? '×' + n : 'all used'}</em></button>`;
      }));
      list.innerHTML = (note ? `<div class="fnote">${esc(note)}</div>` : '') + (rows.join('') ||
        (input.value.trim() ? '<div class="fnote">Nothing in this set matches.</div>' : ''));
    });
    list.addEventListener('click', e => {
      const b = e.target.closest('.frow'); if (!b || b.disabled) return;
      closeFind(); choose(b.dataset.k);
    });
    if (typeof prefill === 'string' && prefill) { input.value = prefill; input.dispatchEvent(new Event('input')); }
    else setTimeout(() => input.focus(), 50);
  }
  // the manual viewer asks for a piece when a parts-list number is tapped
  async function onManualFind(e) {
    e.preventDefault();
    const id = e.detail, el = await lookupElement(id);
    if (!el) { ui.toast(`Couldn't identify ${id}`); return; }
    const k = key(el.p, el.c), name = `${colorInfo(el.c).name} ${el.name}`;
    if (!inv.has(k)) { ui.toast(`${name}: not in this set`); return; }
    if (left(k) <= 0) { ui.toast(`${name}: all of them are used`); return; }
    choose(k); ui.toast(`Found: ${name}`);
  }
  addEventListener('bb:find', onManualFind);

  // =============== guided ===============
  let step = prog.step || 0, placedNow = new Set(prog.stepPlaced || []);
  function showStep() {
    ghosts.clear();
    if (step >= set.steps.length) {
      ui.status('Complete!');
      ui.callout(`<b class="grow">🎉 ${set.name} is built!</b>`);
      controls.autoRotate = true; controls.autoRotateSpeed = 2;
      tools.innerHTML = '<button data-a="free">Free build with the pieces</button><button data-a="exit" class="primary">Done</button>';
      return;
    }
    set.steps[step].forEach((b, i) => {
      if (placedNow.has(i)) return;
      const g = makePiece(b.p, b.c, { rot: b.r, ghost: true });
      placeAt(g, b.x, b.y, b.z);
      g.userData.idx = i; g.userData.b = b;
      ghosts.add(g);
    });
    ui.status(`Step ${step + 1} of ${set.steps.length}`);
    const need = new Map();
    set.steps[step].forEach((b, i) => {
      const k = key(b.p, b.c), e = need.get(k) || { b, n: 0, done: 0 };
      e.n++; if (placedNow.has(i)) e.done++;
      need.set(k, e);
    });
    ui.callout([...need.values()].map(({ b, n, done }) =>
      `<span class="need${done === n ? ' done' : ''}" title="${colorInfo(b.c).name} ${partOf(b.p).name}"><img src="${picOf(b.p, b.c)}" alt="">×${n - done}</span>`).join('')
      + '<span class="grow"></span>');
    tools.innerHTML = '<button data-a="hint">Hint</button><button data-a="restart">Restart build</button>';
    onSelect();
  }
  function placeGhost(g) {
    const { b, idx } = g.userData;
    ghosts.remove(g);
    placedNow.add(idx);
    use(b.p, b.c);
    addSolid(b, true);
    sound('snap');
    if (left(selected) <= 0 || !set.steps[step].some((s, i) => !placedNow.has(i) && key(s.p, s.c) === selected)) selected = null;
    if (placedNow.size === set.steps[step].length) {
      step++; placedNow = new Set();
      if (step < set.steps.length) ui.toast(`Step ${step + 1}`); else { sound('win'); prog.phase = 'done'; }
    }
    prog.step = step; prog.stepPlaced = [...placedNow]; ui.save();
    renderTray(); showStep();
  }

  // =============== free ===============
  // Real 3D placement: pieces sit at the level you tap (or nudge with ▲/▼).
  // If something is in the way, Place slides the new piece underneath and
  // lifts the blocking pieces (and everything resting on them).
  let preview = null, previewRot = 0;
  const placedFree = prog.free || [];
  // the stud columns a placed piece covers (its real shape, not its bounding box)
  // What a piece covers, in half-stud squares (a stud's square is four of them), so a piece
  // half a stud off the grid (on a jumper's stud) covers exactly where it is.
  const colsOf = b => {
    const out = [];
    for (const [x, z] of cellsCovered(partOf(b.p), b.r)) {
      const hx = Math.round((b.x + x) * 2), hz = Math.round((b.z + z) * 2);
      out.push([hx, hz], [hx + 1, hz], [hx, hz + 1], [hx + 1, hz + 1]);
    }
    return out;
  };
  const cellsOf = (b, dy = 0) => {
    const h = partOf(b.p).h, out = [];
    for (const [x, z] of colsOf(b)) for (let y = b.y + dy; y < b.y + dy + h; y++) out.push(x + ',' + y + ',' + z);
    return out;
  };
  function rebuildOcc() { occ.clear(); placedFree.forEach((b, i) => cellsOf(b).forEach(k => occ.set(k, i))); }
  const overlapXZ = (a, b) => {
    const fa = footprint(partOf(a.p), a.r), fb = footprint(partOf(b.p), b.r);
    if (!(a.x < b.x + fb.fw && b.x < a.x + fa.fw && a.z < b.z + fb.fd && b.z < a.z + fa.fd)) return false;
    const cols = new Set(colsOf(a).map(c => c.join(',')));
    return colsOf(b).some(c => cols.has(c.join(',')));
  };
  // Which placed pieces must move, and by how much, for b to fit. null = no room.
  function liftPlan(b) {
    const hits = new Set(cellsOf(b).map(k => occ.get(k)).filter(i => i !== undefined));
    if (!hits.size) return { ids: [], dy: 0 };
    const top = b.y + partOf(b.p).h;
    let dy = 0, minY = Infinity;
    hits.forEach(i => { dy = Math.max(dy, top - placedFree[i].y); minY = Math.min(minY, placedFree[i].y); });
    const lifted = new Set(hits);
    for (let grew = true; grew;) {
      grew = false;
      const liftedCells = new Set();
      lifted.forEach(i => cellsOf(placedFree[i], dy).forEach(k => liftedCells.add(k)));
      placedFree.forEach((q, i) => {
        if (lifted.has(i) || q.y < minY) return;
        const rests = [...lifted].some(l => { const L = placedFree[l]; return q.y === L.y + partOf(L.p).h && overlapXZ(q, L); });
        if (rests || cellsOf(q).some(k => liftedCells.has(k))) { lifted.add(i); grew = true; }
      });
    }
    // final check: nothing lifted may land inside the new piece or an unmoved one
    const mine = new Set(cellsOf(b));
    for (const i of lifted) for (const k of cellsOf(placedFree[i], dy)) {
      if (mine.has(k)) return null;
      const o = occ.get(k); if (o !== undefined && !lifted.has(o)) return null;
    }
    return { ids: [...lifted].sort((a, c) => a - c), dy };
  }
  function moveBy(ids, dy) {
    ids.forEach(i => {
      const q = placedFree[i]; q.y += dy;
      const g = solid.children.find(o => o.userData.b === q);
      if (g) { const k = anims.findIndex(a => a.g === g); if (k >= 0) anims.splice(k, 1); placeAt(g, q.x, q.y, q.z); }
    });
  }
  const pieceOf = (o) => { for (; o; o = o.parent) if (o.userData && o.userData.b && o.parent === solid) return o.userData.b; return null; };
  // Level (in plates) a new piece of height h should sit at for this tap.
  function levelFor(hit, h) {
    const q = pieceOf(hit.object);
    if (!q) return 1;                                   // the baseplate
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    const top = q.y + partOf(q.p).h;
    if (n.y > 0.5 || hit.point.y > top * PLATE - 0.04) return top;   // on top of it (a stud's side counts as its top)
    if (n.y < -0.5) return Math.max(1, q.y - h);        // tapped its underside: go under
    return q.y;                                         // tapped a side: same level, beside it
  }
  function restLevel(b) {
    let y = 1;
    placedFree.forEach(q => { if (overlapXZ(b, q)) y = Math.max(y, q.y + partOf(q.p).h); });
    return y;
  }
  function candidate(point, y) {
    const it = inv.get(selected), p = partOf(it.p), { fw, fd } = footprint(p, previewRot);
    const x = THREE.MathUtils.clamp(Math.round(point.x - fw / 2), 0, plateN + BENCH - fw);
    const z = THREE.MathUtils.clamp(Math.round(point.z - fd / 2), 0, plateN - fd);
    return onJumper({ p: it.p, c: it.c, x, y: Math.max(1, y), z, r: previewRot }, point.x - fw / 2, point.z - fd / 2);
  }
  // Jumper plates have their stud in the middle, between the grid's studs. A piece put on
  // one's top centres one of its cells on that stud, half a stud off the grid.
  // rx, rz: where the piece's corner would be before snapping to the grid.
  const isJumper = id => /\(Jumper|Jumper\)|Jumper Plate|Arch 1 x 2 Jumper/i.test(partOf(id).name);
  function jumperStuds(q) {
    const { fw, fd } = footprint(partOf(q.p), q.r), cx = q.x + fw / 2, cz = q.z + fd / 2;
    if (!/^(34103|65509)$/.test(String(q.p))) return [[cx, cz]];        // two studs, a stud apart
    return fw >= fd ? [[cx - 0.5, cz], [cx + 0.5, cz]] : [[cx, cz - 0.5], [cx, cz + 0.5]];
  }
  function onJumper(b, rx, rz) {
    const { fw, fd } = footprint(partOf(b.p), b.r);
    let best = null, bd = Infinity;
    for (const q of placedFree) {
      const top = q.y + partOf(q.p).h;
      if (q === moving || !isJumper(q.p) || top > b.y) continue;          // (below the piece: it can drop onto it)
      for (const [sx, sz] of jumperStuds(q)) {
        const ax = sx - 0.5, az = sz - 0.5;                               // a cell centred on the stud starts here
        if (Number.isInteger(ax) && Number.isInteger(az)) continue;       // already on the grid
        const d = Math.hypot(rx + fw / 2 - sx, rz + fd / 2 - sz);
        if (d > Math.max(fw, fd) / 2 + 0.6 || d >= bd) continue;           // only when the piece is over that stud
        const x = ax + THREE.MathUtils.clamp(Math.round(rx - ax), 1 - fw, 0), z = az + THREE.MathUtils.clamp(Math.round(rz - az), 1 - fd, 0);
        if (x < 0 || z < 0 || x + fw > plateN + BENCH || z + fd > plateN) continue;
        const to = { ...b, x, z, y: top };
        if (restLevel(to) !== top) continue;                                // something else is in the way
        best = to; bd = d;
      }
    }
    return best || b;
  }
  function showPreview(b) {
    const o = preview && preview.userData.b;
    if (!(o && o.p === b.p && o.c === b.c && o.r === b.r)) {
      if (preview) scene.remove(preview);
      preview = makePiece(b.p, b.c, { rot: b.r, ghost: true });
      scene.add(preview);
    }
    placeAt(preview, b.x, b.y, b.z);
    preview.updateMatrixWorld(true);          // so a press can grab it before the next frame
    preview.userData.b = b;
    tools.querySelector('[data-a=place]').disabled = false;
    tools.querySelector('[data-a=down]').disabled = b.y <= 1;
    tools.querySelector('[data-a=up]').disabled = false;
    const plan = liftPlan(b);
    ui.callout(!plan ? `<span class="grow">No room there. Try another spot or level.</span>`
      : plan.ids.length ? `<span class="grow"><b>Place</b> slides it underneath and lifts ${plan.ids.length} piece${plan.ids.length > 1 ? 's' : ''} above it.</span>`
      : `<span class="grow">Drag the ghost to move it, <b>▲ ▼</b> to change the level, then <b>Place</b>.</span>`);
  }
  function clearPreview() {
    if (preview) scene.remove(preview); preview = null;
    tools.querySelectorAll('[data-a=place],[data-a=up],[data-a=down]').forEach(b => b.disabled = true);
  }
  function freeTools() {
    ui.status(`Free build · ${placedFree.length} placed`);
    ui.callout(selected ? `<span class="grow">Tap where the piece should go, then drag it into place. Use <b>▼</b> to slide it under other pieces.</span>`
      : `<span class="grow">Pick a piece from the tray.</span>`);
    if (moving) ui.callout(`<span class="grow">Drag the piece to its new spot, then <b>Place</b>. <b>Cancel</b> puts it back.</span>`);
    else if (!selected && placedFree.length) ui.callout(`<span class="grow">Pick a piece from the tray, or tap a placed piece to move it. Build small parts on the tan workbench, then tap one and <b>Move together</b>.</span>`);
    tools.innerHTML = '<button data-a="rot">⟳</button><button data-a="up" disabled>▲</button><button data-a="down" disabled>▼</button>' +
      (moving || gmove ? '<button data-a="cancel">✕ Cancel</button>' : '<button data-a="undo">↶ Undo</button>') + '<button data-a="place" class="primary" disabled>Place</button>';
    const u = tools.querySelector('[data-a=undo]'); if (u) u.disabled = !placedFree.length;
  }
  function nudge(dy) {
    if (!preview) return;
    const b = { ...preview.userData.b, y: Math.max(1, preview.userData.b.y + dy) };
    showPreview(b);
  }
  function placeFree() {
    if (!preview) return;
    const b = preview.userData.b;
    const plan = liftPlan(b);
    if (!plan) { sound('bad'); ui.toast('No room there'); return; }
    clearPreview();
    if (plan.ids.length) { moveBy(plan.ids, plan.dy); b.lift = plan; ui.toast(`Lifted ${plan.ids.length} piece${plan.ids.length > 1 ? 's' : ''} to fit it under`); }
    const fresh = !moving;      // a new piece from the tray, not one being moved
    moving = null;
    placedFree.push(b); use(b.p, b.c); addSolid(b, true); rebuildOcc(); sound('snap');
    prog.free = placedFree; ui.save();
    if (left(selected) <= 0) selected = null;
    renderTray(); freeTools();
    if (fresh) isteps?.placed(key(b.p, b.c));
  }
  function undoFree() {
    const last = placedFree[placedFree.length - 1];
    if (last?.grp) {             // a group move: take the whole group back to where it was
      takeOffMany(placedFree.filter(q => q.grp === last.grp));
      (last.from || []).forEach(q => { placedFree.push(q); use(q.p, q.c); addSolid(q, false); });
      rebuildOcc(); prog.free = placedFree; ui.save(); renderTray(); freeTools(); ui.toast('Moved back');
      return;
    }
    const b = placedFree.pop(); if (!b) return;
    const g = solid.children.find(o => o.userData.b === b); if (g) solid.remove(g);
    if (b.lift) moveBy(b.lift.ids, -b.lift.dy);
    used.set(key(b.p, b.c), used.get(key(b.p, b.c)) - 1);
    rebuildOcc(); prog.free = placedFree; ui.save(); renderTray(); freeTools();
    isteps?.unplaced(key(b.p, b.c));
  }

  // ---- tap a placed piece: highlight it, show its number, move it or take it off ----
  let picked = null, moving = null;   // picked: { b, g, mats, edges }; moving: the record being moved
  const outlineMat = new THREE.LineBasicMaterial({ color: 0xffd23c, depthTest: false, transparent: true, opacity: 0.95 });
  const meshOf = b => solid.children.find(o => o.userData.b === b);
  // tapping the card takes another of the same piece from the tray
  const callEl = document.querySelector('#callout');
  function onCardTap() {
    if (!picked) return;
    const k = key(picked.b.p, picked.b.c), name = `${colorInfo(picked.b.c).name} ${partOf(picked.b.p).name}`;
    if (left(k) <= 0) { sound('bad'); ui.toast(`All of the ${name} pieces are used`); return; }
    unpick();
    if (!guided && moving) cancelMove();
    choose(k); navigator.vibrate?.(10); sound('tick');
    ui.toast(`${name}: tap where it goes`);
  }
  callEl.addEventListener('click', onCardTap);
  function unpick() {
    callEl.classList.remove('tappable');
    if (!picked) return;
    const { b, g, mats, edges } = picked; picked = null;
    g.traverse(o => { if (o.isMesh && mats.has(o)) o.material = mats.get(o); });
    edges.forEach(e => { e.parent?.remove(e); e.geometry.dispose(); });
    placeAt(g, b.x, b.y, b.z);
  }
  async function pickPiece(b) {
    if (gmove) cancelGroup();
    unpick(); clearPreview();
    const g = meshOf(b); if (!g) return;
    // keep its real colour (just a touch brighter) and draw a bright outline around it
    const mats = new Map(), edges = [];
    g.traverse(o => { if (o.isMesh) { mats.set(o, o.material); o.material = o.material.clone(); o.material.emissive = o.material.color.clone().multiplyScalar(0.25); } });
    for (const o of [...mats.keys()]) {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 35), outlineMat);
      e.renderOrder = 2; o.add(e); edges.push(e);
    }
    g.position.y += 0.18;                     // lifts a little off its studs
    picked = { b, g, mats, edges };
    navigator.vibrate?.(10); sound('tick');
    const name = partOf(b.p).name, col = colorInfo(b.c).name;
    const els = await elementsFor(b.p, b.c);
    if (picked?.b !== b) return;
    const num = els[0] || b.p;
    picked.num = num;
    const n = left(key(b.p, b.c));
    ui.callout(`<img class="cimg" src="${picOf(b.p, b.c)}" alt=""><span class="grow"><b>${esc(name)}</b><br><small>${esc(col)} · #${esc(num)}${els.length > 1 ? ' (or ' + els.slice(1, 3).join(', ') + ')' : ''}</small></span>` +
      `<span class="ctake">${n > 0 ? `Take one<br><b>×${n}</b>` : 'None<br>left'}</span>`);
    callEl.classList.add('tappable');
    const pk = key(b.p, b.c);
    if (pics.has(pk)) (scores.has(b.p) ? Promise.resolve({ score: scores.get(b.p) }) : compare(geometryFor(b.p), pics.get(pk))).then(r => {
      if (!scores.has(b.p)) { scores.set(b.p, r.score); saveScores(); }
      if (picked?.b === b && r.score < POOR) callEl.querySelector('.grow small')?.insertAdjacentHTML('afterend', '<small class="cwarn">⚠ Looks different from the manual: tap 🧩 Shape</small>');
    });
    const together = guided ? 0 : groupOf(b).length;
    tools.innerHTML = guided
      ? '<button data-a="more">🔍 Find more</button><button data-a="shape">🧩 Shape</button><button data-a="unpick" class="primary">Done</button>'
      : '<button data-a="move">✋ Move</button>' + (together > 1 ? `<button data-a="gmove">🧱 Move ${together} together</button>` : '') +
        '<button data-a="more">🔍 Find more</button><button data-a="unplace">↩ To tray</button><button data-a="shape">🧩 Shape</button>';
  }
  // take a placed record off the model (indices in later lift records shift down)
  function takeOff(b) { takeOffMany([b]); }
  function takeOffMany(list) {
    for (const b of list) {
      const i = placedFree.indexOf(b); if (i < 0) continue;
      placedFree.splice(i, 1);
      for (const q of placedFree) if (q.lift) q.lift = { dy: q.lift.dy, ids: q.lift.ids.filter(j => j !== i).map(j => j > i ? j - 1 : j) };
      const g = meshOf(b); if (g) solid.remove(g);
      used.set(key(b.p, b.c), used.get(key(b.p, b.c)) - 1);
    }
    rebuildOcc(); prog.free = placedFree; ui.save();
  }

  // ---- move a built-up group (a sub-assembly) as one ----
  let gmove = null;   // { recs: [{p, c, r, dx, dy, dz}], gw, gd, from: the records as they were }
  function groupOf(b) {          // everything joined to b through studs, above or below
    const out = new Set([b]), todo = [b];
    while (todo.length) {
      const a = todo.pop(), h = partOf(a.p).h;
      for (const [x, z] of colsOf(a)) for (const y of [a.y - 1, a.y + h]) {
        const i = occ.get(x + ',' + y + ',' + z), q = i === undefined ? null : placedFree[i];
        if (q && !out.has(q)) { out.add(q); todo.push(q); }
      }
    }
    return [...out];
  }
  const groupRecs = at => gmove.recs.map(q => ({ p: q.p, c: q.c, r: q.r, x: at.x + q.dx, y: at.y + q.dy, z: at.z + q.dz }));
  const groupFits = at => groupRecs(at).every(q => cellsOf(q).every(k => !occ.has(k)));
  function groupRest(at) {      // lowest level where every piece clears what's under it
    let y = 1;
    groupRecs({ ...at, y: 0 }).forEach((q, i) => { y = Math.max(y, restLevel(q) - gmove.recs[i].dy); });
    return y;
  }
  // A group put on jumper plates: one of its bottom pieces centres on a jumper's stud, and the
  // rest come along. rx, rz: where the group's corner would be before snapping to the grid.
  function groupOnJumper(at, rx, rz) {
    let best = null, bd = Infinity;
    for (const q of gmove.recs) {
      if (q.dy !== 0) continue;
      const b = { p: q.p, c: q.c, r: q.r, x: at.x + q.dx, y: at.y, z: at.z + q.dz };
      const s = onJumper(b, rx + q.dx, rz + q.dz);
      if (s === b) continue;
      const to = { x: s.x - q.dx, y: s.y, z: s.z - q.dz }, d = Math.hypot(to.x - rx, to.z - rz);
      if (d < bd && groupFits(to) && groupRest(to) === to.y) { bd = d; best = to; }
    }
    return best || at;
  }
  function startGroupMove() {
    if (!picked || guided) return;
    const grp = groupOf(picked.b); unpick();
    const minX = Math.min(...grp.map(q => q.x)), minY = Math.min(...grp.map(q => q.y)), minZ = Math.min(...grp.map(q => q.z));
    let gw = 0, gd = 0;
    grp.forEach(q => { const { fw, fd } = footprint(partOf(q.p), q.r); gw = Math.max(gw, q.x - minX + fw); gd = Math.max(gd, q.z - minZ + fd); });
    gmove = {
      recs: grp.map(q => ({ p: q.p, c: q.c, r: q.r, dx: q.x - minX, dy: q.y - minY, dz: q.z - minZ })), gw, gd,
      from: grp.map(q => { const o = { ...q }; delete o.lift; delete o.grp; delete o.from; return o; }),
    };
    takeOffMany(grp);
    selected = null; renderTray(); freeTools();
    showGroup({ x: minX, y: minY, z: minZ });
    navigator.vibrate?.(15); sound('tick');
  }
  function showGroup(at) {
    if (!preview?.userData.group) {
      if (preview) scene.remove(preview);
      preview = new THREE.Group(); preview.userData.group = true;
      gmove.recs.forEach(q => { const g = makePiece(q.p, q.c, { rot: q.r, ghost: true }); placeAt(g, q.dx, q.dy, q.dz); preview.add(g); });
      scene.add(preview);
    }
    preview.position.set(at.x, at.y * PLATE, at.z);
    preview.updateMatrixWorld(true);
    preview.userData.b = { x: at.x, y: at.y, z: at.z };
    tools.querySelector('[data-a=place]').disabled = false;
    tools.querySelector('[data-a=up]').disabled = false;
    tools.querySelector('[data-a=down]').disabled = at.y <= 1;
    ui.callout(groupFits(at)
      ? `<span class="grow">Moving <b>${gmove.recs.length} pieces</b> together: drag them, <b>⟳</b> to turn, <b>▲ ▼</b> for the level, then <b>Place</b>.</span>`
      : `<span class="grow">Something is in the way. Drag it somewhere else or raise it with <b>▲</b>.</span>`);
  }
  function rotateGroup() {
    const at = preview.userData.b;
    gmove.recs = gmove.recs.map(q => {      // a quarter turn of the whole group, the same way single pieces turn
      const { fd } = footprint(partOf(q.p), q.r);
      return { ...q, dx: gmove.gd - (q.dz + fd), dz: q.dx, r: (q.r + 1) % 4 };
    });
    [gmove.gw, gmove.gd] = [gmove.gd, gmove.gw];
    scene.remove(preview); preview = null;
    const x = Math.min(at.x, plateN + BENCH - gmove.gw), z = Math.min(at.z, plateN - gmove.gd);
    showGroup({ x, z, y: Math.max(at.y, groupRest({ x, z })) });
  }
  function placeGroup() {
    const at = preview.userData.b;
    if (!groupFits(at)) { sound('bad'); ui.toast('Something is in the way'); return; }
    const id = Date.now(), recs = groupRecs(at);
    recs.forEach(q => { q.grp = id; });
    recs[recs.length - 1].from = gmove.from;    // so Undo can put the group back
    gmove = null; clearPreview();
    recs.forEach(q => { placedFree.push(q); use(q.p, q.c); addSolid(q, true); });
    rebuildOcc(); sound('snap'); navigator.vibrate?.(20);
    prog.free = placedFree; ui.save(); renderTray(); freeTools();
  }
  function cancelGroup() {
    if (!gmove) return;
    const from = gmove.from; gmove = null; clearPreview();
    from.forEach(q => { placedFree.push(q); use(q.p, q.c); addSolid(q, false); });
    rebuildOcc(); prog.free = placedFree; ui.save(); renderTray(); freeTools();
  }
  // a piece moved on its own no longer belongs to a group move that Undo could reverse
  const ungroup = id => { if (id) placedFree.forEach(q => { if (q.grp === id) { delete q.grp; delete q.from; } }); };
  function startMove() {
    if (!picked || guided) return;
    const b = picked.b; unpick(); ungroup(b.grp);
    takeOff(b);
    moving = { ...b }; delete moving.lift;
    selected = key(b.p, b.c); previewRot = b.r;
    renderTray(); freeTools();
    showPreview({ p: b.p, c: b.c, x: b.x, y: b.y, z: b.z, r: b.r });
  }
  function cancelMove() {        // put it back where it was
    if (!moving) return;
    const b = moving; moving = null; clearPreview();
    placedFree.push(b); use(b.p, b.c); addSolid(b, false); rebuildOcc();
    prog.free = placedFree; ui.save();
    selected = null; renderTray(); freeTools();
  }

  function onSelect() {
    if (guided) unpick();
    isteps?.redraw();
    tray.querySelectorAll('.bin').forEach(el => el.classList.remove('sel'));
    renderTray();
    if (guided) {
      ghosts.children.forEach(g => {
        g.userData.match = selected && key(g.userData.b.p, g.userData.b.c) === selected;
        const m = materialFor(g.userData.b.c, { ghost: true });
        g.children[0].material = g.userData.match ? m.clone() : m;
      });
    } else { if (gmove) cancelGroup(); unpick(); if (moving) { const m = moving; moving = null; if (selected !== key(m.p, m.c)) ui.toast('Moved piece went back to the tray'); } clearPreview(); freeTools(); }
  }

  tools.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'hint') {
      const g = ghosts.children[0]; if (!g) return;
      selected = key(g.userData.b.p, g.userData.b.c); onSelect();
      revealInTray(selected);
      ui.toast(`${colorInfo(g.userData.b.c).name} ${partOf(g.userData.b.p).name}`);
    } else if (a === 'restart') {
      ui.ask('Take the model apart and start the build again?').then(ok => { if (ok) { prog.step = 0; prog.stepPlaced = []; ui.save(); ui.reopen(); } });
    } else if (a === 'free') { prog.freeBuild = true; prog.free = []; ui.save(); ui.reopen(); }
    else if (a === 'exit') onExit();
    else if (a === 'rot' && gmove && preview) rotateGroup();
    else if (a === 'rot') { previewRot = (previewRot + 1) % 4; if (preview) { const b = preview.userData.b; showPreview(candidate(new THREE.Vector3(b.x + 0.5, 0, b.z + 0.5), b.y)); } }
    else if ((a === 'up' || a === 'down') && gmove && preview) { const at = preview.userData.b; showGroup({ ...at, y: Math.max(1, at.y + (a === 'up' ? 1 : -1)) }); }
    else if (a === 'up') nudge(1);
    else if (a === 'down') nudge(-1);
    else if (a === 'place') gmove ? placeGroup() : placeFree();
    else if (a === 'undo') undoFree();
    else if (a === 'cancel') gmove ? cancelGroup() : cancelMove();
    else if (a === 'move') startMove();
    else if (a === 'gmove') startGroupMove();
    else if (a === 'shape') { const b = picked?.b; if (b) openFixer(key(b.p, b.c)); }
    else if (a === 'more') { const n = picked?.num; if (n) openFind(String(n)); }
    else if (a === 'unplace') { const b = picked?.b; if (!b) return; unpick(); ungroup(b.grp); takeOff(b); sound('tick'); ui.toast('Back in the tray'); renderTray(); freeTools(); }
    else if (a === 'unpick') { unpick(); if (guided) showStep(); else freeTools(); }
  });

  // taps on the 3D view (drags orbit the camera)
  let down = null;
  let drag = null, press = null;
  const solidAt = (x, y) => { const h = pick(x, y, [solid])[0]; return h ? pieceOf(h.object) : null; };
  const onDown = e => {
    down = { x: e.clientX, y: e.clientY };
    clearTimeout(press?.t); press = null;
    // pressing the highlighted piece and dragging moves it straight away
    if (!guided && picked && solidAt(e.clientX, e.clientY) === picked.b) {
      startMove();
    } else {
      // press and hold a placed piece to pick it up, even while a tray piece is selected
      const b = !drag && solidAt(e.clientX, e.clientY);
      if (b) press = { b, t: setTimeout(() => { if (press?.b === b) { press = null; down = null; pickPiece(b); } }, 420) };
    }
    if (guided || !preview || !pick(e.clientX, e.clientY, [preview]).length) return;
    clearTimeout(press?.t); press = null;
    const b = preview.userData.b, y0 = b.y * PLATE, pt = rayToPlane(e.clientX, e.clientY, y0);
    if (!pt) return;
    drag = { y0, y: b.y, dx: b.x - pt.x, dz: b.z - pt.z, id: e.pointerId };
    controls.enabled = false;                 // don't spin the camera while dragging
    stage.canvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = e => {
    if (press && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) { clearTimeout(press.t); press = null; }
    if (!drag || e.pointerId !== drag.id || !preview) return;
    const pt = rayToPlane(e.clientX, e.clientY, drag.y0); if (!pt) return;
    const o = preview.userData.b;
    if (gmove) {
      const x = THREE.MathUtils.clamp(Math.round(pt.x + drag.dx), 0, plateN + BENCH - gmove.gw);
      const z = THREE.MathUtils.clamp(Math.round(pt.z + drag.dz), 0, plateN - gmove.gd);
      const rest = groupRest({ x, z });       // keep its level if it fits there (to slide under), else sit on top
      const at = groupOnJumper({ x, z, y: drag.y < rest && groupFits({ x, z, y: drag.y }) ? drag.y : rest }, pt.x + drag.dx, pt.z + drag.dz);
      if (at.x === o.x && at.z === o.z && at.y === o.y) return;
      showGroup(at);
      return;
    }
    const { fw, fd } = footprint(partOf(o.p), o.r);
    const x = THREE.MathUtils.clamp(Math.round(pt.x + drag.dx), 0, plateN + BENCH - fw);
    const z = THREE.MathUtils.clamp(Math.round(pt.z + drag.dz), 0, plateN - fd);
    if (x === o.x && z === o.z) return;
    let b = { ...o, x, z };
    b.y = Math.min(drag.y, restLevel(b));     // keep its level (so it can slide under), but never float
    b = onJumper(b, pt.x + drag.dx, pt.z + drag.dz);
    if (b.x === o.x && b.z === o.z && b.y === o.y) return;
    showPreview(b);
  };
  const endDrag = () => { if (drag) { drag = null; controls.enabled = true; down = null; } };
  const onUp = e => {
    clearTimeout(press?.t); press = null;
    if (drag) { endDrag(); return; }
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) { down = null; return; }
    down = null;
    if (picked) { const b = solidAt(e.clientX, e.clientY); if (b && b !== picked.b) pickPiece(b); else { unpick(); guided ? showStep() : freeTools(); } return; }
    if (guided) {
      const hit = pick(e.clientX, e.clientY, ghosts.children)[0];
      if (!hit) { const b = solidAt(e.clientX, e.clientY); if (b) pickPiece(b); return; }
      let g = hit.object; while (g.parent !== ghosts) g = g.parent;
      const k = key(g.userData.b.p, g.userData.b.c);
      if (selected === k) placeGhost(g);
      else {
        sound('bad');
        ui.toast(selected ? 'Not that piece — look again' : `Find the ${colorInfo(g.userData.b.c).name} ${partOf(g.userData.b.p).name} in your tray`);
      }
    } else if (gmove) {
      if (preview && pick(e.clientX, e.clientY, [preview]).length) return;   // only Place places
      const hit = pick(e.clientX, e.clientY, [base, solid])[0]; if (!hit) return;
      const x = THREE.MathUtils.clamp(Math.round(hit.point.x - gmove.gw / 2), 0, plateN + BENCH - gmove.gw);
      const z = THREE.MathUtils.clamp(Math.round(hit.point.z - gmove.gd / 2), 0, plateN - gmove.gd);
      showGroup(groupOnJumper({ x, z, y: groupRest({ x, z }) }, hit.point.x - gmove.gw / 2, hit.point.z - gmove.gd / 2));
    } else if (!selected || (moving && !preview)) {
      const b = solidAt(e.clientX, e.clientY); if (b) pickPiece(b);
    } else if (selected) {
      const targets = [base, solid, ...(preview ? [preview] : [])];
      const hit = pick(e.clientX, e.clientY, targets)[0];
      if (!hit) return;
      if (preview && isIn(hit.object, preview)) return;   // only the Place button places
      const h = partOf(inv.get(selected).p).h;
      const pt = hit.point.clone();
      const tq = pieceOf(hit.object);
      if (hit.face && tq) {   // side tap: step out beside the piece (not a stud's side: that's its top)
        const nrm = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        if (Math.abs(nrm.y) < 0.5 && hit.point.y <= (tq.y + partOf(tq.p).h) * PLATE - 0.04) {
          const { fw, fd } = footprint(partOf(inv.get(selected).p), previewRot);
          nrm.setY(0).normalize();
          pt.x += nrm.x * (fw / 2 + 0.01); pt.z += nrm.z * (fd / 2 + 0.01);
        }
      }
      showPreview(candidate(pt, levelFor(hit, h)));
    }
  };
  const isIn = (o, root) => { for (; o; o = o.parent) if (o === root) return true; return false; };
  stage.canvas.addEventListener('pointerdown', onDown, true);
  stage.canvas.addEventListener('pointermove', onMove);
  stage.canvas.addEventListener('pointerup', onUp);
  stage.canvas.addEventListener('pointercancel', endDrag);

  // ---- restore saved progress ----
  if (guided) {
    for (let s = 0; s < Math.min(step, set.steps.length); s++) set.steps[s].forEach(b => { addSolid(b); use(b.p, b.c); });
    if (step < set.steps.length) set.steps[step].forEach((b, i) => { if (placedNow.has(i)) { addSolid(b); use(b.p, b.c); } });
    renderTray(); showStep();
  } else {
    placedFree.forEach(b => { addSolid(b); use(b.p, b.c); });
    rebuildOcc(); renderTray(); freeTools();
  }

  // =============== the manual's steps, for imported sets ===============
  // A bar over the tray: the step's number and the pieces its parts box asks for (read from
  // the manual by steps.js). Tap a piece to take it from the tray; placing it ticks it off,
  // and a finished step moves on to the next. Hidden or shown again from the ⋯ menu.
  if (!guided && set.imported) isteps = manualSteps();
  function manualSteps() {
    const st = prog.ist ||= { i: 0, got: {} };
    const bar = document.createElement('div'); bar.className = 'stepbar'; bar.hidden = true;
    ui.bottom.prepend(bar);
    let idx = null, parts = null, pics = {}, msg = '', gone = false, advance = 0;
    const got = () => (st.got[st.i] ||= {});
    const doneAll = () => !!parts?.length && parts.every(m => (got()[key(m.p, m.c)] || 0) >= m.qty);
    const relayout = () => dispatchEvent(new Event('resize'));
    function draw() {
      if (gone) return;
      bar.hidden = !!st.off;
      if (st.off) { relayout(); return; }
      if (!idx) { bar.innerHTML = `<div class="sbhead"><span class="grow sbnote">${esc(msg)}</span></div>`; relayout(); return; }
      const s = idx.steps[st.i], last = idx.steps[idx.steps.length - 1].n;
      const chips = parts === null ? '<span class="sbnote">Reading this step’s pieces…</span>'
        : !parts.length ? '<span class="sbnote">No parts box found for this step. Use the manual.</span>'
        : parts.map(m => {
          const k = key(m.p, m.c), n = got()[k] || 0, done = n >= m.qty, name = `${colorInfo(m.c).name} ${partOf(m.p).name}`;
          return `<button class="schip${done ? ' done' : ''}${inv.has(k) ? '' : ' odd'}${selected === k ? ' sel' : ''}" data-k="${esc(k)}" title="${esc(name)}">` +
            `<img src="${pics[m.el] || picOf(m.p, m.c)}" alt="${esc(name)}"><em>${done ? '✓' : `${n}/${m.qty}`}</em>${m.sure ? '' : '<i>?</i>'}</button>`;
        }).join('');
      bar.innerHTML = `<div class="sbhead"><button data-s="prev" aria-label="Previous step"${st.i ? '' : ' disabled'}>‹</button>` +
        `<b class="grow">Step ${s.n} <small>of ${last}</small></b><button data-s="book">📖 p${s.page}</button>` +
        `<button data-s="next" aria-label="Next step"${st.i < idx.steps.length - 1 ? '' : ' disabled'}>›</button>` +
        `<button data-s="hide" aria-label="Hide the steps">✕</button></div><div class="schips">${chips}</div>`;
      relayout();
    }
    async function showParts() {
      parts = null; draw();
      const i = st.i, p = await stepParts(set.id, i);
      if (gone || i !== st.i) return;
      parts = p || []; draw();
      readAhead(set.id, i + 1);
      if (manualOpen(set.id)) showManualPage(set.id, idx.steps[i].page);
    }
    function go(d) {
      clearTimeout(advance);
      st.i = Math.max(0, Math.min(idx.steps.length - 1, st.i + d)); ui.save(); showParts();
    }
    bar.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !idx) return;
      if (b.dataset.s === 'prev') go(-1);
      else if (b.dataset.s === 'next') go(1);
      else if (b.dataset.s === 'book') showManualPage(set.id, idx.steps[st.i].page, true);
      else if (b.dataset.s === 'hide') { st.off = true; ui.save(); draw(); ui.toast('Steps hidden. Show them again from the ⋯ menu'); }
      else if (b.dataset.k) {
        const k = b.dataset.k, m = parts.find(q => key(q.p, q.c) === k), name = `${colorInfo(m.c).name} ${partOf(m.p).name}`;
        if (!inv.has(k)) ui.toast(`${name} isn’t in this set’s list. Tap the piece in the manual to check it`);
        else if (left(k) <= 0) ui.toast(`${name}: all of them are used`);
        else { choose(k); draw(); }
      }
    });
    (async () => {
      if (!(await manualDoc(set.id)) || gone) { bar.remove(); isteps = null; return; }
      msg = 'Reading the manual’s steps…'; draw();
      idx = await stepIndex(set.id, (n, of) => { if (n % 10 === 0) { msg = `Reading the manual’s steps… ${Math.round(n / of * 100)}%`; idx || draw(); } });
      if (gone) return;
      if (!idx?.steps.length) { bar.remove(); isteps = null; relayout(); return; }
      st.i = Math.min(st.i, idx.steps.length - 1);
      pics = (await partPictures(set.id)) || {};
      if (!gone) showParts();
    })();
    return {
      placed(k) {
        const m = parts?.find(q => key(q.p, q.c) === k);
        if (!m || (got()[k] || 0) >= m.qty) return;
        got()[k] = (got()[k] || 0) + 1; ui.save(); draw();
        if (doneAll()) {
          ui.toast(`Step ${idx.steps[st.i].n} done ✓`);
          const i = st.i;
          advance = setTimeout(() => { if (!gone && st.i === i && doneAll() && i < idx.steps.length - 1) go(1); }, 1100);
        }
      },
      unplaced(k) { if (got()[k] > 0) { got()[k]--; ui.save(); draw(); } },
      redraw: draw,
      cleanup() { gone = true; clearTimeout(advance); bar.remove(); },
    };
  }

  return () => {
    closed = true;
    callEl.removeEventListener('click', onCardTap); callEl.classList.remove('tappable');
    removeEventListener('bb:find', onManualFind); closeFind();
    stage.canvas.removeEventListener('pointerdown', onDown, true);
    stage.canvas.removeEventListener('pointermove', onMove);
    stage.canvas.removeEventListener('pointerup', onUp);
    stage.canvas.removeEventListener('pointercancel', endDrag);
    controls.enabled = true;
    benchBtn?.cleanup(); isteps?.cleanup();
  };
}
