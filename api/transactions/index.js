// PAD: api/transactions/index.js
// Fase 1 — Portfolio Management: Trade journal + position tracking + realized P&L.
//
// GET  /api/transactions?portfolioId=1        -> alle transacties van een portefeuille, nieuwste eerst.
// POST /api/transactions                      -> nieuwe buy/sell verwerken.
//   Body: { portfolioId, ticker, side ('buy'|'sell'), quantity, price, currency, note,
//           screenshotUrl, executedAt }
//
// Logica (average-cost methode, zie Concept_DeTerminal.md sectie 1 "Position tracking" en
// "Realized P&L"):
//   - buy:  bestaande positie ophogen (nieuwe gewogen gemiddelde aankoopprijs) of nieuwe
//           positie aanmaken.
//   - sell: realized P&L = (verkoopprijs - gem. aankoopprijs) * aantal. Positie wordt verkleind
//           of verwijderd bij volledige verkoop. Verkopen boven de aangehouden hoeveelheid
//           worden geweigerd (geen short-posities in dit model).
//
// Cash wordt niet apart opgeslagen per transactie: het cash-effect (uitgave bij buy,
// opbrengst bij sell) wordt afgeleid in /api/overview uit deze transacties, samen met
// cash_movements (stortingen/opnames) en dividends.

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
        SELECT id, portfolio_id, ticker, side, quantity, price, currency, note,
               screenshot_url, realized_pnl, executed_at, created_at
        FROM transactions
        WHERE portfolio_id = ${portfolioId}
        ORDER BY executed_at DESC, id DESC;
      `;
      return res.status(200).json({ ok: true, transactions: rows });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      const portfolioId = toNumber(body.portfolioId, "portfolioId");
      const ticker = requireString(body.ticker, "ticker").toUpperCase();
      const side = requireString(body.side, "side").toLowerCase();
      const quantity = toNumber(body.quantity, "quantity");
      const price = toNumber(body.price, "price");
      const currency = (body.currency && String(body.currency).trim()) || "USD";
      const note = body.note ? String(body.note) : null;
      const screenshotUrl = body.screenshotUrl ? String(body.screenshotUrl) : null;
      const executedAt = body.executedAt ? new Date(body.executedAt) : new Date();

      if (side !== "buy" && side !== "sell") {
        return res.status(400).json({ ok: false, error: "side moet 'buy' of 'sell' zijn." });
      }
      if (quantity <= 0) {
        return res.status(400).json({ ok: false, error: "quantity moet groter dan 0 zijn." });
      }
      if (price <= 0) {
        return res.status(400).json({ ok: false, error: "price moet groter dan 0 zijn." });
      }
      if (Number.isNaN(executedAt.getTime())) {
        return res.status(400).json({ ok: false, error: "executedAt is geen geldige datum." });
      }

      const portfolioRows = await sql`SELECT id FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) {
        return res.status(404).json({ ok: false, error: "Portefeuille niet gevonden." });
      }

      const existingRows = await sql`
        SELECT id, quantity, avg_price, currency FROM positions
        WHERE portfolio_id = ${portfolioId} AND ticker = ${ticker};
      `;
      const existing = existingRows[0] || null;

      let realizedPnl = null;

      if (side === "buy") {
        if (!existing) {
          await sql`
            INSERT INTO positions (portfolio_id, ticker, quantity, avg_price, currency)
            VALUES (${portfolioId}, ${ticker}, ${quantity}, ${price}, ${currency});
          `;
        } else {
          const oldQty = Number(existing.quantity);
          const oldAvg = Number(existing.avg_price);
          const newQty = oldQty + quantity;
          const newAvg = (oldQty * oldAvg + quantity * price) / newQty;
          await sql`
            UPDATE positions
            SET quantity = ${newQty}, avg_price = ${newAvg}
            WHERE id = ${existing.id};
          `;
        }
      } else {
        // sell
        if (!existing || Number(existing.quantity) < quantity) {
          const held = existing ? Number(existing.quantity) : 0;
          return res.status(400).json({
            ok: false,
            error: `Onvoldoende positie om te verkopen: ${held} ${ticker} aangehouden, ${quantity} opgegeven.`,
          });
        }
        const oldQty = Number(existing.quantity);
        const oldAvg = Number(existing.avg_price);
        realizedPnl = (price - oldAvg) * quantity;
        const newQty = oldQty - quantity;

        if (newQty === 0) {
          await sql`DELETE FROM positions WHERE id = ${existing.id};`;
        } else {
          await sql`UPDATE positions SET quantity = ${newQty} WHERE id = ${existing.id};`;
        }
      }

      const inserted = await sql`
        INSERT INTO transactions
          (portfolio_id, ticker, side, quantity, price, currency, note, screenshot_url, realized_pnl, executed_at)
        VALUES
          (${portfolioId}, ${ticker}, ${side}, ${quantity}, ${price}, ${currency}, ${note}, ${screenshotUrl}, ${realizedPnl}, ${executedAt.toISOString()})
        RETURNING id, portfolio_id, ticker, side, quantity, price, currency, note,
                  screenshot_url, realized_pnl, executed_at, created_at;
      `;

      return res.status(201).json({ ok: true, transaction: inserted[0] });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err.message || err) });
    }
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
