// A 1x1 plate fits in the notch of a 2x2 corner tile without lifting anything, and can't
// overlap the tile itself.
import { openXFiles, placeAt, placed, pickByFind, proj, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  // turn the tile so its notch (the one cell its model doesn't cover) faces the camera
  const turns = await page.evaluate(async () => { const b = await import('/src/bricks.js'), d = b.partDef('14719');
    return [0, 1, 2, 3].map(r => b.cellsCovered(d, r).map(c => c.join(','))); });
  t.ok(turns.every(c => c.length === 3), 'the corner tile covers 3 cells');
  const r = turns.findIndex(c => !c.includes('1,1')), notch = [1, 1];
  t.ok(await pickByFind(page, 'tile 2 x 2 corner', /Tile 2 . 2 Corner/), 'found the corner tile');
  const p0 = await proj(page, 6, 0.4, 6); await page.mouse.click(p0.x, p0.y); await sleep(300);
  for (let k = 0; k < r; k++) { await page.click('[data-a=rot]'); await sleep(150); }
  await page.click('[data-a=place]'); await sleep(600);
  const tile = (await placed(page))[0], [, tx, , tz] = tile.match(/@(\d+),(\d+),(\d+)/).map(Number);
  t.ok(await pickByFind(page, 'plate 1 x 1', /^Plate 1 . 1\n/), 'found a 1x1 plate');
  await placeAt(page, tx + notch[0] + 0.5, tz + notch[1] + 0.5);
  const all = await placed(page);
  t.eq(all.length, 2, 'pieces placed');
  t.ok(all.every(s => /@\d+,1,\d+/.test(s)), `both sit on the baseplate: ${all}`);
  t.ok(all[1].includes(`@${tx + notch[0]},1,${tz + notch[1]}`), `the 1x1 sits in the notch: ${all[1]}`);
}
