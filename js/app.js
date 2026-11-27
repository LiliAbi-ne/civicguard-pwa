/**
 * app.js — Punto de entrada. Orquesta shell, formulario, listas, sync y push.
 * Toda la persistencia es asíncrona (IndexedDB + Cache API). Cero localStorage.
 */

import { APP_VERSION } from './config.js';
import { getPosition, GEO_ERRORS, formatCoords, getPermissionState } from './geo.js';
import {
  openStream,
  closeStream,
  grabFrame,
  compressImage,
  isCameraSupported,
  formatBytes,
} from './camera.js';
import {
  createReport,
  listReports,
  clearPhotoUrlCache,
  renderReportList,
  renderDetail,
  removeReport,
  updateReportState,
} from './reports.js';
import {
  requestBackgroundSync,
  flushPendingReports,
  supportsBackgroundSync,
  initSyncFallback,
  listenForSyncMessages,
} from './sync.js';
import {
  isPushSupported,
  permissionState,
  enablePush,
  disablePush,
  getSubscription,
  triggerTestPush,
} from './push.js';
import { resolveReport } from './api.js';
import { getStats, getMeta } from './db.js';
import {
  toast,
  initNavigation,
  initConnectionIndicator,
  setPendingCount,
  setPill,
  setButtonBusy,
  stateLabel,
  typeLabel,
  formatDateTime,
  formatRelative,
} from './ui.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

/* =========================================================== ESTADO LOCAL */

const state = {
  location: null,
  photo: null, // { blob, url, width, height, source }
  reports: [],
  filter: 'todos',
  activeReport: null,
  installPrompt: null,
  cameraStream: null,
};

/* ============================================================ ARRANQUE */

document.addEventListener('DOMContentLoaded', init);

async function init() {
  if (!('indexedDB' in globalThis)) {
    toast('Este navegador no soporta IndexedDB. La app no puede guardar reportes.', { type: 'err', duration: 0 });
    return;
  }

  document.querySelectorAll('[data-app-version]').forEach((node) => {
    node.textContent = APP_VERSION;
  });

  initNavigation({
    onChange: (view) => {
      if (view === 'reports') refreshReports();
      if (view === 'status') refreshStatus();
    },
  });

  initConnectionIndicator({
    onOnline: () => {
      toast('Conexión restaurada. Sincronizando…', { type: 'ok' });
      runSync();
    },
    onOffline: () => toast('Trabajando sin conexión. Los reportes se guardan localmente.', { type: 'warn' }),
  });

  bindForm();
  bindReports();
  bindStatus();
  bindCameraDialog();
  bindShortcuts();

  initSyncFallback({
    onResult: (result) => {
      if (result.sent) toast(`Se sincronizaron ${result.sent} reporte(s).`, { type: 'ok' });
      refreshPending();
      refreshReports();
    },
  });

  listenForSyncMessages((data) => {
    if (data.type === 'SYNC_COMPLETE') {
      refreshPending();
      refreshReports();
      if (data.sent) toast(`Sincronización en segundo plano: ${data.sent} enviado(s).`, { type: 'ok' });
    }
  });

  await registerServiceWorker();
  await updateLocationLabel();
  await refreshPending();
  await refreshReports();
  await refreshStatus();

  // Sincroniza al abrir si hay red y pendientes.
  if (navigator.onLine) runSync({ silent: true });
}

/* ================================================= SERVICE WORKER */

let swRegistration = null;
let updateRequested = false;

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    setPill($('#status-sw'), 'No soportado', 'warn');
    return;
  }

  try {
    swRegistration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

    // Detección de actualizaciones
    swRegistration.addEventListener('updatefound', () => {
      const worker = swRegistration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          toast('Nueva versión disponible. Recargando para actualizar…', { type: 'warn', duration: 3000 });
          updateRequested = true;
          worker.postMessage({ type: 'SKIP_WAITING' });
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing || !updateRequested) return;
      refreshing = true;
      location.reload();
    });

    setPill($('#status-sw'), swRegistration.active ? 'Activo' : 'Instalando…', 'ok');

    // Revisa actualizaciones al volver a la app
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') swRegistration?.update().catch(() => {});
    });
  } catch (error) {
    console.error('[sw] Registro fallido:', error);
    setPill($('#status-sw'), 'Error', 'err');
  }
}

async function checkForUpdate() {
  if (!swRegistration) {
    toast('El service worker no está registrado.', { type: 'err' });
    return;
  }
  try {
    await swRegistration.update();
    toast('Buscando actualizaciones…', { type: 'info' });
    setTimeout(() => {
      if (!swRegistration.installing && !swRegistration.waiting) {
        toast('La aplicación está al día.', { type: 'ok' });
      }
    }, 2500);
  } catch (error) {
    toast(`No se pudo comprobar: ${error.message}`, { type: 'err' });
  }
}

/* ====================================================== FORMULARIO */

function bindForm() {
  const form = $('#report-form');
  const description = $('#description');
  const counter = $('#description-count');

  description.addEventListener('input', () => {
    counter.textContent = `${description.value.length}/280`;
    description.removeAttribute('aria-invalid');
  });

  // Validación accesible al enviar
  form.addEventListener('submit', onSubmit);

  $('#btn-locate').addEventListener('click', () => captureLocation({ explicit: true }));
  $('#btn-camera').addEventListener('click', openCamera);
  $('#btn-gallery').addEventListener('click', () => $('#photo-input').click());
  $('#photo-input').addEventListener('change', onFileSelected);
  $('#btn-remove-photo').addEventListener('click', clearPhoto);

  // Mantiene el foco visible en el chip seleccionado
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.tagName === 'TEXTAREA') return;
  });
}

async function captureLocation({ explicit = false } = {}) {
  const status = $('#location-status');
  const button = $('#btn-locate');

  if (explicit) setButtonBusy(button, true);
  status.classList.remove('is-error', 'is-ready');
  status.textContent = 'Obteniendo ubicación…';

  try {
    const position = await getPosition();
    state.location = position;
    status.textContent = formatCoords(position.lat, position.lng, position.accuracy);
    status.classList.add('is-ready');
    $('#lat').value = position.lat;
    $('#lng').value = position.lng;
    $('#accuracy').value = position.accuracy;
    if (explicit) toast('Ubicación capturada.', { type: 'ok', duration: 2400 });
    return position;
  } catch (error) {
    const message = error.code ? GEO_ERRORS[error.code] ?? error.message : error.message;
    status.textContent = message;
    status.classList.add('is-error');
    if (explicit) toast(message, { type: 'err' });
    return null;
  } finally {
    if (explicit) setButtonBusy(button, false);
  }
}

async function updateLocationLabel() {
  const status = $('#location-status');
  const permission = await getPermissionState();

  if (permission === 'denied') {
    status.textContent = 'Permiso de ubicación denegado';
    status.classList.add('is-error');
    return;
  }
  if (state.location) {
    status.textContent = formatCoords(state.location.lat, state.location.lng, state.location.accuracy);
    status.classList.add('is-ready');
    return;
  }
  status.textContent = 'Aún sin coordenadas';
}

async function onFileSelected(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    const blob = await compressImage(file);
    setPhoto(blob, 'file');
    toast('Foto lista para adjuntar.', { type: 'ok', duration: 2400 });
  } catch (error) {
    toast(error.message, { type: 'err' });
  }
}

function setPhoto(blob, source) {
  clearPhoto({ silent: true });
  const url = URL.createObjectURL(blob);
  state.photo = { blob, url, source, size: blob.size };

  const wrap = $('#photo-preview-wrap');
  const img = $('#photo-preview');
  img.src = url;
  img.alt = 'Vista previa de la evidencia fotográfica capturada';
  $('#photo-size').textContent = `${formatBytes(blob.size)} · ${source === 'camera' ? 'cámara' : 'archivo'}`;
  wrap.hidden = false;
}

function clearPhoto({ silent = false } = {}) {
  if (state.photo?.url) URL.revokeObjectURL(state.photo.url);
  state.photo = null;
  const wrap = $('#photo-preview-wrap');
  wrap.hidden = true;
  $('#photo-preview').removeAttribute('src');
  if (!silent) toast('Foto quitada.', { type: 'info', duration: 2000 });
}

async function onSubmit(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const submitButton = $('#btn-submit');
  const description = $('#description');
  const text = description.value.trim();

  if (!text) {
    description.setAttribute('aria-invalid', 'true');
    description.focus();
    toast('Escribe una breve descripción de la incidencia.', { type: 'err' });
    return;
  }

  const type = form.querySelector('input[name="type"]:checked')?.value ?? 'otro';
  const severity = form.querySelector('input[name="severity"]:checked')?.value ?? 'media';

  setButtonBusy(submitButton, true);

  try {
    // GPS obligatorio para la calidad del dato, con degradación elegante.
    let location = state.location;
    if (!location) location = await captureLocation();

    if (!location) {
      toast('No se pudo obtener la ubicación. El reporte se guardará sin coordenadas.', {
        type: 'warn',
        duration: 5000,
      });
    }

    const report = await createReport({
      type,
      severity,
      description: text,
      location,
      photoBlob: state.photo?.blob ?? null,
      photoMeta: state.photo
        ? { source: state.photo.source, width: null, height: null }
        : undefined,
    });

    form.reset();
    resetFormUi();

    toast(
      navigator.onLine ? 'Reporte guardado. Sincronizando…' : 'Reporte guardado sin conexión. Se sincronizará al recuperar la red.',
      { type: 'ok' }
    );

    await refreshPending();

    if (navigator.onLine) {
      runSync();
    } else {
      requestBackgroundSync();
    }

    await refreshReports();
    document.querySelector('.tab[data-tab="reports"]')?.click();
    void report;
  } catch (error) {
    console.error('[form] Error al guardar:', error);
    toast(`No se pudo guardar el reporte: ${error.message}`, { type: 'err' });
  } finally {
    setButtonBusy(submitButton, false);
  }
}

function resetFormUi() {
  clearPhoto({ silent: true });
  state.location = null;
  $('#lat').value = '';
  $('#lng').value = '';
  $('#accuracy').value = '';
  $('#location-status').textContent = 'Aún sin coordenadas';
  $('#location-status').classList.remove('is-ready', 'is-error');
  $('#description-count').textContent = '0/280';
  $('#description').removeAttribute('aria-invalid');
}

/* ========================================================= CÁMARA */

function bindCameraDialog() {
  const dialog = $('#camera-dialog');
  const closeButton = $('#btn-camera-close');
  const shutter = $('#btn-shutter');
  const fallback = $('#btn-camera-fallback');

  closeButton.addEventListener('click', () => closeCameraDialog());
  dialog.addEventListener('close', () => stopCamera());
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeCameraDialog();
  });

  shutter.addEventListener('click', async () => {
    const video = $('#camera-video');
    setButtonBusy(shutter, true);
    try {
      const blob = await grabFrame(video);
      setPhoto(blob, 'camera');
      closeCameraDialog();
      toast('Evidencia capturada.', { type: 'ok', duration: 2400 });
    } catch (error) {
      showCameraError(error.message);
    } finally {
      setButtonBusy(shutter, false);
    }
  });

  fallback.addEventListener('click', () => {
    closeCameraDialog();
    $('#photo-input').click();
  });
}

async function openCamera() {
  const dialog = $('#camera-dialog');
  const errorBox = $('#camera-error');

  if (!dialog.open) dialog.showModal();
  errorBox.hidden = true;

  if (!isCameraSupported()) {
    showCameraError('getUserMedia no está disponible. Usa “Usar selector de archivos”.');
    return;
  }

  try {
    const stream = await openStream();
    state.cameraStream = stream;
    const video = $('#camera-video');
    video.srcObject = stream;
    await video.play().catch(() => {});
  } catch (error) {
    showCameraError(error.message);
  }
}

function showCameraError(message) {
  const box = $('#camera-error');
  box.textContent = message;
  box.hidden = false;
}

function stopCamera() {
  closeStream(state.cameraStream);
  state.cameraStream = null;
  const video = $('#camera-video');
  video.srcObject = null;
}

function closeCameraDialog() {
  const dialog = $('#camera-dialog');
  stopCamera();
  if (dialog.open) dialog.close();
}

/* ========================================================= REPORTES */

function bindReports() {
  $$('.filter').forEach((button) => {
    button.addEventListener('click', () => {
      state.filter = button.dataset.filter;
      $$('.filter').forEach((b) => {
        const active = b === button;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      refreshReports();
    });
  });

  const dialog = $('#detail-dialog');
  dialog.addEventListener('close', () => {
    state.activeReport = null;
  });

  $('#btn-delete').addEventListener('click', async () => {
    const report = state.activeReport;
    if (!report) return;
    if (!confirm('¿Eliminar este reporte del dispositivo? Esta acción no se puede deshacer.')) return;

    await removeReport(report.id);
    clearPhotoUrlCache();
    dialog.close();
    toast('Reporte eliminado.', { type: 'ok' });
    await refreshPending();
    await refreshReports();
    await refreshStatus();
  });

  $('#btn-resolve').addEventListener('click', async () => {
    const report = state.activeReport;
    if (!report) return;

    const updated = await updateReportState(report.id, 'solucionado', { resolvedAt: Date.now() });
    if (updated) state.activeReport = updated;
    dialog.close();
    toast('Reporte marcado como solucionado.', { type: 'ok' });

    // Demo del flujo push: pide al servidor que notifique a los suscriptores.
    if (navigator.onLine) {
      try {
        await resolveReport(report.id);
      } catch {
        /* El mock puede no tener el reporte si nunca se sincronizó */
      }
    }

    await refreshReports();
    await refreshStatus();
  });

  initNavigationFallback();

  $('#pending-pill').addEventListener('click', () => {
    document.querySelector('.tab[data-tab="reports"]')?.click();
    state.filter = 'pendiente';
    $$('.filter').forEach((b) => {
      const active = b.dataset.filter === 'pendiente';
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    refreshReports();
  });
}

function initNavigationFallback() {
  const dialog = $('#detail-dialog');
  const body = $('#detail-body');
  const title = $('#detail-title');
  const kind = $('#detail-kind');
  const resolveButton = $('#btn-resolve');

  window.addEventListener('civicguard:open-report', async (event) => {
    const report = event.detail;
    state.activeReport = report;
    title.textContent = typeLabel(report.type);
    kind.textContent = `${stateLabel(report.state)} · ${formatDateTime(report.createdAt)}`;
    resolveButton.hidden = report.state === 'solucionado';
    await renderDetail(body, report);
    if (!dialog.open) dialog.showModal();
  });
}

async function refreshReports() {
  const list = $('#report-list');
  const empty = $('#empty-state');
  if (!list) return;

  try {
    state.reports = await listReports(state.filter);
    await renderReportList(list, state.reports, {
      emptyState: empty,
      onOpen: (report) => window.dispatchEvent(new CustomEvent('civicguard:open-report', { detail: report })),
    });
  } catch (error) {
    console.error('[reports] Error al listar:', error);
    toast('No se pudieron leer los reportes locales.', { type: 'err' });
  }
}

/* =========================================================== ESTADO */

function bindStatus() {
  $('#btn-sync-now').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setButtonBusy(button, true);
    try {
      if (!navigator.onLine) {
        toast('Sin conexión: los reportes quedan en cola.', { type: 'warn' });
        return;
      }
      const result = await flushPendingReports();
      if (result.sent === 0 && result.failed === 0) toast('No hay reportes pendientes.', { type: 'info' });
      else toast(`Enviados: ${result.sent} · Fallidos: ${result.failed}`, { type: result.failed ? 'warn' : 'ok' });
      await refreshPending();
      await refreshReports();
      await refreshStatus();
    } finally {
      setButtonBusy(button, false);
    }
  });

  $('#btn-update').addEventListener('click', checkForUpdate);

  $('#btn-clear-cache').addEventListener('click', async () => {
    if (!('caches' in globalThis)) return;
    if (!confirm('¿Vaciar la caché de recursos? La app seguirá funcionando offline tras recargar.')) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    toast('Caché vaciada. Recarga para volver a precargar el shell.', { type: 'ok' });
    await refreshStatus();
  });

  $('#btn-push-enable').addEventListener('click', async () => {
    try {
      await enablePush();
      toast('Notificaciones activadas.', { type: 'ok' });
      await refreshStatus();
    } catch (error) {
      toast(error.message, { type: 'err' });
    }
  });

  $('#btn-push-test').addEventListener('click', async () => {
    try {
      await triggerTestPush();
      toast('Notificación de prueba enviada.', { type: 'ok' });
    } catch (error) {
      toast(`No se pudo enviar la prueba: ${error.message}`, { type: 'err' });
    }
  });

  $('#btn-push-disable').addEventListener('click', async () => {
    try {
      await disablePush();
      toast('Notificaciones desactivadas.', { type: 'info' });
      await refreshStatus();
    } catch (error) {
      toast(error.message, { type: 'err' });
    }
  });

  $('#btn-install').addEventListener('click', async () => {
    if (!state.installPrompt) return;
    state.installPrompt.prompt();
    const choice = await state.installPrompt.userChoice;
    if (choice.outcome === 'accepted') toast('Instalando CivicGuard…', { type: 'ok' });
    state.installPrompt = null;
    $('#btn-install').hidden = true;
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    $('#btn-install').hidden = false;
    $('#install-hint').hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    toast('CivicGuard instalada. Ya puedes abrirla sin red.', { type: 'ok' });
    $('#btn-install').hidden = true;
  });
}

async function refreshPending() {
  try {
    const stats = await getStats();
    setPendingCount(stats.pendientes);
    return stats.pendientes;
  } catch (error) {
    console.warn('[pending] No se pudo contar:', error);
    return 0;
  }
}

async function refreshStatus() {
  const online = navigator.onLine;
  setPill($('#status-connection'), online ? 'En línea' : 'Sin conexión', online ? 'ok' : 'err');
  $('#status-network').textContent = navigator.connection?.effectiveType
    ? `${online ? 'Activa' : 'Inactiva'} · ${navigator.connection.effectiveType.toUpperCase()}`
    : online
      ? 'Activa'
      : 'Inactiva';

  const lastSync = await getMeta('lastSyncAt');
  $('#status-last-sync').textContent = lastSync ? `${formatDateTime(lastSync)} (${formatRelative(lastSync)})` : 'Nunca';

  const stats = await getStats().catch(() => null);
  if (stats) {
    $('#status-pending').textContent = String(stats.pendientes);
    $('#status-counts').textContent = `${stats.total} reportes · ${stats.photos} fotos`;
    setPendingCount(stats.pendientes);
  }

  if (swRegistration) {
    setPill($('#status-sw'), swRegistration.active ? 'Activo' : 'Instalando…', 'ok');
    const cacheKey = await getMeta('cacheVersion', APP_VERSION);
    $('#status-cache').textContent = `${cacheKey} · ${supportsBackgroundSync() ? 'Background Sync' : 'fallback online'}`;
  } else {
    setPill($('#status-sw'), 'No registrado', 'warn');
  }

  if (navigator.storage?.estimate) {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      $('#status-storage').textContent = quota
        ? `${formatBytes(usage)} de ${formatBytes(quota)}`
        : formatBytes(usage);
    } catch {
      $('#status-storage').textContent = 'No disponible';
    }
  }

  await refreshPushStatus();
}

async function refreshPushStatus() {
  const pill = $('#status-push');
  const enable = $('#btn-push-enable');
  const test = $('#btn-push-test');
  const disable = $('#btn-push-disable');
  const hint = $('#push-hint');

  if (!isPushSupported()) {
    setPill(pill, 'No soportado', 'warn');
    enable.disabled = true;
    test.disabled = true;
    hint.textContent = 'Este navegador no soporta Push API. En iOS se requiere instalar la PWA primero.';
    return;
  }

  const permission = permissionState();
  const subscription = await getSubscription();

  if (subscription) {
    setPill(pill, 'Suscrito', 'ok');
    enable.hidden = true;
    test.hidden = false;
    disable.hidden = false;
    hint.textContent = 'Recibirás un aviso cuando un reporte pase a “solucionado”.';
    return;
  }

  enable.hidden = false;
  test.hidden = true;
  disable.hidden = true;

  if (permission === 'denied') {
    setPill(pill, 'Bloqueado', 'err');
    enable.disabled = true;
    hint.textContent = 'Permiso de notificaciones bloqueado. Habilítalo desde los ajustes del navegador.';
  } else {
    setPill(pill, 'Sin suscripción', 'warn');
    enable.disabled = false;
    hint.textContent = 'Recibe un aviso cuando un reporte pase a estado “solucionado”.';
  }
}

/* ========================================================== SYNC */

async function runSync({ silent = false } = {}) {
  try {
    const result = await flushPendingReports();

    if (!silent) {
      if (result.offline) toast('Sin conexión: reintentaremos automáticamente.', { type: 'warn' });
      else if (result.sent) toast(`Sincronizados ${result.sent} reporte(s).`, { type: 'ok' });
      else if (result.failed) toast(`No se pudo enviar ${result.failed} reporte(s). Se reintentará.`, { type: 'warn' });
    }

    await refreshPending();
    if (document.querySelector('[data-view="status"]')?.hidden === false) await refreshStatus();
  } catch (error) {
    console.warn('[sync] Error:', error);
  }
}

/* ======================================================= ATAJOS */

function bindShortcuts() {
  // Reintento inmediato al volver del modo avión / suspensión.
  window.addEventListener('focus', () => {
    if (navigator.onLine && document.visibilityState === 'visible') runSync({ silent: true });
  });

  // Deep links del manifest (?action=new, ?view=reports&filter=pendiente)
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  const filter = params.get('filter');

  if (view && ['report', 'reports', 'status'].includes(view)) {
    document.querySelector(`.tab[data-tab="${view}"]`)?.click();
  }

  if (filter) {
    const button = document.querySelector(`.filter[data-filter="${filter}"]`);
    if (button) button.click();
  }

  // Limpieza de object URLs al cerrar
  window.addEventListener('pagehide', () => {
    clearPhotoUrlCache();
    if (state.photo?.url) URL.revokeObjectURL(state.photo.url);
  });

  // Actualiza contadores al volver a la pestaña
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshPending();
  });
}
