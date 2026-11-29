/**
 * Web Push — delivers notifications to the browser / installed PWA even when the app is closed.
 * Needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in .env (generate with: npx web-push generate-vapid-keys).
 */

import webpush from 'web-push';
import sql from '../db/client.js';
import { localToday } from './time.js';

let configured = null;

export function pushEnabled() {
  if (configured === null) {
    const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = process.env;
    configured = !!(pub && priv);
    if (configured) {
      webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:noreply@duitflow.app', pub, priv);
    } else {
      console.warn('[push] VAPID keys not set — push notifications are off (in-app notifications still work)');
    }
  }
  return configured;
}

export const vapidPublicKey = () => process.env.VAPID_PUBLIC_KEY || null;

/** Send to every device the user has subscribed. Returns how many devices it reached. */
export async function sendPush(userId, { title, body, url = '/notifications', tag }) {
  if (!pushEnabled()) return 0;
  const subs = await sql`SELECT * FROM push_subscriptions WHERE user_id = ${userId}`;
  const payload = JSON.stringify({ title, body, url, tag });
  let delivered = 0;
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 60 * 60 * 24, urgency: 'high' },
      );
      delivered++;
    } catch (err) {
      // 404/410: the browser dropped this subscription (uninstalled, permission revoked…)
      if (err.statusCode === 404 || err.statusCode === 410) {
        await sql`DELETE FROM push_subscriptions WHERE id = ${s.id}`;
      } else {
        console.error(`[push] Send failed (${err.statusCode || err.message}) for subscription ${s.id}`);
      }
    }
  }));
  return delivered;
}

/**
 * Record a notification in the in-app list and push it to the user's devices — once per key.
 * Returns false when this key was already sent.
 */
export async function notify(userId, { key, title, body, url = '/notifications' }) {
  const [fresh] = await sql`
    INSERT INTO notification_log (user_id, key) VALUES (${userId}, ${key})
    ON CONFLICT DO NOTHING
    RETURNING key
  `;
  if (!fresh) return false;
  await sql`
    INSERT INTO notifications (user_id, title, text, date, link)
    VALUES (${userId}, ${title}, ${body}, ${localToday()}, ${url})
  `;
  await sendPush(userId, { title, body, url, tag: key });
  return true;
}
