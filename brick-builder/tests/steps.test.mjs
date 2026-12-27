// Imported sets follow the manual's steps: the bar shows the step's pieces from its parts box,
// tapping one picks it, placing ticks it off, and a finished step moves to the next.
import { openXFiles, placeAt, placed, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page, shot }) {
  await openXFiles(page, { skipSort: true });
  await page.waitForSelector('.stepbar .schip', { timeout: 180000 });
  t.ok(/Step 1\s*of 285/.test(await page.textContent('.stepbar .sbhead')), 'step 1 of 285: ' + await page.textContent('.stepbar .sbhead'));
  const chips = await page.$$eval('.schip', b => b.map(x => ({ k: x.dataset.k, n: x.querySelector('em').textContent })));
  t.eq(chips.map(c => c.n).sort(), ['0/1', '0/1'], 'step 1 asks for two pieces, one of each');
  t.ok(chips.some(c => c.k === '3005/0') && chips.some(c => c.k === '3958/0'), `black 1x1 brick and black 6x6 plate: ${chips.map(c => c.k)}`);
  await shot('steps-1');
  // place them: tap a chip, then the baseplate
  for (const [c, x, z] of [[chips[0], 6, 6], [chips[1], 14, 10]]) {
    await page.click(`.schip[data-k="${c.k}"]`); await sleep(400);
    await placeAt(page, x, z);
  }
  t.eq((await placed(page)).length, 2, 'two pieces placed');
  await sleep(1800);
  t.ok(/Step 2\s*of 285/.test(await page.textContent('.stepbar .sbhead')), 'moved on to step 2: ' + await page.textContent('.stepbar .sbhead'));
  await page.waitForSelector('.schip'); await sleep(300);
  // undo the last piece: step 1's tally goes back down
  await page.click('.stepbar [data-s=prev]'); await page.waitForSelector('.schip'); await sleep(300);
  t.eq((await page.$$eval('.schip em', b => b.map(x => x.textContent))), ['✓', '✓'], 'step 1 shows both done');
  await page.click('[data-a=undo]'); await sleep(500);
  t.eq((await page.$$eval('.schip em', b => b.map(x => x.textContent))).sort(), ['0/1', '✓'], 'undo takes a tick back');
  // the book button opens the manual at the step's page
  await page.click('.stepbar [data-s=book]'); await page.waitForFunction(() => /Page \d/.test(document.querySelector('.pg')?.textContent), null, { timeout: 30000 });
  t.ok(/Page 12 \//.test(await page.textContent('.pg')), 'manual opened at page 12: ' + await page.textContent('.pg'));
  await shot('steps-2');
}
