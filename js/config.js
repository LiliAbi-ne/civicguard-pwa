/**
 * config.js — Constantes y configuración compartida.
 */

export const APP_VERSION = '1.0.0';
export const CACHE_VERSION = 'civicguard-v1.0.0';

/** Rutas del shell que se precargan en el Service Worker. */
export const SHELL_ASSETS = [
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

export const DB_NAME = 'civicguard';
export const DB_VERSION = 1;
export const STORE_REPORTS = 'reports';
export const STORE_PHOTOS = 'photos';
export const STORE_META = 'meta';

export const SYNC_TAG = 'civicguard-sync-reports';

/**
 * Endpoint base de la API (headless: el front no conoce la base de datos).
 * Por defecto mismo origen `/api`, servido por server/index.js en local y por
 * el host en producción. Se puede sobrescribir con window.__CIVICGUARD_API__.
 */
export const API_BASE = String(globalThis.__CIVICGUARD_API__ ?? '/api').replace(/\/$/, '');

export const REPORT_TYPES = {
  bache: { label: 'Bache', icon: 'bache' },
  fuga: { label: 'Fuga de agua', icon: 'fuga' },
  alumbrado: { label: 'Alumbrado', icon: 'alumbrado' },
  residuos: { label: 'Residuos', icon: 'residuos' },
  otro: { label: 'Otro', icon: 'otro' },
};

export const REPORT_STATES = {
  pendiente: 'Pendiente',
  sincronizado: 'Sincronizado',
  solucionado: 'Solucionado',
  error: 'Error de envío',
};

export const SEVERITIES = {
  baja: 'Baja',
  media: 'Media',
  alta: 'Alta',
};
