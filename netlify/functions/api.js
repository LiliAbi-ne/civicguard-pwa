/**
 * Netlify Functions: API headless mínima para producción.
 * Reutiliza la misma lógica de endpoints del servidor Express (reports + push).
 */

const reports = new Map();
let counter = 0;

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

/**
 * Parser multipart mínimo para el envío de reportes con foto.
 * No persiste el binario: solo extrae el payload JSON y los metadatos de la imagen.
 */
function parseMultipart(event) {
  const rawHeaders = event.headers ?? {};
  const contentType =
    rawHeaders['content-type'] ?? rawHeaders['Content-Type'] ?? Object.entries(rawHeaders).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) return null;

  const buffer = event.isBase64Encoded
    ? Buffer.from(event.body ?? '', 'base64')
    : Buffer.from(event.body ?? '', 'binary');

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

function parseBody(event) {
  const contentType = (event.headers?.['content-type'] ?? event.headers?.['Content-Type'] ?? '').toLowerCase();

  if (contentType.includes('multipart/form-data')) {
    const parsed = parseMultipart(event);
    if (!parsed?.fields.payload) return null;
    return {
      payload: JSON.parse(parsed.fields.payload),
      photo: parsed.files.photo
        ? {
            filename: parsed.files.photo.filename,
            size: parsed.files.photo.data.length,
            mime: parsed.files.photo.contentType,
          }
        : null,
    };
  }

  return { payload: JSON.parse(event.body || '{}'), photo: null };
}

export async function handler(event) {
  const method = event.httpMethod;
  const path = (event.path || '').replace(/^\/\.netlify\/functions\/api/, '').replace(/^\/api/, '');
  const segments = path.split('/').filter(Boolean);

  if (path === '/health' || segments[0] === 'health') {
    return json(200, { ok: true, reports: reports.size });
  }

  if (segments[0] === 'reports') {
    if (method === 'GET' && segments.length === 1) {
      return json(200, [...reports.values()].sort((a, b) => b.createdAt - a.createdAt));
    }
    if (method === 'POST' && segments.length === 1) {
      let parsed;
      try {
        parsed = parseBody(event);
      } catch {
        return json(400, { error: 'Payload inválido' });
      }

      const payload = parsed?.payload;
      if (!payload) return json(400, { error: 'Payload inválido' });

      const id = payload.id ?? `srv-${Date.now()}-${++counter}`;
      const record = {
        ...payload,
        id,
        clientId: payload.id ?? null,
        state: 'sincronizado',
        receivedAt: Date.now(),
        photo: parsed.photo ?? null,
      };
      reports.set(id, record);
      return json(201, { ok: true, id, state: record.state });
    }
    if (method === 'GET' && segments[1]) {
      const report = reports.get(segments[1]);
      return report ? json(200, report) : json(404, { error: 'Reporte no encontrado' });
    }
    if (method === 'POST' && segments[2] === 'resolve') {
      const report = reports.get(segments[1]);
      if (report) {
        report.state = 'solucionado';
        report.resolvedAt = Date.now();
      }
      return json(200, { ok: true, id: segments[1], state: 'solucionado' });
    }
  }

  if (segments[0] === 'push') {
    // En Netlify el envío push requiere claves VAPID en variables de entorno.
    if (segments[1] === 'public-key') {
      return json(200, { publicKey: process.env.VAPID_PUBLIC_KEY ?? '' });
    }
    return json(202, { ok: true, note: 'Configura web-push con VAPID en producción.' });
  }

  return json(404, { error: 'Endpoint no encontrado' });
}
