// PAD: api/portfolios/index.js
// Fase 1 — Portfolio Management.
// GET  /api/portfolios        -> lijst van alle portefeuilles (zonder swaar overzicht; zie /api/overview).
// POST /api/portfolios        -> nieuwe portefeuille aanmaken. Body: { name, type }.
//   type moet 'long-term' | 'swing' | 'dividend' zijn (sectie 1, Concept_DeTerminal.md),
//   maar we blokkeren geen andere waarde hard — dit is een persoonlijke tool, geen publieke app.

import { getSql, handleDbError, requireString } from "../_db.js";

export default async function handler(req, res) {
  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  if (req.method === "GET") {
    try {
      const rows = await sql`
        SELECT id, name, type, created_at
        FROM portfolios
        ORDER BY created_at ASC;
      `;
      return res.status(200).json({ ok: true, portfolios: rows });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      const name = requireString(body.name, "name");
      const type = requireString(body.type, "type");

      const rows = await sql`
        INSERT INTO portfolios (name, type)
        VALUES (${name}, ${type})
        RETURNING id, name, type, created_at;
      `;
      return res.status(201).json({ ok: true, portfolio: rows[0] });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String(err.message || err) });
    }
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
