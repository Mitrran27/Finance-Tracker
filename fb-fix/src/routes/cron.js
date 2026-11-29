/**
 * POST /api/cron/run — runs the Expenses reset and reminder check for everyone.
 *
 * The server also does this every hour by itself. This endpoint is for hosts that sleep
 * when idle (e.g. free tiers): point an external scheduler such as cron-job.org at it
 * hourly with the header  x-cron-secret: <CRON_SECRET from .env>
 */
import { Router } from 'express';
import { runNotifications } from '../jobs/notify.js';

const router = Router();

router.all('/run', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'CRON_SECRET is not set on the server' });
  if ((req.headers['x-cron-secret'] || req.query.secret) !== secret) return res.status(401).json({ error: 'Unauthorized' });
  try {
    res.json(await runNotifications());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
