// PAD: api/transactions/[id].js
// Fase 1 — Trade journal: notitie/screenshot achteraf toevoegen of aanpassen
// (sectie 1, Concept_DeTerminal.md: "transacties met notities, screenshots en redenen").
// Quantity/price/side worden hier bewust niet gewijzigd: dat zou de positie/realized P&L
// die al berekend is bij het aanmaken van de transactie onjuist maken. Voor een foutieve
// transactie: verwijder de portefeuille-positie handmatig opnieuw via een nieuwe correctie-trade.

import { getSql, handleDbError } from "../_db.js";

export default async function handler(req, res) {
  const { id } = req.query;
  const transactionId = Number(id);

  if (!Number.isInteger(transactionId)) {
    return res.status(400).json({ ok: false, error: "Ongeldig transaction id." });
  }

  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  if (req.method === "PATCH") {
    try {
      const body = req.body || {};
      const note = body.note !== undefined ? String(body.note) : undefined;
      const screenshotUrl = body.screenshotUrl !== undefined ? String(body.screenshotUrl) : undefined;

      if (note === undefined && screenshotUrl === undefined) {
        return res.status(400).json({ ok: false, error: "Niets om bij te werken (note of screenshotUrl verwacht)." });
      }

      const rows = await sql`
        UPDATE transactions
        SET note = COALESCE(${note ?? null}, note),
            screenshot_url = COALESCE(${screenshotUrl ?? null}, screenshot_url)
        WHERE id = ${transactionId}
        RETURNING id, portfolio_id, ticker, side, quantity, price, currency, note,
                  screenshot_url, realized_pnl, executed_at, created_at;
      `;
      if (rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Transactie niet gevonden." });
      }
      return res.status(200).json({ ok: true, transaction: rows[0] });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err.message || err) });
    }
  }

  res.setHeader("Allow", "PATCH");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
