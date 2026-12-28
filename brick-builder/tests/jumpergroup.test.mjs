// A sub-assembly moved together onto a 2 x 2 jumper (stud where four grid squares meet)
// centres on its stud, half a stud off the grid both ways, as in step 17 of the user's set 5346 manual.
import { openXFiles, placeAt, freeRecs, pickByFind, proj, topOf, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true });
  t.ok(await pickByFind(page, '87580', /Center Stud/), 'found a 2x2 jumper');
  await placeAt(page, 7, 7);
  const [j] = await freeRecs(page), sx = j.x + 1, sz = j.z + 1;      // its stud
  // build a 1x1 brick with a 1x1 plate on it, on the workbench
  const bench = await page.evaluate(() => { let x = 1e9; window.__bb.stage.scene.traverse(o => { if (o.userData?.colorId === 19 && o.userData.partId === 'Plate 8 x 8') x = Math.min(x, o.position.x); }); return x; });
  await page.click('.benchBtn'); await sleep(700);
  t.ok(await pickByFind(page, 'brick 1 x 1', /^Brick 1 . 1\n/), 'found a 1x1 brick');
  let p = await proj(page, bench + 2.5, 0.4, 2.5); await page.mouse.click(p.x, p.y); await sleep(300); await page.click('[data-a=place]'); await sleep(600);
  t.ok(await pickByFind(page, 'plate 1 x 1', /^Plate 1 . 1\n/), 'found a 1x1 plate');
  p = await proj(page, bench + 2.5, 1.6, 2.5); await page.mouse.click(p.x, p.y); await sleep(300); await page.click('[data-a=place]'); await sleep(600);
  await page.evaluate(() => document.querySelector('.tray .bin.sel')?.click());
  t.eq((await freeRecs(page)).length, 3, 'jumper and two workbench pieces placed');
  // tap the stack, Move together, fly back and tap the jumper's stud
  p = await topOf(page, (await freeRecs(page)).find(b => b.p === '3024')); await page.mouse.click(p.x, p.y); await sleep(800);
  if (!t.ok(await page.$('[data-a=gmove]'), 'card offers Move 2 together')) return;
  await page.click('[data-a=gmove]'); await sleep(400);
  await page.click('.benchBtn'); await sleep(900);
  p = await proj(page, sx, 0.8, sz); await page.mouse.click(p.x, p.y); await sleep(500);
  await page.click('[data-a=place]'); await sleep(800);
  const recs = await freeRecs(page), brick = recs.find(b => b.p === '3005'), plate = recs.find(b => b.p === '3024');
  t.eq([brick.x + 0.5, brick.z + 0.5], [sx, sz], `the brick is centred on the jumper's stud (brick ${brick.x},${brick.z}; stud ${sx},${sz})`);
  t.eq(brick.y, j.y + 1, 'and sits on the jumper');
  t.eq([plate.x - brick.x, plate.y - brick.y, plate.z - brick.z], [0, 3, 0], 'the plate stays on the brick');
}
