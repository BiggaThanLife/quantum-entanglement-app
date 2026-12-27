// Runs the browser tests on a phone-sized screen.
//   node tests/run.mjs            all tests
//   node tests/run.mjs zoom card  only those
// Tests that need the X-Files manual are skipped unless tests/fixtures/21369.pdf exists
// (or MANUAL_PDF points to it). Screenshots go to tests/shots/.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { Check, openApp, hasManual, ROOT } from './lib.mjs';

const APP = path.dirname(ROOT), PORT = +(process.env.PORT || 8765);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.csv': 'text/csv', '.gz': 'application/gzip', '.bin': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const p = path.join(APP, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(APP)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    const type = TYPES[path.extname(p)] || 'application/octet-stream', m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    if (m) { res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${m[1]}-${m[2]}/${data.length}` }); return res.end(data.subarray(+m[1], +m[2] + 1)); }
    res.writeHead(200, { 'Content-Type': type }); res.end(data);
  });
});
await new Promise((ok, bad) => server.listen(PORT, ok).on('error', bad));

const want = process.argv.slice(2);
const files = fs.readdirSync(ROOT).filter(f => f.endsWith('.test.mjs')).filter(f => !want.length || want.some(w => f.startsWith(w)));
let failed = 0, skipped = 0;
for (const f of files) {
  const mod = await import(path.join(ROOT, f)), name = f.replace('.test.mjs', '');
  if (mod.needsManual && !hasManual()) { console.log(`SKIP  ${name} (no manual PDF)`); skipped++; continue; }
  const t = new Check(name), t0 = Date.now(), app = await openApp();
  try { await mod.default(t, app); } catch (e) { t.fails.push('crashed: ' + e.message.split('\n')[0]); }
  await app.shot(name).catch(() => {});
  if (app.errors.length) t.fails.push('page errors: ' + app.errors.slice(0, 3).join(' | '));
  await app.browser.close();
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if (t.fails.length) { failed++; console.log(`FAIL  ${name} (${secs}s)`); t.fails.forEach(m => console.log('      - ' + m)); }
  else console.log(`PASS  ${name} (${secs}s)`);
}
server.close();
console.log(`\n${files.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed ? 1 : 0);
