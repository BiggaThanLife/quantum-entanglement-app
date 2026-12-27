// Pieces dropped into every tray (left ones included) stay in it.
import { openXFiles, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page);
  const st = () => page.evaluate(() => {
    const { stage } = window.__bb; const P = (x, y, z) => { const v = stage.camera.position.clone().set(x, y, z); v.project(stage.camera); return { sx: (v.x + 1) / 2 * innerWidth, sy: (1 - v.y) / 2 * innerHeight }; };
    const pieces = []; stage.scene.children.forEach(o => { if (o.userData?.inst) pieces.push({ ...P(o.position.x, o.position.y + 0.3, o.position.z), c: o.userData.inst.c, x: o.position.x, y: o.position.y, z: o.position.z, sc: o.scale.x }); });
    return { pieces, trays: stage.sortTrays().map(t => ({ c: t.c, x: t.x, z0: t.z - t.d / 2, ...P(t.x, t.floorY, t.z) })) };
  });
  for (const tray of (await st()).trays) for (let k = 0; k < 3; k++) {
    const s = await st(), z0 = Math.min(...s.trays.map(q => q.z0)), p = s.pieces.find(q => q.c === tray.c && q.z < z0 - 1 && q.y > -1);
    if (!p) break;
    await page.mouse.move(p.sx, p.sy); await page.mouse.down(); await page.mouse.move(p.sx, p.sy + 20, { steps: 3 });
    await page.mouse.move(tray.sx, tray.sy - 12, { steps: 10 }); await sleep(250); await page.mouse.up(); await sleep(1500);
  }
  await sleep(3000);
  const fin = await st(), inTrays = fin.pieces.filter(p => p.z > 12 && p.sc > 0.9);
  t.ok(inTrays.length >= 4, `pieces rest in the trays (${inTrays.length})`);
  t.eq(fin.pieces.filter(p => p.y < -1 && p.sc > 0.9).length, 0, 'pieces below a tray floor');
  t.ok(inTrays.some(p => p.x < -3.5), 'the left trays hold pieces');
}
