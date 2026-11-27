/**
 * server/index.js — Servidor mínimo (Express) para desarrollo local y demo.
 *
 * - Sirve el front-end estático con cabeceras correctas (sw.js sin caché).
 * - Mock API REST headless en /api (datos en memoria + persistencia JSON opcional).
 * - Push con web-push: suscripciones, aviso al pasar a "solucionado" y prueba.
 *
 * Comandos: npm install && npm start
 */

import express from 'express';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT ?? 8080);
const DATA_DIR = path.join(__dirname, 'data');
const REPORTS_FILE = path.join(DATA_DIR, 'reports.json');
const SUBS_FILE = path.join(DATA_DIR, 'subscriptions.json');

const app = express();
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '512kb' }));

/* ================================================================ PUSH */

const vapid = loadOrCreateVapidKeys();
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT ?? 'mailto:operaciones@civicguard.local',
  vapid.publicKey,
  vapid.privateKey
);

/** Genera o reutiliza claves VAPID para que la demo funcione sin configuración. */
function loadOrCreateVapidKeys() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (publicKey && privateKey) return { publicKey, privateKey };

  const keys = webpush.generateVAPIDKeys();
  console.log('[push] Claves VAPID generadas para esta sesión (usa env vars en producción).');
  return keys;
}

/* ========================================================= ALMACENAMIENTO */

const reports = new Map();
const subscriptions = new Map();
let counter = 0;

async function bootstrapStorage() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  try {
    const raw = await fs.readFile(REPORTS_FILE, 'utf8');
    for (const report of JSON.parse(raw)) reports.set(report.id, report);
    counter = reports.size;
  } catch {
    /* Primera ejecución: sin datos previos */
  }

  try {
    const raw = await fs.readFile(SUBS_FILE, 'utf8');
    for (const sub of JSON.parse(raw)) subscriptions.set(sub.endpoint, sub);
  } catch {
    /* Sin suscripciones previas */
  }
}

async function persistReports() {
  await fs.writeFile(REPORTS_FILE, JSON.stringify([...reports.values()], null, 2)).catch((error) =>
    console.warn('[api] No se pudo persistir reportes:', error.message)
  );
}

async function persistSubscriptions() {
  await fs.writeFile(SUBS_FILE, JSON.stringify([...subscriptions.values()], null, 2)).catch((error) =>
    console.warn('[api] No se pudo persistir suscripciones:', error.message)
  );
}

/* ============================================================ UPLOADS */

/**
 * Parser de multipart mínimo, sin dependencias: extrae `payload` (JSON)
 * y `photo` (binario) del cuerpo. Suficiente para la demo y la carga de una imagen.
 */
const uploadMiddleware = express.raw({ type: 'multipart/form-data', limit: '8mb' });

function parsePayload(req) {
  const contentType = req.headers['content-type'] ?? '';

  if (contentType.includes('application/json')) {
    return req.body && typeof req.body === 'object' ? req.body : null;
  }

  if (contentType.includes('multipart/form-data')) {
    const parsed = parseMultipart(req.body, contentType);
    if (!parsed) return null;

    if (parsed.fields.payload) {
      try {
        const payload = JSON.parse(parsed.fields.payload);
        if (parsed.files.photo) {
          req.file = {
            originalname: parsed.files.photo.filename,
            size: parsed.files.photo.data.length,
            mimetype: parsed.files.photo.contentType,
          };
        }
        return payload;
      } catch {
        return null;
      }
    }
    return null;
  }

  return req.body ?? null;
}

/** Parser multipart/form-data basado en búsqueda de fronteras. */
function parseMultipart(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary || !Buffer.isBuffer(buffer)) return null;

  const delimiter = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = {};

  let index = buffer.indexOf(delimiter);
  let previous = null;

  while (index !== -1) {
    if (previous !== null) {
      const part = buffer.subarray(previous + delimiter.length + 2, index - 2);
      const headerEnd = part.indexOf('\r\n\r\n');
      if (headerEnd !== -1) {
        const headers = part.subarray(0, headerEnd).toString('utf8');
        const data = part.subarray(headerEnd + 4);
        const nameMatch = /name="([^"]+)"/.exec(headers);
        const fileMatch = /filename="([^"]*)"/.exec(headers);
        const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headers);

        if (nameMatch) {
          const name = nameMatch[1];
          if (fileMatch && fileMatch[1]) {
            files[name] = { filename: fileMatch[1], contentType: typeMatch?.[1]?.trim(), data };
          } else {
            fields[name] = data.toString('utf8');
          }
        }
      }
    }

    previous = index;
    index = buffer.indexOf(delimiter, index + delimiter.length);
  }

  return { fields, files };
}

/* ============================================================ ENDPOINTS */

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'civicguard-api', reports: reports.size, subscriptions: subscriptions.size });
});

// Listar reportes
app.get('/api/reports', (req, res) => {
  const items = [...reports.values()].sort((a, b) => b.createdAt - a.createdAt);
  res.json(items);
});

// Obtener uno
app.get('/api/reports/:id', (req, res) => {
  const report = reports.get(req.params.id);
  if (!report) return res.status(404).json({ error: 'Reporte no encontrado' });
  res.json(report);
});

// Crear (acepta JSON o multipart con foto)
app.post('/api/reports', uploadMiddleware, async (req, res) => {
  const payload = parsePayload(req);
  if (!payload) return res.status(400).json({ error: 'Payload inválido' });

  const id = payload.id ?? `srv-${Date.now()}-${++counter}`;
  const record = {
    id,
    clientId: payload.id ?? null,
    type: payload.type ?? 'otro',
    severity: payload.severity ?? 'media',
    description: String(payload.description ?? '').slice(0, 280),
    lat: payload.lat ?? null,
    lng: payload.lng ?? null,
    accuracy: payload.accuracy ?? null,
    state: 'sincronizado',
    createdAt: payload.createdAt ?? Date.now(),
    receivedAt: Date.now(),
    photo: req.file ? { filename: req.file.originalname, size: req.file.size, mime: req.file.mimetype } : null,
  };

  reports.set(id, record);
  await persistReports();
  res.status(201).json({ ok: true, id, state: record.state });
});

// Marcar como solucionado y notificar por push
app.post('/api/reports/:id/resolve', async (req, res) => {
  let record = reports.get(req.params.id) ?? [...reports.values()].find((r) => r.clientId === req.params.id);

  if (!record) {
    // Permite resolver reportes creados solo en el cliente (demo).
    record = {
      id: req.params.id,
      type: 'otro',
      severity: 'media',
      description: 'Reporte resuelto desde el cliente',
      state: 'solucionado',
      createdAt: Date.now(),
      receivedAt: Date.now(),
    };
  }

  record.state = 'solucionado';
  record.resolvedAt = Date.now();
  reports.set(record.id, record);
  await persistReports();

  const result = await notifyAll({
    title: 'Incidencia solucionada',
    body: `Tu reporte fue marcado como solucionado (${record.type}).`,
    url: '/?view=reports',
    reportId: record.id,
    tag: `report-${record.id}`,
  });

  res.json({ ok: true, id: record.id, state: record.state, notified: result });
});

/* ================================================================= PUSH */

app.get('/api/push/public-key', (req, res) => {
  res.json({ publicKey: vapid.publicKey });
});

app.post('/api/push/subscribe', async (req, res) => {
  const subscription = req.body;
  if (!subscription?.endpoint) return res.status(400).json({ error: 'Suscripción inválida' });

  subscriptions.set(subscription.endpoint, { ...subscription, createdAt: Date.now() });
  await persistSubscriptions();
  res.status(201).json({ ok: true, total: subscriptions.size });
});

app.post('/api/push/unsubscribe', async (req, res) => {
  const { endpoint } = req.body ?? {};
  if (!endpoint) return res.status(400).json({ error: 'Falta endpoint' });
  subscriptions.delete(endpoint);
  await persistSubscriptions();
  res.json({ ok: true, total: subscriptions.size });
});

app.post('/api/push/test', async (req, res) => {
  const result = await notifyAll({
    title: 'CivicGuard · prueba',
    body: 'Las notificaciones push funcionan correctamente.',
    url: '/?view=status',
    tag: 'civicguard-test',
  });
  res.json({ ok: true, ...result });
});

/** Envía a todos los suscriptores y purga los expirados (404/410). */
async function notifyAll(payload) {
  const body = JSON.stringify(payload);
  let sent = 0;
  let removed = 0;

  await Promise.all(
    [...subscriptions.entries()].map(async ([endpoint, subscription]) => {
      try {
        await webpush.sendNotification(subscription, body);
        sent += 1;
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          subscriptions.delete(endpoint);
          removed += 1;
        } else {
          console.warn('[push] Error al enviar:', error.statusCode ?? error.message);
        }
      }
    })
  );

  if (removed) await persistSubscriptions();
  return { sent, removed, total: subscriptions.size };
}

/* ========================================================== ESTÁTICOS */

app.use(
  express.static(ROOT, {
    etag: true,
    lastModified: true,
    maxAge: '1h',
    setHeaders(res, filePath) {
      const name = path.basename(filePath);

      // El SW y el manifest nunca deben cachearse agresivamente.
      if (name === 'sw.js' || name === 'manifest.json') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
        return;
      }

      // El HTML siempre revalida para recibir nuevas versiones del shell.
      if (name.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
        return;
      }

      // Recursos con hash/versionado explícito podrían ser inmutables.
      if (/\.(?:png|svg|woff2?)$/.test(name)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return;
      }

      res.setHeader('Cache-Control', 'public, max-age=3600');
    },
  })
);

// Fallback SPA: cualquier navegación devuelve el shell.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint no encontrado' }));

app.use((error, req, res, next) => {
  console.error('[server]', error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: 'Error interno del servidor' });
});

/* ============================================================ ARRANQUE */

bootstrapStorage().then(() => {
  app.listen(PORT, () => {
    console.log(`\n  CivicGuard listo en http://localhost:${PORT}`);
    console.log(`  API mock:        http://localhost:${PORT}/api/health`);
    console.log(`  Clave VAPID:     ${vapid.publicKey.slice(0, 24)}…\n`);
  });
});
