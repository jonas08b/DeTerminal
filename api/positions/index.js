// PAD: api/positions/index.js
// Fase 1 — Position tracking.
// GET /api/positions?portfolioId=1 -> alle open posities van een portefeuille, met
//   marktwaarde en ongerealiseerde P&L op basis van de handmatig ingevoerde koers
//   (manual_price). Zodra Fase 2 (Technical Analysis / Twelve Data) live koersdata
//   aansluit, vervangt dat deze handmatige koers automatisch — tot die tijd is dit
//   de enige bron voor "huidige koers" (sectie 13: geen cijfer tonen zonder bekende
//   herkomst, dus we labelen dit expliciet als "manual").

import { getSql, handleDbError } from "../_db.js";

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
        SELECT id, portfolio_id, ticker, quantity, avg_price, currency,
               manual_price, manual_price_updated_at
        FROM positions
        WHERE portfolio_id = ${portfolioId}
        ORDER BY ticker ASC;
      `;

      const positions = rows.map((p) => {
        const quantity = Number(p.quantity);
        const avgPrice = Number(p.avg_price);
        const manualPrice = p.manual_price !== null ? Number(p.manual_price) : null;
        const costBasis = quantity * avgPrice;
        const priceUsed = manualPrice !== null ? manualPrice : avgPrice;
        const marketValue = quantity * priceUsed;
        const unrealizedPnl = marketValue - costBasis;
        return {
          id: p.id,
          portfolioId: p.portfolio_id,
          ticker: p.ticker,
          quantity,
          avgPrice,
          currency: p.currency,
          manualPrice,
          manualPriceUpdatedAt: p.manual_price_updated_at,
          priceSource: manualPrice !== null ? "manual" : "cost-basis (geen koers ingevoerd)",
          costBasis,
          marketValue,
          unrealizedPnl,
        };
      });

      return res.status(200).json({ ok: true, positions });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "PATCH") {
    try {
      const body = req.body || {};
      const positionId = Number(body.id);
      const manualPrice = Number(body.manualPrice);

      if (!Number.isInteger(positionId)) {
        return res.status(400).json({ ok: false, error: "id is verplicht." });
      }
      if (Number.isNaN(manualPrice) || manualPrice <= 0) {
        return res.status(400).json({ ok: false, error: "manualPrice moet een getal groter dan 0 zijn." });
      }

      const rows = await sql`
        UPDATE positions
        SET manual_price = ${manualPrice}, manual_price_updated_at = now()
        WHERE id = ${positionId}
        RETURNING id, portfolio_id, ticker, quantity, avg_price, currency,
                  manual_price, manual_price_updated_at;
      `;
      if (rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Positie niet gevonden." });
      }
      return res.status(200).json({ ok: true, position: rows[0] });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err.message || err) });
    }
  }

  res.setHeader("Allow", "GET, PATCH");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
