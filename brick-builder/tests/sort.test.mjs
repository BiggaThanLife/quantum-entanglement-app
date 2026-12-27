// Sorting a small built-in set by dragging pieces into the right trays, one wrong drop first.
import { sleep } from './lib.mjs';
export default async function (t, { page }) {
  await page.click('.card:nth-child(1) button'); await sleep(3500);
  const state = () => page.evaluate(() => {
    const { stage } = window.__bb; const P = (x, y, z) => { const v = stage.camera.position.clone().set(x, y, z); v.project(stage.camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight }; };
    const pieces = []; stage.scene.children.forEach(o => { if (o.userData?.inst && o.scale.x > 0.9) { const v = o.position.clone(); v.y += 0.3; v.project(stage.camera); pieces.push({ x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, c: o.userData.inst.c, z: o.position.z }); } });
    return { pieces, trays: stage.sortTrays().map(t => ({ c: t.c, ...P(t.x, t.floorY, t.z), z0: t.z - t.d / 2 })), status: document.querySelector('#status').textContent };
  });
  let wrong = false, moves = 0;
  for (; moves < 80; moves++) {
    const st = await state(), m = st.status.match(/(\d+)\/(\d+) sorted/);
    if (!m || m[1] === m[2]) break;
    const z0 = Math.min(...st.trays.map(t => t.z0)), loose = st.pieces.filter(p => p.z < z0 - 1);
    if (!loose.length) { await sleep(800); continue; }
    const p = loose[0]; let tr = st.trays.find(x => x.c === p.c);
    if (!t.ok(tr, `a tray for colour ${p.c}`)) return;
    if (!wrong) { wrong = true; tr = st.trays.find(x => x.c !== p.c) || tr; }
    await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x, p.y + 20, { steps: 3 });
    await page.mouse.move(tr.x, tr.y - 12, { steps: 10 }); await sleep(250); await page.mouse.up(); await sleep(700);
  }
  await sleep(2500);
  t.ok(/Step 1/.test(await page.textContent('#status')), 'sorting ends and building starts at Step 1');
}
