// PAD: api/portfolios/[id].js
// Fase 1 — Portfolio Management.
// GET    /api/portfolios/:id -> detail van één portefeuille.
// DELETE /api/portfolios/:id -> portefeuille + alle posities/transacties/cash/dividenden verwijderen
//   (ON DELETE CASCADE in het schema regelt dit automatisch).

import { getSql, handleDbError } from "../_db.js";

export default async function handler(req, res) {
  const { id } = req.query;
  const portfolioId = Number(id);

  if (!Number.isInteger(portfolioId)) {
    return res.status(400).json({ ok: false, error: "Ongeldig portfolio id." });
  }

  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  if (req.method === "GET") {
    try {
      const rows = await sql`
        SELECT id, name, type, created_at FROM portfolios WHERE id = ${portfolioId};
      `;
      if (rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Portefeuille niet gevonden." });
      }
      return res.status(200).json({ ok: true, portfolio: rows[0] });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "DELETE") {
    try {
      const rows = await sql`
        DELETE FROM portfolios WHERE id = ${portfolioId} RETURNING id;
      `;
      if (rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Portefeuille niet gevonden." });
      }
      return res.status(200).json({ ok: true });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  res.setHeader("Allow", "GET, DELETE");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
