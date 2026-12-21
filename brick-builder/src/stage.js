// One renderer shared by every screen; each screen builds a fresh scene.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const stage = {};

export function initStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
  Object.assign(stage, { renderer, camera, canvas, raycaster: new THREE.Raycaster(), onFrame: null, controls: null });
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  renderer.setAnimationLoop((t) => {
    stage.onFrame?.(t);
    stage.controls?.update();
    if (stage.scene) renderer.render(stage.scene, camera);
  });
}

export function newScene(bg = 0x2b3a4a) {
  stage.controls?.dispose();
  stage.controls = null;
  stage.onFrame = null;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(bg);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(8, 20, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 80 });
  sun.shadow.bias = -0.0008;
  scene.add(sun, sun.target);
  stage.scene = scene;
  stage.sun = sun;
  return scene;
}

export function enableOrbit(target) {
  const c = new OrbitControls(stage.camera, stage.canvas);
  c.target.copy(target);
  c.enableDamping = true;
  c.enablePan = true;
  c.maxPolarAngle = Math.PI * 0.49;
  c.minDistance = 4;
  c.maxDistance = 80;
  stage.controls = c;
  return c;
}

const ndc = new THREE.Vector2();
export function pick(clientX, clientY, objects) {
  ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  stage.raycaster.setFromCamera(ndc, stage.camera);
  return stage.raycaster.intersectObjects(objects, true);
}
export function rayToPlane(clientX, clientY, y) {
  ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  stage.raycaster.setFromCamera(ndc, stage.camera);
  const out = new THREE.Vector3();
  return stage.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), out) ? out : null;
}

// ---- sound ----
// Everything goes through one quiet master bus with a compressor, so a falling heap
// can't get harsh. Impacts are short band-passed noise ("tick") plus a faint ping of
// the plastic shell: high and bright for brick on brick, lower and duller on a surface.
let actx, master, noiseBuf;
function audio() {
  actx ??= new AudioContext();
  if (actx.state === 'suspended') actx.resume?.();
  if (!master) {
    const comp = actx.createDynamicsCompressor();
    comp.threshold.value = -30; comp.knee.value = 12; comp.ratio.value = 8;
    master = actx.createGain(); master.gain.value = 0.5;
    master.connect(comp).connect(actx.destination);
    const n = Math.floor(actx.sampleRate * 0.3);
    noiseBuf = actx.createBuffer(1, n, actx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }
  return actx;
}
function tick(t, freq, gain, decay, thump = 0) {
  const src = actx.createBufferSource(); src.buffer = noiseBuf;
  const bp = actx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 3.5;
  const g = actx.createGain();
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  src.connect(bp).connect(g).connect(master); src.start(t, Math.random() * 0.25, decay + 0.01);
  const o = actx.createOscillator(), og = actx.createGain();   // shell resonance
  o.type = 'sine'; o.frequency.value = freq * (1.25 + Math.random() * 0.1);
  og.gain.setValueAtTime(gain * 0.25, t); og.gain.exponentialRampToValueAtTime(0.0001, t + decay * 0.6);
  o.connect(og).connect(master); o.start(t); o.stop(t + decay);
  if (thump) {                                                   // the surface's knock
    const k = actx.createOscillator(), kg = actx.createGain();
    k.type = 'sine'; k.frequency.setValueAtTime(260, t); k.frequency.exponentialRampToValueAtTime(140, t + 0.05);
    kg.gain.setValueAtTime(gain * thump, t); kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    k.connect(kg).connect(master); k.start(t); k.stop(t + 0.07);
  }
}

// Impact from the physics: strength 0..1, heavier bricks sound lower,
// surface = hit the table or a tray rather than another brick.
let lastClack = 0, burst = 0;
export function clack(strength, mass = 1, surface = false) {
  const now = performance.now();
  if (now - lastClack < 28) return;   // a falling heap makes hundreds of contacts
  burst = now - lastClack < 150 ? burst + 1 : 0;
  lastClack = now;
  try {
    if (!actx || actx.state !== 'running') return;
    const quiet = 1 / (1 + burst * 0.25);                 // a pile-up gets softer, not louder
    const gain = 0.06 * strength * strength * quiet + 0.004;
    const freq = (surface ? 1500 : 3400) / Math.pow(1 + mass, 0.25) * (0.9 + Math.random() * 0.2);
    tick(actx.currentTime, freq, gain, surface ? 0.045 : 0.03, surface ? 0.8 : 0);
  } catch {}
}

// Snap into place / into the right tray, a low thud for a miss, a chime for done,
// a soft rattle for a pour.
export function sound(kind) {
  try {
    audio();
    const t = actx.currentTime;
    if (kind === 'pour') {
      for (let i = 0; i < 12; i++) tick(t + i * 0.04 + Math.random() * 0.03, 2600 + Math.random() * 1400, 0.012, 0.03);
    } else if (kind === 'tick') {            // picking a piece up
      tick(t, 3000, 0.03, 0.025);
    } else if (kind === 'snap') {
      tick(t, 2200, 0.05, 0.035, 0.5);
      tick(t + 0.03, 3600, 0.025, 0.025);
    } else {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = kind === 'bad' ? 'triangle' : 'sine';
      o.frequency.setValueAtTime(kind === 'bad' ? 170 : 660, t);
      if (kind === 'bad') o.frequency.exponentialRampToValueAtTime(110, t + 0.15);
      if (kind === 'win') o.frequency.setValueAtTime(990, t + 0.12);
      g.gain.setValueAtTime(kind === 'bad' ? 0.08 : 0.06, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + (kind === 'win' ? 0.4 : 0.16));
      o.connect(g).connect(master); o.start(t); o.stop(t + 0.45);
    }
  } catch {}
  if (kind === 'bad') navigator.vibrate?.(60);
  else if (kind === 'snap') navigator.vibrate?.(12);
}
