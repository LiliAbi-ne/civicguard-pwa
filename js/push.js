/**
 * push.js — Suscripción a notificaciones Push con VAPID.
 * Requiere Service Worker registrado y clave pública del servidor.
 */

import { getVapidPublicKey, subscribePush, unsubscribePush, sendTestPush } from './api.js';

export function isPushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function permissionState() {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

/** base64url → Uint8Array (formato que exige pushManager.subscribe). */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export async function getSubscription() {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/**
 * Pide permiso y suscribe el dispositivo.
 * @returns {Promise<PushSubscription>}
 */
export async function enablePush() {
  if (!isPushSupported()) {
    throw new Error('Este navegador no soporta notificaciones push.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Permiso de notificaciones denegado.');
  }

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();

  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(await fetchVapidKey()),
    }));

  await subscribePush(subscription.toJSON()).catch((error) => {
    // El servidor puede estar caído en local; la suscripción local sigue válida.
    console.warn('[push] No se pudo registrar en el servidor:', error.message);
  });

  return subscription;
}

export async function disablePush() {
  const subscription = await getSubscription();
  if (!subscription) return false;

  await unsubscribePush(subscription.endpoint).catch(() => {});
  return subscription.unsubscribe();
}

export async function triggerTestPush() {
  return sendTestPush();
}

async function fetchVapidKey() {
  const response = await getVapidPublicKey();
  const key = response?.publicKey ?? response?.key;
  if (!key) throw new Error('El servidor no publicó una clave VAPID.');
  return key;
}
