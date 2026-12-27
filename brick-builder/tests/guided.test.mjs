// The built-in cottage can be built step by step to the end.
import { openCottage, sleep } from './lib.mjs';
export default async function (t, { page }) {
  await openCottage(page);
  const ghost = () => page.evaluate(() => {
    const { stage } = window.__bb; const ghosts = stage.scene.children.find(o => o.isGroup && o.children.some(c => c.userData?.idx !== undefined));
    if (!ghosts?.children.length) return null;
    let best = null;
    for (const gh of ghosts.children) { const g = gh.children[0].geometry; g.computeBoundingBox();
      const c = g.boundingBox.getCenter(gh.position.clone()); gh.children[0].localToWorld(c);
      const d = c.distanceTo(stage.camera.position); c.project(stage.camera);
      if (!best || d < best.d) best = { d, x: (c.x + 1) / 2 * innerWidth, y: (1 - c.y) / 2 * innerHeight, k: gh.userData.b.p + '/' + gh.userData.b.c }; }
    return best;
  });
  for (let k = 0; k < 60; k++) {
    const g = await ghost(); if (!g) break;
    if (!await page.$(`.tray .bin[data-k="${g.k}"]`)) {
      if (await page.$('.tray .bin.back')) await page.click('.tray .bin.back');
      await page.click(`.tray .bin.folder[data-color="${g.k.split('/')[1]}"]`);
    }
    await page.click(`.tray .bin[data-k="${g.k}"]`); await sleep(60);
    await page.mouse.click(g.x, g.y); await sleep(180);
  }
  t.ok(/Complete/.test(await page.textContent('#status')), 'cottage completes');
}
