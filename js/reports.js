/**
 * reports.js — Lógica de dominio de reportes: creación, listado, render y detalle.
 * Mantiene las fotos en IndexedDB como Blob y genera object URLs efímeras.
 */

import {
  putReport,
  putPhoto,
  getPhoto,
  deletePhoto,
  getAllReports,
  deleteReport,
  getReport,
} from './db.js';
import {
  el,
  typeIcon,
  typeLabel,
  stateLabel,
  severityLabel,
  formatDateTime,
  formatRelative,
  coordsLabel,
} from './ui.js';
import { formatBytes } from './camera.js';

/** Crea el objeto de dominio y lo persiste. */
export async function createReport({ type, severity, description, location, photoBlob, photoMeta }) {
  const id = newId();
  const now = Date.now();

  const report = {
    id,
    type,
    severity,
    description: description.trim(),
    lat: location?.lat ?? null,
    lng: location?.lng ?? null,
    accuracy: location?.accuracy ?? null,
    locationAt: location?.timestamp ?? null,
    state: 'pendiente',
    createdAt: now,
    updatedAt: now,
    syncedAt: null,
    hasPhoto: Boolean(photoBlob),
    remoteId: null,
  };

  await putReport(report);

  if (photoBlob) {
    await putPhoto(id, photoBlob, { ...photoMeta, capturedAt: photoMeta?.capturedAt ?? now });
  }

  return report;
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export async function updateReportState(id, state, extra = {}) {
  const report = await getReport(id);
  if (!report) return null;
  const updated = {
    ...report,
    ...extra,
    state,
    updatedAt: Date.now(),
    syncedAt: state === 'sincronizado' ? Date.now() : report.syncedAt,
  };
  await putReport(updated);
  return updated;
}

export async function removeReport(id) {
  await deletePhoto(id);
  await deleteReport(id);
}

export async function listReports(filter = 'todos') {
  const all = await getAllReports();
  if (filter === 'todos') return all;
  if (filter === 'pendiente') return all.filter((r) => r.state === 'pendiente' || r.state === 'error');
  return all.filter((r) => r.state === filter);
}

/* ---------------------------------------------------------------- Render */

const photoUrlCache = new Map();

export function clearPhotoUrlCache() {
  for (const url of photoUrlCache.values()) URL.revokeObjectURL(url);
  photoUrlCache.clear();
}

async function photoUrl(reportId) {
  if (photoUrlCache.has(reportId)) return photoUrlCache.get(reportId);
  const photo = await getPhoto(reportId);
  if (!photo?.blob) return null;
  const url = URL.createObjectURL(photo.blob);
  photoUrlCache.set(reportId, url);
  return url;
}

/** Construye la tarjeta de un reporte sin innerHTML. */
export async function renderReportCard(report, { onOpen } = {}) {
  const card = el('li', {}, [
    el('button', {
      type: 'button',
      class: 'report-card',
      'aria-label': `${typeLabel(report.type)}, ${stateLabel(report.state)}. Abrir detalle.`,
      dataset: { id: report.id },
    }),
  ]);

  const button = card.firstElementChild;

  const thumb = el('span', { class: 'report-thumb', 'aria-hidden': 'true' });
  const url = report.hasPhoto ? await photoUrl(report.id) : null;
  if (url) {
    const img = el('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' });
    thumb.append(img);
  } else {
    thumb.append(typeIcon(report.type, 24));
  }

  const top = el('div', { class: 'report-top' }, [
    el('span', { class: 'report-type', text: typeLabel(report.type) }),
    el('span', { class: `sev sev--${report.severity}`, text: severityLabel(report.severity) }),
  ]);

  const meta = el('div', { class: 'report-meta' }, [
    el('span', { class: `state state--${report.state}` }, stateLabel(report.state)),
    el('span', { text: formatRelative(report.createdAt) }),
    report.lat != null ? el('span', { text: 'GPS' }) : el('span', { text: 'Sin GPS' }),
  ]);

  const main = el('div', { class: 'report-main' }, [
    top,
    el('p', { class: 'report-desc', text: report.description || 'Sin descripción' }),
    meta,
  ]);

  button.append(thumb, main);

  button.addEventListener('click', () => onOpen?.(report));

  return card;
}

/** Renderiza la lista completa en el contenedor, con skeletons ya en HTML. */
export async function renderReportList(container, reports, { onOpen, emptyState } = {}) {
  container.setAttribute('aria-busy', 'true');
  container.replaceChildren();

  if (!reports.length) {
    if (emptyState) emptyState.hidden = false;
    container.setAttribute('aria-busy', 'false');
    return;
  }

  if (emptyState) emptyState.hidden = true;

  const fragment = document.createDocumentFragment();
  for (const report of reports) {
    fragment.append(await renderReportCard(report, { onOpen }));
  }
  container.append(fragment);
  container.setAttribute('aria-busy', 'false');
}

/** Rellena el diálogo de detalle. */
export async function renderDetail(body, report) {
  body.replaceChildren();

  if (report.hasPhoto) {
    const photo = await getPhoto(report.id);
    if (photo?.blob) {
      const url = URL.createObjectURL(photo.blob);
      const img = el('img', { class: 'detail-photo', src: url, alt: `Evidencia fotográfica del reporte: ${report.description || typeLabel(report.type)}` });
      body.append(img);
      img.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
      body.append(
        el('p', { class: 'hint', text: `Evidencia · ${formatBytes(photo.size)} · ${formatDateTime(photo.capturedAt)}` })
      );
    }
  }

  if (report.description) {
    body.append(el('p', { class: 'detail-desc', text: report.description }));
  }

  const cells = [
    { label: 'Tipo', value: typeLabel(report.type) },
    { label: 'Severidad', value: severityLabel(report.severity) },
    { label: 'Estado', value: stateLabel(report.state) },
    { label: 'Creado', value: formatDateTime(report.createdAt) },
    { label: 'Coordenadas', value: coordsLabel(report) },
    { label: 'Precisión', value: report.accuracy ? `±${report.accuracy} m` : '—' },
  ];

  const grid = el('dl', { class: 'detail-grid' });
  for (const cell of cells) {
    grid.append(
      el('div', { class: 'detail-cell' }, [
        el('dt', { text: cell.label }),
        el('dd', { text: cell.value }),
      ])
    );
  }
  body.append(grid);

  if (report.lat != null && report.lng != null) {
    const link = el('a', {
      class: 'btn btn--ghost btn--block',
      href: `https://www.openstreetmap.org/?mlat=${report.lat}&mlon=${report.lng}#map=18/${report.lat}/${report.lng}`,
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'Ver ubicación en el mapa',
    });
    body.append(link);
  }
}
