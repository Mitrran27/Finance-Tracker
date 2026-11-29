import sql from './client.js';

/**
 * Tables and columns for push notifications and due-date reminders.
 * Everything is IF NOT EXISTS, so this runs on every server start as well as from migrate.
 */
export async function ensureNotifySchema() {
  // One row per browser/device that allowed notifications
  await sql`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id          SERIAL PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint    TEXT NOT NULL UNIQUE,
      p256dh      TEXT NOT NULL,
      auth        TEXT NOT NULL,
      user_agent  VARCHAR(300),
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  // Which reminders were already sent, so the hourly job never repeats one —
  // kept apart from notifications so deleting a notification doesn't resend it
  await sql`
    CREATE TABLE IF NOT EXISTS notification_log (
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key         VARCHAR(200) NOT NULL,
      sent_at     TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, key)
    )
  `;
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS title VARCHAR(200)`;
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link  VARCHAR(200)`;

  // Due dates to remind about
  await sql`ALTER TABLE debts        ADD COLUMN IF NOT EXISTS due_date DATE`;
  await sql`ALTER TABLE credit_cards ADD COLUMN IF NOT EXISTS due_day  SMALLINT`;
  await sql`ALTER TABLE commitments  ADD COLUMN IF NOT EXISTS due_day  SMALLINT`;
}
