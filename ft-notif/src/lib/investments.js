// Investment types + the maths for returns. Pure functions, no imports, so they are easy to test.
//
// term  = true  → earns a fixed return over a set period (rate + term + start date)
// term  = false → value is tracked by hand: the user keeps "current value" up to date

export const INVESTMENT_TYPES = [
  { id: 'fixed_deposit', label: 'Fixed Deposit',    icon: '🏦', color: '#00e5a0', term: true,  hint: 'Fixed interest over a set period — the maturity value is worked out for you.' },
  { id: 'bond',          label: 'Bond / Sukuk',     icon: '📜', color: '#45b7d1', term: true,  hint: 'Fixed return over a set period — the maturity value is worked out for you.' },
  { id: 'unit_trust',    label: 'ASB / Unit Trust', icon: '📊', color: '#7c5cfc', term: false, hint: 'Update the current value whenever you like and the gain or loss is tracked.' },
  { id: 'epf',           label: 'EPF / Retirement', icon: '🏖️', color: '#ffb347', term: false, hint: 'Update the current balance whenever you like and the gain is tracked.' },
  { id: 'stocks',        label: 'Stocks / ETF',     icon: '📈', color: '#54a0ff', term: false, hint: 'Update the current value whenever you like and the gain or loss is tracked.' },
  { id: 'crypto',        label: 'Crypto',           icon: '🪙', color: '#ff9ff3', term: false, hint: 'Update the current value whenever you like and the gain or loss is tracked.' },
  { id: 'gold',          label: 'Gold',             icon: '🥇', color: '#f9ca24', term: false, hint: 'Update the current value whenever you like and the gain or loss is tracked.' },
  { id: 'property',      label: 'Property',         icon: '🏠', color: '#4ecdc4', term: false, hint: 'Update the current market value whenever you like and the gain is tracked.' },
  { id: 'other',         label: 'Other',            icon: '💼', color: '#8892a8', term: false, hint: 'Update the current value whenever you like and the gain or loss is tracked.' },
];

export const TYPE_BY_ID = Object.fromEntries(INVESTMENT_TYPES.map(t => [t.id, t]));
export const typeOf  = id => TYPE_BY_ID[id] || TYPE_BY_ID.other;
export const isTerm  = id => !!TYPE_BY_ID[id]?.term;

export const COMPOUNDING_OPTIONS = [
  { id: 'none',    label: 'Simple interest' },
  { id: 'monthly', label: 'Compounded monthly' },
  { id: 'yearly',  label: 'Compounded yearly' },
];

// ── Dates (always local, never via toISOString — that is UTC and is a day off in Malaysia mornings)
const pad = n => String(n).padStart(2, '0');

export function localISO(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parts(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return { y, m, d };
}

// Whole days from a to b (b - a). UTC maths so daylight-saving never adds/removes an hour.
export function daysBetween(aISO, bISO) {
  const a = parts(aISO), b = parts(bISO);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
}

// 31 Jan + 1 month = 28/29 Feb (the last day that month has), never "3 March"
export function addMonthsISO(iso, months) {
  const { y, m, d } = parts(iso);
  const idx = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(idx / 12), nm = idx % 12;
  const lastDay = new Date(ny, nm + 1, 0).getDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, lastDay))}`;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const { y, m, d } = parts(iso);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── Money
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

/** Value of `principal` after `months` at `ratePct` % per year. */
export function valueAfter(principal, ratePct, months, compounding = 'none') {
  const r = Number(ratePct) / 100;
  const P = Number(principal);
  if (compounding === 'monthly') return P * Math.pow(1 + r / 12, months);
  if (compounding === 'yearly')  return P * Math.pow(1 + r, months / 12);
  return P * (1 + r * months / 12);
}

/** Maturity date / value / interest for a term investment (null if the inputs aren't usable yet). */
export function maturityOf(inv) {
  // An empty rate must not count as 0% (Number(null) === 0), or the form preview would show a bogus result
  if (inv.rate == null || String(inv.rate).trim() === '') return null;
  const P = Number(inv.amount), rate = Number(inv.rate), term = Number(inv.term_months);
  if (!(P > 0) || !Number.isFinite(rate) || rate < 0 || !Number.isInteger(term) || term < 1 || !inv.start_date) return null;
  const maturityDate  = addMonthsISO(inv.start_date, term);
  const maturityValue = r2(valueAfter(P, rate, term, inv.compounding));
  return { maturityDate, maturityValue, interest: r2(maturityValue - P) };
}

/**
 * Everything the page shows for one investment, as of `asOfISO`.
 * Term investments: value grows from principal to the maturity value across the term.
 * Value investments: current value is whatever the user last entered.
 */
export function metrics(inv, asOfISO) {
  const invested = Number(inv.amount);

  if (isTerm(inv.type)) {
    const mat = maturityOf(inv);
    if (!mat) return { term: true, invested, current: invested, gain: 0, gainPct: 0, valid: false };
    const totalDays   = Math.max(1, daysBetween(inv.start_date, mat.maturityDate));
    const elapsedDays = Math.min(totalDays, Math.max(0, daysBetween(inv.start_date, asOfISO)));
    const frac        = elapsedDays / totalDays;
    const matured     = daysBetween(asOfISO, mat.maturityDate) <= 0;
    const current     = matured ? mat.maturityValue : r2(valueAfter(invested, inv.rate, Number(inv.term_months) * frac, inv.compounding));
    const gain        = r2(current - invested);
    return {
      term: true, valid: true, invested, current, gain,
      gainPct: invested > 0 ? gain / invested * 100 : 0,
      maturityDate: mat.maturityDate, maturityValue: mat.maturityValue, interest: mat.interest,
      elapsedPct: frac * 100,
      daysLeft: daysBetween(asOfISO, mat.maturityDate),
      matured,
    };
  }

  const current = inv.current_value == null ? invested : Number(inv.current_value);
  const gain = r2(current - invested);
  return { term: false, valid: true, invested, current, gain, gainPct: invested > 0 ? gain / invested * 100 : 0 };
}

export const pctText = n => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`;
