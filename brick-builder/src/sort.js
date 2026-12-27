// Phase 1: a messy pile on the table, full screen. Bricks are real physics bodies:
// each batch is dumped onto the table as a tumbling heap. Coloured trays sit in front
// of the table: pick a piece up (it floats above the heap) and drop or toss it into
// the tray of its colour. The wrong tray throws it back. Tap a piece, then a tray,
// works too. Hold a piece to see its colour.
// Big sets arrive in batches of a few colours so the trays fit on a phone.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { stage, newScene, pick, rayToPlane, sound, clack } from './stage.js';
import { makePiece, footprint, colorInfo, PLATE, partDef } from './bricks.js';
import { inventoryOf } from './sets.js';

export const PILE_SIZES = [[40, 'Small'], [100, 'Big'], [200, 'Huge']];   // 400 packed the table and never settled
export const pileSize = () => { const n = +localStorage.getItem('bb.pile.v1'); return PILE_SIZES.some(([v]) => v === n) ? n : 40; };
export const setPileSize = n => localStorage.setItem('bb.pile.v1', String(n));
const HOLD_MS = 380;      // press this long without moving to see the colour
const LIFT = 4.2;         // carry height: well above the heap
const MAX_TRAYS = 6;      // colours per batch (2 rows of 3 fit a phone)
const KEEP_IN_TRAY = 5;   // pieces left visible in a tray; older ones sink away
const GRAVITY = -45;      // studs/s²: heavier-feeling than true scale, still readable

export function startSort({ set, prog, ui, onDone }) {
  const scene = newScene(0x33302c);
  const instances = [];
  for (const it of inventoryOf(set)) for (let i = 0; i < it.qty; i++) instances.push({ uid: instances.length, p: it.p, c: Number(it.c) });
  const sorted = new Set(prog.sorted || []), BATCH = pileSize();
  // Parts lists come grouped by colour: shuffle (seeded by the set, so batches survive a reload)
  // so every batch is a real mix to sort.
  let seed = [...set.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5 >>> 0) / 4294967296);
  const mixed = [...instances];
  for (let i = mixed.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
  const colors = [...new Set(instances.map(i => i.c))];
  const totalOf = c => instances.filter(i => i.c === c).length;
  const doneOf = c => instances.filter(i => i.c === c && sorted.has(i.uid)).length;

  // ---- trays (3D, built per batch) + their labels ----
  ui.bottom.hidden = true;                // the sort is full screen
  let trays = [];
  const labels = document.createElement('div');
  labels.className = 'trayLbls';
  document.body.appendChild(labels);
  const refreshBins = () => {
    for (const t of trays) {
      const d = doneOf(t.c), n = totalOf(t.c);
      t.label.querySelector('.ct').textContent = `${d}/${n}`;
      t.label.classList.toggle('full', d === n);
    }
    ui.status(`Sorting by colour · ${sorted.size}/${instances.length} sorted`);
  };
  const flash = (t, cls) => {
    t.label.classList.remove('pop', 'shake'); void t.label.offsetWidth; t.label.classList.add(cls);
    clearTimeout(t.flashT); t.flashT = setTimeout(() => t.label.classList.remove(cls), 500);
  };

  // ---- floating controls: shake button and the colour pop-up ----
  const shakeBtn = document.createElement('button');
  shakeBtn.className = 'shakeBtn'; shakeBtn.textContent = 'Shake';
  document.body.appendChild(shakeBtn);
  const peek = document.createElement('div');
  peek.className = 'peek'; peek.hidden = true;
  document.body.appendChild(peek);
  

  // ---- physics world ----
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, GRAVITY, 0) });
  world.broadphase = new CANNON.NaiveBroadphase();   // sweep-and-prune lost the leftmost trays' floors
  world.allowSleep = true;
  world.solver.iterations = 12;
  const brickMat = new CANNON.Material('brick'), woodMat = new CANNON.Material('wood');
  world.addContactMaterial(new CANNON.ContactMaterial(brickMat, brickMat, { friction: 0.32, restitution: 0.12 }));
  world.addContactMaterial(new CANNON.ContactMaterial(brickMat, woodMat, { friction: 0.45, restitution: 0.18 }));

  let pile = [], settled = [], tableParts = [], W = 10, D = 13;
  const woodLook = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.8 });
  const rimLook = new THREE.MeshStandardMaterial({ color: 0x6b4f35, roughness: 0.75 });
  function addStatic(w, h, d, x, y, z, look) {
    const body = new CANNON.Body({ mass: 0, material: woodMat, shape: new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)) });
    body.position.set(x, y, z); world.addBody(body);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), look);
    mesh.position.set(x, y, z); mesh.receiveShadow = true; mesh.castShadow = look === rimLook;
    scene.add(mesh);
    tableParts.push({ body, mesh });
  }
  function buildTable(n, colorsHere) {
    tableParts.forEach(t => { world.removeBody(t.body); scene.remove(t.mesh); });
    tableParts = [];
    trays.forEach(t => t.label.remove()); trays = [];
    const side = THREE.MathUtils.clamp(Math.sqrt(n * 6) + 4, 9, 30);
    W = side + 2; D = side * 1.15 + 2;
    // trays: one row up to 4, else two rows
    const k = colorsHere.length, cols = k <= 3 ? k : Math.ceil(k / 2), gap = 0.5, TD = 4.6;
    const TW = Math.max(4.6, (W - gap * (cols - 1)) / cols);
    W = Math.max(W, cols * TW + gap * (cols - 1));
    addStatic(W, 0.6, D, 0, -0.3, 0, woodLook);
    const r = 0.5, rh = 1.1;  // a low rim keeps the chaos on the table
    addStatic(W + 2 * r, rh, r, 0, rh / 2 - 0.3, -D / 2 - r / 2, rimLook);
    addStatic(W + 2 * r, rh, r, 0, rh / 2 - 0.3, D / 2 + r / 2, rimLook);
    addStatic(r, rh, D, -W / 2 - r / 2, rh / 2 - 0.3, 0, rimLook);
    addStatic(r, rh, D, W / 2 + r / 2, rh / 2 - 0.3, 0, rimLook);
    colorsHere.forEach((c, i) => {
      const row = k <= 3 ? 0 : Math.floor(i / cols), inRow = k <= 3 ? k : (row ? k - cols : cols), col = k <= 3 ? i : i % cols;
      const rowW = inRow * TW + (inRow - 1) * gap;
      const x = -rowW / 2 + TW / 2 + col * (TW + gap), z = D / 2 + r + 1.2 + TD / 2 + row * (TD + 0.7);
      trays.push(addTray(c, x, z, TW, TD));
    });
    trayZ = trays.length ? Math.max(...trays.map(t => t.z + t.d / 2)) : D / 2;
    fitCamera();
  }
  let trayZ = 0;
  function addTray(c, x, z, w, d) {
    const ci = colorInfo(c), col = new THREE.Color(ci.hex);
    const look = new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, metalness: 0 });
    const floorLook = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.7), roughness: 0.6 });
    const t = { c, x, z, w, d, floorY: -0.2, top: 1.2, meshes: [], items: [] };
    const wall = 0.28, wh = 1.4, y0 = t.floorY;
    const part = (ww, hh, dd, px, py, pz, m) => {
      addStatic(ww, hh, dd, px, py, pz, m);
      const mesh = tableParts[tableParts.length - 1].mesh;
      mesh.castShadow = true; mesh.userData.tray = t; t.meshes.push(mesh);
    };
    part(w, 0.3, d, x, y0 - 0.15, z, floorLook);
    part(w, wh, wall, x, y0 + wh / 2, z - d / 2 + wall / 2, look);
    part(w, wh, wall, x, y0 + wh / 2, z + d / 2 - wall / 2, look);
    part(wall, wh, d - 2 * wall, x - w / 2 + wall / 2, y0 + wh / 2, z, look);
    part(wall, wh, d - 2 * wall, x + w / 2 - wall / 2, y0 + wh / 2, z, look);
    t.top = y0 + wh;
    t.label = document.createElement('div');
    t.label.className = 'trayLbl'; t.label.dataset.color = c;
    const short = ci.name.replace(/^Light\b/, 'Lt').replace(/^Dark\b/, 'Dk').replace(/\bBluish\b/, 'Bl.').replace(/^Trans-/, 'Tr-').replace(/\bMedium\b/, 'Med');
    t.label.innerHTML = `<b title="${ci.name}">${short}</b><span class="ct"></span>`;
    labels.appendChild(t.label);
    return t;
  }
  const trayMeshes = () => trays.flatMap(t => t.meshes);
  function trayAt(x, y) { const hit = pick(x, y, trayMeshes())[0]; return hit ? hit.object.userData.tray : null; }
  function setHover(t) {
    if (t === hoverTray) return;
    hoverTray?.meshes.forEach(m => m.material.emissive?.setHex(0));
    hoverTray?.label.classList.remove('hover');
    t?.meshes.forEach(m => m.material.emissive?.setHex(0x333322));
    t?.label.classList.add('hover');
    hoverTray = t;
  }
  let hoverTray = null;
  function fitCamera() {
    const cam = stage.camera;
    cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
    const xs = [-W / 2 - 0.6, W / 2 + 0.6], zs = [-D / 2 - 0.6, trayZ + 0.3], ys = [0, 1.2];
    const corners = []; for (const x of xs) for (const y of ys) for (const z of zs) corners.push(new THREE.Vector3(x, y, z));
    const dir = new THREE.Vector3(0, 0.9, 0.42).normalize();
    const topLim = 1 - 2 * 84 / innerHeight, botLim = -1 + 2 * 44 / innerHeight;   // header / tray labels
    let tz = (zs[0] + zs[1]) / 2, dist = 30;
    const fits = (dd) => {
      cam.position.copy(dir).multiplyScalar(dd).add(new THREE.Vector3(0, 0, tz)); cam.lookAt(0, 0, tz); cam.updateMatrixWorld();
      let lo = 1, hi = -1, ok = true;
      for (const c of corners) { const v = c.clone().project(cam); lo = Math.min(lo, v.y); hi = Math.max(hi, v.y); if (Math.abs(v.x) > 0.95) ok = false; }
      return { ok: ok && lo >= botLim && hi <= topLim, lo, hi };
    };
    const search = () => { let a = 4, b = 200; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (fits(m).ok) b = m; else a = m; } return b; };
    for (let pass = 0; pass < 6; pass++) {
      dist = search(); const f = fits(dist);
      // recentre: shift the aim so the free space above and below is even
      const off = ((topLim - f.hi) - (f.lo - botLim)) / 2;
      if (Math.abs(off) < 0.01) break;
      tz += off * dist * 0.4;
    }
    dist = search(); fits(dist * 1.02);
    stage.sun.position.set(6, 24, 10 + tz);
  }

  function makeBrick(inst) {
    const piece = makePiece(inst.p, inst.c, { rot: 0 });
    const part = piece.userData.part, { fw, fd } = footprint(part, 0), h = part.h * PLATE;
    piece.position.set(-fw / 2, -h / 2, -fd / 2);   // centre the mesh on the body
    const holder = new THREE.Group();
    holder.add(piece);
    const mass = Math.max(0.15, fw * fd * h * 0.6);
    const body = new CANNON.Body({
      mass, material: brickMat, linearDamping: 0.08, angularDamping: 0.2,
      shape: new CANNON.Box(new CANNON.Vec3(fw / 2 * 0.97, h / 2, fd / 2 * 0.97)),
      sleepSpeedLimit: 0.7, sleepTimeLimit: 0.5,
    });
    body.addEventListener('collide', (e) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (v > 4) clack(Math.min(1, v / 24), mass, e.body.mass === 0);
    });
    holder.userData = { inst, body, mass, h, fw, fd, mesh: piece.children[0] };
    return holder;
  }

  // Tip a batch onto the table: a falling column over the middle, so it lands as a heap.
  function dealBatch() {
    pile.forEach(h => { world.removeBody(h.userData.body); scene.remove(h); });
    pile = [];
    settled.forEach(h => { world.removeBody(h.userData.body); scene.remove(h); }); settled = [];
    sinkers.forEach(s => scene.remove(s.h)); sinkers.length = 0;
    const here = new Set(), todo = [];
    for (const i of mixed) {
      if (sorted.has(i.uid)) continue;
      if (!here.has(i.c)) { if (here.size >= MAX_TRAYS) continue; here.add(i.c); }
      todo.push(i); if (todo.length >= BATCH) break;

    }
    buildTable(todo.length, colors.filter(c => here.has(c)));
    refreshBins();
    // big piles pour in waves of 40, each a falling column over a spot near the middle
    pourTimers.forEach(clearTimeout); pourTimers = []; pendingPour = Math.max(0, Math.ceil(todo.length / 40) - 1);
    const wave = (list, k) => list.forEach((inst, i) => {
      const h = makeBrick(inst), b = h.userData.body;
      const cx = k ? (Math.random() - 0.5) * W * 0.35 : 0, cz = k ? (Math.random() - 0.5) * D * 0.3 : 0;
      const a = Math.random() * Math.PI * 2, r = Math.random() * W * 0.18;
      b.position.set(cx + Math.cos(a) * r, 2 + i * 0.55, cz + Math.sin(a) * r * 1.3);
      b.quaternion.setFromEuler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3);
      b.velocity.set((Math.random() - 0.5) * 6, -4, (Math.random() - 0.5) * 6);
      b.angularVelocity.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
      world.addBody(b); scene.add(h); pile.push(h);
    });
    for (let k = 0; k * 40 < todo.length; k++) {
      const go = () => { wave(todo.slice(k * 40, k * 40 + 40), k); if (k) { pendingPour--; sound('pour'); } };
      if (k) pourTimers.push(setTimeout(go, k * 700)); else go();
    }
    sound('pour');
  }
  let pourTimers = [], pendingPour = 0;

  function shake() {
    for (const h of pile) {
      const b = h.userData.body;
      if (h === drag?.h) continue;
      b.wakeUp();
      b.velocity.set((Math.random() - 0.5) * 9, 8 + Math.random() * 8, (Math.random() - 0.5) * 9);
      b.angularVelocity.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
    }
    navigator.vibrate?.([30, 40, 30]);
    sound('pour');
  }
  shakeBtn.addEventListener('click', shake);

  // ---- frame loop: step physics, carry the dragged piece, sync meshes ----
  let last = performance.now(), stepMs = 0;
  const tmpQ = new THREE.Quaternion(), tiltQ = new THREE.Quaternion(), axis = new THREE.Vector3();
  stage.onFrame = (t) => {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (drag?.moving) carry(dt);
    const t0 = performance.now(); world.step(1 / 60, dt, 4); stepMs = stepMs * 0.95 + (performance.now() - t0) * 0.05;
    for (const h of [...pile]) {
      const b = h.userData.body;
      if (b.position.y < -8) { // fell off somehow: drop it back on the heap
        b.position.set(0, 6, 0); b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
      }
      h.position.copy(b.position);
      h.quaternion.copy(b.quaternion);
      if (h !== drag?.h || !drag.moving) { checkTray(h, t); if (pile.includes(h)) checkStray(h, dt); }
    }
    for (const h of settled) {
      const b = h.userData.body;
      if (b.position.y < -1.5) {   // slipped through a tray floor: put it back in its tray
        const t = trays.find(t => t.items.includes(h));
        if (t) { b.position.set(t.x + (Math.random() - 0.5) * t.w * 0.3, t.top + 0.5, t.z + (Math.random() - 0.5) * t.d * 0.3); b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0); }
      }
      h.position.copy(b.position); h.quaternion.copy(b.quaternion);
    }
    for (let i = sinkers.length - 1; i >= 0; i--) {
      const s = sinkers[i]; s.k = Math.min(1, s.k + dt * 3);
      s.h.scale.setScalar(Math.max(0.01, 1 - s.k));
      s.h.position.lerpVectors(s.from, new THREE.Vector3(s.t.x, s.t.floorY, s.t.z), s.k);
      if (s.k >= 1) { scene.remove(s.h); sinkers.splice(i, 1); }
    }
    for (const tr of trays) {   // keep each label under its tray
      const v = new THREE.Vector3(tr.x, tr.floorY, tr.z + tr.d / 2).project(stage.camera);
      tr.label.style.left = ((v.x + 1) / 2 * innerWidth) + 'px';
      tr.label.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
      const a = new THREE.Vector3(tr.x - tr.w / 2, tr.floorY, tr.z + tr.d / 2).project(stage.camera), e = new THREE.Vector3(tr.x + tr.w / 2, tr.floorY, tr.z + tr.d / 2).project(stage.camera);
      tr.label.style.maxWidth = Math.max(60, (e.x - a.x) / 2 * innerWidth - 4) + 'px';   // never wider than its tray
    }
    if (drag && !peek.hidden) placePeek(drag.cx, drag.cy);
  };

  // The held piece floats above the heap and passes over everything (no collisions).
  // It chases the finger with a spring whose stiffness drops with mass, so big bricks
  // feel heavy, and it swings (tilts) in the direction it's moving.
  function carry(dt) {
    const { h, target } = drag, b = h.userData.body, m = h.userData.mass;
    const k = THREE.MathUtils.clamp(16 / (1 + m * 0.9), 3.5, 16);
    const dx = target.x - b.position.x, dy = target.y - b.position.y, dz = target.z - b.position.z;
    b.velocity.set(dx * k, dy * k, dz * k);
    const speed = Math.hypot(b.velocity.x, b.velocity.z);
    axis.set(b.velocity.z, 0, -b.velocity.x).normalize();
    tiltQ.setFromAxisAngle(speed > 0.01 ? axis : axis.set(1, 0, 0), Math.min(0.55, speed * 0.035) * (speed > 0.01 ? 1 : 0));
    tmpQ.copy(drag.yaw).premultiply(tiltQ);
    const cur = new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w).slerp(tmpQ, Math.min(1, dt * 10));
    b.quaternion.set(cur.x, cur.y, cur.z, cur.w);
    b.angularVelocity.set(0, 0, 0);
  }

  // ---- interaction ----
  let drag = null, selected = null, wrongStreak = 0;
  const canvas = stage.canvas;
  const hidePeek = () => { peek.hidden = true; };
  function showPeek(h, x, y) {
    const { inst } = h.userData, ci = colorInfo(inst.c), part = partDef(inst.p);
    peek.innerHTML = `<span class="sw" style="background:${ci.hex}"></span><span><b>${ci.name}</b><small>${part.name}</small></span>`;
    peek.hidden = false;
    placePeek(x, y);
    navigator.vibrate?.(15);
  }
  function placePeek(x, y) {
    peek.style.left = Math.min(innerWidth - 90, Math.max(90, x)) + 'px';
    peek.style.top = Math.max(70, y - 70) + 'px';
  }
  function highlight(h, on) {
    const mesh = h.userData.mesh;
    if (on) { h.userData.baseMat ??= mesh.material; mesh.material = mesh.material.clone(); mesh.material.emissive = new THREE.Color(0x554400); }
    else if (h.userData.baseMat) mesh.material = h.userData.baseMat;
  }
  function select(h) {
    if (selected) highlight(selected, false);
    selected = h;
    if (h) highlight(h, true);
  }
  function release(h, throwIt) {
    const b = h.userData.body;
    b.type = CANNON.Body.DYNAMIC; b.mass = h.userData.mass; b.updateMassProperties();
    b.collisionFilterMask = -1;
    if (throwIt) { // keep the hand's momentum, capped, so a flick tosses the brick
      const v = b.velocity, s = Math.hypot(v.x, v.y, v.z), cap = 22;
      if (s > cap) v.scale(cap / s, v);
    } else b.velocity.set(0, 0, 0);
    b.wakeUp();
  }
  // Drop a piece straight down into a tray.
  function dropInto(h, t) {
    const b = h.userData.body;
    release(h, false);
    b.position.set(t.x + (Math.random() - 0.5) * t.w * 0.3, Math.max(b.position.y, t.top + 1.5), t.z + (Math.random() - 0.5) * t.d * 0.3);
    b.velocity.set(0, -3, 0);
  }
  // Sorted pieces that a tray can't show shrink down into it and disappear.
  const sinkers = [];
  function sink(h, t) {
    if (!settled.includes(h)) return;
    settled = settled.filter(o => o !== h); t.items = t.items.filter(o => o !== h);
    world.removeBody(h.userData.body);
    sinkers.push({ h, t, k: 0, from: h.position.clone() });
  }
  // A piece resting off the table and in no tray (across two trays, on a rim) goes back on the table.
  function checkStray(h, dt) {
    const b = h.userData.body, p = b.position;
    const off = p.z > D / 2 + 0.2 || Math.abs(p.x) > W / 2 + 0.2 || p.z < -D / 2 - 0.2;
    if (!off || b.velocity.length() > 0.6) { h.userData.stray = 0; return; }
    if ((h.userData.stray = (h.userData.stray || 0) + dt) < 1.2) return;
    h.userData.stray = 0;
    p.set((Math.random() - 0.5) * W * 0.4, 5, (Math.random() - 0.5) * D * 0.3);
    b.velocity.set(0, -2, 0); b.angularVelocity.set((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 6); b.wakeUp();
  }
  // Has a loose piece landed inside a tray? Right colour: it stays there, sorted.
  // Wrong colour: the tray flings it back onto the table.
  function checkTray(h, now) {
    const b = h.userData.body, p = b.position;
    if (h.userData.bounceUntil > now || p.y > 2.2 || b.velocity.y > 1) return;
    // centre over the tray and down at (or across) its walls: long pieces may rest on the rim
    const t = trays.find(t => Math.abs(p.x - t.x) < t.w / 2 - 0.1 && Math.abs(p.z - t.z) < t.d / 2 - 0.1 && p.y < t.top + 0.9);
    if (!t) return;
    const { inst } = h.userData;
    if (selected === h) select(null);
    if (inst.c === t.c) {
      wrongStreak = 0;
      sorted.add(inst.uid);
      prog.sorted = [...sorted]; ui.save();
      pile = pile.filter(o => o !== h); settled.push(h); t.items.push(h);
      const { fw, fd } = h.userData;
      if (Math.max(fw, fd) > Math.min(t.w, t.d) - 0.5) setTimeout(() => sink(h, t), 450);   // too big to lie in it
      if (t.items.length > KEEP_IN_TRAY) sink(t.items[0], t);
      flash(t, 'pop'); sound('snap'); navigator.vibrate?.(12);
      refreshBins();
      if (sorted.size === instances.length) { sound('win'); setTimeout(onDone, 600); }
      else if (!pile.length && !pendingPour) { ui.toast('Next batch!'); setTimeout(dealBatch, 1100); }
    } else {
      flash(t, 'shake'); sound('bad');
      if (++wrongStreak >= 2) ui.toast(`That one is ${colorInfo(inst.c).name}`);
      h.userData.bounceUntil = now + 700;
      p.y = t.top + 0.6;
      b.velocity.set(-p.x * 0.9 + (Math.random() - 0.5) * 3, 13, (0 - p.z) * 1.6);
      b.angularVelocity.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
      b.wakeUp();
    }
  }

  const onDown = (e) => {
    const hit = pick(e.clientX, e.clientY, pile)[0];
    if (!hit) {
      const t = trayAt(e.clientX, e.clientY);
      if (t && selected) { const h = selected; select(null); dropInto(h, t); }
      else select(null);
      return;
    }
    let h = hit.object; while (!pile.includes(h)) h = h.parent;
    drag = { h, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY, moving: false, held: false };
    drag.timer = setTimeout(() => { if (drag && !drag.moving) { drag.held = true; showPeek(h, drag.cx, drag.cy); } }, HOLD_MS);
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    if (!drag) return;
    drag.cx = e.clientX; drag.cy = e.clientY;
    if (!drag.moving && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8) return;
    if (!drag.moving) { // pick it up
      clearTimeout(drag.timer);
      drag.moving = true;
      if (selected === drag.h) select(null);
      const b = drag.h.userData.body;
      b.type = CANNON.Body.KINEMATIC; b.updateMassProperties(); b.wakeUp();
      b.collisionFilterMask = 0;          // float over the heap without knocking it about
      // keep only its heading, so it levels out in the hand
      const q = new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
      drag.yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      drag.target = new THREE.Vector3();
    }
    const p = rayToPlane(e.clientX, e.clientY, LIFT);
    if (p) drag.target.set(THREE.MathUtils.clamp(p.x, -W / 2 - 2, W / 2 + 2), LIFT + drag.h.userData.h / 2, THREE.MathUtils.clamp(p.z, -D / 2 - 2, trayZ + 2));
    setHover(trayAt(e.clientX, e.clientY));
  };
  const onUp = (e) => {
    if (!drag) return;
    const { h, moving, held } = drag; clearTimeout(drag.timer); drag = null;
    hidePeek();
    setHover(null);
    if (!moving) { if (!held) select(selected === h ? null : h); return; }
    const t = trayAt(e.clientX, e.clientY);
    if (t) dropInto(h, t);
    else release(h, true);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('contextmenu', e => e.preventDefault());   // long-press menu on phones
  addEventListener('resize', fitCamera);

  dealBatch();
  stage.sortTrays = () => trays;   // test hooks
  stage.sortStats = () => ({ stepMs, pile: pile.length, awake: pile.filter(h => h.userData.body.sleepState !== CANNON.Body.SLEEPING).length });
  ui.callout(null);
  return () => {
    pourTimers.forEach(clearTimeout);
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    removeEventListener('resize', fitCamera);
    shakeBtn.remove(); peek.remove(); labels.remove();
    ui.bottom.hidden = false;
  };
}
