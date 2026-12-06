import sql from './client.js';

/**
 * Investments table (fixed deposits, bonds, unit trusts, stocks, crypto, gold, ...).
 * IF NOT EXISTS, so this runs on every server start as well as from migrate.
 */
export async function ensureInvestmentsSchema() {
  await sql`
    CREATE TABLE IF NOT EXISTS investments (
      id            SERIAL PRIMARY KEY,
      user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name          VARCHAR(255) NOT NULL,
      type          VARCHAR(30)  NOT NULL,
      institution   VARCHAR(255),
      amount        NUMERIC(14,2) NOT NULL DEFAULT 0,
      rate          NUMERIC(6,3),
      term_months   INTEGER,
      start_date    DATE,
      compounding   VARCHAR(10) NOT NULL DEFAULT 'none',
      current_value NUMERIC(14,2),
      notes         VARCHAR(1000),
      closed        BOOLEAN NOT NULL DEFAULT FALSE,
      closed_at     DATE,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS investments_user_idx ON investments (user_id)`;
}
