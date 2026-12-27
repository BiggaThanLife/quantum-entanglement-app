// The ⋯ menu's baseplate size grows the free-build plate; workbench pieces move with its edge,
// and it can't shrink past pieces on it.
import { openXFiles, placed, pickByFind, placeAt, proj, sleep } from './lib.mjs';
export const needsManual = true;
const prog = page => page.evaluate(() => { const k = Object.keys(localStorage).find(k => k.startsWith('bb.progress.v1.') && !/cottage/i.test(k) && JSON.parse(localStorage[k]).phase === 'build'); return JSON.parse(localStorage[k]); });
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  const n = (await prog(page)).plateN;
  t.ok(n >= 32 && n % 8 === 0, `default baseplate ${n}`);
  t.ok(await pickByFind(page, 'brick 2 x 4', /^Brick 2 . 4\n/), 'found a 2x4 brick');
  // at the plate's far edge, wherever that is on screen (above the tray)
  const top = await page.evaluate(() => document.querySelector('#bottom').getBoundingClientRect().top);
  let fz = null;
  for (let z = 2; z < n - 2 && fz === null; z++) { const p = await proj(page, n - 4, 0.4, z); if (p.x > 20 && p.x < 370 && p.y > 160 && p.y < top - 30) fz = z; }
  t.ok(fz !== null, 'the far edge is on screen');
  await placeAt(page, n - 4, fz ?? 4);
  t.ok(await pickByFind(page, 'plate 1 x 1', /^Plate 1 . 1\n/), 'found a 1x1 plate');
  await page.click('text=Workbench'); await sleep(1200);
  await placeAt(page, n + 3.5, 3.5);             // on the workbench
  const before = await placed(page);
  t.eq(before.length, 2, 'two pieces placed');
  const choose = async v => { await page.click('#menu'); await sleep(300); await page.click(`button[value=${v}]`); await sleep(400); };
  await page.click('#menu'); await sleep(300);
  t.eq(await page.$$eval('.pileSize button', b => b.map(x => x.value)), ['plate16', 'plate24', 'plate32', 'plate40', 'plate48', 'plate64'], 'size choices in the menu');
  await page.click('.acts button'); await sleep(300);
  await choose('plate64'); await page.waitForFunction(() => document.body.dataset.open); await sleep(1500);
  const after = await placed(page), p = await prog(page);
  t.eq(p.plateN, 64, 'baseplate is 64');
  const bench0 = before.find(b => b.startsWith('3024')), bx = +bench0.match(/@(\d+)/)[1];
  t.ok(bx >= n, `the 1x1 was on the workbench: ${bench0}`);
  t.ok(after.includes(bench0.replace(`@${bx},`, `@${bx + 64 - n},`)), `workbench piece moved with the edge: ${after}`);
  t.ok(after.some(s => s === before.find(b => b.startsWith('3001'))), `plate piece stayed: ${after}`);
  await choose('plate16'); await sleep(800);
  t.eq((await prog(page)).plateN, 64, 'shrinking past a piece is refused');
  t.ok(/smallest that fits/.test(await page.textContent('body')), 'says why');
}
