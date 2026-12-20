// PAD: api/macro.js
// Fase 3 — Macro Dashboard: publieke API-routes.
// Zelfde bundel-patroon als api/market.js (zie die file voor de volledige uitleg
// over de Vercel Hobby-limiet van 12 Serverless Functions): vercel.json stuurt
// /api/macro-indicators, /api/macro-central-banks en /api/macro-global-markets
// allemaal door naar dit ene bestand met ?route=<naam>. De zware logica (FRED/ECB-
// fetch + Postgres-cache) zit in api/_macro.js.

import { getSql, handleDbError } from "./_db.js";
import { getMacroIndicators, getCentralBanks, getGlobalMarkets } from "./_macro.js";

function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}

async function indicatorsRoute(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  try {
    const indicators = await getMacroIndicators(sql);
    return res.status(200).json({ ok: true, indicators });
  } catch (err) {
    return handleDbError(res, err);
  }
}

async function centralBanksRoute(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  try {
    const centralBanks = await getCentralBanks(sql);
    return res.status(200).json({ ok: true, centralBanks });
  } catch (err) {
    return handleDbError(res, err);
  }
}

async function globalMarketsRoute(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  try {
    const globalMarkets = await getGlobalMarkets(sql);
    return res.status(200).json({ ok: true, globalMarkets });
  } catch (err) {
    return handleDbError(res, err);
  }
}

export default async function handler(req, res) {
  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  const route = req.query.route;
  try {
    switch (route) {
      case "indicators":
        return indicatorsRoute(req, res, sql);
      case "central-banks":
        return centralBanksRoute(req, res, sql);
      case "global-markets":
        return globalMarketsRoute(req, res, sql);
      default:
        return res.status(404).json({ ok: false, error: `Onbekende route: /api/macro?route=${route}` });
    }
  } catch (err) {
    return handleDbError(res, err);
  }
}
