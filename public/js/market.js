// Fase 2 — Live Market Tape (tabel) + Top Movers/Top Losses (sectie 7).
// Scope-beperking conform sectie 14: geen brede marktscan (geen screener op gratis
// Twelve Data-plan), dus Top Movers/Losses werkt op portfolio-tickers + ad-hoc
// session-watchlist (alleen in-memory, niet opgeslagen — zie market.html).

(() => {
  const state = { sessionTickers: [] };
  const $ = (sel) => document.querySelector(sel);

  function fmtPct(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return "—";
    const sign = n >= 0 ? "+" : "";
    return `${sign}${n.toFixed(2)}%`;
  }

  async function api(path) {
    const resp = await fetch(path);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) throw new Error(data.error || `Request naar ${path} mislukt.`);
    return data;
  }

  async function loadTapeTable() {
    const tbody = $("#tape-table tbody");
    try {
      const data = await api("/api/tape");
      tbody.innerHTML = "";
      for (const item of data.tape) {
        const status = item.meta ? item.meta.status : "unavailable";
        const unavailable = status === "unavailable" || item.price === null || item.price === undefined;
        const tr = document.createElement("tr");
        const titleParts = [item.proxyNote, item.meta && item.meta.error].filter(Boolean);
        if (titleParts.length) tr.title = titleParts.join(" — ");
        tr.innerHTML = `
          <td>${item.label}</td>
          <td>${unavailable ? "n/b" : Number(item.price).toLocaleString("nl-BE", { maximumFractionDigits: 2 })}</td>
          <td class="${unavailable ? "" : item.percentChange >= 0 ? "pnl-positive" : "pnl-negative"}">${unavailable ? "—" : fmtPct(item.percentChange)}</td>
          <td class="price-status">${status}${item.meta && item.meta.error ? ` (${item.meta.error})` : ""}</td>
        `;
        tbody.appendChild(tr);
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-note">Kon tape niet laden: ${err.message}</td></tr>`;
    }
  }

  async function getPortfolioTickers() {
    try {
      // Verzamel tickers uit alle portefeuilles (best-effort; geen harde dependency op Fase 1-UI).
      const portfoliosData = await api("/api/portfolios");
      const tickers = new Set();
      for (const p of portfoliosData.portfolios) {
        try {
          const posData = await api(`/api/positions?portfolioId=${p.id}`);
          for (const pos of posData.positions) tickers.add(pos.ticker);
        } catch (err) { /* portefeuille zonder posities of fout: overslaan */ }
      }
      return [...tickers];
    } catch (err) {
      return [];
    }
  }

  function renderRanking(tableId, rows) {
    const tbody = document.querySelector(`#${tableId} tbody`);
    tbody.innerHTML = "";
    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="3" class="empty-note">Geen data.</td></tr>`;
      return;
    }
    for (const r of rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${r.symbol}</td>
        <td>${r.price !== null ? Number(r.price).toLocaleString("nl-BE", { maximumFractionDigits: 2 }) : "n/b"}</td>
        <td class="${r.percentChange >= 0 ? "pnl-positive" : "pnl-negative"}">${fmtPct(r.percentChange)}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  async function refreshRanking() {
    const portfolioTickers = await getPortfolioTickers();
    const tickers = [...new Set([...portfolioTickers, ...state.sessionTickers])];
    if (tickers.length === 0) {
      renderRanking("movers-table", []);
      renderRanking("losers-table", []);
      return;
    }
    try {
      const data = await api(`/api/quote?symbols=${encodeURIComponent(tickers.join(","))}`);
      const rows = Object.values(data.quotes)
        .filter((q) => q.percentChange !== null && q.percentChange !== undefined)
        .map((q) => ({ symbol: q.symbol, price: q.price, percentChange: q.percentChange }));
      const gainers = [...rows].sort((a, b) => b.percentChange - a.percentChange).slice(0, 10);
      const losers = [...rows].sort((a, b) => a.percentChange - b.percentChange).slice(0, 10);
      renderRanking("movers-table", gainers);
      renderRanking("losers-table", losers);
    } catch (err) {
      renderRanking("movers-table", []);
      renderRanking("losers-table", []);
    }
  }

  $("#watch-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#watch-ticker");
    const ticker = input.value.trim().toUpperCase();
    if (ticker && !state.sessionTickers.includes(ticker)) {
      state.sessionTickers.push(ticker);
      input.value = "";
      refreshRanking();
    }
  });
  $("#watch-refresh").addEventListener("click", refreshRanking);

  loadTapeTable();
  refreshRanking();
  setInterval(loadTapeTable, 5 * 60 * 1000);
})();
