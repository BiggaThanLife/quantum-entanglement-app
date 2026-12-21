// Phase 1: a messy pile on the table. Bricks are real physics bodies: each batch is
// dumped onto the table as a tumbling heap, pieces knock into each other, heavy ones
// lag behind your finger and can be thrown. Drag a piece into the bin of its colour
// (or tap a piece, then tap a bin). Hold a piece to see its colour.
// Big sets arrive in batches so phones stay smooth.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { stage, newScene, pick, rayToPlane, sound, clack } from './stage.js';
import { makePiece, footprint, colorInfo, PLATE, getPart, partFromName } from './bricks.js';
import { inventoryOf } from './sets.js';

const BATCH = 40;
const HOLD_MS = 380;      // press this long without moving to see the colour
const LIFT = 2.6;         // carry height above the table
const GRAVITY = -45;      // studs/s²: heavier-feeling than true scale, still readable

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

  // ---- floating controls: shake button and the colour pop-up ----
  const shakeBtn = document.createElement('button');
  shakeBtn.className = 'shakeBtn'; shakeBtn.textContent = 'Shake';
  document.body.appendChild(shakeBtn);
  const peek = document.createElement('div');
  peek.className = 'peek'; peek.hidden = true;
  document.body.appendChild(peek);
  const placeShake = () => { shakeBtn.style.bottom = (ui.bottom.offsetHeight + 12) + 'px'; };

  // ---- physics world ----
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, GRAVITY, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  world.solver.iterations = 12;
  const brickMat = new CANNON.Material('brick'), woodMat = new CANNON.Material('wood');
  world.addContactMaterial(new CANNON.ContactMaterial(brickMat, brickMat, { friction: 0.32, restitution: 0.12 }));
  world.addContactMaterial(new CANNON.ContactMaterial(brickMat, woodMat, { friction: 0.45, restitution: 0.18 }));

  let pile = [], tableParts = [], W = 10, D = 13;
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
  function buildTable(n) {
    tableParts.forEach(t => { world.removeBody(t.body); scene.remove(t.mesh); });
    tableParts = [];
    const side = THREE.MathUtils.clamp(Math.sqrt(n * 7) + 4, 9, 24);
    W = side + 2; D = side * 1.3 + 2;
    addStatic(W, 0.6, D, 0, -0.3, 0, woodLook);
    const r = 0.5, rh = 1.1;  // a low rim keeps the chaos on the table
    addStatic(W + 2 * r, rh, r, 0, rh / 2 - 0.3, -D / 2 - r / 2, rimLook);
    addStatic(W + 2 * r, rh, r, 0, rh / 2 - 0.3, D / 2 + r / 2, rimLook);
    addStatic(r, rh, D, -W / 2 - r / 2, rh / 2 - 0.3, 0, rimLook);
    addStatic(r, rh, D, W / 2 + r / 2, rh / 2 - 0.3, 0, rimLook);
    fitCamera();
  }
  function fitCamera() {
    const cam = stage.camera;
    const vfov = THREE.MathUtils.degToRad(cam.fov), hfov = 2 * Math.atan(Math.tan(vfov / 2) * cam.aspect);
    const binsH = ui.bottom.offsetHeight || 120, usable = 1 - (binsH + 70) / innerHeight;
    const dist = Math.max((W / 2 + 1) / Math.tan(hfov / 2), (D / 2 + 1) / Math.tan(vfov * usable / 2)) * 1.08;
    const dir = new THREE.Vector3(0, 0.9, 0.45).normalize();
    const shift = D * (binsH - 70) / innerHeight * 0.9;   // nudge the table up, away from the bins
    cam.position.copy(dir.multiplyScalar(dist)).add(new THREE.Vector3(0, 0, shift));
    cam.lookAt(0, 0, shift);
    stage.sun.position.set(6, 24, 10);
    placeShake();
  }

  function makeBrick(inst) {
    const piece = makePiece(inst.p, inst.c, { rot: 0 });
    const part = piece.userData.part, { fw, fd } = footprint(part, 0), h = part.h * PLATE;
    piece.position.set(-fw / 2, -h / 2, -fd / 2);   // centre the mesh on the body
    const holder = new THREE.Group();
    holder.add(piece);
    const mass = Math.max(0.15, fw * fd * h * 0.6);
    const body = new CANNON.Body({
      mass, material: brickMat, linearDamping: 0.08, angularDamping: 0.12,
      shape: new CANNON.Box(new CANNON.Vec3(fw / 2 * 0.97, h / 2, fd / 2 * 0.97)),
      sleepSpeedLimit: 0.25, sleepTimeLimit: 0.6,
    });
    body.addEventListener('collide', (e) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (v > 3.5) clack(Math.min(1, v / 22), mass);
    });
    holder.userData = { inst, body, mass, h, mesh: piece.children[0] };
    return holder;
  }

  // Tip a batch onto the table: a falling column over the middle, so it lands as a heap.
  function dealBatch() {
    pile.forEach(h => { world.removeBody(h.userData.body); scene.remove(h); });
    pile = [];
    const todo = mixed.filter(i => !sorted.has(i.uid)).slice(0, BATCH);
    buildTable(todo.length);
    todo.forEach((inst, i) => {
      const h = makeBrick(inst), b = h.userData.body;
      const a = Math.random() * Math.PI * 2, r = Math.random() * W * 0.18;
      b.position.set(Math.cos(a) * r, 2 + i * 0.55, Math.sin(a) * r * 1.3);
      b.quaternion.setFromEuler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3);
      b.velocity.set((Math.random() - 0.5) * 6, -4, (Math.random() - 0.5) * 6);
      b.angularVelocity.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
      world.addBody(b); scene.add(h); pile.push(h);
    });
    sound('pour');
  }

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
  let last = performance.now();
  const tmpQ = new THREE.Quaternion(), tiltQ = new THREE.Quaternion(), axis = new THREE.Vector3();
  stage.onFrame = (t) => {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (drag?.moving) carry(dt);
    world.step(1 / 60, dt, 4);
    for (const h of pile) {
      const b = h.userData.body;
      if (b.position.y < -8) { // fell off somehow: drop it back on the heap
        b.position.set(0, 6, 0); b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
      }
      h.position.copy(b.position);
      h.quaternion.copy(b.quaternion);
    }
    for (let i = flyers.length - 1; i >= 0; i--) {   // pieces dropping into a bin
      const f = flyers[i]; f.t += dt * 4.5;
      f.h.scale.setScalar(Math.max(0.01, 1 - f.t));
      f.h.position.y += dt * 6;
      if (f.t >= 1) { scene.remove(f.h); flyers.splice(i, 1); }
    }
    if (drag && !peek.hidden) placePeek(drag.cx, drag.cy);
  };

  // The held piece is kinematic: it shoves other bricks out of the way. It chases the
  // finger with a spring whose stiffness drops with mass, so big bricks feel heavy,
  // and it swings (tilts) in the direction it's moving.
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
  const flyers = [];
  const canvas = stage.canvas;
  const hidePeek = () => { peek.hidden = true; };
  function showPeek(h, x, y) {
    const { inst } = h.userData, ci = colorInfo(inst.c), part = getPart(inst.p) || partFromName(inst.p, inst.p);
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
  function binAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.('.bin');
    return el && bins.has(Number(el.dataset.color)) ? el : null;
  }
  function release(h, throwIt) {
    const b = h.userData.body;
    b.type = CANNON.Body.DYNAMIC; b.mass = h.userData.mass; b.updateMassProperties();
    if (throwIt) { // keep the hand's momentum, capped, so a flick tosses the brick
      const v = b.velocity, s = Math.hypot(v.x, v.y, v.z), cap = 22;
      if (s > cap) v.scale(cap / s, v);
    } else b.velocity.set(0, 0, 0);
    b.wakeUp();
  }
  function trySort(h, c) {
    const bin = bins.get(c), { inst, body } = h.userData;
    bin.classList.remove('pop', 'shake'); void bin.offsetWidth;
    if (inst.c === c) {
      wrongStreak = 0;
      sorted.add(inst.uid);
      prog.sorted = [...sorted]; ui.save();
      world.removeBody(body); pile = pile.filter(o => o !== h);
      flyers.push({ h, t: 0 });
      if (selected === h) selected = null;
      bin.classList.add('pop'); sound('snap');
      refreshBins();
      if (sorted.size === instances.length) { sound('win'); onDone(); }
      else if (!pile.length) { ui.toast('Next batch!'); setTimeout(dealBatch, 500); }
    } else {
      bin.classList.add('shake'); sound('bad');
      if (++wrongStreak >= 2) ui.toast(`That one is ${colorInfo(inst.c).name}`);
      if (selected === h) select(null);
      // toss it back onto the heap
      release(h, false);
      body.position.set(body.position.x * 0.5, Math.max(body.position.y, 3), D / 2 - 1.5);
      body.velocity.set(-body.position.x * 0.8, 9, -9 - Math.random() * 4);
      body.angularVelocity.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
    }
  }

  const onDown = (e) => {
    const hit = pick(e.clientX, e.clientY, pile)[0];
    if (!hit) { select(null); return; }
    let h = hit.object; while (!pile.includes(h)) h = h.parent;
    drag = { h, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY, moving: false, held: false };
    drag.timer = setTimeout(() => { if (drag && !drag.moving) { drag.held = true; showPeek(h, drag.cx, drag.cy); } }, HOLD_MS);
    canvas.setPointerCapture(e.pointerId);
  };
  let hoverBin = null;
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
      // keep only its heading, so it levels out in the hand
      const q = new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
      drag.yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      drag.target = new THREE.Vector3();
    }
    const p = rayToPlane(e.clientX, e.clientY, LIFT);
    if (p) drag.target.set(THREE.MathUtils.clamp(p.x, -W / 2 - 3, W / 2 + 3), LIFT + drag.h.userData.h / 2, THREE.MathUtils.clamp(p.z, -D / 2 - 3, D / 2 + 6));
    const b = binAt(e.clientX, e.clientY);
    if (b !== hoverBin) { hoverBin?.classList.remove('hover'); b?.classList.add('hover'); hoverBin = b; }
  };
  const onUp = (e) => {
    if (!drag) return;
    const { h, moving, held } = drag; clearTimeout(drag.timer); drag = null;
    hidePeek();
    hoverBin?.classList.remove('hover'); hoverBin = null;
    if (!moving) { if (!held) select(selected === h ? null : h); return; }
    const b = binAt(e.clientX, e.clientY);
    if (b) { release(h, false); trySort(h, Number(b.dataset.color)); }
    else release(h, true);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('contextmenu', e => e.preventDefault());   // long-press menu on phones
  addEventListener('resize', fitCamera);

  refreshBins();
  dealBatch();
  ui.callout(null);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    removeEventListener('resize', fitCamera);
    shakeBtn.remove(); peek.remove();
  };
}
