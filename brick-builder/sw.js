// Offline support.
// The app's own code (html, js, css) comes from the network when there is one, so an update
// arrives whole: serving cached files first could mix new and old modules after an update.
// Offline, the cached copy is used. Big files that don't change between versions (brick
// models, libraries, pictures) come from the cache first and are refreshed in the background.
// The LDraw index is network-first too, so it always agrees with the model pack, whose
// pieces are fetched with range requests straight from the network (a partial answer can't be cached).
const CACHE = 'brick-builder-v3';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await clients.claim();
})()));
const isCode = url => /\.(html|js|mjs|css|webmanifest)$|\/ldraw\/index\.json$/.test(url.pathname) && !url.pathname.includes('/vendor/') || url.pathname.endsWith('/');
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.headers.has('range')) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(e.request);
    const net = fetch(e.request, isCode(url) ? { cache: 'no-cache' } : undefined)
      .then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    if (isCode(url)) return net.catch(() => hit || Response.error());
    net.catch(() => {});
    return hit || net;
  }));
});
