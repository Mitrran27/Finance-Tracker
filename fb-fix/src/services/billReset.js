/**
 * Monthly reset of the Expenses list.
 *
 * Expenses run in cycles from the 29th of one month to the 28th of the next
 * (in February the cycle starts on the last day of the month). Anything settled
 * before the current cycle started goes back to unsettled, and its due date moves
 * forward into the new cycle.
 *
 * This is idempotent, so it is safe to call from the hourly job and lazily whenever
 * the list is read — a server that was asleep on the 29th still resets on first use.
 */

import sql from '../db/client.js';
import { localToday, addMonths } from './time.js';

export const RESET_DAY = 29;

/** First day of the expense cycle that `today` is in */
export function cycleStart(today = localToday()) {
  const thisMonth = addMonths(today, 0, RESET_DAY);
  return today >= thisMonth ? thisMonth : addMonths(today, -1, RESET_DAY);
}

/** The date the next reset happens */
export const nextReset = (today = localToday()) => addMonths(cycleStart(today), 1, RESET_DAY);

/**
 * Unsettle every expense settled before the current cycle. Pass a userId to limit it
 * to one user. Returns the bills that were reset.
 */
export async function resetBills(userId = null) {
  const start = cycleStart();
  const stale = await sql`
    SELECT id, user_id, due_date::text AS due_date FROM bills
    WHERE settled AND settled_at < ${start}::date
      AND (${userId}::int IS NULL OR user_id = ${userId}::int)
  `;
  if (!stale.length) return [];

  // A settled item linked to a debt recorded a payment. That money was really paid, so the
  // payment stays — unhook it from the item so settling it again next cycle adds a new
  // payment instead of replacing this one.
  await sql`UPDATE debt_payments SET bill_id = NULL WHERE bill_id = ANY(${stale.map(b => b.id)}::int[])`;

  for (const b of stale) {
    let due = b.due_date;
    if (due) {
      const dom = Number(due.slice(8, 10));
      while (due < start) due = addMonths(due, 1, dom);
    }
    await sql`
      UPDATE bills SET settled = FALSE, settled_at = NULL, due_date = ${due}::date
      WHERE id = ${b.id} AND settled
    `;
  }
  console.log(`[reset] Expenses reset for cycle starting ${start}: ${stale.length} item(s)`);
  return stale;
}
