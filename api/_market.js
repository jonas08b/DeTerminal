// PAD: api/_market.js
// Fase 2 — Technical Analysis + Live Market Tape: gedeelde helper voor koersdata.
//
// Databron: Twelve Data (zie Databronnen_DeTerminal.md). API-key via env var
// TWELVE_DATA_API_KEY (zet deze in Vercel → Project Settings → Environment Variables;
// nooit hardcoden in code).
//
// Caching-strategie (zie Architectuuroverzicht.md + sectie 14 Concept_DeTerminal.md):
// "dagelijkse of uurlijkse verversing is voldoende" en rate limits van gratis API's
// worden werkbaar via caching i.p.v. live polling. Vercel Hobby-cron staat bovendien
// alleen dagelijkse schedules toe (geen uurlijkse cron), dus i.p.v. een cronjob die
// Twelve Data om het uur aanroept, gebruiken we hier "lazy TTL-caching": elke keer
// dat de frontend koersdata opvraagt, kijkt de server eerst of er een verse cache-rij
// in Postgres staat (binnen de TTL). Alleen als die ontbreekt of verlopen is, wordt
// Twelve Data daadwerkelijk aangeroepen en wordt de cache bijgewerkt. Dat geeft
// hetzelfde effect als "uurlijks verversen" zolang de pagina met enige regelmaat
// bezocht wordt, zonder een aparte cron-functie nodig te hebben.
//
// Cache-opslag: een simpele key/value-tabel in Neon Postgres (market_cache), i.p.v.
// Vercel Blob. Blob is prima voor losse bestanden, maar voor kleine, vaak-gelezen
// JSON-snapshots met een TTL-check is een Postgres-rij eenvoudiger en sneller terug
// te lezen (geen aparte download-auth per blob-URL nodig). Voor echte lange-termijn
// historische reeksen (nodig bij Backtesting, Fase 9) kan Blob/Postgres-tijdreeksen
// later alsnog overwogen worden — zie Architectuuroverzicht.md.
//
// Datakwaliteit (sectie 13): elke respons bevat source, fetchedAt, dataTimestamp,
// status (ok/stale-fallback/unavailable) zodat de frontend dit kan tonen.

const TWELVE_DATA_BASE = "https://api.twelvedata.com";

const QUOTE_TTL_MS = 15 * 60 * 1000; // 15 min — "live" market tape/quotes
const CANDLES_INTRADAY_TTL_MS = 15 * 60 * 1000; // 15 min voor intraday timeframes
const CANDLES_DAILY_TTL_MS = 6 * 60 * 60 * 1000; // 6 uur voor dag/week/maand-candles

// Vaste samenstelling van de Live Market Tape (sectie 7, Concept_DeTerminal.md).
// LET OP: niet elk gratis Twelve Data-plan dekt elke index/commodity-symbol.
// Symbolen die niet beschikbaar zijn voor jouw plan geven status "unavailable"
// terug i.p.v. de hele tape te laten falen (zie sectie 13: "toon waarschuwingen
// bij ontbrekende data"). Pas deze lijst aan op basis van wat jouw Twelve
// Data-abonnement daadwerkelijk teruggeeft.
export const TAPE_SYMBOLS = [
  { symbol: "SPX", label: "S&P 500" },
  { symbol: "IXIC", label: "Nasdaq Composite" },
  { symbol: "DJI", label: "Dow Jones" },
  { symbol: "RUT", label: "Russell 2000" },
  { symbol: "DAX", label: "DAX" },
  { symbol: "STOXX50E", label: "Euro Stoxx 50" },
  { symbol: "FTSE", label: "FTSE 100" },
  { symbol: "N225", label: "Nikkei 225" },
  { symbol: "VIX", label: "VIX" },
  { symbol: "XAU/USD", label: "Gold" },
  { symbol: "XAG/USD", label: "Silver" },
  { symbol: "WTI/USD", label: "Crude Oil" },
  { symbol: "BTC/USD", label: "Bitcoin" },
  { symbol: "EUR/USD", label: "EUR/USD" },
  { symbol: "DXY", label: "Dollar Index" },
];

function apiKey() {
  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key) throw new Error("TWELVE_DATA_API_KEY is niet geconfigureerd.");
  return key;
}

async function fetchJson(url) {
  const resp = await fetch(url);
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data) {
    throw new Error(`Twelve Data request mislukt (HTTP ${resp.status}).`);
  }
  if (data.status === "error" || data.code >= 400) {
    throw new Error(data.message || "Twelve Data gaf een foutstatus terug.");
  }
  return data;
}

async function readCache(sql, key) {
  const rows = await sql`SELECT payload, fetched_at, status FROM market_cache WHERE key = ${key};`;
  return rows[0] || null;
}

async function writeCache(sql, key, payload, status) {
  await sql`
    INSERT INTO market_cache (key, payload, status, fetched_at)
    VALUES (${key}, ${JSON.stringify(payload)}, ${status}, now())
    ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, status = EXCLUDED.status, fetched_at = EXCLUDED.fetched_at;
  `;
}

function isFresh(row, ttlMs) {
  if (!row) return false;
  const age = Date.now() - new Date(row.fetched_at).getTime();
  return age < ttlMs;
}

function withMeta(payload, row, status, error) {
  const meta = {
    source: "Twelve Data",
    fetchedAt: row ? row.fetched_at : new Date().toISOString(),
    status, // ok | stale-fallback | unavailable
  };
  if (error) meta.error = error;
  return { ...payload, meta };
}

// Gratis Twelve Data-plannen staan maar enkele credits per minuut toe (doorgaans 8/min).
// Eén comma-separated batch-aanvraag met veel symbolen telt als evenveel credits ineens
// en faalt dan in zijn geheel (met als zichtbaar gevolg: ALLE symbolen tonen "n/b",
// ook de symbolen die prima beschikbaar zijn). Daarom:
//  1) elk symbool wordt APART opgevraagd, zodat één niet-ondersteund of rate-limited
//     symbool niet de hele set laat mislukken;
//  2) per serverless-aanroep wordt maar een beperkt aantal verse Twelve Data-requests
//     gedaan (MAX_LIVE_FETCHES_PER_CALL); de rest blijft "unavailable" voor déze
//     aanvraag en wordt bij een volgende poll (TTL/polling-interval, zie tape.js)
//     alsnog opgehaald. Dit verspreidt de credits vanzelf over de tijd i.p.v. ze
//     allemaal in dezelfde minuut te verbruiken.
const MAX_LIVE_FETCHES_PER_CALL = 7;

async function fetchSingleQuote(symbol) {
  const url = `${TWELVE_DATA_BASE}/quote?symbol=${encodeURIComponent(symbol)}&apikey=${apiKey()}`;
  const q = await fetchJson(url);
  if (!q || q.status === "error" || (q.code && q.code >= 400)) {
    throw new Error((q && q.message) || `Geen data voor ${symbol}.`);
  }
  return {
    symbol,
    name: q.name || symbol,
    exchange: q.exchange || null,
    currency: q.currency || null,
    price: q.close !== undefined ? Number(q.close) : null,
    open: q.open !== undefined ? Number(q.open) : null,
    high: q.high !== undefined ? Number(q.high) : null,
    low: q.low !== undefined ? Number(q.low) : null,
    previousClose: q.previous_close !== undefined ? Number(q.previous_close) : null,
    change: q.change !== undefined ? Number(q.change) : null,
    percentChange: q.percent_change !== undefined ? Number(q.percent_change) : null,
    volume: q.volume !== undefined ? Number(q.volume) : null,
    dataTimestamp: q.datetime || null,
  };
}

export async function getQuotes(sql, symbols) {
  const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()))].filter(Boolean);
  const result = {};
  const toFetch = [];

  for (const symbol of unique) {
    const row = await readCache(sql, `quote:${symbol}`);
    if (isFresh(row, QUOTE_TTL_MS)) {
      result[symbol] = withMeta(row.payload, row, "ok");
    } else {
      toFetch.push({ symbol, staleRow: row });
    }
  }

  const toFetchNow = toFetch.slice(0, MAX_LIVE_FETCHES_PER_CALL);
  const deferred = toFetch.slice(MAX_LIVE_FETCHES_PER_CALL);

  for (const { symbol, staleRow } of toFetchNow) {
    try {
      const payload = await fetchSingleQuote(symbol);
      await writeCache(sql, `quote:${symbol}`, payload, "ok");
      result[symbol] = withMeta(payload, { fetched_at: new Date().toISOString() }, "ok");
    } catch (err) {
      const message = String((err && err.message) || err);
      await writeCache(sql, `quote:${symbol}`, (staleRow && staleRow.payload) || { symbol }, "error");
      if (staleRow) {
        result[symbol] = withMeta(staleRow.payload, staleRow, "stale-fallback", message);
      } else {
        result[symbol] = {
          symbol,
          meta: { source: "Twelve Data", fetchedAt: new Date().toISOString(), status: "unavailable", error: message },
        };
      }
    }
  }

  for (const { symbol, staleRow } of deferred) {
    if (staleRow) {
      result[symbol] = withMeta(staleRow.payload, staleRow, "stale-fallback", "Nog niet ververst deze cyclus (rate-limit spreiding).");
    } else {
      result[symbol] = {
        symbol,
        meta: {
          source: "Twelve Data", fetchedAt: new Date().toISOString(), status: "unavailable",
          error: "Nog niet opgehaald (rate-limit spreiding) — probeer over enkele minuten opnieuw.",
        },
      };
    }
  }

  return result;
}

export async function getQuote(sql, symbol) {
  const quotes = await getQuotes(sql, [symbol]);
  return quotes[symbol.trim().toUpperCase()];
}

// ---------- Candles (OHLCV time series, voor charts + indicatoren) ----------
export async function getCandles(sql, symbol, interval, outputsize) {
  const sym = symbol.trim().toUpperCase();
  const size = Math.min(Math.max(Number(outputsize) || 180, 10), 500);
  const key = `candles:${sym}:${interval}:${size}`;
  const ttl = interval.includes("day") || interval.includes("week") || interval.includes("month")
    ? CANDLES_DAILY_TTL_MS
    : CANDLES_INTRADAY_TTL_MS;

  const row = await readCache(sql, key);
  if (isFresh(row, ttl)) {
    return withMeta(row.payload, row, "ok");
  }

  try {
    const url = `${TWELVE_DATA_BASE}/time_series?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(interval)}&outputsize=${size}&apikey=${apiKey()}`;
    const data = await fetchJson(url);
    if (!Array.isArray(data.values)) throw new Error("Geen candle-data ontvangen van Twelve Data.");

    // Twelve Data geeft nieuwste-eerst; voor charts/indicatoren willen we chronologisch (oud -> nieuw).
    const candles = data.values
      .map((v) => ({
        time: v.datetime,
        open: Number(v.open),
        high: Number(v.high),
        low: Number(v.low),
        close: Number(v.close),
        volume: v.volume !== undefined ? Number(v.volume) : null,
      }))
      .reverse();

    const payload = {
      symbol: sym,
      interval,
      currency: data.meta ? data.meta.currency : null,
      exchange: data.meta ? data.meta.exchange : null,
      candles,
    };
    await writeCache(sql, key, payload, "ok");
    return withMeta(payload, { fetched_at: new Date().toISOString() }, "ok");
  } catch (err) {
    if (row) return withMeta(row.payload, row, "stale-fallback");
    return {
      symbol: sym,
      interval,
      candles: [],
      meta: { source: "Twelve Data", fetchedAt: new Date().toISOString(), status: "unavailable", error: String(err.message || err) },
    };
  }
}

// ---------- Live Market Tape ----------
export async function getTape(sql) {
  const symbols = TAPE_SYMBOLS.map((s) => s.symbol);
  const quotes = await getQuotes(sql, symbols);
  return TAPE_SYMBOLS.map(({ symbol, label }) => ({
    label,
    ...quotes[symbol],
  }));
}
