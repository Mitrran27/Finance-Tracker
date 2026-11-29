/**
 * Dates in the user's timezone (APP_TZ, default Malaysia).
 * The server and database run on UTC, so "today" must not come from CURRENT_DATE or
 * new Date() directly — before 08:00 MYT those still say yesterday.
 * All dates here are plain 'YYYY-MM-DD' strings.
 */

export const TZ = () => process.env.APP_TZ || 'Asia/Kuala_Lumpur';

export function localToday(at = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function localHour(at = new Date()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ(), hour: '2-digit', hourCycle: 'h23' }).format(at));
}

const toUTC = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const pad = n => String(n).padStart(2, '0');

/** Whole days from a to b (positive when b is later) */
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);

export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based

/** The date n months after s, on day-of-month `dom` (default: s's own day), clamped to the month's length */
export function addMonths(s, n, dom) {
  const [y, m, d] = s.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const yy = first.getUTCFullYear(), mm = first.getUTCMonth() + 1;
  return `${yy}-${pad(mm)}-${pad(Math.min(dom ?? d, daysInMonth(yy, mm)))}`;
}

/** The first date on or after `from` that falls on day-of-month `dom` (clamped for short months) */
export function nextMonthly(from, dom) {
  const thisMonth = addMonths(from, 0, dom);
  return thisMonth >= from ? thisMonth : addMonths(from, 1, dom);
}

/** 'Mon, 5 Jan' */
export function fmtDate(s) {
  return new Date(toUTC(s)).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
}

/** 'today' / 'tomorrow' / 'in 3 days' / '2 days ago' */
export function whenText(days) {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days > 1) return `in ${days} days`;
  return `${-days} day${days === -1 ? '' : 's'} ago`;
}

export const rm = n => 'RM ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
