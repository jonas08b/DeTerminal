// PAD: api/dividends/index.js
// Fase 1 — Dividend tracking (sectie 1, Concept_DeTerminal.md).
// GET  /api/dividends?portfolioId=1 -> ontvangen dividenden van een portefeuille.
// POST /api/dividends               -> nieuw ontvangen dividend registreren.
//   Body: { portfolioId, ticker, amount, currency, payDate, note }
//
// "Toekomstige dividendbetalingen" (uit het concept) vereisen een externe dividend-kalender
// (Fase 5/6, Finnhub/FMP) en worden hier bewust niet gesimuleerd — sectie 13 verbiedt het
// tonen van verzonnen/geschatte cijfers zonder herleidbare bron.

import { getSql, handleDbError, requireString, toNumber } from "../_db.js";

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
        SELECT id, portfolio_id, ticker, amount, currency, pay_date, note, created_at
        FROM dividends
        WHERE portfolio_id = ${portfolioId}
        ORDER BY pay_date DESC, id DESC;
      `;
      return res.status(200).json({ ok: true, dividends: rows });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      const portfolioId = toNumber(body.portfolioId, "portfolioId");
      const ticker = requireString(body.ticker, "ticker").toUpperCase();
      const amount = toNumber(body.amount, "amount");
      const currency = (body.currency && String(body.currency).trim()) || "USD";
      const note = body.note ? String(body.note) : null;
      const payDate = body.payDate ? new Date(body.payDate) : new Date();

      if (amount <= 0) {
        return res.status(400).json({ ok: false, error: "amount moet groter dan 0 zijn." });
      }
      if (Number.isNaN(payDate.getTime())) {
        return res.status(400).json({ ok: false, error: "payDate is geen geldige datum." });
      }

      const portfolioRows = await sql`SELECT id FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) {
        return res.status(404).json({ ok: false, error: "Portefeuille niet gevonden." });
      }

      const rows = await sql`
        INSERT INTO dividends (portfolio_id, ticker, amount, currency, pay_date, note)
        VALUES (${portfolioId}, ${ticker}, ${amount}, ${currency}, ${payDate.toISOString()}, ${note})
        RETURNING id, portfolio_id, ticker, amount, currency, pay_date, note, created_at;
      `;
      return res.status(201).json({ ok: true, dividend: rows[0] });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err.message || err) });
    }
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
