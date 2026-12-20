// PAD: api/cron/macro.js
// Fase 3 — Macro Dashboard: dagelijkse cron die FRED- en ECB-reeksen opwarmt.
// Schedule in vercel.json: dagelijks (Vercel Hobby staat alleen dagelijkse cron
// toe, zie api/cron/test.js voor dezelfde beperking bij Fase 0/2).
//
// Dit is bewust GEEN harde vereiste voor de werking van de Macro Dashboard-pagina:
// api/_macro.js gebruikt lazy TTL-caching, dus ook zonder deze cron werkt alles
// nog steeds (de eerste pageview van de dag haalt dan zelf op). Deze cron bestaat
// alleen om die eerste pageview niet te laten wachten op FRED/ECB.

import { getSql, handleDbError } from "../_db.js";
import { warmAllMacroCaches } from "../_macro.js";

export default async function handler(req, res) {
  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  try {
    const result = await warmAllMacroCaches(sql);
    const statuses = [
      ...result.indicators.map((i) => ({ key: i.key, status: i.meta?.status })),
      ...result.centralBanks.fed.map((i) => ({ key: i.key, status: i.meta?.status })),
      ...result.centralBanks.ecb.map((i) => ({ key: i.key, status: i.meta?.status })),
      ...result.globalMarkets.map((i) => ({ key: i.key, status: i.meta?.status })),
    ];
    return res.status(200).json({ ok: true, warmedAt: new Date().toISOString(), statuses });
  } catch (err) {
    return handleDbError(res, err);
  }
}
