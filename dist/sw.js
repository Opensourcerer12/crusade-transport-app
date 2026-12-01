/* Offline cache: navigation loads fresh when online, and falls back to the
   cached shell at the venue when the signal drops. */
const CACHE = 'crusade-transport-v3';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(self.location.origin)) return;
  // The shared roster is live data: never serve it from the offline cache.
  if (new URL(request.url).pathname.startsWith('/api/')) return;

  const isPage = request.mode === 'navigate';

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });

      if (isPage) return network.catch(() => cached || caches.match('/index.html'));
      return cached || network.catch(() => caches.match('/index.html'));
    }),
  );
});
