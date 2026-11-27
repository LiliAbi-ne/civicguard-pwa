/**
 * db.js — Wrapper de IndexedDB basado en promesas.
 * Sin localStorage/sessionStorage: toda la persistencia es asíncrona.
 *
 * Stores:
 *  - reports: reportes (clave: id, índice: state, createdAt)
 *  - photos:  Blobs de evidencia (clave: reportId)
 *  - meta:    pares clave/valor (última sincronización, etc.)
 */

import {
  DB_NAME,
  DB_VERSION,
  STORE_REPORTS,
  STORE_PHOTOS,
  STORE_META,
} from './config.js';

let dbPromise = null;

function upgrade(db, _oldVersion, tx) {
  if (!db.objectStoreNames.contains(STORE_REPORTS)) {
    const reports = db.createObjectStore(STORE_REPORTS, { keyPath: 'id' });
    reports.createIndex('state', 'state', { unique: false });
    reports.createIndex('createdAt', 'createdAt', { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
    db.createObjectStore(STORE_PHOTOS, { keyPath: 'reportId' });
  }

  if (!db.objectStoreNames.contains(STORE_META)) {
    db.createObjectStore(STORE_META, { keyPath: 'key' });
  }

  // Evita advertencias de transacciones sin uso en algunos motores.
  void tx;
}

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('IndexedDB no está disponible en este entorno.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => upgrade(request.result, event.oldVersion, request.transaction);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => console.warn('[db] Apertura bloqueada por otra pestaña.');
  });

  return dbPromise;
}

/** Envuelve una petición IDB en Promesa. */
function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Ejecuta una transacción y resuelve cuando se confirma. */
function withStore(storeName, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store, tx);
        } catch (error) {
          tx.abort();
          reject(error);
          return;
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('Transacción abortada'));
      })
  );
}

/* ---------------------------------------------------------------- Reportes */

export function putReport(report) {
  return withStore(STORE_REPORTS, 'readwrite', (store) => store.put(report));
}

export function getReport(id) {
  return openDB().then((db) =>
    promisify(db.transaction(STORE_REPORTS, 'readonly').objectStore(STORE_REPORTS).get(id))
  );
}

export function getAllReports() {
  return openDB().then((db) =>
    promisify(db.transaction(STORE_REPORTS, 'readonly').objectStore(STORE_REPORTS).getAll())
  )
    .then((rows) => rows.sort((a, b) => b.createdAt - a.createdAt));
}

export function getReportsByState(state) {
  return openDB()
    .then((db) => {
      const index = db.transaction(STORE_REPORTS, 'readonly').objectStore(STORE_REPORTS).index('state');
      return promisify(index.getAll(state));
    })
    .then((rows) => rows.sort((a, b) => b.createdAt - a.createdAt));
}

export function countReportsByState(state) {
  return openDB().then((db) => {
    const index = db.transaction(STORE_REPORTS, 'readonly').objectStore(STORE_REPORTS).index('state');
    return promisify(index.count(state));
  });
}

export function deleteReport(id) {
  return withStore(STORE_REPORTS, 'readwrite', (store) => store.delete(id));
}

/* ------------------------------------------------------------------ Fotos */

export function putPhoto(reportId, blob, meta = {}) {
  const record = {
    reportId,
    blob,
    type: blob.type || 'image/jpeg',
    size: blob.size,
    createdAt: Date.now(),
    ...meta,
  };
  return withStore(STORE_PHOTOS, 'readwrite', (store) => store.put(record));
}

export function getPhoto(reportId) {
  return openDB().then((db) =>
    promisify(db.transaction(STORE_PHOTOS, 'readonly').objectStore(STORE_PHOTOS).get(reportId))
  );
}

export function deletePhoto(reportId) {
  return withStore(STORE_PHOTOS, 'readwrite', (store) => store.delete(reportId));
}

/* ------------------------------------------------------------------- Meta */

export function setMeta(key, value) {
  return withStore(STORE_META, 'readwrite', (store) => store.put({ key, value, updatedAt: Date.now() }));
}

export function getMeta(key, fallback = null) {
  return openDB()
    .then((db) => promisify(db.transaction(STORE_META, 'readonly').objectStore(STORE_META).get(key)))
    .then((row) => (row ? row.value : fallback));
}

/** Borra los reportes y fotos ya sincronizados (mantenimiento opcional). */
export async function clearSynced() {
  const reports = await getAllReports();
  const targets = reports.filter((r) => r.state === 'sincronizado');
  for (const report of targets) {
    await deletePhoto(report.id);
    await deleteReport(report.id);
  }
  return targets.length;
}

/** Estadísticas para la vista de estado. */
export async function getStats() {
  const [reports, photos] = await Promise.all([
    getAllReports(),
    openDB().then((db) => promisify(db.transaction(STORE_PHOTOS, 'readonly').objectStore(STORE_PHOTOS).count())),
  ]);
  return {
    total: reports.length,
    photos,
    pendientes: reports.filter((r) => r.state === 'pendiente' || r.state === 'error').length,
    sincronizados: reports.filter((r) => r.state === 'sincronizado').length,
    solucionados: reports.filter((r) => r.state === 'solucionado').length,
  };
}
