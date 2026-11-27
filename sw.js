/* eslint-env serviceworker */
/**
 * sw.js — Service Worker de CivicGuard (scope global "/").
 *
 * Responsabilidades:
 *  - Precarga del App Shell en `install`.
 *  - Limpieza de cachés con versionado en `activate` + skipWaiting/clients.claim.
 *  - Estrategias de red: stale-while-revalidate para el shell,
 *    network-first con fallback para la API.
 *  - Background Sync: envía reportes pendientes guardados en IndexedDB.
 *  - Push + notificationclick.
 *
 * Se registra como worker clásico para máxima compatibilidad (sin imports).
 */

const CACHE_VERSION = 'civicguard-v1.0.0';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const IMAGE_CACHE = `${CACHE_VERSION}-images`;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/styles.css',
  '/manifest.json',
  '/js/app.js',
  '/js/config.js',
  '/js/db.js',
  '/js/geo.js',
  '/js/camera.js',
  '/js/api.js',
  '/js/sync.js',
  '/js/push.js',
  '/js/ui.js',
  '/js/reports.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-192.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
];

const OFFLINE_URL = '/offline.html';
const SYNC_TAG = 'civicguard-sync-reports';
const API_PATH = '/api/';
const NETWORK_TIMEOUT = 6000;

/* ======================================================== INDEXEDDB (SW) */

const DB_NAME = 'civicguard';
const DB_VERSION = 1;
const STORE_REPORTS = 'reports';
const STORE_PHOTOS = 'photos';

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_REPORTS)) {
        const store = db.createObjectStore(STORE_REPORTS, { keyPath: 'id' });
        store.createIndex('state', 'state');
        store.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS, { keyPath: 'reportId' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbGet(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbGetByState(db, state) {
  return new Promise((resolve, reject) => {
    const index = db.transaction(STORE_REPORTS, 'readonly').objectStore(STORE_REPORTS).index('state');
    const request = index.getAll(state);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbPut(db, storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function getPendingReports() {
  const db = await openDB();
  const [pending, failed] = await Promise.all([
    idbGetByState(db, 'pendiente'),
    idbGetByState(db, 'error'),
  ]);
  return [...pending, ...failed].sort((a, b) => a.createdAt - b.createdAt);
}

/* ============================================================ INSTALL */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // addAll es atómico: si un recurso falla, todo el install falla.
      // Se precargan individualmente para tolerar assets opcionales.
      await Promise.all(
        SHELL_ASSETS.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (response.ok) await cache.put(url, response);
          } catch (error) {
            console.warn('[sw] No se pudo precargar', url, error.message);
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

/* =========================================================== ACTIVATE */

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE && key !== IMAGE_CACHE)
          .map((key) => caches.delete(key))
      );

      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.disable();
      }

      await self.clients.claim();
      await notifyClients({ type: 'ACTIVATED', version: CACHE_VERSION });
    })()
  );
});

/* ============================================================== FETCH */

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Solo se gestionan recursos del propio origen y fuentes externas de imagen.
  if (url.origin !== self.location.origin) {
    if (request.destination === 'image') event.respondWith(networkFirstImage(request));
    return;
  }

  // API: network-first con degradación controlada.
  if (url.pathname.startsWith(API_PATH)) {
    event.respondWith(networkFirstApi(request));
    return;
  }

  // Navegaciones: shell cacheado primero (app shell inmutable) + revalidación.
  if (request.mode === 'navigate') {
    event.respondWith(staleWhileRevalidate(request, SHELL_CACHE, '/index.html'));
    return;
  }

  if (url.pathname === '/sw.js') return;

  event.respondWith(staleWhileRevalidate(request, SHELL_CACHE));
});

/** Devuelve caché al instante y actualiza en segundo plano. */
async function staleWhileRevalidate(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  const cacheKey = fallbackUrl && request.mode === 'navigate' ? fallbackUrl : request;
  const cached = await cache.match(cacheKey, { ignoreSearch: request.mode === 'navigate' });

  const network = fetch(request)
    .then(async (response) => {
      if (response && response.ok && response.type === 'basic') {
        await cache.put(cacheKey, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    network.catch(() => {});
    return cached;
  }

  const fresh = await network;
  if (fresh) return fresh;

  if (fallbackUrl) {
    const fallback = (await cache.match(fallbackUrl)) ?? (await caches.match(OFFLINE_URL));
    if (fallback) return fallback;
  }

  return new Response('Recurso no disponible sin conexión.', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/** API: red con timeout; si falla devuelve un JSON que el front interpreta. */
async function networkFirstApi(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT);

  try {
    const response = await fetch(request, { signal: controller.signal });
    const cache = await caches.open(RUNTIME_CACHE);
    if (response.ok && request.url.endsWith('/reports')) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;

    return new Response(
      JSON.stringify({ offline: true, error: 'Sin conexión con el servidor.', cached: false }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Imágenes remotas: red con reserva en caché aparte. */
async function networkFirstImage(request) {
  const cache = await caches.open(IMAGE_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response('', { status: 504 });
  }
}

/* ==================================================== BACKGROUND SYNC */

self.addEventListener('sync', (event) => {
  if (event.tag !== SYNC_TAG) return;
  event.waitUntil(syncPendingReports());
});

/** Envía los reportes pendientes y actualiza su estado en IndexedDB. */
async function syncPendingReports() {
  let sent = 0;
  let failed = 0;

  try {
    const reports = await getPendingReports();
    if (!reports.length) {
      await notifyClients({ type: 'SYNC_COMPLETE', sent: 0, failed: 0 });
      return;
    }

    const db = await openDB();

    for (const report of reports) {
      try {
        const photo = report.hasPhoto ? await idbGet(db, STORE_PHOTOS, report.id) : null;
        const response = await postReport(report, photo?.blob ?? null);

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const payload = await response.json().catch(() => ({}));
        await idbPut(db, STORE_REPORTS, {
          ...report,
          state: 'sincronizado',
          remoteId: payload?.id ?? report.remoteId ?? report.id,
          syncedAt: Date.now(),
          updatedAt: Date.now(),
          syncError: null,
        });
        sent += 1;
        await notifyClients({ type: 'SYNC_PROGRESS', sent, failed, total: reports.length });
      } catch (error) {
        failed += 1;
        await idbPut(db, STORE_REPORTS, {
          ...report,
          state: 'error',
          syncError: error.message,
          updatedAt: Date.now(),
        });
      }
    }

    if (sent > 0) {
      await idbPut(db, 'meta', { key: 'lastSyncAt', value: Date.now(), updatedAt: Date.now() });
    }
  } catch (error) {
    console.error('[sw] Fallo en sincronización:', error);
  }

  await notifyClients({ type: 'SYNC_COMPLETE', sent, failed });

  // Si algo falló, se relanza el sync para reintentar cuando haya red.
  if (failed > 0 && self.registration.sync) {
    await self.registration.sync.register(SYNC_TAG).catch(() => {});
  }
}

function postReport(report, photoBlob) {
  if (photoBlob) {
    const form = new FormData();
    form.append('payload', JSON.stringify(report));
    form.append('photo', photoBlob, `report-${report.id}.jpg`);
    return fetch('/api/reports', { method: 'POST', body: form });
  }
  return fetch('/api/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
}

async function notifyClients(message) {
  const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientList) {
    client.postMessage(message);
  }
}

/* ============================================================== PUSH */

self.addEventListener('push', (event) => {
  let payload = {
    title: 'CivicGuard',
    body: 'Hay una actualización en tus reportes.',
    url: '/?view=reports',
    tag: 'civicguard-update',
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/favicon-32.png',
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url, reportId: payload.reportId ?? null },
      vibrate: [120, 60, 120],
      actions: [
        { action: 'open', title: 'Ver reporte' },
        { action: 'dismiss', title: 'Descartar' },
      ],
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = new URL(event.notification.data?.url ?? '/?view=reports', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'NOTIFICATION_CLICK', reportId: event.notification.data?.reportId ?? null });
          return client.focus();
        }
      }

      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })()
  );
});

/* ========================================================== MENSAJES */

self.addEventListener('message', (event) => {
  const { type } = event.data ?? {};

  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (type === 'SYNC_NOW') {
    event.waitUntil(
      (async () => {
        await syncPendingReports();
      })()
    );
    return;
  }

  if (type === 'GET_VERSION' && event.source) {
    event.source.postMessage({ type: 'VERSION', version: CACHE_VERSION });
  }
});
