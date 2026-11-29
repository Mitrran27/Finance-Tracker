/**
 * Web Push on the client: asks for permission, subscribes this device through the
 * service worker, and registers the subscription with the API. Once subscribed, the
 * server can show notifications even when the app/PWA is closed.
 */
import { api } from '$lib/api.js';

export function pushSupported() {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** iPhone/iPad only allow push for apps added to the Home Screen */
export function needsInstall() {
  if (typeof navigator === 'undefined') return false;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  return ios && !standalone;
}

export const permission = () => (pushSupported() ? Notification.permission : 'unsupported');

function keyToBytes(base64url) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function registration() {
  // SvelteKit registers /service-worker.js itself; register here too in case it hasn't yet
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) await navigator.serviceWorker.register('/service-worker.js', { type: import.meta.env.DEV ? 'module' : 'classic' });
  return navigator.serviceWorker.ready;
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Call from a click/tap — browsers only show the permission prompt in response to one */
export async function enablePush() {
  if (!pushSupported()) throw new Error('This browser does not support push notifications');
  if (needsInstall()) throw new Error('On iPhone/iPad, add DuitFlow to your Home Screen first (Share → Add to Home Screen), then enable notifications from the app');

  const result = await Notification.requestPermission();
  if (result !== 'granted') throw new Error(result === 'denied'
    ? 'Notifications are blocked — allow them for this site in your browser settings'
    : 'Permission was not given');

  const { enabled, key } = await api.get('/push/public-key');
  if (!enabled || !key) throw new Error('Push is not set up on the server yet');

  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with a different server key can't be reused
  if (sub && sub.options?.applicationServerKey) {
    const old = new Uint8Array(sub.options.applicationServerKey);
    const want = keyToBytes(key);
    if (old.length !== want.length || old.some((b, i) => b !== want[i])) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) });

  await api.post('/push/subscribe', { subscription: sub.toJSON() });
  return sub;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

/**
 * On app start: if this device already allowed notifications, make sure the server has its
 * current subscription (browsers rotate them, and it may belong to another login).
 */
export async function syncPush() {
  try {
    if (permission() !== 'granted') return;
    const sub = await currentSubscription();
    if (sub) await api.post('/push/subscribe', { subscription: sub.toJSON() });
  } catch { /* ignore — it is retried next launch */ }
}
