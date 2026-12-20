// Fase 0 — Database-init, uitgebreid in Fase 1 met Portfolio Management-schema.
// Roep deze route (opnieuw) aan na het aansluiten van Neon (env var DATABASE_URL).
// Alle statements zijn idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS), dus
// opnieuw aanroepen na een update van dit bestand is veilig.

import { neon } from "@neondatabase/serverless";

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!process.env.DATABASE_URL) {
    return res.status(500).json({ error: "DATABASE_URL is niet geconfigureerd." });
  }

  const sql = neon(process.env.DATABASE_URL);

  try {
    // ---------- Fase 0: basisstructuur (eigen data, geen externe bron) ----------
    await sql`
      CREATE TABLE IF NOT EXISTS portfolios (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL, -- 'long-term' | 'swing' | 'dividend'
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS positions (
        id SERIAL PRIMARY KEY,
        portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
        ticker TEXT NOT NULL,
        quantity NUMERIC NOT NULL,
        avg_price NUMERIC NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (portfolio_id, ticker)
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS transactions (
        id SERIAL PRIMARY KEY,
        portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
        ticker TEXT NOT NULL,
        side TEXT NOT NULL, -- 'buy' | 'sell'
        quantity NUMERIC NOT NULL,
        price NUMERIC NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        note TEXT,
        screenshot_url TEXT,
        executed_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;

    // ---------- Fase 1: Portfolio Management ----------

    // Positions: handmatige koers (totdat Fase 2 koersdata aansluit) + realized P&L op transacties.
    await sql`ALTER TABLE positions ADD COLUMN IF NOT EXISTS manual_price NUMERIC;`;
    await sql`ALTER TABLE positions ADD COLUMN IF NOT EXISTS manual_price_updated_at TIMESTAMPTZ;`;
    await sql`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS realized_pnl NUMERIC;`;

    // Cashbeheer: stortingen/opnames per portefeuille (buy/sell cash-effect wordt
    // berekend uit transactions, dus niet nogmaals hier opgeslagen).
    await sql`
      CREATE TABLE IF NOT EXISTS cash_movements (
        id SERIAL PRIMARY KEY,
        portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
        type TEXT NOT NULL, -- 'deposit' | 'withdrawal'
        amount NUMERIC NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        note TEXT,
        executed_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;

    // Dividend tracking (sectie 1, Concept_DeTerminal.md).
    await sql`
      CREATE TABLE IF NOT EXISTS dividends (
        id SERIAL PRIMARY KEY,
        portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
        ticker TEXT NOT NULL,
        amount NUMERIC NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        pay_date TIMESTAMPTZ NOT NULL,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;

    // ---------- Fase 2: Technical Analysis + Live Market Tape ----------
    // Lazy TTL-cache voor Twelve Data-respons (quotes, candles, tape) — zie api/_market.js
    // voor de rationale (Postgres i.p.v. Blob, lazy-refresh i.p.v. uurlijkse cron).
    await sql`
      CREATE TABLE IF NOT EXISTS market_cache (
        key TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'ok',
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;

    // ---------- Fase 3: Macro Dashboard ----------
    // Zelfde lazy TTL-cache-patroon als market_cache (api/_market.js), maar los
    // bewaard omdat macro-reeksen (FRED/ECB) een andere levensduur (12u i.p.v.
    // 15min/6u) en sleutelstructuur hebben — zie api/_macro.js.
    await sql`
      CREATE TABLE IF NOT EXISTS macro_cache (
        key TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'ok',
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;

    return res.status(200).json({
      ok: true,
      message: "Schema's aangemaakt/bijgewerkt (Fase 0 t/m Fase 3 — Portfolio Management, Technical Analysis/Live Market Tape, Macro Dashboard).",
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
