// PAD: api/data.js
// Fase 1 — Portfolio Management, samengevoegd tot ÉÉN Serverless Function.
//
// Waarom samengevoegd: Vercel's Hobby-plan staat max. 12 Serverless Functions per
// deployment toe. Elk los bestand onder api/ (behalve bestanden die met "_" beginnen,
// zoals _db.js) telt mee. Door alle Fase 1-routes (portfolios, transactions, positions,
// cash, dividends, overview) in één bestand te bundelen, blijft het totaal aantal functies
// laag (login, logout, db-init, cron/test, en dit bestand = 5), met ruimte voor latere fases.
//
// Waarom een GEWONE bestandsnaam (data.js) i.p.v. een catch-all ([...route].js):
// een bestandsnaam met vierkante haken wordt door sommige web-editors (zoals GitHub's
// online bestandsbeheer) soms stilletjes "gecorrigeerd" (bv. drie losse punten "..."
// omgezet naar het ellipsis-teken "…"), waardoor Vercel het niet meer als catch-all-route
// herkent — zonder dat dit zichtbaar is in de bestandsnaam. Door gewoon vercel.json
// te gebruiken om /api/portfolios, /api/transactions, enz. allemaal door te sturen naar
// dit ene bestand (zie "rewrites" in vercel.json), valt die hele kwetsbaarheid weg.
//
// URL's die de gebruiker/frontend aanroept blijven ongewijzigd:
//   GET/POST   /api/portfolios
//   GET/DELETE /api/portfolios?id=5
//   GET/POST   /api/transactions
//   PATCH      /api/transactions?id=42
//   GET/PATCH  /api/positions
//   GET/POST   /api/cash
//   GET/POST   /api/dividends
//   GET        /api/overview
//
// vercel.json stuurt elk van deze paden door naar /api/data?route=<naam>, met behoud
// van de oorspronkelijke query-parameters (id, portfolioId, enz.). req.query.route
// is daardoor hier altijd een plat string zoals "portfolios", nooit een array.

import { getSql, handleDbError, requireString, toNumber } from "./_db.js";
import { getQuotes } from "./_market.js";

// Fase 2 — benchmark voor "Benchmark comparison" (sectie 1, Concept_DeTerminal.md).
// S&P 500 via Twelve Data-symbool "SPX" (zelfde bron als de Live Market Tape).
const BENCHMARK_SYMBOL = "SPX";

// ---------- Helpers ----------

function notFound(res, msg) {
  return res.status(404).json({ ok: false, error: msg || "Niet gevonden." });
}
function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
function badRequest(res, err) {
  return res.status(400).json({ ok: false, error: String((err && err.message) || err) });
}

// ---------- Portfolios ----------

async function portfoliosCollection(req, res, sql) {
  if (req.method === "GET") {
    try {
      const rows = await sql`
        SELECT id, name, type, created_at FROM portfolios ORDER BY created_at ASC;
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
        INSERT INTO portfolios (name, type) VALUES (${name}, ${type})
        RETURNING id, name, type, created_at;
      `;
      return res.status(201).json({ ok: true, portfolio: rows[0] });
    } catch (err) {
      return badRequest(res, err);
    }
  }
  return methodNotAllowed(res, ["GET", "POST"]);
}

async function portfolioItem(req, res, sql) {
  const portfolioId = Number(req.query.id);
  if (!Number.isInteger(portfolioId)) return badRequest(res, "id (query param) is verplicht en moet een getal zijn.");

  if (req.method === "GET") {
    try {
      const rows = await sql`SELECT id, name, type, created_at FROM portfolios WHERE id = ${portfolioId};`;
      if (rows.length === 0) return notFound(res, "Portefeuille niet gevonden.");
      return res.status(200).json({ ok: true, portfolio: rows[0] });
    } catch (err) {
      return handleDbError(res, err);
    }
  }
  if (req.method === "DELETE") {
    try {
      const rows = await sql`DELETE FROM portfolios WHERE id = ${portfolioId} RETURNING id;`;
      if (rows.length === 0) return notFound(res, "Portefeuille niet gevonden.");
      return res.status(200).json({ ok: true });
    } catch (err) {
      return handleDbError(res, err);
    }
  }
  return methodNotAllowed(res, ["GET", "DELETE"]);
}

// ---------- Transactions ----------

async function transactionsCollection(req, res, sql) {
  if (req.method === "GET") {
    try {
      const portfolioId = Number(req.query.portfolioId);
      if (!Number.isInteger(portfolioId)) {
        return badRequest(res, "portfolioId (query param) is verplicht.");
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

      if (side !== "buy" && side !== "sell") return badRequest(res, "side moet 'buy' of 'sell' zijn.");
      if (quantity <= 0) return badRequest(res, "quantity moet groter dan 0 zijn.");
      if (price <= 0) return badRequest(res, "price moet groter dan 0 zijn.");
      if (Number.isNaN(executedAt.getTime())) return badRequest(res, "executedAt is geen geldige datum.");

      const portfolioRows = await sql`SELECT id FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) return notFound(res, "Portefeuille niet gevonden.");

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
          await sql`UPDATE positions SET quantity = ${newQty}, avg_price = ${newAvg} WHERE id = ${existing.id};`;
        }
      } else {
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
      return badRequest(res, err);
    }
  }

  return methodNotAllowed(res, ["GET", "POST"]);
}

async function transactionItem(req, res, sql) {
  const transactionId = Number(req.query.id);
  if (!Number.isInteger(transactionId)) return badRequest(res, "id (query param) is verplicht en moet een getal zijn.");

  if (req.method === "PATCH") {
    try {
      const body = req.body || {};
      const note = body.note !== undefined ? String(body.note) : undefined;
      const screenshotUrl = body.screenshotUrl !== undefined ? String(body.screenshotUrl) : undefined;
      if (note === undefined && screenshotUrl === undefined) {
        return badRequest(res, "Niets om bij te werken (note of screenshotUrl verwacht).");
      }
      const rows = await sql`
        UPDATE transactions
        SET note = COALESCE(${note ?? null}, note),
            screenshot_url = COALESCE(${screenshotUrl ?? null}, screenshot_url)
        WHERE id = ${transactionId}
        RETURNING id, portfolio_id, ticker, side, quantity, price, currency, note,
                  screenshot_url, realized_pnl, executed_at, created_at;
      `;
      if (rows.length === 0) return notFound(res, "Transactie niet gevonden.");
      return res.status(200).json({ ok: true, transaction: rows[0] });
    } catch (err) {
      return badRequest(res, err);
    }
  }
  return methodNotAllowed(res, ["PATCH"]);
}

// ---------- Positions ----------

async function positionsCollection(req, res, sql) {
  if (req.method === "GET") {
    try {
      const portfolioId = Number(req.query.portfolioId);
      if (!Number.isInteger(portfolioId)) return badRequest(res, "portfolioId (query param) is verplicht.");

      const rows = await sql`
        SELECT id, portfolio_id, ticker, quantity, avg_price, currency,
               manual_price, manual_price_updated_at
        FROM positions WHERE portfolio_id = ${portfolioId} ORDER BY ticker ASC;
      `;

      // Fase 2: live koersen via Twelve Data (gecached, zie api/_market.js). Een
      // handmatig ingevoerde koers (Fase 1) blijft altijd voorrang krijgen — dat
      // is een expliciete gebruikerskeuze en kan een illiquide/niet-gedekte ticker
      // betreffen (sectie 14: internationale dekking kan dunner zijn).
      let liveQuotes = {};
      if (rows.length > 0) {
        try {
          liveQuotes = await getQuotes(sql, rows.map((p) => p.ticker));
        } catch (err) {
          liveQuotes = {}; // live koersen zijn een verrijking, geen harde vereiste
        }
      }

      const positions = rows.map((p) => {
        const quantity = Number(p.quantity);
        const avgPrice = Number(p.avg_price);
        const manualPrice = p.manual_price !== null ? Number(p.manual_price) : null;
        const costBasis = quantity * avgPrice;

        const quote = liveQuotes[p.ticker];
        const livePrice = quote && quote.price !== undefined && quote.price !== null ? Number(quote.price) : null;
        const liveStatus = quote && quote.meta ? quote.meta.status : "unavailable";

        let priceUsed;
        let priceSource;
        if (manualPrice !== null) {
          priceUsed = manualPrice;
          priceSource = "manual";
        } else if (livePrice !== null && (liveStatus === "ok" || liveStatus === "stale-fallback")) {
          priceUsed = livePrice;
          priceSource = liveStatus === "ok" ? "live (Twelve Data)" : "live (Twelve Data, laatst bekende cache)";
        } else {
          priceUsed = avgPrice;
          priceSource = "cost-basis (geen koers beschikbaar)";
        }

        const marketValue = quantity * priceUsed;
        const unrealizedPnl = marketValue - costBasis;
        const dailyChangePct = quote && quote.percentChange !== undefined ? Number(quote.percentChange) : null;
        const dailyPnl = livePrice !== null && quote && quote.change !== undefined && manualPrice === null
          ? quantity * Number(quote.change)
          : null;

        return {
          id: p.id,
          portfolioId: p.portfolio_id,
          ticker: p.ticker,
          quantity,
          avgPrice,
          currency: p.currency,
          manualPrice,
          manualPriceUpdatedAt: p.manual_price_updated_at,
          livePrice,
          priceSource,
          costBasis,
          marketValue,
          unrealizedPnl,
          dailyChangePct,
          dailyPnl,
          quoteMeta: quote ? quote.meta : null,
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
      if (!Number.isInteger(positionId)) return badRequest(res, "id is verplicht.");
      if (Number.isNaN(manualPrice) || manualPrice <= 0) {
        return badRequest(res, "manualPrice moet een getal groter dan 0 zijn.");
      }
      const rows = await sql`
        UPDATE positions SET manual_price = ${manualPrice}, manual_price_updated_at = now()
        WHERE id = ${positionId}
        RETURNING id, portfolio_id, ticker, quantity, avg_price, currency,
                  manual_price, manual_price_updated_at;
      `;
      if (rows.length === 0) return notFound(res, "Positie niet gevonden.");
      return res.status(200).json({ ok: true, position: rows[0] });
    } catch (err) {
      return badRequest(res, err);
    }
  }

  return methodNotAllowed(res, ["GET", "PATCH"]);
}

// ---------- Cash ----------

async function cashCollection(req, res, sql) {
  if (req.method === "GET") {
    try {
      const portfolioId = Number(req.query.portfolioId);
      if (!Number.isInteger(portfolioId)) return badRequest(res, "portfolioId (query param) is verplicht.");
      const rows = await sql`
        SELECT id, portfolio_id, type, amount, currency, note, executed_at, created_at
        FROM cash_movements WHERE portfolio_id = ${portfolioId} ORDER BY executed_at DESC, id DESC;
      `;
      return res.status(200).json({ ok: true, cashMovements: rows });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      const portfolioId = toNumber(body.portfolioId, "portfolioId");
      const type = String(body.type || "").toLowerCase();
      const amount = toNumber(body.amount, "amount");
      const currency = (body.currency && String(body.currency).trim()) || "USD";
      const note = body.note ? String(body.note) : null;
      const executedAt = body.executedAt ? new Date(body.executedAt) : new Date();

      if (type !== "deposit" && type !== "withdrawal") return badRequest(res, "type moet 'deposit' of 'withdrawal' zijn.");
      if (amount <= 0) return badRequest(res, "amount moet groter dan 0 zijn.");
      if (Number.isNaN(executedAt.getTime())) return badRequest(res, "executedAt is geen geldige datum.");

      const portfolioRows = await sql`SELECT id FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) return notFound(res, "Portefeuille niet gevonden.");

      const rows = await sql`
        INSERT INTO cash_movements (portfolio_id, type, amount, currency, note, executed_at)
        VALUES (${portfolioId}, ${type}, ${amount}, ${currency}, ${note}, ${executedAt.toISOString()})
        RETURNING id, portfolio_id, type, amount, currency, note, executed_at, created_at;
      `;
      return res.status(201).json({ ok: true, cashMovement: rows[0] });
    } catch (err) {
      return badRequest(res, err);
    }
  }

  return methodNotAllowed(res, ["GET", "POST"]);
}

// ---------- Dividends ----------

async function dividendsCollection(req, res, sql) {
  if (req.method === "GET") {
    try {
      const portfolioId = Number(req.query.portfolioId);
      if (!Number.isInteger(portfolioId)) return badRequest(res, "portfolioId (query param) is verplicht.");
      const rows = await sql`
        SELECT id, portfolio_id, ticker, amount, currency, pay_date, note, created_at
        FROM dividends WHERE portfolio_id = ${portfolioId} ORDER BY pay_date DESC, id DESC;
      `;
      return res.status(200).json({ ok: true, dividends: rows });
    } catch (err) {
      return handleDbError(res, err);
    }
  }

  if (req.method === "POST") {
    try {
      const body = req.body || {};
      const portfolioId = toNumber(body.portfolioId, "portfolioId");
      const ticker = requireString(body.ticker, "ticker").toUpperCase();
      const amount = toNumber(body.amount, "amount");
      const currency = (body.currency && String(body.currency).trim()) || "USD";
      const note = body.note ? String(body.note) : null;
      const payDate = body.payDate ? new Date(body.payDate) : new Date();

      if (amount <= 0) return badRequest(res, "amount moet groter dan 0 zijn.");
      if (Number.isNaN(payDate.getTime())) return badRequest(res, "payDate is geen geldige datum.");

      const portfolioRows = await sql`SELECT id FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) return notFound(res, "Portefeuille niet gevonden.");

      const rows = await sql`
        INSERT INTO dividends (portfolio_id, ticker, amount, currency, pay_date, note)
        VALUES (${portfolioId}, ${ticker}, ${amount}, ${currency}, ${payDate.toISOString()}, ${note})
        RETURNING id, portfolio_id, ticker, amount, currency, pay_date, note, created_at;
      `;
      return res.status(201).json({ ok: true, dividend: rows[0] });
    } catch (err) {
      return badRequest(res, err);
    }
  }

  return methodNotAllowed(res, ["GET", "POST"]);
}

// ---------- Overview ----------

async function buildPortfolioOverview(sql, portfolio, benchmarkQuote) {
  const portfolioId = portfolio.id;

  const positions = await sql`
    SELECT ticker, quantity, avg_price, manual_price FROM positions WHERE portfolio_id = ${portfolioId};
  `;

  // Fase 2: live koersen (zelfde cache als positionsCollection) voor marktwaarde,
  // dagelijkse P&L en benchmark-vergelijking. Blijft best-effort: ontbrekende/
  // niet-gedekte tickers vallen terug op cost-basis (sectie 13/14).
  let liveQuotes = {};
  if (positions.length > 0) {
    try {
      liveQuotes = await getQuotes(sql, positions.map((p) => p.ticker));
    } catch (err) {
      liveQuotes = {};
    }
  }

  let costBasis = 0;
  let marketValue = 0;
  let hasManualPriceGap = false;
  let dailyPnl = 0;
  let dailyPnlKnown = false;
  for (const p of positions) {
    const qty = Number(p.quantity);
    const avg = Number(p.avg_price);
    costBasis += qty * avg;

    if (p.manual_price !== null) {
      marketValue += qty * Number(p.manual_price);
      continue; // handmatige koers heeft geen live dagwijziging beschikbaar
    }

    const quote = liveQuotes[p.ticker];
    const status = quote && quote.meta ? quote.meta.status : "unavailable";
    const livePrice = quote && quote.price !== undefined && quote.price !== null ? Number(quote.price) : null;

    if (livePrice !== null && (status === "ok" || status === "stale-fallback")) {
      marketValue += qty * livePrice;
      if (quote.change !== undefined && quote.change !== null) {
        dailyPnl += qty * Number(quote.change);
        dailyPnlKnown = true;
      }
    } else {
      marketValue += qty * avg;
      hasManualPriceGap = true;
    }
  }
  const unrealizedPnl = marketValue - costBasis;

  const realizedRows = await sql`
    SELECT COALESCE(SUM(realized_pnl), 0) AS total FROM transactions
    WHERE portfolio_id = ${portfolioId} AND side = 'sell' AND realized_pnl IS NOT NULL;
  `;
  const realizedPnl = Number(realizedRows[0].total);

  const buySellRows = await sql`
    SELECT side, COALESCE(SUM(quantity * price), 0) AS total FROM transactions
    WHERE portfolio_id = ${portfolioId} GROUP BY side;
  `;
  let buyTotal = 0;
  let sellTotal = 0;
  for (const r of buySellRows) {
    if (r.side === "buy") buyTotal = Number(r.total);
    if (r.side === "sell") sellTotal = Number(r.total);
  }

  const dividendRows = await sql`SELECT COALESCE(SUM(amount), 0) AS total FROM dividends WHERE portfolio_id = ${portfolioId};`;
  const dividendsReceived = Number(dividendRows[0].total);

  const cashRows = await sql`
    SELECT type, COALESCE(SUM(amount), 0) AS total FROM cash_movements
    WHERE portfolio_id = ${portfolioId} GROUP BY type;
  `;
  let deposits = 0;
  let withdrawals = 0;
  for (const r of cashRows) {
    if (r.type === "deposit") deposits = Number(r.total);
    if (r.type === "withdrawal") withdrawals = Number(r.total);
  }
  const netDeposited = deposits - withdrawals;
  const cashBalance = netDeposited - buyTotal + sellTotal + dividendsReceived;

  const totalValue = marketValue + cashBalance;
  const totalReturn = unrealizedPnl + realizedPnl + dividendsReceived;
  const totalReturnPct = netDeposited > 0 ? (totalReturn / netDeposited) * 100 : null;

  // Benchmark comparison (sectie 1): portefeuille-dagrendement (%) t.o.v. de S&P 500.
  let benchmarkComparison = null;
  let benchmarkStatus = "geen posities met live koers om te vergelijken";
  if (benchmarkQuote && benchmarkQuote.percentChange !== undefined && benchmarkQuote.percentChange !== null) {
    const prevValue = marketValue - dailyPnl;
    const portfolioDailyPct = prevValue > 0 ? (dailyPnl / prevValue) * 100 : null;
    if (portfolioDailyPct !== null) {
      benchmarkComparison = {
        benchmarkSymbol: BENCHMARK_SYMBOL,
        benchmarkDailyPct: Number(benchmarkQuote.percentChange),
        portfolioDailyPct,
        differencePct: portfolioDailyPct - Number(benchmarkQuote.percentChange),
      };
      benchmarkStatus = benchmarkQuote.meta ? benchmarkQuote.meta.status : "ok";
    }
  }

  return {
    portfolioId,
    name: portfolio.name,
    type: portfolio.type,
    costBasis,
    marketValue,
    unrealizedPnl,
    realizedPnl,
    dividendsReceived,
    netDeposited,
    cashBalance,
    totalValue,
    totalReturn,
    totalReturnPct,
    priceStatus: positions.length === 0
      ? "geen open posities"
      : hasManualPriceGap
      ? "gedeeltelijk handmatig / geen live koers beschikbaar voor alle posities"
      : "live (Twelve Data, zie sectie 13 voor databron-details per positie)",
    dailyPnl: dailyPnlKnown ? dailyPnl : null,
    dailyPnlStatus: dailyPnlKnown
      ? "berekend uit live koersen (Twelve Data), posities met handmatige koers tellen niet mee"
      : "geen enkele positie heeft momenteel een live koers",
    benchmarkComparison,
    benchmarkStatus,
  };
}

async function overview(req, res, sql) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);

  try {
    // Eén keer de benchmark (S&P 500) ophalen voor alle overviews in deze aanvraag
    // (gedeelde cache in api/_market.js, dus dit kost geen extra Twelve Data-credits
    // t.o.v. de Live Market Tape).
    let benchmarkQuote = null;
    try {
      const bq = await getQuotes(sql, [BENCHMARK_SYMBOL]);
      benchmarkQuote = bq[BENCHMARK_SYMBOL] || null;
    } catch (err) {
      benchmarkQuote = null;
    }

    const portfolioIdParam = req.query.portfolioId;
    if (portfolioIdParam) {
      const portfolioId = Number(portfolioIdParam);
      if (!Number.isInteger(portfolioId)) return badRequest(res, "Ongeldig portfolioId.");
      const portfolioRows = await sql`SELECT id, name, type FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) return notFound(res, "Portefeuille niet gevonden.");
      const ov = await buildPortfolioOverview(sql, portfolioRows[0], benchmarkQuote);
      return res.status(200).json({ ok: true, overview: ov });
    }

    const portfolios = await sql`SELECT id, name, type FROM portfolios ORDER BY created_at ASC;`;
    const overviews = [];
    for (const p of portfolios) overviews.push(await buildPortfolioOverview(sql, p, benchmarkQuote));

    const total = overviews.reduce(
      (acc, o) => {
        acc.costBasis += o.costBasis;
        acc.marketValue += o.marketValue;
        acc.unrealizedPnl += o.unrealizedPnl;
        acc.realizedPnl += o.realizedPnl;
        acc.dividendsReceived += o.dividendsReceived;
        acc.netDeposited += o.netDeposited;
        acc.cashBalance += o.cashBalance;
        acc.totalValue += o.totalValue;
        acc.totalReturn += o.totalReturn;
        if (o.dailyPnl !== null) {
          acc.dailyPnl = (acc.dailyPnl || 0) + o.dailyPnl;
          acc.dailyPnlKnown = true;
        }
        return acc;
      },
      { costBasis: 0, marketValue: 0, unrealizedPnl: 0, realizedPnl: 0, dividendsReceived: 0, netDeposited: 0, cashBalance: 0, totalValue: 0, totalReturn: 0, dailyPnl: null, dailyPnlKnown: false }
    );
    total.totalReturnPct = total.netDeposited > 0 ? (total.totalReturn / total.netDeposited) * 100 : null;
    total.dailyPnlStatus = total.dailyPnlKnown
      ? "berekend uit live koersen (Twelve Data), posities met handmatige koers tellen niet mee"
      : "geen enkele positie heeft momenteel een live koers";

    if (benchmarkQuote && benchmarkQuote.percentChange !== undefined && benchmarkQuote.percentChange !== null && total.dailyPnlKnown) {
      const prevValue = total.marketValue - total.dailyPnl;
      const portfolioDailyPct = prevValue > 0 ? (total.dailyPnl / prevValue) * 100 : null;
      total.benchmarkComparison = portfolioDailyPct !== null ? {
        benchmarkSymbol: BENCHMARK_SYMBOL,
        benchmarkDailyPct: Number(benchmarkQuote.percentChange),
        portfolioDailyPct,
        differencePct: portfolioDailyPct - Number(benchmarkQuote.percentChange),
      } : null;
    } else {
      total.benchmarkComparison = null;
    }

    return res.status(200).json({ ok: true, portfolios: overviews, total });
  } catch (err) {
    return handleDbError(res, err);
  }
}

// ---------- Dispatcher ----------

export default async function handler(req, res) {
  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  const routeParam = req.query.route;
  const segments = Array.isArray(routeParam) ? routeParam : routeParam ? [routeParam] : [];
  const [resource] = segments;
  const hasId = req.query.id !== undefined && req.query.id !== "";

  try {
    switch (resource) {
      case "portfolios":
        return hasId ? portfolioItem(req, res, sql) : portfoliosCollection(req, res, sql);
      case "transactions":
        return hasId ? transactionItem(req, res, sql) : transactionsCollection(req, res, sql);
      case "positions":
        return positionsCollection(req, res, sql);
      case "cash":
        return cashCollection(req, res, sql);
      case "dividends":
        return dividendsCollection(req, res, sql);
      case "overview":
        return overview(req, res, sql);
      default:
        return notFound(res, `Onbekende route: /api/${segments.join("/")}`);
    }
  } catch (err) {
    return handleDbError(res, err);
  }
}
