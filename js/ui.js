/**
 * ui.js — Utilidades de interfaz: toasts, navegación por pestañas,
 * indicador de conexión y helpers de accesibilidad. Sin dependencias.
 */

import { formatCoords } from './geo.js';
import { REPORT_STATES, REPORT_TYPES, SEVERITIES } from './config.js';

const $ = (selector, root = document) => root.querySelector(selector);

/* ------------------------------------------------------------------ Toasts */

let toastRegion = null;

export function toast(message, { type = 'info', duration = 4200 } = {}) {
  toastRegion ??= $('#toast-region');
  if (!toastRegion) return;

  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  toastRegion.append(el);

  const remove = () => {
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
  };

  if (duration > 0) setTimeout(remove, duration);
  return remove;
}

/* --------------------------------------------------------------- Navegación */

const TABS = ['report', 'reports', 'status'];

export function initNavigation({ onChange } = {}) {
  const tabs = Array.from(document.querySelectorAll('.tab[data-tab]'));

  const activate = (name, { focus = false } = {}) => {
    if (!TABS.includes(name)) return;

    document.querySelectorAll('.view').forEach((view) => {
      view.hidden = view.dataset.view !== name;
    });

    tabs.forEach((tab) => {
      const active = tab.dataset.tab === name;
      tab.classList.toggle('is-active', active);
      if (active) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
      if (active && focus) tab.focus();
    });

    onChange?.(name);
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => activate(tab.dataset.tab));
  });

  return { activate, current: () => document.querySelector('.view:not([hidden])')?.dataset.view ?? 'report' };
}

/* --------------------------------------------------------------- Conexión */

export function initConnectionIndicator({ onOnline, onOffline } = {}) {
  const pill = $('#connection-pill');
  const label = $('#connection-label');
  const banner = $('#offline-banner');

  const render = () => {
    const online = navigator.onLine;
    pill.classList.remove('pill--neutral', 'pill--online', 'pill--offline');
    pill.classList.add(online ? 'pill--online' : 'pill--offline');
    label.textContent = online ? 'En línea' : 'Sin conexión';
    pill.setAttribute('aria-label', online ? 'Estado: en línea' : 'Estado: sin conexión');
    banner.hidden = online;
    document.body.classList.toggle('is-offline', !online);
  };

  window.addEventListener('online', () => {
    render();
    onOnline?.();
  });
  window.addEventListener('offline', () => {
    render();
    onOffline?.();
  });

  render();
  return { render, isOnline: () => navigator.onLine };
}

/* ---------------------------------------------------------------- Pending */

export function setPendingCount(count) {
  const pill = $('#pending-pill');
  const counter = $('#pending-count');
  const badge = $('#tab-badge');

  if (counter) counter.textContent = String(count);
  if (pill) pill.hidden = count <= 0;
  if (badge) {
    badge.textContent = String(count);
    badge.hidden = count <= 0;
  }
}

/* ------------------------------------------------------------------ Estado */

export function setPill(el, text, variant = 'neutral') {
  if (!el) return;
  el.classList.remove('pill--neutral', 'pill--ok', 'pill--warn', 'pill--err');
  el.classList.add(`pill--${variant}`);
  el.textContent = text;
}

export function setButtonBusy(button, busy) {
  if (!button) return;
  button.classList.toggle('is-busy', busy);
  button.disabled = busy;
  button.setAttribute('aria-busy', String(busy));
}

/* -------------------------------------------------------------- Formatters */

export function typeLabel(type) {
  return REPORT_TYPES[type]?.label ?? 'Incidencia';
}

export function stateLabel(state) {
  return REPORT_STATES[state] ?? state;
}

export function severityLabel(severity) {
  return SEVERITIES[severity] ?? severity;
}

export function formatDateTime(timestamp) {
  if (!timestamp) return '—';
  try {
    return new Intl.DateTimeFormat('es', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

export function formatRelative(timestamp) {
  if (!timestamp) return '—';
  const diff = Date.now() - timestamp;
  const minutes = Math.round(diff / 60000);

  if (minutes < 1) return 'hace unos segundos';
  if (minutes < 60) return `hace ${minutes} min`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;

  const days = Math.round(hours / 24);
  return days === 1 ? 'ayer' : `hace ${days} días`;
}

export function coordsLabel(report) {
  return formatCoords(report.lat, report.lng, report.accuracy);
}

/* ------------------------------------------------------- Elemento seguro */

/** Crea un elemento con atributos y hijos, sin innerHTML (evita XSS). */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** Icono SVG inline por tipo de incidencia. */
const TYPE_PATHS = {
  bache: ['M3 18c3-6 6-9 9-9s6 3 9 9', 'M2 21h20', 'M9 12c1 1.5 2.5 2 4 1'],
  fuga: ['M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z', 'M9.5 15.5a2.5 2.5 0 0 0 2.5 2.5'],
  alumbrado: ['M9 3h6', 'M10 3v3l-2.5 4.2A3 3 0 0 0 10 15h4a3 3 0 0 0 2.5-4.8L14 6V3', 'M12 15v6', 'M9 21h6'],
  residuos: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6M14 11v6'],
  otro: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 8v5', 'M12 16h.01'],
};

export function typeIcon(type, size = 22) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of TYPE_PATHS[type] ?? TYPE_PATHS.otro) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
