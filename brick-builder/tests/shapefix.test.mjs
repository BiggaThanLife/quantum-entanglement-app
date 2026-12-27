// The shape fixer: edit a panel, save it for every copy, go back to the original, accept as fine.
import { openXFiles, proj, topOf, freeRecs, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page, { skipSort: true }); await sleep(25000);
  const meshH = () => page.evaluate(() => { let h = null; window.__bb.stage.scene.traverse(o => { if (o.userData?.partId === '87544' && o.userData.b) { const g = o.children[0].geometry; g.computeBoundingBox(); h = +(g.boundingBox.max.y - g.boundingBox.min.y).toFixed(2); } }); return h; });
  await page.click('.tray .bin.find'); await page.fill('.findSheet input', '4585429'); await sleep(800);
  await page.click('.findSheet .frow'); await sleep(400);
  let p = await proj(page, 6, 0.4, 6); await page.mouse.click(p.x, p.y); await sleep(300); await page.click('[data-a=place]'); await sleep(800);
  await page.evaluate(() => document.querySelector('.tray .bin.sel')?.click());
  const h0 = await meshH();
  p = await topOf(page, (await freeRecs(page))[0]); await page.mouse.click(p.x, p.y); await sleep(1500);
  await page.click('[data-a=shape]');
  await page.waitForFunction(() => /%/.test(document.querySelector('.shapeSheet .sscore')?.textContent || ''), null, { timeout: 120000 });
  await page.click('.shapeSheet [data-s=h][data-d="-1"]'); await sleep(600);
  await page.click('.shapeSheet [data-t=mirror]'); await sleep(600);
  await page.click('.shapeSheet .save'); await sleep(1200);
  t.eq(JSON.parse(await page.evaluate(() => localStorage.getItem('bb.shapes.v1'))), { 87544: { h: 6, mirror: true } }, 'saved fix');
  t.ok(await meshH() < h0, 'the placed panel is redrawn lower');
  await page.click('[data-a=shape]'); await sleep(800); await page.click('.shapeSheet .reset'); await sleep(1200);
  t.eq(await meshH(), h0, 'Back to original restores the height');
  await page.click('[data-a=shape]'); await sleep(800); await page.click('.shapeSheet .ok'); await sleep(800);
  t.eq(await page.evaluate(() => window.__bb.scores.get('87544')), 1, 'Looks fine stores a full score');
}
