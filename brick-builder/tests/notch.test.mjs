// A 1x1 plate fits in the notch of a 2x2 corner tile without lifting anything.
import { openXFiles, placeAt, placed, pickByFind, proj, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  t.ok(await pickByFind(page, 'tile 2 x 2 corner', /Tile 2 . 2 Corner/), 'found the corner tile');
  await placeAt(page, 6, 6);
  t.ok(await pickByFind(page, 'plate 1 x 1', /^Plate 1 . 1\n/), 'found a 1x1 plate');
  await placeAt(page, 6.5, 6.5);
  const all = await placed(page);
  t.eq(all.length, 2, 'pieces placed');
  t.ok(all.every(s => /@\d+,1,\d+/.test(s)), `both sit on the baseplate: ${all}`);
}
