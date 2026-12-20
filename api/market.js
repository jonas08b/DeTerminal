// PAD: api/market.js
// Fase 2 — Technical Analysis + Live Market Tape: publieke API-routes.
// Net als api/data.js (Fase 1) wordt dit gebundeld tot ÉÉN Serverless Function
// (Vercel Hobby-limiet: max. 12 functions per deployment). vercel.json stuurt
// /api/quote, /api/candles en /api/tape allemaal door naar dit bestand met
// ?route=<naam>. De zware logica (Twelve Data-fetch + Postgres-cache) zit in
// api/_market.js (bestandsnaam met "_" telt niet mee als aparte function).

import { getSql, handleDbError } from "./_db.js";
import { getQuotes, getCandles, getTape } from "./_market.js";

function badRequest(res, err) {
  return res.status(400).json({ ok: false, error: String((err && err.message) || err) });
}
function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}

async function quoteRoute(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const symbolsParam = req.query.symbols || req.query.symbol;
  if (!symbolsParam) return badRequest(res, "symbols (query param, comma-separated) is verplicht.");
  const symbols = String(symbolsParam).split(",").map((s) => s.trim()).filter(Boolean);
  if (symbols.length === 0) return badRequest(res, "Geen geldige symbolen opgegeven.");
  if (symbols.length > 25) return badRequest(res, "Maximaal 25 symbolen per aanvraag.");

  try {
    const quotes = await getQuotes(sql, symbols);
    return res.status(200).json({ ok: true, quotes });
  } catch (err) {
    return handleDbError(res, err);
  }
}

async function candlesRoute(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const symbol = req.query.symbol;
  const interval = req.query.interval || "1day";
  const outputsize = req.query.outputsize || 180;
  if (!symbol) return badRequest(res, "symbol (query param) is verplicht.");

  const allowedIntervals = ["1min", "5min", "15min", "30min", "45min", "1h", "2h", "4h", "1day", "1week", "1month"];
  if (!allowedIntervals.includes(interval)) {
    return badRequest(res, `Ongeldig interval. Toegestaan: ${allowedIntervals.join(", ")}.`);
  }

  try {
    const candles = await getCandles(sql, String(symbol), String(interval), outputsize);
    return res.status(200).json({ ok: true, ...candles });
  } catch (err) {
    return handleDbError(res, err);
  }
}

async function tapeRoute(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  try {
    const tape = await getTape(sql);
    return res.status(200).json({ ok: true, tape });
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
      case "quote":
        return quoteRoute(req, res, sql);
      case "candles":
        return candlesRoute(req, res, sql);
      case "tape":
        return tapeRoute(req, res, sql);
      default:
        return res.status(404).json({ ok: false, error: `Onbekende route: /api/market?route=${route}` });
    }
  } catch (err) {
    return handleDbError(res, err);
  }
}
