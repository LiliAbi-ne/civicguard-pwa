/**
 * geo.js — Geolocalización con manejo explícito de errores.
 * Devuelve {{lat, lng, accuracy, timestamp}} o lanza GeoError con `code` legible.
 */

export const GEO_ERRORS = {
  PERMISSION_DENIED: 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador.',
  POSITION_UNAVAILABLE: 'Sin señal GPS disponible. Intenta cerca de una ventana o al aire libre.',
  TIMEOUT: 'La ubicación tardó demasiado. Vuelve a intentarlo.',
  UNSUPPORTED: 'Este navegador no soporta geolocalización.',
};

export class GeoError extends Error {
  constructor(code, message) {
    super(message ?? GEO_ERRORS[code] ?? 'Error de geolocalización');
    this.name = 'GeoError';
    this.code = code;
  }
}

export function isSupported() {
  return 'geolocation' in navigator;
}

/**
 * Obtiene la posición actual.
 * @param {{timeout?: number, maximumAge?: number, enableHighAccuracy?: boolean}} options
 */
export function getPosition({
  timeout = 12000,
  maximumAge = 30000,
  enableHighAccuracy = true,
} = {}) {
  if (!isSupported()) return Promise.reject(new GeoError('UNSUPPORTED'));

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        resolve({
          lat: Number(latitude.toFixed(6)),
          lng: Number(longitude.toFixed(6)),
          accuracy: Math.round(accuracy),
          timestamp: position.timestamp,
        });
      },
      (error) => {
        switch (error.code) {
          case error.PERMISSION_DENIED:
            reject(new GeoError('PERMISSION_DENIED'));
            break;
          case error.POSITION_UNAVAILABLE:
            reject(new GeoError('POSITION_UNAVAILABLE'));
            break;
          case error.TIMEOUT:
            reject(new GeoError('TIMEOUT'));
            break;
          default:
            reject(new GeoError('POSITION_UNAVAILABLE', error.message));
        }
      },
      { enableHighAccuracy, timeout, maximumAge }
    );
  });
}

/** Observa cambios de posición (para el indicador opcional). */
export function watchPosition(onUpdate, onError) {
  if (!isSupported()) throw new GeoError('UNSUPPORTED');
  const id = navigator.geolocation.watchPosition(
    (position) =>
      onUpdate({
        lat: Number(position.coords.latitude.toFixed(6)),
        lng: Number(position.coords.longitude.toFixed(6)),
        accuracy: Math.round(position.coords.accuracy),
        timestamp: position.timestamp,
      }),
    (error) => onError?.(new GeoError(error.code === error.TIMEOUT ? 'TIMEOUT' : 'POSITION_UNAVAILABLE', error.message)),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }
  );
  return () => navigator.geolocation.clearWatch(id);
}

/** Verifica el estado del permiso sin disparar el prompt. */
export async function getPermissionState() {
  if (!navigator.permissions?.query || !isSupported()) return 'unknown';
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state;
  } catch {
    return 'unknown';
  }
}

/** Formatea coordenadas para mostrar. */
export function formatCoords(lat, lng, accuracy) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return 'Sin coordenadas';
  const base = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return accuracy ? `${base} · ±${accuracy} m` : base;
}

/** Enlace a OpenStreetMap (sin API key). */
export function mapUrl(lat, lng) {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
}
