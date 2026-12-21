// Phase 1: a messy pile on the table. Drag each piece into the bin of its colour
// (or tap a piece, then tap a bin). Big sets arrive in batches so phones stay smooth.
import * as THREE from 'three';
import { stage, newScene, pick, rayToPlane, sound } from './stage.js';
import { makePiece, footprint, colorInfo, PLATE } from './bricks.js';
import { inventoryOf } from './sets.js';

const BATCH = 40;

export function startSort({ set, prog, ui, onDone }) {
  const scene = newScene(0x33302c);
  const instances = [];
  for (const it of inventoryOf(set)) for (let i = 0; i < it.qty; i++) instances.push({ uid: instances.length, p: it.p, c: Number(it.c) });
  const sorted = new Set(prog.sorted || []);
  // Parts lists come grouped by colour: shuffle (seeded by the set, so batches survive a reload)
  // so every batch is a real mix to sort.
  let seed = [...set.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5 >>> 0) / 4294967296);
  const mixed = [...instances];
  for (let i = mixed.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
  const colors = [...new Set(instances.map(i => i.c))];
  const totalOf = c => instances.filter(i => i.c === c).length;
  const doneOf = c => instances.filter(i => i.c === c && sorted.has(i.uid)).length;

  // ---- bins ----
  ui.bottom.innerHTML = '<div class="row bins"></div>';
  const binRow = ui.bottom.querySelector('.bins');
  const bins = new Map();
  for (const c of colors) {
    const ci = colorInfo(c), el = document.createElement('div');
    el.className = 'bin'; el.dataset.color = c;
    el.innerHTML = `<div class="sw" style="background:${ci.hex}"></div><div class="ct"></div><div class="nm">${ci.name}</div>`;
    el.addEventListener('click', () => { if (selected) trySort(selected, c); });
    binRow.appendChild(el);
    bins.set(c, el);
  }
  const refreshBins = () => {
    for (const [c, el] of bins) {
      const d = doneOf(c), t = totalOf(c);
      el.querySelector('.ct').textContent = `${d}/${t}`;
      el.classList.toggle('full', d === t);
    }
    ui.status(`Sorting by colour · ${sorted.size}/${instances.length} sorted`);
  };

  // ---- table and pile ----
  let pile = [], table = null;
  function dealBatch() {
    pile.forEach(h => scene.remove(h));
    pile = [];
    const todo = mixed.filter(i => !sorted.has(i.uid)).slice(0, BATCH);
    const side = THREE.MathUtils.clamp(Math.sqrt(todo.length * 7) + 4, 9, 24);
    if (table) scene.remove(table);
    table = new THREE.Mesh(new THREE.BoxGeometry(side + 2, 0.6, side * 1.3 + 2),
      new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.8 }));
    table.position.y = -0.3; table.receiveShadow = true;
    scene.add(table);
    const placed = [];
    for (const inst of todo) {
      const piece = makePiece(inst.p, inst.c, { rot: 0 });
      const { fw, fd } = footprint(piece.userData.part, 0);
      piece.position.set(-fw / 2, 0, -fd / 2);
      const holder = new THREE.Group();
      holder.add(piece);
      holder.userData = { inst, radius: Math.hypot(fw, fd) / 2, h: piece.userData.part.h * PLATE };
      holder.rotation.y = Math.random() * Math.PI * 2;
      let best = null;
      for (let tries = 0; tries < 60 && !best; tries++) {
        const x = (Math.random() - 0.5) * (side - 2), z = (Math.random() - 0.5) * (side * 1.3 - 2);
        if (placed.every(o => Math.hypot(o.x - x, o.z - z) > o.r + holder.userData.radius)) best = { x, z, y: 0 };
      }
      if (!best) { // no free spot: rest it on top of something
        const o = placed[Math.floor(Math.random() * placed.length)];
        best = { x: o.x + (Math.random() - 0.5), z: o.z + (Math.random() - 0.5), y: o.y + o.h + 0.05 };
      }
      holder.position.set(best.x, best.y, best.z);
      holder.userData.home = holder.position.clone();
      placed.push({ ...best, r: holder.userData.radius, h: holder.userData.h });
      scene.add(holder);
      pile.push(holder);
    }
    // fit the table between the top bar and the bins
    const cam = stage.camera, W = side + 2, D = side * 1.3 + 2;
    const vfov = THREE.MathUtils.degToRad(cam.fov), hfov = 2 * Math.atan(Math.tan(vfov / 2) * cam.aspect);
    const binsH = ui.bottom.offsetHeight || 120, usable = 1 - (binsH + 70) / innerHeight;
    const dist = Math.max((W / 2) / Math.tan(hfov / 2), (D / 2) / Math.tan(vfov * usable / 2)) * 1.08;
    const dir = new THREE.Vector3(0, 0.9, 0.45).normalize();
    const shift = D * (binsH - 70) / innerHeight * 0.9;   // nudge the table up, away from the bins
    cam.position.copy(dir.multiplyScalar(dist)).add(new THREE.Vector3(0, 0, shift));
    cam.lookAt(0, 0, shift);
    stage.sun.position.set(6, 24, 10);
  }

  // ---- interaction ----
  let drag = null, selected = null;
  const canvas = stage.canvas;
  function select(h) {
    if (selected) { selected.scale.setScalar(1); selected.position.y = selected.userData.home.y; }
    selected = h;
    bins.forEach(el => el.classList.remove('sel'));
    if (h) { h.scale.setScalar(1.12); h.position.y = h.userData.home.y + 0.6; }
  }
  function binAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.('.bin');
    return el && bins.has(Number(el.dataset.color)) ? el : null;
  }
  let wrongStreak = 0;
  function trySort(h, c) {
    const bin = bins.get(c), { inst } = h.userData;
    bin.classList.remove('pop', 'shake'); void bin.offsetWidth;
    if (inst.c === c) {
      wrongStreak = 0;
      sorted.add(inst.uid);
      prog.sorted = [...sorted]; ui.save();
      scene.remove(h); pile = pile.filter(o => o !== h);
      if (selected === h) selected = null;
      bin.classList.add('pop'); sound('snap');
      refreshBins();
      if (sorted.size === instances.length) { sound('win'); onDone(); }
      else if (!pile.length) { ui.toast('Next batch!'); dealBatch(); }
    } else {
      bin.classList.add('shake'); sound('bad');
      if (++wrongStreak >= 2) ui.toast(`That one is ${colorInfo(inst.c).name}`);
      h.position.copy(h.userData.home);
      select(null);
    }
  }

  const onDown = (e) => {
    const hit = pick(e.clientX, e.clientY, pile)[0];
    if (!hit) { select(null); return; }
    let h = hit.object; while (!pile.includes(h)) h = h.parent;
    drag = { h, x0: e.clientX, y0: e.clientY, moved: false };
    canvas.setPointerCapture(e.pointerId);
  };
  let hoverBin = null;
  const onMove = (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8) return;
    if (!drag.moved) { drag.moved = true; select(null); }
    const p = rayToPlane(e.clientX, e.clientY, 2.5);
    if (p) drag.h.position.set(p.x, 2.5, p.z);
    const b = binAt(e.clientX, e.clientY);
    if (b !== hoverBin) { hoverBin?.classList.remove('hover'); b?.classList.add('hover'); hoverBin = b; }
  };
  const onUp = (e) => {
    if (!drag) return;
    const { h, moved } = drag; drag = null;
    hoverBin?.classList.remove('hover'); hoverBin = null;
    if (!moved) { select(selected === h ? null : h); return; }
    const b = binAt(e.clientX, e.clientY);
    if (b) trySort(h, Number(b.dataset.color));
    else { // dropped back on the table
      const p = rayToPlane(e.clientX, e.clientY, 0) || h.userData.home;
      h.position.set(p.x, 0, p.z);
      h.userData.home = h.position.clone();
    }
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  refreshBins();
  dealBatch();
  ui.callout(null);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
  };
}
