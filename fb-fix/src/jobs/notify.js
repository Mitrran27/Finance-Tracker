/**
 * Reminder notifications — runs every hour (and on startup / via POST /api/cron/run).
 *
 * For each user it looks at Expenses, Debts, Goals, Credit Cards, Calendar events, Notes
 * and Commitments, and sends a push notification (plus an in-app notification) as each
 * due date gets close. Each reminder has a key, logged in notification_log, so it is
 * sent exactly once however often the job runs.
 *
 * Reminders go in "buckets": with [7, 3, 1, 0], an event 5 days away falls in the 7-day
 * bucket. If the server was asleep on the exact day, the reminder still goes out late
 * instead of being skipped.
 *
 * The monthly Expenses reset runs on every pass; reminders are only sent 08:00–21:59.
 */

import sql from '../db/client.js';
import { notify } from '../services/push.js';
import { resetBills, cycleStart, nextReset } from '../services/billReset.js';
import { localToday, localHour, daysBetween, addMonths, nextMonthly, fmtDate, whenText, rm } from '../services/time.js';

const QUIET_BEFORE = 8, QUIET_FROM = 22;

/** The bucket a due date falls in, 'overdue' once it has passed, or null if not due yet */
function bucket(days, offsets) {
  if (days < 0) return 'overdue';
  const fit = offsets.filter(o => days <= o);
  return fit.length ? Math.min(...fit) : null;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Every reminder this user is due right now */
export async function collect(userId, today) {
  const out = [];
  const add = (key, title, body, url) => out.push({ key, title, body, url });
  const start = cycleStart(today);
  const daysIntoCycle = daysBetween(start, today);

  // ── Expenses ──────────────────────────────────────────────────────────────
  const bills = await sql`
    SELECT id, name, amount, settled, due_date::text AS due FROM bills WHERE user_id = ${userId}
  `;
  const unsettled = bills.filter(b => !b.settled);
  const owed = unsettled.reduce((s, b) => s + Number(b.amount), 0);

  for (const b of unsettled) {
    if (!b.due) continue;
    const days = daysBetween(today, b.due);
    const k = bucket(days, [3, 1, 0]);
    if (k === null) continue;
    add(`bill:${b.id}:${b.due}:${k}`,
      days < 0 ? '⚠️ Expense overdue' : '🧾 Expense due',
      days < 0 ? `${b.name} (${rm(b.amount)}) was due ${fmtDate(b.due)}`
               : `${b.name} (${rm(b.amount)}) is due ${whenText(days)}`,
      '/bills');
  }
  // New cycle: the list was just reset
  if (unsettled.length && daysIntoCycle <= 2) {
    add(`bills-reset:${start}`, '🔄 Expenses reset for the new month',
      `${plural(unsettled.length, 'expense')} to settle this month — ${rm(owed)} in total`, '/bills');
  }
  // Cycle ending with items still unsettled
  const next = nextReset(today);
  const k = bucket(daysBetween(today, next), [3, 1]);
  if (unsettled.length && typeof k === 'number') {
    add(`bills-pending:${next}:${k}`, '🧾 Expenses still unsettled',
      `${plural(unsettled.length, 'expense')} (${rm(owed)}) not settled yet — the list resets on ${fmtDate(next)}`, '/bills');
  }

  // ── Debts ─────────────────────────────────────────────────────────────────
  const debts = await sql`
    SELECT d.id, d.name, d.amount, d.due_date::text AS due,
           d.amount - COALESCE((SELECT SUM(amount) FROM debt_payments WHERE debt_id = d.id), 0) AS left
    FROM debts d WHERE d.user_id = ${userId} AND NOT d.cleared
  `;
  for (const d of debts) {
    if (!d.due || Number(d.left) <= 0) continue;
    const days = daysBetween(today, d.due);
    const k = bucket(days, [7, 3, 1, 0]);
    if (k === null) continue;
    add(`debt:${d.id}:${d.due}:${k}`,
      days < 0 ? '⚠️ Debt overdue' : '➖ Debt due',
      `${d.name}: ${rm(d.left)} left to pay — ${days < 0 ? 'was due ' + fmtDate(d.due) : 'due ' + whenText(days)}`,
      '/debts');
  }
  // Monthly check-in on what's still owed (covers debts with no due date)
  const totalLeft = debts.reduce((s, d) => s + Math.max(0, Number(d.left)), 0);
  if (totalLeft > 0 && daysIntoCycle <= 2) {
    add(`debts-monthly:${start}`, '➖ Debts this month',
      `You still owe ${rm(totalLeft)} across ${plural(debts.length, 'debt')}`, '/debts');
  }

  // ── Goals ─────────────────────────────────────────────────────────────────
  const goals = await sql`
    SELECT id, name, kind, target, current, deadline::text AS due FROM savings_goals
    WHERE user_id = ${userId} AND NOT COALESCE(purchased, FALSE)
  `;
  for (const g of goals) {
    const target = Number(g.target), current = Number(g.current);
    const purchase = g.kind === 'purchase';
    if (target > 0 && current >= target) {
      add(`goal-reached:${g.id}:${target}`, '🎉 Goal reached',
        purchase ? `You've saved enough for ${g.name} (${rm(target)})` : `${g.name} hit its target of ${rm(target)}`,
        '/goals');
      continue;
    }
    if (!g.due) continue;
    const days = daysBetween(today, g.due);
    const k = bucket(days, [30, 7, 1, 0]);
    if (k === null) continue;
    add(`goal:${g.id}:${g.due}:${k}`,
      days < 0 ? '🎯 Goal deadline passed' : '🎯 Goal deadline coming up',
      `${g.name}: ${rm(current)} of ${rm(target)} saved — ${days < 0 ? 'deadline was ' + fmtDate(g.due) : 'deadline ' + whenText(days)}`,
      '/goals');
  }

  // ── Credit cards ──────────────────────────────────────────────────────────
  const cards = await sql`
    SELECT id, name, credit_limit, outstanding, due_day FROM credit_cards WHERE user_id = ${userId}
  `;
  for (const c of cards) {
    const out$ = Number(c.outstanding), limit = Number(c.credit_limit);
    if (out$ <= 0) continue;
    if (c.due_day) {
      const due = nextMonthly(today, c.due_day);
      const days = daysBetween(today, due);
      const k = bucket(days, [5, 1, 0]);
      if (k !== null) {
        add(`card:${c.id}:${due}:${k}`, '💳 Credit card payment due',
          `${c.name}: ${rm(out$)} outstanding — due ${whenText(days)} (${fmtDate(due)})`, '/credit');
      }
    }
    if (limit > 0 && out$ / limit >= 0.8) {
      add(`card-high:${c.id}:${start}`, '💳 Credit card nearly maxed',
        `${c.name} is at ${Math.round(out$ / limit * 100)}% of its ${rm(limit)} limit`, '/credit');
    }
  }

  // ── Calendar events ───────────────────────────────────────────────────────
  const events = await sql`
    SELECT id, title, date::text AS due FROM events
    WHERE user_id = ${userId} AND date >= ${today}::date AND date <= ${today}::date + 7
  `;
  for (const e of events) {
    const days = daysBetween(today, e.due);
    const k = bucket(days, [7, 3, 1, 0]);
    add(`event:${e.id}:${e.due}:${k}`, '📅 ' + (days === 0 ? 'Today' : 'Coming up'),
      `${e.title} — ${whenText(days)}${days > 1 ? ` (${fmtDate(e.due)})` : ''}`, '/calendar');
  }

  // ── Notes / to-dos with a date ────────────────────────────────────────────
  const notes = await sql`
    SELECT id, text, date::text AS due FROM notes
    WHERE user_id = ${userId} AND NOT completed AND date IS NOT NULL
      AND date >= ${today}::date - 1 AND date <= ${today}::date + 1
  `;
  for (const n of notes) {
    const days = daysBetween(today, n.due);
    const k = bucket(days, [1, 0]);
    add(`note:${n.id}:${n.due}:${k}`, days < 0 ? '📝 To-do overdue' : '📝 To-do due',
      `${n.text.slice(0, 120)} — ${days < 0 ? 'was due yesterday' : 'due ' + whenText(days)}`, '/notes');
  }

  // ── Commitments ───────────────────────────────────────────────────────────
  const commitments = await sql`
    SELECT id, name, amount, due_day, end_date::text AS end FROM commitments WHERE user_id = ${userId}
  `;
  // Paid in a calendar month = linked expenses + linked Expenses-list items settled that month
  const paidIn = async (id, month) => {
    const [r] = await sql`
      SELECT (COALESCE((SELECT SUM(amount) FROM transactions
                        WHERE commitment_id = ${id} AND type = 'expense' AND TO_CHAR(date, 'YYYY-MM') = ${month}), 0)
            + COALESCE((SELECT SUM(amount) FROM bills
                        WHERE commitment_id = ${id} AND settled AND TO_CHAR(settled_at, 'YYYY-MM') = ${month}), 0))::float AS paid
    `;
    return r.paid;
  };
  for (const c of commitments) {
    if (c.end && c.end < today) continue;
    if (c.due_day) {
      const due = nextMonthly(today, c.due_day);
      const days = daysBetween(today, due);
      const k = bucket(days, [3, 1, 0]);
      if (k !== null && (!c.end || due <= c.end) && await paidIn(c.id, due.slice(0, 7)) < Number(c.amount)) {
        add(`commitment:${c.id}:${due}:${k}`, '🏠 Commitment payment due',
          `${c.name}: ${rm(c.amount)} due ${whenText(days)} (${fmtDate(due)})`, '/commitments');
      }
      // This month's payment day already passed (within the last 5 days) and it isn't paid
      const thisMonth = addMonths(today, 0, c.due_day);
      const late = daysBetween(thisMonth, today);
      if (late > 0 && late <= 5 && await paidIn(c.id, thisMonth.slice(0, 7)) < Number(c.amount)) {
        add(`commitment:${c.id}:${thisMonth}:overdue`, '⚠️ Commitment not paid',
          `${c.name}: ${rm(c.amount)} was due ${fmtDate(thisMonth)} and isn't marked paid yet`, '/commitments');
      }
    }
    if (c.end) {
      const days = daysBetween(today, c.end);
      const k = bucket(days, [30, 7, 0]);
      if (k !== null) {
        add(`commitment-end:${c.id}:${c.end}:${k}`, '🏁 Commitment ending',
          `${c.name} (${rm(c.amount)}/mo) ends ${whenText(days)} — ${fmtDate(c.end)}`, '/commitments');
      }
    }
  }

  return out;
}

let running = false;

/**
 * options.userId — only this user; options.force — ignore quiet hours.
 * Returns how many new notifications were sent.
 */
export async function runNotifications({ userId = null, force = false } = {}) {
  if (running) return { skipped: 'already running' };
  running = true;
  const today = localToday();
  let sent = 0;
  try {
    await resetBills(userId);
    if (!force && (localHour() < QUIET_BEFORE || localHour() >= QUIET_FROM)) {
      return { sent, quiet: true };
    }
    const users = userId ? [{ id: userId }] : await sql`SELECT id FROM users`;
    for (const u of users) {
      try {
        for (const item of await collect(u.id, today)) {
          if (await notify(u.id, item)) sent++;
        }
      } catch (err) {
        console.error(`[notify] User ${u.id} failed:`, err.message);
      }
    }
    if (sent) console.log(`[notify] ${today}: sent ${sent} notification(s)`);
    return { sent };
  } finally {
    running = false;
  }
}
