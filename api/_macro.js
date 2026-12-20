// PAD: api/_macro.js
// Fase 3 — Macro Dashboard: gedeelde helper voor macro-economische data.
//
// Databronnen (zie Databronnen_DeTerminal.md):
// - FRED (Federal Reserve Economic Data), API-key via env var FRED_API_KEY.
// - ECB Data Portal (ECB Statistical Data Warehouse), geen key nodig.
//
// Caching: zelfde "lazy TTL-caching" patroon als api/_market.js (zie die file
// voor de volledige rationale). Macro-data verandert hooguit dagelijks/maandelijks
// (sectie 14: "dagelijkse of uurlijkse verversing is voldoende"), dus een ruime
// TTL van 12 uur volstaat. Cache-tabel: macro_cache (zelfde vorm als market_cache,
// los bewaard omdat macro-sleutels een ander patroon/levensduur hebben).
//
// Datakwaliteit (sectie 13): elke reeks krijgt source, fetchedAt, dataTimestamp
// (datum van het laatste datapunt, niet de ophaaltijd) en status. Een indicator
// zonder betrouwbare gratis bron wordt NIET getoond met een verzonnen/geschat
// cijfer, maar expliciet als "unavailable" met uitleg (sectie 13-acceptatiecriterium).

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const ECB_BASE = "https://data-api.ecb.europa.eu/service/data";

const MACRO_TTL_MS = 12 * 60 * 60 * 1000; // 12 uur

function fredApiKey() {
  const key = process.env.FRED_API_KEY;
  if (!key) throw new Error("FRED_API_KEY is niet geconfigureerd.");
  return key;
}

async function readCache(sql, key) {
  const rows = await sql`SELECT payload, fetched_at, status FROM macro_cache WHERE key = ${key};`;
  return rows[0] || null;
}

async function writeCache(sql, key, payload, status) {
  await sql`
    INSERT INTO macro_cache (key, payload, status, fetched_at)
    VALUES (${key}, ${JSON.stringify(payload)}, ${status}, now())
    ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, status = EXCLUDED.status, fetched_at = EXCLUDED.fetched_at;
  `;
}

function isFresh(row) {
  if (!row) return false;
  const age = Date.now() - new Date(row.fetched_at).getTime();
  return age < MACRO_TTL_MS;
}

function withMeta(payload, source, row, status, error) {
  const meta = {
    source,
    fetchedAt: row ? row.fetched_at : new Date().toISOString(),
    status, // ok | stale-fallback | unavailable
  };
  if (error) meta.error = error;
  return { ...payload, meta };
}

// ---------- FRED ----------

// Eén reeks ophalen (laatste N observaties, nieuwste eerst wordt hier omgedraaid
// naar chronologisch oud->nieuw, zelfde conventie als candles in api/_market.js).
async function fetchFredSeries(seriesId, limit) {
  const url = `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}&api_key=${fredApiKey()}&file_type=json&sort_order=desc&limit=${limit}`;
  const resp = await fetch(url);
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data) throw new Error(`FRED-request mislukt voor ${seriesId} (HTTP ${resp.status}).`);
  if (data.error_message) throw new Error(`FRED: ${data.error_message}`);
  if (!Array.isArray(data.observations)) throw new Error(`Geen observaties ontvangen voor ${seriesId}.`);

  const observations = data.observations
    .filter((o) => o.value !== "." && o.value !== undefined && o.value !== null)
    .map((o) => ({ date: o.date, value: Number(o.value) }))
    .reverse(); // chronologisch oud -> nieuw

  if (observations.length === 0) throw new Error(`FRED gaf geen bruikbare waarden terug voor ${seriesId}.`);
  return observations;
}

// Definitie van alle macro-indicatoren die via FRED worden getoond (sectie 3,
// Concept_DeTerminal.md). "unit" en "transform" zijn puur presentatie-hints voor
// de frontend; de ruwe FRED-waarden worden niet zelf herberekend (geen eigen
// schattingen — sectie 13).
export const FRED_INDICATORS = [
  { key: "gdp_growth", label: "GDP Growth (reëel, q/q geannualiseerd)", series: "A191RL1Q225SBEA", unit: "%" },
  { key: "cpi_yoy", label: "CPI (y/y)", series: "CPIAUCSL", unit: "%", transform: "yoy" },
  { key: "core_cpi_yoy", label: "Core CPI (y/y, ex food & energy)", series: "CPILFESL", unit: "%", transform: "yoy" },
  { key: "ppi_yoy", label: "PPI (y/y, all commodities)", series: "PPIACO", unit: "%", transform: "yoy" },
  { key: "unemployment", label: "Unemployment Rate", series: "UNRATE", unit: "%" },
  { key: "nfp", label: "Non-Farm Payrolls (niveau, duizenden)", series: "PAYEMS", unit: "k", transform: "mom-diff" },
  { key: "consumer_confidence", label: "Consumer Sentiment (Univ. of Michigan, proxy)", series: "UMCSENT", unit: "" },
  { key: "retail_sales_yoy", label: "Retail Sales (y/y)", series: "RSAFS", unit: "%", transform: "yoy" },
  { key: "industrial_production", label: "Industrial Production (index, 2017=100)", series: "INDPRO", unit: "" },
  { key: "money_supply_m2", label: "Money Supply M2", series: "M2SL", unit: "$bn" },
  { key: "gov_debt", label: "Government Debt (Federal, Total)", series: "GFDEBTN", unit: "$bn" },
];

// PMI manufacturing/services (ISM) heeft GEEN betrouwbare gratis/herbruikbare FRED-
// reeks meer (ISM-data is proprietary sinds medio 2015 van FRED gehaald). Conform
// sectie 13-acceptatiecriterium tonen we dit NIET als cijfer, maar expliciet als
// "unavailable" met uitleg — in plaats van een verzonnen of verouderd getal.
export const PMI_UNAVAILABLE = {
  label: "PMI Manufacturing / Services (ISM)",
  meta: {
    source: "geen gratis bron",
    status: "unavailable",
    error:
      "ISM PMI-data is proprietary en niet (meer) gratis beschikbaar via FRED of een andere gratis API. " +
      "Conform sectie 13 wordt hier geen geschat of verouderd cijfer getoond.",
  },
};

async function getFredIndicator(sql, indicator) {
  const cacheKey = `fred:${indicator.key}`;
  const row = await readCache(sql, cacheKey);
  if (isFresh(row)) return withMeta(row.payload, "FRED", row, "ok");

  try {
    // Voor yoy/mom-diff-transforms hebben we minimaal 13 maanden nodig om een
    // jaar-op-jaar-vergelijking te kunnen tonen; voor kwartaalreeksen (GDP) volstaat minder.
    const limit = indicator.transform ? 25 : 13;
    const obs = await fetchFredSeries(indicator.series, limit);
    const latest = obs[obs.length - 1];
    const prevYear = obs.length > 12 ? obs[obs.length - 13] : null;
    const prevPeriod = obs.length > 1 ? obs[obs.length - 2] : null;

    let value = latest.value;
    let note = null;
    if (indicator.transform === "yoy") {
      if (prevYear) {
        value = ((latest.value - prevYear.value) / prevYear.value) * 100;
        note = `Berekend als y/y %-verandering van FRED-reeks ${indicator.series} (${prevYear.date} -> ${latest.date}).`;
      } else {
        value = null;
        note = "Onvoldoende historiek voor y/y-berekening.";
      }
    } else if (indicator.transform === "mom-diff") {
      if (prevPeriod) {
        value = latest.value - prevPeriod.value;
        note = `Verandering t.o.v. vorige periode (${prevPeriod.date} -> ${latest.date}), FRED-reeks ${indicator.series}.`;
      } else {
        value = null;
      }
    }

    const payload = {
      key: indicator.key,
      label: indicator.label,
      series: indicator.series,
      unit: indicator.unit,
      value,
      note,
      dataTimestamp: latest.date,
      history: obs.slice(-13), // kleine sparkline-reeks voor de frontend
    };
    await writeCache(sql, cacheKey, payload, "ok");
    return withMeta(payload, "FRED", { fetched_at: new Date().toISOString() }, "ok");
  } catch (err) {
    const message = String((err && err.message) || err);
    if (row) return withMeta(row.payload, "FRED", row, "stale-fallback", message);
    return {
      key: indicator.key,
      label: indicator.label,
      value: null,
      meta: { source: "FRED", fetchedAt: new Date().toISOString(), status: "unavailable", error: message },
    };
  }
}

export async function getMacroIndicators(sql) {
  const results = [];
  for (const indicator of FRED_INDICATORS) {
    results.push(await getFredIndicator(sql, indicator));
  }
  // PMI expliciet als "unavailable" meesturen (zie PMI_UNAVAILABLE hierboven).
  results.push({ key: "pmi", ...PMI_UNAVAILABLE });
  return results;
}

// ---------- Central Banks: Fed (FRED) + ECB (ECB Data Portal) ----------

const FED_RATE_SERIES = { key: "fed_funds_rate", label: "Federal Funds Rate (effective)", series: "FEDFUNDS" };

async function getFedRate(sql) {
  const cacheKey = "fred:fed_funds_rate";
  const row = await readCache(sql, cacheKey);
  if (isFresh(row)) return withMeta(row.payload, "FRED", row, "ok");

  try {
    const obs = await fetchFredSeries(FED_RATE_SERIES.series, 24);
    const payload = {
      key: FED_RATE_SERIES.key,
      label: FED_RATE_SERIES.label,
      series: FED_RATE_SERIES.series,
      unit: "%",
      value: obs[obs.length - 1].value,
      dataTimestamp: obs[obs.length - 1].date,
      history: obs,
    };
    await writeCache(sql, cacheKey, payload, "ok");
    return withMeta(payload, "FRED", { fetched_at: new Date().toISOString() }, "ok");
  } catch (err) {
    const message = String((err && err.message) || err);
    if (row) return withMeta(row.payload, "FRED", row, "stale-fallback", message);
    return {
      key: FED_RATE_SERIES.key,
      label: FED_RATE_SERIES.label,
      value: null,
      meta: { source: "FRED", fetchedAt: new Date().toISOString(), status: "unavailable", error: message },
    };
  }
}

// ECB Data Portal (SDMX-JSON). Geen API-key nodig. We vragen telkens de laatste
// N observaties op van één reeks (flowRef + series key), zie ECB SDW-documentatie.
async function fetchEcbSeries(flowRef, seriesKey, lastN) {
  const url = `${ECB_BASE}/${flowRef}/${seriesKey}?format=jsondata&lastNObservations=${lastN}`;
  const resp = await fetch(url, { headers: { Accept: "application/vnd.sdmx.data+json;version=1.0.0" } });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data) throw new Error(`ECB-request mislukt voor ${flowRef}/${seriesKey} (HTTP ${resp.status}).`);

  // SDMX-JSON-structuur: dataSets[0].series["0:0:..."].observations["0"] = [waarde, ...]
  // en structure.dimensions.observation[0].values[] = [{id, name}, ...] = tijdas (index -> datum).
  const dataset = data.dataSets && data.dataSets[0];
  const seriesObj = dataset && dataset.series && dataset.series[Object.keys(dataset.series)[0]];
  if (!seriesObj) throw new Error(`Geen reeks gevonden in ECB-respons voor ${flowRef}/${seriesKey}.`);

  const timeValues = data.structure.dimensions.observation[0].values; // [{id: "2024-01", ...}, ...]
  const observations = Object.entries(seriesObj.observations)
    .map(([idx, arr]) => ({ date: timeValues[Number(idx)] ? timeValues[Number(idx)].id : null, value: Number(arr[0]) }))
    .filter((o) => o.date && !Number.isNaN(o.value))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  if (observations.length === 0) throw new Error(`ECB gaf geen bruikbare waarden terug voor ${flowRef}/${seriesKey}.`);
  return observations;
}

const ECB_SERIES = [
  { key: "ecb_deposit_rate", label: "ECB Deposit Facility Rate", flow: "FM", series: "D.U2.EUR.4F.KR.DFR.LEV", unit: "%" },
  { key: "ecb_mrr_rate", label: "ECB Main Refinancing Rate", flow: "FM", series: "D.U2.EUR.4F.KR.MRR_FR.LEV", unit: "%" },
  { key: "ecb_hicp_yoy", label: "Eurozone HICP Inflation (y/y)", flow: "ICP", series: "M.U2.N.000000.4.ANR", unit: "%" },
];

async function getEcbSeries(sql, def) {
  const cacheKey = `ecb:${def.key}`;
  const row = await readCache(sql, cacheKey);
  if (isFresh(row)) return withMeta(row.payload, "ECB Data Portal", row, "ok");

  try {
    const obs = await fetchEcbSeries(def.flow, def.series, 24);
    const payload = {
      key: def.key,
      label: def.label,
      series: `${def.flow}/${def.series}`,
      unit: def.unit,
      value: obs[obs.length - 1].value,
      dataTimestamp: obs[obs.length - 1].date,
      history: obs,
    };
    await writeCache(sql, cacheKey, payload, "ok");
    return withMeta(payload, "ECB Data Portal", { fetched_at: new Date().toISOString() }, "ok");
  } catch (err) {
    const message = String((err && err.message) || err);
    if (row) return withMeta(row.payload, "ECB Data Portal", row, "stale-fallback", message);
    return {
      key: def.key,
      label: def.label,
      value: null,
      meta: { source: "ECB Data Portal", fetchedAt: new Date().toISOString(), status: "unavailable", error: message },
    };
  }
}

export async function getCentralBanks(sql) {
  const fed = await getFedRate(sql);
  const ecb = [];
  for (const def of ECB_SERIES) ecb.push(await getEcbSeries(sql, def));
  return {
    fed: [fed],
    ecb,
    // Bank of England: geen gratis, goed onderhouden bron beschikbaar in de huidige
    // stack (FRED/ECB). Expliciet als unavailable i.p.v. een module die stilletjes
    // leeg blijft (sectie 13-transparantie). Kan later alsnog toegevoegd worden
        // via een aparte bron als die zich aandient.
    boe: [{
      key: "boe_bank_rate",
      label: "BoE Bank Rate",
      value: null,
      meta: { source: "geen gratis bron aangesloten", status: "unavailable", error: "BoE is in de huidige fase nog niet aangesloten (alleen Fed/FRED en ECB zijn gedekt)." },
    }],
    // FOMC/ECB-besluiten, speeches en rate expectations (FedWatch-achtig) vereisen
    // een aparte, vaak betaalde databron en horen qua structuur ook bij de
    // Economic Calendar (Fase 4) i.p.v. hier. Bewust niet gebouwd in Fase 3.
    note: "FOMC/ECB-vergaderdata, speeches en rate expectations volgen in Fase 4 (Economic Calendar), niet hier.",
  };
}

// ---------- Global Markets: yields, DXY, EUR/USD (via FRED) ----------
// Gold/Silver/Oil/Bitcoin staan al op de Live Market Tape (ETF-proxy's via Twelve
// Data, zie api/_market.js) — die worden hier niet gedupliceerd, de frontend
// hergebruikt /api/tape daarvoor.

const GLOBAL_MARKET_SERIES = [
  { key: "yield_2y", label: "US Treasury Yield 2Y", series: "DGS2", unit: "%" },
  { key: "yield_10y", label: "US Treasury Yield 10Y", series: "DGS10", unit: "%" },
  { key: "yield_30y", label: "US Treasury Yield 30Y", series: "DGS30", unit: "%" },
  { key: "dxy_proxy", label: "Dollar Index (Trade Weighted, broad, proxy)", series: "DTWEXBGS", unit: "" },
  { key: "eur_usd", label: "EUR/USD", series: "DEXUSEU", unit: "" },
];

async function getFredSimple(sql, def) {
  const cacheKey = `fred:${def.key}`;
  const row = await readCache(sql, cacheKey);
  if (isFresh(row)) return withMeta(row.payload, "FRED", row, "ok");

  try {
    const obs = await fetchFredSeries(def.series, 30); // ruim genoeg voor dagelijkse reeksen over weekends/feestdagen heen
    const latest = obs[obs.length - 1];
    const prev = obs.length > 1 ? obs[obs.length - 2] : null;
    const payload = {
      key: def.key,
      label: def.label,
      series: def.series,
      unit: def.unit,
      value: latest.value,
      change: prev ? latest.value - prev.value : null,
      dataTimestamp: latest.date,
      history: obs.slice(-20),
    };
    await writeCache(sql, cacheKey, payload, "ok");
    return withMeta(payload, "FRED", { fetched_at: new Date().toISOString() }, "ok");
  } catch (err) {
    const message = String((err && err.message) || err);
    if (row) return withMeta(row.payload, "FRED", row, "stale-fallback", message);
    return {
      key: def.key,
      label: def.label,
      value: null,
      meta: { source: "FRED", fetchedAt: new Date().toISOString(), status: "unavailable", error: message },
    };
  }
}

export async function getGlobalMarkets(sql) {
  const results = [];
  for (const def of GLOBAL_MARKET_SERIES) results.push(await getFredSimple(sql, def));
  return results;
}

// Gebruikt door de dagelijkse cron (api/cron/macro.js) om alle reeksen alvast
// op te warmen, zodat de eerste pageview van de dag niet op FRED/ECB hoeft te wachten.
export async function warmAllMacroCaches(sql) {
  const indicators = await getMacroIndicators(sql);
  const centralBanks = await getCentralBanks(sql);
  const globalMarkets = await getGlobalMarkets(sql);
  return { indicators, centralBanks, globalMarkets };
}
