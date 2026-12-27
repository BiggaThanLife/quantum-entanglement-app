// Build on the workbench, then move the sub-assembly onto the model as one unit.
import { openXFiles, proj, freeRecs, pickByFind, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  const bench = await page.evaluate(() => { let x = 1e9; window.__bb.stage.scene.traverse(o => { if (o.userData?.colorId === 19 && o.userData.partId === 'Plate 8 x 8') x = Math.min(x, o.position.x); }); return x; });
  t.ok(bench < 1e9, 'workbench exists');
  await page.click('.benchBtn'); await sleep(700);
  t.ok(await pickByFind(page, 'brick 1 x 2', /^Brick 1 . 2\n/), 'found a 1x2 brick');
  let p = await proj(page, bench + 2.5, 0.4, 2.5); await page.mouse.click(p.x, p.y); await sleep(300); await page.click('[data-a=place]'); await sleep(600);
  t.ok(await pickByFind(page, 'plate 1 x 4', /^Plate 1 . 4\n/), 'found a 1x4 plate');
  p = await proj(page, bench + 2.5, 1.6, 2.5); await page.mouse.click(p.x, p.y); await sleep(300); await page.click('[data-a=place]'); await sleep(600);
  await page.evaluate(() => document.querySelector('.tray .bin.sel')?.click());
  const built = await freeRecs(page); t.eq(built.length, 2, 'pieces on the workbench');
  // each piece's place relative to the lowest, in a fixed order
  const rel = r => { const o = [...r].sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z); return o.map(b => [b.p, b.x - o[0].x, b.y - o[0].y, b.z - o[0].z]); };
  p = await proj(page, bench + 2.5, 0.9, 3.0); await page.mouse.click(p.x, p.y); await sleep(800);
  if (!t.ok(await page.$('[data-a=gmove]'), 'card offers Move 2 together')) return;
  await page.click('[data-a=gmove]'); await sleep(400);
  await page.click('.benchBtn'); await sleep(700);
  p = await proj(page, 6, 0.4, 6); await page.mouse.click(p.x, p.y); await sleep(400);
  await page.click('[data-a=place]'); await sleep(800);
  const moved = await freeRecs(page);
  t.ok(moved.every(b => b.x < bench), 'both pieces moved onto the model');
  t.eq(rel(moved), rel(built), 'pieces keep their places relative to each other');
  await page.click('[data-a=undo]'); await sleep(500);
  t.ok((await freeRecs(page)).every(b => b.x >= bench), 'Undo puts the group back on the workbench');
}
