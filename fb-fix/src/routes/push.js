/**
 * Push notification subscriptions
 *   GET  /api/push/public-key   VAPID public key the browser subscribes with
 *   POST /api/push/subscribe    save this device's subscription
 *   POST /api/push/unsubscribe  remove it
 *   POST /api/push/test         send a test notification to all of the user's devices
 *   POST /api/push/check        run the reminder check for this user right now
 */
import { Router } from 'express';
import sql from '../db/client.js';
import { authenticate } from '../middleware/auth.js';
import { pushEnabled, vapidPublicKey, sendPush } from '../services/push.js';
import { runNotifications } from '../jobs/notify.js';

const router = Router();
router.use(authenticate);

router.get('/public-key', (_req, res) => {
  res.json({ enabled: pushEnabled(), key: vapidPublicKey() });
});

router.post('/subscribe', async (req, res) => {
  try {
    const sub = req.body.subscription || req.body;
    const { endpoint, keys } = sub || {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) return res.status(400).json({ error: 'Invalid subscription' });
    const ua = String(req.headers['user-agent'] || '').slice(0, 300);
    await sql`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
      VALUES (${req.userId}, ${endpoint}, ${keys.p256dh}, ${keys.auth}, ${ua})
      ON CONFLICT (endpoint) DO UPDATE SET
        user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent
    `;
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE user_id = ${req.userId}`;
    res.status(201).json({ subscribed: true, devices: n });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/unsubscribe', async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) return res.status(400).json({ error: 'endpoint is required' });
    await sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND user_id = ${req.userId}`;
    res.json({ subscribed: false });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/test', async (req, res) => {
  try {
    if (!pushEnabled()) return res.status(503).json({ error: 'Push is not configured on the server (VAPID keys missing)' });
    const devices = await sendPush(req.userId, {
      title: '🔔 DuitFlow notifications are on',
      body: "You'll get reminders for expenses, debts, goals, cards, events and commitments.",
      url: '/notifications',
      tag: 'test',
    });
    if (!devices) return res.status(404).json({ error: 'No subscribed devices — enable notifications first' });
    res.json({ devices });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/check', async (req, res) => {
  try {
    res.json(await runNotifications({ userId: req.userId, force: true }));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
