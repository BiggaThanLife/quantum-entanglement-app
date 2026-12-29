// Pieces on neighbouring jumpers sit edge to edge, half a stud off the grid: a 1x2 plate on one
// jumper's stud reaches halfway onto the next jumper, and a tile on that one's stud still fits.
import { openXFiles, placeAt, freeRecs, pickByFind, proj, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  t.ok(await pickByFind(page, '87580', /Center Stud/), 'found a 2x2 jumper');
  await placeAt(page, 7, 7);
  t.ok(await pickByFind(page, '87580', /Center Stud/), 'found a second 2x2 jumper');
  await placeAt(page, 9, 7);
  const js = (await freeRecs(page)).sort((a, b) => a.x - b.x);
  t.eq(js.map(j => [j.x, j.z]), [[6, 6], [8, 6]], 'jumpers side by side');
  const [A, B] = js, top = A.y + 1;
  // a 1x2 plate, turned to lie along x, on A's stud, nudged towards B
  t.ok(await pickByFind(page, 'plate 1 x 2', /^Plate 1 . 2\n/), 'found a 1x2 plate');
  let p = await proj(page, A.x + 1.4, top * 0.4, A.z + 1); await page.mouse.click(p.x, p.y); await sleep(300);
  await page.click('[data-a=rot]'); await sleep(300);
  p = await proj(page, A.x + 1.4, top * 0.4, A.z + 1); await page.mouse.click(p.x, p.y); await sleep(300);
  await page.click('[data-a=place]'); await sleep(600);
  const plate = (await freeRecs(page)).find(b => b.p === '3023');
  t.eq(plate && [plate.x, plate.y, plate.z], [A.x + 0.5, top, A.z + 0.5], `plate centred on A's stud, reaching halfway onto B: ${JSON.stringify(plate)}`);
  // a tile on B's stud
  t.ok(await pickByFind(page, 'tile 1 x 1', /^Tile 1 . 1\n/), 'found a 1x1 tile');
  p = await proj(page, B.x + 1, top * 0.4, B.z + 1); await page.mouse.click(p.x, p.y); await sleep(400);
  await page.click('[data-a=place]'); await sleep(600);
  const recs = await freeRecs(page), tile = recs.find(b => b.p === '3070b');
  t.eq(tile && [tile.x, tile.y, tile.z], [B.x + 0.5, top, B.z + 0.5], `tile centred on B's stud: ${JSON.stringify(tile)}`);
  t.ok(recs.every(b => b.y <= top), `nothing was lifted: ${JSON.stringify(recs.map(b => [b.p, b.x, b.y, b.z]))}`);
}
