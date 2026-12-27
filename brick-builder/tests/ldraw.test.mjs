// LDraw models load from the packed file, a piece at a time with range requests, and give
// the corner tile its notch.
import { openXFiles } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  const ranged = [], whole = [];
  page.on('request', r => { if (r.url().endsWith('/ldraw/models.bin')) (r.headers().range ? ranged : whole).push(1); });
  await openXFiles(page, { skipSort: true });
  const got = await page.evaluate(async () => {
    const b = await import('/src/bricks.js');
    return { corner: b.hasLdraw('14719'), brick: b.hasLdraw('3001'), cells: b.cellsCovered(b.partDef('14719'), 0).length };
  });
  t.ok(got.corner && got.brick, 'the corner tile and the 2x4 brick use LDraw models');
  t.eq(got.cells, 3, 'the corner tile covers 3 of its 4 cells');
  t.ok(ranged.length > 100 && !whole.length, `pieces fetched by range (${ranged.length} ranged, ${whole.length} whole)`);
}
