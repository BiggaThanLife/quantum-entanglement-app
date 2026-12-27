// Shared helpers for the browser tests: a phone-sized page, the X-Files manual, and
// small ways to find things on screen.
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(path.join(process.env.NODE_PATH || '/usr/local/lib/node_modules', 'playwright'))); }

export const ROOT = path.dirname(new URL(import.meta.url).pathname);
export const URL_ = process.env.BB_URL || 'http://localhost:8765/';
// the X-Files (21369) manual; tests that need it are skipped without it
export const MANUAL = process.env.MANUAL_PDF || path.join(ROOT, 'fixtures', '21369.pdf');
export const hasManual = () => fs.existsSync(MANUAL);
export const SHOTS = path.join(ROOT, 'shots');

export class Check {
  constructor(name) { this.name = name; this.fails = []; this.notes = []; }
  ok(cond, msg) { if (!cond) this.fails.push(msg); return !!cond; }
  eq(a, b, msg) { return this.ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); }
  note(msg) { this.notes.push(msg); }
}

export async function openApp() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/GPU stall|WebGL/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL_);
  await page.waitForFunction(() => !/Loading/.test(document.querySelector('#loading').textContent));
  return { browser, page, errors, shot: n => { fs.mkdirSync(SHOTS, { recursive: true }); return page.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
}

// import the X-Files manual as a set and open it (card 3)
export async function openXFiles(page, { skipSort = false } = {}) {
  await page.setInputFiles('#pdfIn', MANUAL); await page.waitForSelector('#setNum', { timeout: 60000 });
  await page.fill('#setNum', '21369'); await page.click('button[value=go]');
  await page.waitForSelector('button[value=save]', { timeout: 60000 }); await page.click('button[value=save]');
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 3, null, { timeout: 60000 });
  await page.click('.card:nth-child(3) button'); await opened(page);
  if (skipSort) { await page.click('#menu'); await page.click('button[value=skip]'); await opened(page); }
}
// wait until a set's screen is up (its pieces loaded), then a moment for it to settle
async function opened(page) {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => document.body.dataset.open, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
}
// the built-in cottage (card 2), straight to building
export async function openCottage(page, { free = false } = {}) {
  await page.click('.card:nth-child(2) button'); await page.waitForTimeout(1200);
  await page.click('#menu'); await page.click('button[value=skip]'); await page.waitForTimeout(1200);
  if (free) { await page.click('#menu'); await page.click('button[value=mode]'); await page.waitForTimeout(1200); }
}

// world point -> screen point
export const proj = (page, x, y, z) => page.evaluate(([x, y, z]) => {
  const { stage } = window.__bb; const v = stage.camera.position.clone().set(x, y, z); v.project(stage.camera);
  return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
}, [x, y, z]);
// placed pieces in free build, as "part/colour@x,y,z rN"
export const placed = page => page.evaluate(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('bb.progress')) { const p = JSON.parse(localStorage[k]); if (p.free?.length) return p.free.map(b => `${b.p}/${b.c}@${b.x},${b.y},${b.z} r${b.r || 0}`); }
  return [];
});
export const freeRecs = page => page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('bb.progress')) { const p = JSON.parse(localStorage[k]); if (p.free?.length) return p.free; } return []; });
// pick a piece with the Find sheet
export async function pickByFind(page, q, re) {
  await page.click('.tray .bin.find'); await page.fill('.findSheet input', q); await page.waitForTimeout(800);
  for (const r of await page.$$('.findSheet .frow:not([disabled])')) if (re.test(await r.innerText())) { await r.click(); await page.waitForTimeout(300); return true; }
  await page.click('.findSheet .x'); return false;
}
export async function placeAt(page, x, z) {
  const p = await proj(page, x, 0.4, z); await page.mouse.click(p.x, p.y); await page.waitForTimeout(300);
  await page.click('[data-a=place]'); await page.waitForTimeout(600);
}
// screen point on top of the placed piece whose record is at x, z
export const topOf = (page, b) => page.evaluate(([x, z]) => {
  const { stage } = window.__bb; let g = null;
  stage.scene.traverse(o => { if (!g && o.userData?.b && o.userData.b.x === x && o.userData.b.z === z && !o.userData.b.lift && o.parent?.parent === stage.scene) g = o; });
  if (!g) return null;
  const V = g.position.constructor, lo = new V(1e9, 1e9, 1e9), hi = new V(-1e9, -1e9, -1e9);
  g.updateMatrixWorld(true); g.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingBox(); const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); lo.min(bb.min); hi.max(bb.max); } });
  const v = lo.clone().add(hi).multiplyScalar(0.5); v.y = hi.y - 0.25; v.project(stage.camera);
  return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
}, [b.x, b.z]);
export const sleep = ms => new Promise(r => setTimeout(r, ms));
