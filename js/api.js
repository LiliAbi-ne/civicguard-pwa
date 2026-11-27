/**
 * api.js — Cliente HTTP delgado hacia la API headless.
 * El front-end no conoce la base de datos: solo este contrato REST.
 * Todas las llamadas fallan rápido si no hay red para permitir el fallback local.
 */

import { API_BASE } from './config.js';

export class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

const DEFAULT_TIMEOUT = 8000;

async function request(path, { method = 'GET', body, headers = {}, timeout = DEFAULT_TIMEOUT, signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const mergedSignal = signal ?? controller.signal;

  const init = {
    method,
    headers: { Accept: 'application/json', ...headers },
    signal: mergedSignal,
    cache: 'no-store',
  };

  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(`${API_BASE}${path}`, init);

    const isJson = response.headers.get('content-type')?.includes('application/json');
    const payload = isJson ? await response.json().catch(() => null) : await response.text();

    if (!response.ok) {
      throw new ApiError(
        (payload && payload.error) || `Error HTTP ${response.status}`,
        response.status,
        payload
      );
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === 'AbortError') throw new ApiError('La petición excedió el tiempo de espera.', 0);
    throw new ApiError('Sin conexión con el servidor.', 0);
  } finally {
    clearTimeout(timer);
  }
}

/** Envía un reporte completo (JSON + foto opcional en multipart). */
export async function submitReport(report, photoBlob) {
  if (photoBlob) {
    const form = new FormData();
    form.append('payload', JSON.stringify(report));
    form.append('photo', photoBlob, `report-${report.id}.jpg`);
    return request('/reports', { method: 'POST', body: form });
  }
  return request('/reports', { method: 'POST', body: report });
}

export function listReports() {
  return request('/reports');
}

export function getReport(id) {
  return request(`/reports/${encodeURIComponent(id)}`);
}

export function resolveReport(id) {
  return request(`/reports/${encodeURIComponent(id)}/resolve`, { method: 'POST' });
}

export function health() {
  return request('/health', { timeout: 3000 });
}

/** Clave pública VAPID del servidor push. */
export function getVapidPublicKey() {
  return request('/push/public-key', { timeout: 5000 });
}

export function subscribePush(subscription) {
  return request('/push/subscribe', { method: 'POST', body: subscription });
}

export function unsubscribePush(endpoint) {
  return request('/push/unsubscribe', { method: 'POST', body: { endpoint } });
}

export function sendTestPush() {
  return request('/push/test', { method: 'POST', body: {} });
}
