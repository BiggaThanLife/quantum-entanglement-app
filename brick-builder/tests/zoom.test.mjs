// Quick Zoom taps and page turns never leave a wrong-sized page on screen.
import { openXFiles, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page);
  await page.click('#manualBtn'); await sleep(2500);
  const size = () => page.evaluate(() => { const v = document.querySelector('#manual .mview'), c = v.querySelector('canvas'), r = c.getBoundingClientRect(), vr = v.getBoundingClientRect();
    return { w: Math.round(r.width), left: Math.round(r.left - vr.left), canvases: v.querySelectorAll('canvas').length }; });
  const s0 = await size();
  for (let i = 0; i < 9; i++) { await page.click('[data-m=zoom]'); if (i % 4 === 1) await page.click('[data-m=next]'); await sleep(i % 3 ? 30 : 200); }
  await sleep(2500);
  t.eq(await size(), s0, 'back at 1x after quick taps');
  await page.click('[data-m=zoom]'); await sleep(1500);
  t.ok((await size()).w > s0.w * 1.8, 'Zoom 2× doubles the page');
  t.eq(await page.textContent('[data-m=zoom]'), 'Zoom 2×', 'zoom label');
}
