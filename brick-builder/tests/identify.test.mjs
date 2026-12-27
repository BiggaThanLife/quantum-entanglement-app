// Tap a piece in a step's parts box: the parts list names the exact piece and colour.
import { openXFiles, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page);
  await page.click('#manualBtn'); await sleep(2000);
  await page.evaluate(() => { document.querySelector('#manual').style.height = '78vh'; });
  await sleep(20000);   // parts list prepared in the background
  const goto = async n => { await page.click('[data-m=goto]'); await sleep(200); const i = await page.$('#manual .pg input'); await i.fill(String(n)); await i.press('Enter'); await sleep(2500); };
  async function tap(fx, fy) {
    const pt = await page.evaluate(([fx, fy]) => { const v = document.querySelector('#manual .mview'), c = v.querySelector('canvas');
      v.scrollLeft = fx * c.clientWidth - v.clientWidth / 2; v.scrollTop = fy * c.clientHeight - v.clientHeight / 2;
      const r = c.getBoundingClientRect(); return { x: r.left + fx * r.width, y: r.top + fy * r.height }; }, [fx, fy]);
    const t0 = Date.now(); await page.mouse.click(pt.x, pt.y);
    await page.waitForSelector('.idSheet', { timeout: 30000 }); await sleep(300);
    const out = await page.evaluate(() => ({ title: document.querySelector('.idSheet .ftitle').textContent,
      els: [...document.querySelectorAll('.idSheet .frow')].map(r => r.dataset.el),
      cols: [...document.querySelectorAll('.idSheet .idcol b')].map(b => b.textContent) }));
    out.secs = (Date.now() - t0) / 1000;
    await page.click('.idSheet .x'); await sleep(300);
    return out;
  }
  await goto(14);
  let r = await tap(0.115, 0.092); t.eq(r.els[0], '303626', 'step 5 box: Black Plate 6 x 8'); t.eq(r.cols[0], 'Black', 'step 5 colour');
  t.ok(r.secs < 3, `identifying takes ${r.secs}s`);
  r = await tap(0.115, 0.54); t.eq(r.els[0], '4114319', 'step 6 box: Tan Brick 2 x 4');
  r = await tap(0.30, 0.37); t.eq(r.title, 'Colour here', 'a tap in the model gives a colour check'); t.eq(r.cols[0], 'Black', 'model colour');
  await goto(30); await page.click('[data-m=zoom]'); await sleep(2500);
  r = await tap(0.047, 0.53); t.eq(r.els[0], '302301', 'step 34: White Plate 1 x 2');
  r = await tap(0.089, 0.53); t.eq(r.els[0], '306901', 'step 34: White Tile 1 x 2');
  r = await tap(0.131, 0.53); t.eq(r.els[0], '6092597', 'step 34: Dark Red Jumper');
  r = await tap(0.173, 0.53); t.ok(r.els.slice(0, 2).includes('6092587'), 'step 34: Tan Jumper in the top two'); t.eq(r.cols[0], 'Tan', 'step 34 tan colour');
}
