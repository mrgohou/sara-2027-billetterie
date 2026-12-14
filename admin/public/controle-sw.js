// Applis de contrôle (Entrée principale, Espaces) : les rend installables et garde une copie des pages
// pour les ouvrir même si le réseau flanche.
// Jamais de cache pour /api : un passage doit toujours être vérifié par le serveur.
const CACHE = 'sara-controle-v2';
const SHELL = [
  '/controle-entree.html', '/controle-entree.webmanifest', '/icons/controle-192.png',
  '/controle-espaces.html', '/controle-espaces.webmanifest', '/icons/controle-espaces-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  // réseau d'abord : la version la plus récente ; la copie seulement si le réseau ne répond pas
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && SHELL.includes(url.pathname)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
