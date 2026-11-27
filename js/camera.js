/**
 * camera.js — Captura de evidencia con getUserMedia y fallback a input file.
 * La imagen se comprime antes de guardarse en IndexedDB para ahorrar espacio.
 */

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.72;

export function isCameraSupported() {
  return Boolean(navigator.mediaDevices?.getUserMedia);
}

/** Abre el stream trasero (environment). Lanza Error con mensaje legible. */
export async function openStream() {
  if (!isCameraSupported()) {
    throw new Error('Este navegador no expone getUserMedia. Usa el selector de archivos.');
  }

  const constraints = {
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1280 },
      height: { ideal: 960 },
    },
  };

  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (error) {
    if (error.name === 'NotAllowedError') {
      throw new Error('Permiso de cámara denegado. Habilítalo en los ajustes del navegador.');
    }
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') {
      throw new Error('No se encontró una cámara disponible en este dispositivo.');
    }
    if (error.name === 'NotReadableError') {
      throw new Error('La cámara está siendo usada por otra aplicación.');
    }
    throw new Error('No fue posible iniciar la cámara.');
  }
}

export function closeStream(stream) {
  stream?.getTracks?.().forEach((track) => track.stop());
}

/** Espera a que el video tenga dimensiones reales antes de usarlo. */
export function waitForVideo(video, timeout = 8000) {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('La cámara no entregó imagen a tiempo.'));
    }, timeout);

    const onReady = () => {
      if (video.videoWidth > 0) {
        cleanup();
        resolve();
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onReady);
      video.removeEventListener('canplay', onReady);
    };

    video.addEventListener('loadedmetadata', onReady);
    video.addEventListener('canplay', onReady);
  });
}

/** Dibuja un frame del video en un canvas y devuelve un Blob JPEG. */
export async function grabFrame(video) {
  await waitForVideo(video);

  const scale = Math.min(1, MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
  const width = Math.round(video.videoWidth * scale);
  const height = Math.round(video.videoHeight * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.drawImage(video, 0, 0, width, height);

  return canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
}

/** Redimensiona y recomprime un Blob de imagen (útil para archivos del selector). */
export async function compressImage(blob) {
  if (!blob || blob.type.startsWith('image/') === false) {
    throw new Error('El archivo seleccionado no es una imagen.');
  }
  if (blob.type === 'image/gif' || blob.type === 'image/svg+xml') return blob;

  const bitmap = await loadImage(blob);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0, width, height);

  return canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
}

function loadImage(blob) {
  if ('createImageBitmap' in globalThis) {
    return createImageBitmap(blob).catch(() => loadImageElement(blob));
  }
  return loadImageElement(blob);
}

function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo decodificar la imagen.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    if (canvas.toBlob) {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No se pudo codificar la imagen.'))), type, quality);
      return;
    }
    // Safari antiguo sin canvas.toBlob
    try {
      const dataUrl = canvas.toDataURL(type, quality);
      resolve(dataUrlToBlob(dataUrl));
    } catch (error) {
      reject(error);
    }
  });
}

export function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(',');
  const mime = /:(.*?);/.exec(header)?.[1] ?? 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
