/**
 * sync.js — Sincronización de reportes pendientes.
 *
 * Estrategia:
 *  1. Con soporte de SyncManager → registra el tag y deja trabajar al Service Worker
 *     (funciona incluso si la app está cerrada).
 *  2. Sin soporte → reintenta al evento `online` y con un flush manual.
 *  3. Network-First: intenta la API; si falla, el reporte sigue en IndexedDB.
 */

import { SYNC_TAG } from './config.js';
import { submitReport } from './api.js';
import { getReportsByState } from './db.js';
import { updateReportState } from './reports.js';
import { getPhoto, setMeta } from './db.js';

let flushing = null;

export function supportsBackgroundSync() {
  return 'serviceWorker' in navigator && 'SyncManager' in window;
}

/** Pide al navegador que sincronice cuando haya red. */
export async function requestBackgroundSync() {
  if (!('serviceWorker' in navigator)) return false;

  try {
    const registration = await navigator.serviceWorker.ready;
    if (supportsBackgroundSync() && registration.sync) {
      await registration.sync.register(SYNC_TAG);
      return true;
    }
  } catch (error) {
    console.warn('[sync] No se pudo registrar background sync:', error);
  }
  return false;
}

/** Envía un reporte al backend y actualiza su estado local. */
export async function pushReport(report) {
  const photo = report.hasPhoto ? await getPhoto(report.id) : null;

  try {
    const response = await submitReport(report, photo?.blob ?? null);
    return await updateReportState(report.id, 'sincronizado', {
      remoteId: response?.id ?? report.id,
      syncError: null,
    });
  } catch (error) {
    await updateReportState(report.id, 'error', { syncError: error.message });
    throw error;
  }
}

/**
 * Vacía la cola de pendientes. Devuelve un resumen.
 * Protegido contra ejecuciones concurrentes.
 */
export function flushPendingReports({ onProgress } = {}) {
  if (flushing) return flushing;

  flushing = (async () => {
    if (!navigator.onLine) {
      return { sent: 0, failed: 0, offline: true };
    }

    const pending = [
      ...(await getReportsByState('pendiente')),
      ...(await getReportsByState('error')),
    ];

    let sent = 0;
    let failed = 0;

    for (const report of pending) {
      try {
        await pushReport(report);
        sent += 1;
        onProgress?.({ report, sent, failed, total: pending.length });
      } catch {
        failed += 1;
        onProgress?.({ report, sent, failed, total: pending.length });
      }
    }

    if (sent > 0) await setMeta('lastSyncAt', Date.now());

    return { sent, failed, offline: false, total: pending.length };
  })();

  return flushing.finally(() => {
    flushing = null;
  });
}

/**
 * Activa los reintentos automáticos.
 * @param {{onResult?: Function}} options
 */
export function initSyncFallback({ onResult } = {}) {
  const run = async () => {
    if (!navigator.onLine) return;
    const result = await flushPendingReports();
    if (result.sent || result.failed) onResult?.(result);
  };

  window.addEventListener('online', run);

  // Reintento periódico suave cuando la app está abierta y hay pendientes.
  const interval = setInterval(() => {
    if (navigator.onLine && document.visibilityState === 'visible') run();
  }, 60000);

  return () => {
    window.removeEventListener('online', run);
    clearInterval(interval);
  };
}

/** Escucha mensajes del SW (sincronización completada en segundo plano). */
export function listenForSyncMessages(handler) {
  if (!('serviceWorker' in navigator)) return () => {};
  const listener = (event) => {
    if (event.data?.type === 'SYNC_COMPLETE' || event.data?.type === 'SYNC_PROGRESS') {
      handler(event.data);
    }
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}
