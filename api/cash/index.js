// PAD: api/cash/index.js
// Fase 1 — Cashpositie (sectie 1, Concept_DeTerminal.md: "totale portefeuillewaarde, cashpositie").
// GET  /api/cash?portfolioId=1 -> alle stortingen/opnames van een portefeuille.
// POST /api/cash               -> nieuwe storting of opname.
//   Body: { portfolioId, type ('deposit'|'withdrawal'), amount, currency, note, executedAt }
//
// De actuele cashpositie zelf (resultaat van deposits/withdrawals, buys/sells en dividenden
// samen) wordt berekend in /api/overview — hier wordt alleen de ruwe ledger bijgehouden.

import { getSql, handleDbError, toNumber } from "../_db.js";

export default async function handler(req, res) {
  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  if (req.method === "GET") {
    try {
      const portfolioId = Number(req.query.portfolioId);
      if (!Number.isInteger(portfolioId)) {
        return res.status(400).json({ ok: false, error: "portfolioId (query param) is verplicht." });
      }
      const rows = await sql`
        SELECT id, portfolio_id, type, amount, currency, note, executed_at, created_at
        FROM cash_movements
        WHERE portfolio_id = ${portfolioId}
        ORDER BY executed_at DESC, id DESC;
      `;
      return res.status(200).json({ ok: true, cashMovements: rows });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      const portfolioId = toNumber(body.portfolioId, "portfolioId");
      const type = String(body.type || "").toLowerCase();
      const amount = toNumber(body.amount, "amount");
      const currency = (body.currency && String(body.currency).trim()) || "USD";
      const note = body.note ? String(body.note) : null;
      const executedAt = body.executedAt ? new Date(body.executedAt) : new Date();

      if (type !== "deposit" && type !== "withdrawal") {
        return res.status(400).json({ ok: false, error: "type moet 'deposit' of 'withdrawal' zijn." });
      }
      if (amount <= 0) {
        return res.status(400).json({ ok: false, error: "amount moet groter dan 0 zijn." });
      }
      if (Number.isNaN(executedAt.getTime())) {
        return res.status(400).json({ ok: false, error: "executedAt is geen geldige datum." });
      }

      const portfolioRows = await sql`SELECT id FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) {
        return res.status(404).json({ ok: false, error: "Portefeuille niet gevonden." });
      }

      const rows = await sql`
        INSERT INTO cash_movements (portfolio_id, type, amount, currency, note, executed_at)
        VALUES (${portfolioId}, ${type}, ${amount}, ${currency}, ${note}, ${executedAt.toISOString()})
        RETURNING id, portfolio_id, type, amount, currency, note, executed_at, created_at;
      `;
      return res.status(201).json({ ok: true, cashMovement: rows[0] });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err.message || err) });
    }
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
