// Build from blocks: the hanging-bracket preset, side studs, hold-to-repeat, save. Windows draw as frames.
import { openXFiles, proj, topOf, freeRecs, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true }); await sleep(25000);
  const score = async () => { await page.waitForFunction(() => /%/.test(document.querySelector('.shapeSheet .sscore')?.textContent || ''), null, { timeout: 120000 }); await sleep(400); return +(await page.textContent('.shapeSheet .sscore')).match(/(\d+)%/)[1]; };
  async function placeAndOpen(q, re, x, z, tapY) {
    await page.click('.tray .bin.find'); await page.fill('.findSheet input', q); await sleep(800);
    for (const r of await page.$$('.findSheet .frow')) if (re.test(await r.innerText())) { await r.click(); break; }
    await sleep(300);
    let p = await proj(page, x, 0.4, z); await page.mouse.click(p.x, p.y); await sleep(300); await page.click('[data-a=place]'); await sleep(800);
    await page.evaluate(() => document.querySelector('.tray .bin.sel')?.click());
    const rec = (await freeRecs(page)).find(b => Math.abs(b.x - x) <= 1 && Math.abs(b.z - z) <= 1);
    p = await topOf(page, rec); await page.mouse.click(p.x, p.y); await sleep(1200);
    await page.click('[data-a=shape]');
  }
  await placeAndOpen('99780', /Bracket 1 . 2 - 1 . 2 Inverted/, 4, 4, 0.4);
  await score();
  await page.click('.shapeSheet [data-mode=blocks]'); await sleep(300);
  for (const b of await page.$$('.shapeSheet [data-f=preset] button')) if ((await b.innerText()) === 'Bracket, hanging') await b.click();
  t.ok(await score() >= 60, 'hanging bracket preset is close to the manual');
  t.eq((await page.$$eval('.shapeSheet .blist [data-sel]', b => b.length)), 2, 'preset blocks');
  await page.click('.shapeSheet .blist [data-sel="1"]'); await sleep(200);
  const hbEl = await page.$('.shapeSheet [data-bs=h][data-d="1"]'); await hbEl.scrollIntoViewIfNeeded(); await sleep(200);
  const hb = await hbEl.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await sleep(800); await page.mouse.up();
  const hv = await page.textContent('.shapeSheet [data-bv=h]');
  t.ok(parseInt(hv) >= 5, `holding + keeps stepping (${hv})`);
  await page.click('.shapeSheet .save'); await sleep(1500);
  const fix = JSON.parse(await page.evaluate(() => localStorage.getItem('bb.shapes.v1')))['99780'];
  t.ok(fix?.kind === 'custom' && fix.blocks.length === 2 && fix.blocks[1].y < 0, 'saved a block-built piece with a hanging block');
  await placeAndOpen('window 1 x 2 x 3 flat', /Window 1 . 2 . 3 Flat Front/, 10, 4, 3.4);
  t.ok(await score() >= 70, 'window draws as a frame matching the manual');
}
