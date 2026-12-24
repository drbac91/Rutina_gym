/* sw.js — Service worker simple para uso offline.
   Estrategia: archivos propios, siempre de la caché de ESTA versión, que se instala entera o no se instala;
   librerías, desde la caché y se actualizan en segundo plano. Para forzar que todos reciban una versión
   nueva, subí el número de CACHE.

   IMPORTANTE: solo toca los archivos de la app, los scripts de las librerías
   (Chart.js y Firebase) y las fotos de "Cómo se hace" (free-exercise-db fijada). El tráfico de datos y de login de Firebase pasa
   directo, sin caché: si no, se rompería la sincronización. */
const CACHE = 'gym-v119';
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
  'firebase-config.js', 'ejemplo.json', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      // cache:'reload' y ?v= : siempre de la red y sin las copias viejas (~10 min) de GitHub Pages.
      await Promise.all(FILES.map(async (f) => {
        const res = await fetch(f + '?v=' + CACHE, { cache: 'reload' });
        if (!res.ok) throw new Error(f + ': ' + res.status);
        await c.put(f, res);
      }));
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
      // solo las propias: Garage Radar comparte el origen drbac91.github.io y guarda las suyas
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gym-') && k !== CACHE && k !== FOTOS_CACHE).map((k) => caches.delete(k))))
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
    // Todo de la misma versión: pedirlos a la red de a uno mezclaba archivos nuevos y viejos con mala señal.
    // La versión nueva se baja entera al instalarse el sw.js nuevo; app.js se entera y recarga o avisa.
    e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
    return;
  }

  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(e.request).then((res) => {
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
