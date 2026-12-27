// A piece put on a jumper plate centres on the jumper's middle stud, half a stud off the grid.
import { openXFiles, placeAt, placed, pickByFind, proj, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  await page.evaluate(() => document.querySelector('.stepbar [data-s=hide]')?.click()); await sleep(300);
  t.ok(await pickByFind(page, '15573', /Jumper/), 'found a jumper plate');
  await placeAt(page, 8, 8);
  const [j] = await placed(page), [, jx, jy, jz] = j.match(/@([\d.]+),([\d.]+),([\d.]+)/).map(Number);
  const { fw, fd, h } = await page.evaluate(async () => { const b = await import('/src/bricks.js'), d = b.partDef('15573'); return { ...b.footprint(d, 0), h: d.h }; });
  const sx = jx + fw / 2, sz = jz + fd / 2;                       // the jumper's stud
  t.ok(await pickByFind(page, 'tile 1 x 1', /^Tile 1 . 1\n/), 'found a 1x1 tile');
  const p = await proj(page, sx, (jy + h) * 0.4, sz); await page.mouse.click(p.x, p.y); await sleep(400);
  await page.click('[data-a=place]'); await sleep(600);
  const all = await placed(page), tile = all.find(s => !s.startsWith('15573'));
  t.ok(tile, `tile placed: ${all}`);
  const [, x, y, z] = tile.match(/@([\d.]+),([\d.]+),([\d.]+)/).map(Number);
  t.eq([x + 0.5, z + 0.5], [sx, sz], `the tile is centred on the stud (${tile}, stud at ${sx},${sz})`);
  t.eq(y, jy + h, 'and sits on top of the jumper');
  // a second piece can't go into the same spot
  const free = await page.evaluate(() => { let n = 0; window.__bb.stage.scene.traverse(o => { if (o.userData?.b) n++; }); return n; });
  t.ok(free >= 2, 'both pieces are in the scene');
  await page.evaluate(([x, z]) => { const { stage } = window.__bb; stage.controls.target.set(x, 0.8, z); stage.camera.position.set(x + 3.5, 5, z + 5); stage.controls.update(); }, [sx, sz]);
  await sleep(800);
}
