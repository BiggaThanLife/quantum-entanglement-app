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

// Brick-on-brick knock from the physics: louder for harder hits, lower for heavier bricks.
let lastClack = 0;
export function clack(strength, mass = 1) {
  const now = performance.now();
  if (now - lastClack < 35) return;   // a falling heap makes hundreds of contacts
  lastClack = now;
  try {
    actx ??= new AudioContext();
    if (actx.state !== 'running') return;
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(1400 / Math.sqrt(1 + mass) + Math.random() * 300, t);
    g.gain.setValueAtTime(0.05 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.04);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.05);
  } catch {}
}

// Short click for a snap, low buzz for a miss, a rattle for a pour.
let actx;
export function sound(kind) {
  try {
    actx ??= new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
    if (kind === 'pour') { // rattle: a burst of tiny clicks
      for (let i = 0; i < 14; i++) {
        const oi = actx.createOscillator(), gi = actx.createGain(), ti = t + i * 0.035 + Math.random() * 0.02;
        oi.type = 'square'; oi.frequency.value = 900 + Math.random() * 900;
        gi.gain.setValueAtTime(0.035, ti); gi.gain.exponentialRampToValueAtTime(0.0005, ti + 0.03);
        oi.connect(gi).connect(actx.destination); oi.start(ti); oi.stop(ti + 0.04);
      }
      return;
    }
    o.type = kind === 'bad' ? 'sawtooth' : 'triangle';
    o.frequency.setValueAtTime(kind === 'bad' ? 140 : kind === 'win' ? 660 : 900, t);
    if (kind === 'win') o.frequency.setValueAtTime(990, t + 0.12);
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'win' ? 0.35 : 0.09));
    o.connect(g).connect(actx.destination);
    o.start(t); o.stop(t + 0.4);
  } catch {}
  if (kind === 'bad') navigator.vibrate?.(60);
  else if (kind === 'snap') navigator.vibrate?.(12);
}
