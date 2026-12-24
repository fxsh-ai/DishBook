const SHELL_CACHE = 'dishbook-shell-v5';
const PHOTO_CACHE = 'dishbook-photos-v1';
const TILE_CACHE = 'dishbook-map-tiles-v3';
const ACTIVE_CACHES = new Set([SHELL_CACHE, PHOTO_CACHE, TILE_CACHE]);
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
const MAX_TILE_ENTRIES = 420;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !ACTIVE_CACHES.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isMapTileOrigin(hostname) {
  return (
    hostname === 'tiles.openfreemap.org' ||
    hostname === 'tile.openstreetmap.org' ||
    hostname.endsWith('.tile.openstreetmap.org')
  );
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
  } catch {
    // Ignore cache trim errors.
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Cache viewed OpenFreeMap vector tiles, fonts, and TileJSON so browsed areas render smoothly offline.
  if (isMapTileOrigin(url.hostname)) {
    const isDynamicTileJson = url.hostname === 'tiles.openfreemap.org' && url.pathname === '/planet';
    if (isDynamicTileJson) {
      event.respondWith(
        caches.open(TILE_CACHE).then((cache) =>
          fetch(request)
            .then((res) => {
              if (res.ok) {
                cache.put(request, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => cache.match(request).then((cached) => cached || new Response('', { status: 504 }))),
        ),
      );
      return;
    }

    event.respondWith(
      caches.open(TILE_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request)
            .then((res) => {
              if (res.ok || res.type === 'opaque') {
                cache.put(request, res.clone()).catch(() => {});
                void trimCache(TILE_CACHE, MAX_TILE_ENTRIES);
              }
              return res;
            })
            .catch(() => new Response('', { status: 504 }));
        }),
      ),
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Cache-first for versioned dish photos (/api/photos/:id?v=...) so every photo works offline.
  if (url.pathname.startsWith('/api/photos/')) {
    event.respondWith(
      caches.open(PHOTO_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request)
            .then((res) => {
              if (res.ok) {
                cache.put(request, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => new Response('', { status: 504 }));
        }),
      ),
    );
    return;
  }

  // Never serve stale JSON API responses from the SW; IndexedDB handles offline data and mutations.
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Network-first for HTML navigations so deploys appear immediately; fall back to cached shell offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Stale-while-revalidate for static assets (JS/CSS/icons) so offline launches work instantly.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached ?? network;
    }),
  );
});
