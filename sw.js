/* sw.js — Service worker simple para uso offline.
   Estrategia: archivos propios, primero la red (3 s) y si no, la caché; librerías,
   desde la caché y se actualizan en segundo plano. Para forzar que todos reciban una versión nueva,
   subí el número de CACHE.

   IMPORTANTE: solo toca los archivos de la app, los scripts de las librerías
   (Chart.js y Firebase) y las fotos de "Cómo se hace" (free-exercise-db fijada). El tráfico de datos y de login de Firebase pasa
   directo, sin caché: si no, se rompería la sincronización. */
const CACHE = 'gym-v100';
// Fotos de "Cómo se hace": versión fija, no cambian nunca. Caché aparte para que no se borre al subir CACHE.
const FOTOS_CACHE = 'gym-fotos';
const FOTOS = 'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@1932bd844ae839ec2d9bcdc95be43f49636ee0d4/exercises/';
const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const LIBS = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.min.js',
  FB + 'firebase-app-compat.js',
  FB + 'firebase-auth-compat.js',
  FB + 'firebase-firestore-compat.js',
];
const FILES = [
  './', 'index.html', 'styles.css', 'muscles.js', 'fotos.js', 'store.js', 'cloud.js', 'app.js', 'seed.js',
  'firebase-config.js', 'rutina.json', 'ejemplo.json', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      // cache:'reload' = pedir siempre a la red (GitHub Pages guarda los archivos ~10 min).
      await Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'reload' }))));
      // Las librerías son opcionales: si no hay red ahora, se cachean en el primer uso.
      // mode 'cors': index.html las carga con integrity, y una respuesta opaca (no-cors) no pasaría esa verificación.
      for (const url of LIBS) {
        try { await c.add(new Request(url, { mode: 'cors' })); } catch (err) { /* nada */ }
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== FOTOS_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  const own = new URL(url).origin === self.location.origin;
  if (url.startsWith(FOTOS)) {                           // foto ya vista: desde la caché; si no, de la red y se guarda
    e.respondWith(caches.open(FOTOS_CACHE).then((c) => c.match(url).then((hit) => hit || fetch(url).then((res) => {
      if (res.ok) c.put(url, res.clone());
      return res;
    }))));
    return;
  }
  if (!own && !LIBS.includes(url)) return;               // Firebase (datos y login) y todo lo demás: directo a la red

  if (own) {
    // Archivos propios: primero la red (así una versión nueva llega entera en la primera apertura);
    // si no hay señal o tarda más de 3 s, lo guardado. Antes se servía lo guardado y se actualizaba
    // en segundo plano, pero iOS corta el service worker antes de guardar: index.html quedaba viejo
    // con app.js nuevo (gym-v78: "Cómo se hace" no aparecía porque faltaba fotos.js).
    const net = fetch(new Request(url, { cache: 'no-cache' })).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
      }
      return res;
    });
    e.waitUntil(net.catch(() => {}));
    const late = new Promise((r) => setTimeout(r, 3000));
    e.respondWith(
      Promise.race([net.catch(() => null), late.then(() => null)])
        .then((res) => res || caches.match(e.request, { ignoreSearch: true }))
        .then((res) => res || net)                        // nada guardado: esperar a la red
    );
    return;
  }

  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((cached) => {
      // Archivos propios: se revalida contra la red ignorando el caché HTTP.
      const req = own ? new Request(e.request.url, { cache: 'no-cache' }) : e.request;
      const network = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
