import { Router } from 'express';
import sql from '../db/client.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

// Term types earn a fixed return over a set period (rate + term + start date are required).
// Value types are tracked by hand: the user keeps the current value up to date.
export const TERM_TYPES  = ['fixed_deposit', 'bond'];
export const VALUE_TYPES = ['unit_trust', 'epf', 'stocks', 'crypto', 'gold', 'property', 'other'];
export const COMPOUNDING = ['none', 'monthly', 'yearly'];

// DATE columns come back as local-midnight Date objects; send plain YYYY-MM-DD
function day(d) {
  if (!(d instanceof Date)) return d;
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

// NUMERIC columns come back as strings; the page wants numbers
const numOrNull = v => (v == null ? null : Number(v));
const shape = r => ({
  ...r,
  amount:        Number(r.amount),
  rate:          numOrNull(r.rate),
  current_value: numOrNull(r.current_value),
  start_date:    day(r.start_date),
  closed_at:     day(r.closed_at),
});

// '' / null / undefined -> null, otherwise a number (NaN if it isn't one)
const toNum = v => (v == null || String(v).trim() === '' ? null : Number(v));

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1990 || y > 2100) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getMonth() === m - 1 && dt.getDate() === d;
}

/**
 * Validate a full investment body. Returns { error } or { values } with clean, typed values.
 * Pure function (no DB) so it can be tested on its own.
 */
export function clean(b) {
  const name = String(b.name ?? '').trim();
  if (!name) return { error: 'name is required' };
  if (name.length > 255) return { error: 'name is too long' };

  const type = b.type;
  const isTerm = TERM_TYPES.includes(type);
  if (!isTerm && !VALUE_TYPES.includes(type)) return { error: 'unknown investment type' };

  const amount = toNum(b.amount);
  if (amount == null || Number.isNaN(amount) || amount <= 0) return { error: 'amount must be more than 0' };
  if (amount > 999999999999) return { error: 'amount is too large' };

  const institution = String(b.institution ?? '').trim() || null;
  if (institution && institution.length > 255) return { error: 'bank / institution is too long' };
  const notes = String(b.notes ?? '').trim() || null;
  if (notes && notes.length > 1000) return { error: 'notes are too long (max 1000 characters)' };

  let start_date = b.start_date == null || b.start_date === '' ? null : String(b.start_date).slice(0, 10);
  if (start_date && !validDate(start_date)) return { error: 'start date is not a valid date' };

  let rate = null, term_months = null, compounding = 'none', current_value = null;

  if (isTerm) {
    rate = toNum(b.rate);
    if (rate == null || Number.isNaN(rate) || rate < 0 || rate > 100)
      return { error: 'interest rate must be between 0 and 100 (% per year)' };
    term_months = toNum(b.term_months);
    if (term_months == null || !Number.isInteger(term_months) || term_months < 1 || term_months > 600)
      return { error: 'term must be a whole number of months (1 to 600)' };
    if (!start_date) return { error: 'start date is required' };
    compounding = b.compounding == null || b.compounding === '' ? 'none' : b.compounding;
    if (!COMPOUNDING.includes(compounding)) return { error: 'unknown compounding option' };
  } else {
    current_value = toNum(b.current_value);
    if (current_value != null && (Number.isNaN(current_value) || current_value < 0))
      return { error: 'current value must be 0 or more' };
    if (current_value != null && current_value > 999999999999) return { error: 'current value is too large' };
    // Nothing entered yet: assume it is worth what was put in
    if (current_value == null) current_value = amount;
  }

  return { values: { name, type, institution, amount, rate, term_months, start_date, compounding, current_value, notes } };
}

router.get('/', async (req, res) => {
  try {
    const rows = await sql`
      SELECT * FROM investments
      WHERE user_id = ${req.userId}
      ORDER BY closed ASC, created_at DESC, id DESC
    `;
    res.json(rows.map(shape));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', async (req, res) => {
  try {
    const { error, values: v } = clean(req.body || {});
    if (error) return res.status(400).json({ error });
    const [row] = await sql`
      INSERT INTO investments
        (user_id, name, type, institution, amount, rate, term_months, start_date, compounding, current_value, notes)
      VALUES
        (${req.userId}, ${v.name}, ${v.type}, ${v.institution}, ${v.amount}, ${v.rate}, ${v.term_months},
         ${v.start_date}::date, ${v.compounding}, ${v.current_value}, ${v.notes})
      RETURNING *
    `;
    res.status(201).json(shape(row));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Partial updates: merge the changes over what is stored, then validate the whole thing,
// so a quick "update value" or "close" can never leave an investment half-valid.
router.patch('/:id', async (req, res) => {
  try {
    const [cur] = await sql`SELECT * FROM investments WHERE id = ${req.params.id} AND user_id = ${req.userId}`;
    if (!cur) return res.status(404).json({ error: 'Investment not found' });

    const body = req.body || {};
    const { error, values: v } = clean({ ...shape(cur), ...body });
    if (error) return res.status(400).json({ error });

    const hasClosed = Object.prototype.hasOwnProperty.call(body, 'closed');
    const closed    = hasClosed ? !!body.closed : cur.closed;
    // Closing stamps a date. The browser sends its own local date, because the database's
    // "today" is UTC and would be a day behind for users ahead of UTC (e.g. Malaysia, UTC+8).
    let closedOn = null;
    if (hasClosed && closed && body.closed_at) {
      closedOn = String(body.closed_at).slice(0, 10);
      if (!validDate(closedOn)) return res.status(400).json({ error: 'closed date is not a valid date' });
    }
    const closedMode = !hasClosed ? 'keep' : closed ? 'set' : 'clear';

    const [row] = await sql`
      UPDATE investments SET
        name          = ${v.name},
        type          = ${v.type},
        institution   = ${v.institution},
        amount        = ${v.amount},
        rate          = ${v.rate},
        term_months   = ${v.term_months},
        start_date    = ${v.start_date}::date,
        compounding   = ${v.compounding},
        current_value = ${v.current_value},
        notes         = ${v.notes},
        closed        = ${closed},
        closed_at     = CASE WHEN ${closedMode}::text = 'set'  THEN COALESCE(${closedOn}::date, CURRENT_DATE)
                             WHEN ${closedMode}::text = 'keep' THEN closed_at
                             ELSE NULL END
      WHERE id = ${req.params.id} AND user_id = ${req.userId}
      RETURNING *
    `;
    res.json(shape(row));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const [deleted] = await sql`DELETE FROM investments WHERE id = ${req.params.id} AND user_id = ${req.userId} RETURNING id`;
    if (!deleted) return res.status(404).json({ error: 'Investment not found' });
    res.json({ message: 'Deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
