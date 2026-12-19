// Fase 0 — Database-init: maakt de (nog lege) schema's/tabellen aan in Neon Postgres.
// Roep deze route één keer handmatig aan na het aansluiten van Neon (env var DATABASE_URL).
// Bevat alleen structuur zonder data — portfolio-inhoud volgt in Fase 1.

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
    // Lege structuur, conform Architectuuroverzicht.md:
    // portfolio/transacties horen in relationele tabellen (eigen data, geen externe bron).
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
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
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

    return res.status(200).json({ ok: true, message: "Schema's aangemaakt (leeg, Fase 0)." });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
