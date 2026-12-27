// A placed piece's card: Move, To tray, and tapping the card takes another from the tray.
import { openCottage, proj, placed, freeRecs, topOf, sleep } from './lib.mjs';
export default async function (t, { page }) {
  await openCottage(page, { free: true });
  // a kind of piece there are at least 3 of, so one is still in the tray at the end
  async function pickPlenty() {
    const nf = (await page.$$('.tray .bin.folder')).length || 1;
    for (let fi = 0; fi < nf; fi++) {
      if (await page.$('.tray .bin.back')) await page.click('.tray .bin.back');
      await (await page.$$('.tray .bin.folder'))[fi].click(); await sleep(100);
      for (const b of await page.$$('.tray .bin[data-k]')) if (+(await b.$eval('.ct', e => e.textContent)).replace(/\D/g, '') >= 3) { const k = await b.getAttribute('data-k'); await b.click(); return k; }
    }
  }
  let kind = null;
  for (const [x, z] of [[4, 4], [10, 10]]) {
    if (kind) { if (!await page.$(`.tray .bin.sel[data-k="${kind}"]`)) await page.click(`.tray .bin[data-k="${kind}"]`); }   // stays picked after Place
    else kind = await pickPlenty();
    const p = await proj(page, x, 0.4, z); await page.mouse.click(p.x, p.y); await sleep(200);
    await page.click('[data-a=place]'); await sleep(500);
  }
  if (await page.$('.tray .bin.sel[data-k]')) await page.click('.tray .bin.sel[data-k]');
  t.eq((await placed(page)).length, 2, 'pieces placed');
  let rec = (await freeRecs(page))[0], p = await topOf(page, rec);
  await page.mouse.click(p.x, p.y); await sleep(700);
  const tools = await page.$$eval('.tools button', b => b.map(x => x.dataset.a));
  t.ok(['move', 'more', 'unplace', 'shape'].every(a => tools.includes(a)), `card tools ${tools}`);
  // drag it 6 studs and place
  p = await topOf(page, rec); const dest = await proj(page, rec.x + 6.5, (rec.y + 1) * 0.4, rec.z + 0.5);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(dest.x, dest.y, { steps: 12 }); await page.mouse.up(); await sleep(300);
  await page.click('[data-a=place]'); await sleep(500);
  const after = await freeRecs(page);
  t.ok(after.length === 2 && after.some(b => b.x - rec.x >= 5 && Math.abs(b.z - rec.z) <= 1), 'moved piece lands about 6 studs over');
  await page.evaluate(() => document.querySelector('.tray .bin.sel')?.click());
  // to tray
  rec = (await freeRecs(page))[0]; p = await topOf(page, rec); await page.mouse.click(p.x, p.y); await sleep(500);
  await page.click('[data-a=unplace]'); await sleep(400);
  t.eq((await placed(page)).length, 1, 'pieces left after To tray');
  // tap the card: take one more of the same
  rec = (await freeRecs(page))[0]; p = await topOf(page, rec); await page.mouse.click(p.x, p.y); await sleep(700);
  await page.click('#callout'); await sleep(600);
  t.ok(/tap where it goes/.test(await page.textContent('#toast')), 'tapping the card takes one from the tray');
  t.ok(await page.$('[data-a=place]'), 'Place is offered for the taken piece');
}
