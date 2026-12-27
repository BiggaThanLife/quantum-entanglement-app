// The ⋯ menu's pile size puts that many pieces on the table.
import { openXFiles, sleep } from './lib.mjs';
export const needsManual = true;
export default async function (t, { page }) {
  await openXFiles(page);
  t.eq(await page.evaluate(() => window.__bb.stage.sortStats().pile), 40, 'pieces on the table by default');
  await page.click('#menu'); await sleep(300);
  t.eq(await page.$$eval('.pileSize button', b => b.map(x => x.innerText.replace(/\s+/g, ' '))), ['Small 40', 'Big 100', 'Huge 200'], 'pile size choices');
  await page.click('button[value=pile100]'); await sleep(9000);
  t.eq(await page.evaluate(() => window.__bb.stage.sortStats().pile), 100, 'pieces on the table after choosing Big');
  t.eq(await page.evaluate(() => localStorage.getItem('bb.pile.v1')), '100', 'choice remembered');
}
