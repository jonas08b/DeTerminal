// PAD: api/overview/index.js
// Fase 1 — Portfolio overview (sectie 1, Concept_DeTerminal.md).
// GET /api/overview                 -> overzicht per portefeuille + totaal over alle portefeuilles.
// GET /api/overview?portfolioId=1   -> overzicht van één portefeuille.
//
// Berekeningen (alles herleidbaar tot eigen ingevoerde data, conform sectie 13 —
// geen cijfer zonder bekende herkomst):
//   - costBasis       = som(quantity * avg_price) over open posities
//   - marketValue     = som(quantity * manual_price, of avg_price als er geen manual_price is)
//                        -> gelabeld met priceStatus "manual" of "cost-basis (geen koers ingevoerd)"
//   - unrealizedPnl   = marketValue - costBasis
//   - realizedPnl     = som(realized_pnl) over alle sell-transacties
//   - dividendsReceived = som(amount) over dividends
//   - netDeposited    = som(deposit) - som(withdrawal) uit cash_movements
//   - cashBalance     = netDeposited - som(buy qty*price) + som(sell qty*price) + dividendsReceived
//   - totalValue      = marketValue + cashBalance
//   - totalReturn     = unrealizedPnl + realizedPnl + dividendsReceived
//
// "Dagelijkse winst/verlies" en benchmark-vergelijking vereisen historische/live koersdata
// (Fase 2, Twelve Data) en worden hier expliciet als "pending" teruggegeven i.p.v. verzonnen —
// conform sectie 13 en ontwikkelfases.md ("Nog geen benchmark/risk-features").

import { getSql, handleDbError } from "../_db.js";

async function buildPortfolioOverview(sql, portfolio) {
  const portfolioId = portfolio.id;

  const positions = await sql`
    SELECT quantity, avg_price, manual_price FROM positions WHERE portfolio_id = ${portfolioId};
  `;

  let costBasis = 0;
  let marketValue = 0;
  let hasManualPriceGap = false;
  for (const p of positions) {
    const qty = Number(p.quantity);
    const avg = Number(p.avg_price);
    costBasis += qty * avg;
    if (p.manual_price !== null) {
      marketValue += qty * Number(p.manual_price);
    } else {
      marketValue += qty * avg;
      hasManualPriceGap = true;
    }
  }
  const unrealizedPnl = marketValue - costBasis;

  const realizedRows = await sql`
    SELECT COALESCE(SUM(realized_pnl), 0) AS total
    FROM transactions
    WHERE portfolio_id = ${portfolioId} AND side = 'sell' AND realized_pnl IS NOT NULL;
  `;
  const realizedPnl = Number(realizedRows[0].total);

  const buySellRows = await sql`
    SELECT side, COALESCE(SUM(quantity * price), 0) AS total
    FROM transactions
    WHERE portfolio_id = ${portfolioId}
    GROUP BY side;
  `;
  let buyTotal = 0;
  let sellTotal = 0;
  for (const r of buySellRows) {
    if (r.side === "buy") buyTotal = Number(r.total);
    if (r.side === "sell") sellTotal = Number(r.total);
  }

  const dividendRows = await sql`
    SELECT COALESCE(SUM(amount), 0) AS total FROM dividends WHERE portfolio_id = ${portfolioId};
  `;
  const dividendsReceived = Number(dividendRows[0].total);

  const cashRows = await sql`
    SELECT type, COALESCE(SUM(amount), 0) AS total
    FROM cash_movements
    WHERE portfolio_id = ${portfolioId}
    GROUP BY type;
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
    priceStatus: hasManualPriceGap
      ? "gedeeltelijk handmatig / geen koers ingevoerd voor alle posities"
      : positions.length > 0
      ? "handmatig ingevoerd (Fase 2 koppelt live koersdata)"
      : "geen open posities",
    dailyPnl: null,
    dailyPnlStatus: "beschikbaar vanaf Fase 2 (koersdata/benchmark, zie ontwikkelfases.md)",
    benchmarkComparison: null,
    benchmarkStatus: "beschikbaar vanaf Fase 2",
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  let sql;
  try {
    sql = getSql();
  } catch (err) {
    return handleDbError(res, err);
  }

  try {
    const portfolioIdParam = req.query.portfolioId;

    if (portfolioIdParam) {
      const portfolioId = Number(portfolioIdParam);
      if (!Number.isInteger(portfolioId)) {
        return res.status(400).json({ ok: false, error: "Ongeldig portfolioId." });
      }
      const portfolioRows = await sql`SELECT id, name, type FROM portfolios WHERE id = ${portfolioId};`;
      if (portfolioRows.length === 0) {
        return res.status(404).json({ ok: false, error: "Portefeuille niet gevonden." });
      }
      const overview = await buildPortfolioOverview(sql, portfolioRows[0]);
      return res.status(200).json({ ok: true, overview });
    }

    const portfolios = await sql`SELECT id, name, type FROM portfolios ORDER BY created_at ASC;`;
    const overviews = [];
    for (const p of portfolios) {
      overviews.push(await buildPortfolioOverview(sql, p));
    }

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
        return acc;
      },
      {
        costBasis: 0,
        marketValue: 0,
        unrealizedPnl: 0,
        realizedPnl: 0,
        dividendsReceived: 0,
        netDeposited: 0,
        cashBalance: 0,
        totalValue: 0,
        totalReturn: 0,
      }
    );
    total.totalReturnPct = total.netDeposited > 0 ? (total.totalReturn / total.netDeposited) * 100 : null;
    total.dailyPnl = null;
    total.dailyPnlStatus = "beschikbaar vanaf Fase 2 (koersdata/benchmark, zie ontwikkelfases.md)";

    return res.status(200).json({ ok: true, portfolios: overviews, total });
  } catch (err) {
    return handleDbError(res, err);
  }
}
