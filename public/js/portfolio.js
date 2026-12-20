// Fase 1 — Portfolio Management frontend.
// Vanilla JS, geen framework (project is HTML/CSS/JS). Praat met de /api/* routes
// die in Fase 1 zijn toegevoegd: portfolios, positions, transactions, cash, dividends, overview.

(() => {
  const state = {
    portfolios: [],
    currentPortfolioId: null, // null = alle portefeuilles (totaal)
  };

  const $ = (sel) => document.querySelector(sel);
  const fmtMoney = (n, currency) => {
    if (n === null || n === undefined || Number.isNaN(n)) return "—";
    const sign = n < 0 ? "-" : "";
    return `${sign}${currency ? currency + " " : ""}${Math.abs(n).toLocaleString("nl-BE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };
  const fmtDate = (d) => {
    if (!d) return "—";
    const date = new Date(d);
    return date.toLocaleString("nl-BE", { year: "numeric", month: "2-digit", day: "2-digit" });
  };

  function showFeedback(message, isError) {
    const el = $("#feedback");
    el.textContent = message;
    el.hidden = false;
    el.className = "feedback" + (isError ? " feedback-error" : " feedback-ok");
    setTimeout(() => { el.hidden = true; }, 5000);
  }

  async function api(path, options) {
    const resp = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `Request naar ${path} mislukt.`);
    }
    return data;
  }

  async function loadPortfolios() {
    const data = await api("/api/portfolios");
    state.portfolios = data.portfolios;
    const select = $("#portfolio-select");
    const current = select.value;
    select.innerHTML = '<option value="">Alle portefeuilles (totaal)</option>';
    for (const p of state.portfolios) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = `${p.name} (${p.type})`;
      select.appendChild(opt);
    }
    if (current) select.value = current;
  }

  function renderOverview(overview) {
    $("#m-total-value").textContent = fmtMoney(overview.totalValue);
    $("#m-cash").textContent = fmtMoney(overview.cashBalance);
    $("#m-return").textContent = fmtMoney(overview.totalReturn);
    $("#m-return-pct").textContent =
      overview.totalReturnPct !== null ? `${overview.totalReturnPct.toFixed(2)}%` : "— (geen inleg bekend)";
    $("#m-unrealized").textContent = fmtMoney(overview.unrealizedPnl);
    $("#m-realized").textContent = fmtMoney(overview.realizedPnl);
    $("#m-dividends").textContent = fmtMoney(overview.dividendsReceived);
    $("#m-deposited").textContent = fmtMoney(overview.netDeposited);
    $("#price-status-note").textContent = overview.priceStatus
      ? `Koersstatus: ${overview.priceStatus}.`
      : "";

    // Fase 2: dagelijkse P&L op basis van live koersen (Twelve Data).
    const dailyEl = $("#m-daily");
    if (overview.dailyPnl !== null && overview.dailyPnl !== undefined) {
      dailyEl.textContent = fmtMoney(overview.dailyPnl);
      dailyEl.className = "metric-value " + (overview.dailyPnl >= 0 ? "pnl-positive" : "pnl-negative");
    } else {
      dailyEl.textContent = "—";
      dailyEl.className = "metric-value metric-pending";
    }
    $("#m-daily-status").textContent = overview.dailyPnlStatus || "";

    // Fase 2: benchmark comparison vs. S&P 500 (sectie 1).
    const benchEl = $("#m-benchmark");
    const bc = overview.benchmarkComparison;
    if (bc && bc.differencePct !== null && bc.differencePct !== undefined) {
      const sign = bc.differencePct >= 0 ? "+" : "";
      benchEl.textContent = `${sign}${bc.differencePct.toFixed(2)}%`;
      benchEl.className = "metric-value " + (bc.differencePct >= 0 ? "pnl-positive" : "pnl-negative");
      $("#m-benchmark-status").textContent =
        `Portefeuille ${bc.portfolioDailyPct.toFixed(2)}% vs. ${bc.benchmarkSymbol} ${bc.benchmarkDailyPct.toFixed(2)}% (bron: Twelve Data)`;
    } else {
      benchEl.textContent = "—";
      benchEl.className = "metric-value metric-pending";
      $("#m-benchmark-status").textContent = overview.benchmarkStatus || "";
    }
  }

  async function loadOverview() {
    const qs = state.currentPortfolioId ? `?portfolioId=${state.currentPortfolioId}` : "";
    const data = await api(`/api/overview${qs}`);
    if (state.currentPortfolioId) {
      renderOverview(data.overview);
    } else {
      renderOverview(data.total);
    }
  }

  function renderPositions(positions) {
    const tbody = $("#positions-table tbody");
    tbody.innerHTML = "";
    $("#positions-empty").hidden = positions.length > 0;
    for (const p of positions) {
      const tr = document.createElement("tr");
      const dayPctText = p.dailyChangePct !== null && p.dailyChangePct !== undefined
        ? `${p.dailyChangePct >= 0 ? "+" : ""}${p.dailyChangePct.toFixed(2)}%`
        : "—";
      const dayPctClass = p.dailyChangePct !== null && p.dailyChangePct !== undefined
        ? (p.dailyChangePct >= 0 ? "pnl-positive" : "pnl-negative")
        : "";
      const liveTitle = p.quoteMeta
        ? `Bron: Twelve Data, status: ${p.quoteMeta.status}, opgehaald: ${p.quoteMeta.fetchedAt || "—"}`
        : "Live koers niet beschikbaar";
      tr.innerHTML = `
        <td>${p.ticker}</td>
        <td>${p.quantity}</td>
        <td>${fmtMoney(p.avgPrice, p.currency)}</td>
        <td title="${liveTitle}">${p.livePrice !== null ? fmtMoney(p.livePrice, p.currency) : "n/b"}</td>
        <td class="${dayPctClass}">${dayPctText}</td>
        <td>
          <input type="number" step="any" min="0" class="manual-price-input" data-id="${p.id}"
                 value="${p.manualPrice !== null ? p.manualPrice : ""}" placeholder="live koers gebruiken...">
        </td>
        <td>${fmtMoney(p.marketValue, p.currency)}</td>
        <td class="${p.unrealizedPnl >= 0 ? "pnl-positive" : "pnl-negative"}">${fmtMoney(p.unrealizedPnl, p.currency)}</td>
        <td><button class="btn btn-ghost btn-sm save-price-btn" data-id="${p.id}">Opslaan</button></td>
      `;
      tbody.appendChild(tr);
    }

    tbody.querySelectorAll(".save-price-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        const input = tbody.querySelector(`.manual-price-input[data-id="${id}"]`);
        const manualPrice = Number(input.value);
        if (!manualPrice || manualPrice <= 0) {
          showFeedback("Voer een geldige koers in.", true);
          return;
        }
        try {
          await api("/api/positions", {
            method: "PATCH",
            body: JSON.stringify({ id: Number(id), manualPrice }),
          });
          showFeedback("Koers bijgewerkt.");
          await refreshAll();
        } catch (err) {
          showFeedback(err.message, true);
        }
      });
    });
  }

  async function loadPositions() {
    if (!state.currentPortfolioId) {
      $("#positions-table tbody").innerHTML = "";
      $("#positions-empty").hidden = false;
      $("#positions-empty").textContent = "Kies een specifieke portefeuille om posities te zien.";
      return;
    }
    const data = await api(`/api/positions?portfolioId=${state.currentPortfolioId}`);
    renderPositions(data.positions);
  }

  function renderJournal(transactions) {
    const tbody = $("#journal-table tbody");
    tbody.innerHTML = "";
    $("#journal-empty").hidden = transactions.length > 0;
    for (const t of transactions) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${fmtDate(t.executed_at)}</td>
        <td>${t.ticker}</td>
        <td>${t.side}</td>
        <td>${t.quantity}</td>
        <td>${fmtMoney(Number(t.price), t.currency)}</td>
        <td>${t.realized_pnl !== null ? fmtMoney(Number(t.realized_pnl), t.currency) : "—"}</td>
        <td>${t.note || ""}</td>
        <td>${t.screenshot_url ? `<a href="${t.screenshot_url}" target="_blank" rel="noopener">bekijk</a>` : "—"}</td>
        <td><button class="btn btn-ghost btn-sm edit-journal-btn" data-id="${t.id}"
                     data-note="${(t.note || "").replace(/"/g, "&quot;")}"
                     data-screenshot="${(t.screenshot_url || "").replace(/"/g, "&quot;")}">Bewerken</button></td>
      `;
      tbody.appendChild(tr);
    }

    tbody.querySelectorAll(".edit-journal-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#je-id").value = btn.getAttribute("data-id");
        $("#je-note").value = btn.getAttribute("data-note") || "";
        $("#je-screenshot").value = btn.getAttribute("data-screenshot") || "";
        $("#journal-edit-form").hidden = false;
        $("#journal-edit-form").scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  }

  async function loadJournal() {
    if (!state.currentPortfolioId) {
      $("#journal-table tbody").innerHTML = "";
      $("#journal-empty").hidden = false;
      $("#journal-empty").textContent = "Kies een specifieke portefeuille om het trade journal te zien.";
      return;
    }
    const data = await api(`/api/transactions?portfolioId=${state.currentPortfolioId}`);
    renderJournal(data.transactions);
  }

  function renderCash(rows) {
    const tbody = $("#cash-table tbody");
    tbody.innerHTML = "";
    for (const r of rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${fmtDate(r.executed_at)}</td>
        <td>${r.type === "deposit" ? "Storting" : "Opname"}</td>
        <td>${fmtMoney(Number(r.amount), r.currency)}</td>
        <td>${r.note || ""}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  async function loadCash() {
    if (!state.currentPortfolioId) {
      $("#cash-table tbody").innerHTML = "";
      return;
    }
    const data = await api(`/api/cash?portfolioId=${state.currentPortfolioId}`);
    renderCash(data.cashMovements);
  }

  function renderDividends(rows) {
    const tbody = $("#dividends-table tbody");
    tbody.innerHTML = "";
    for (const r of rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${fmtDate(r.pay_date)}</td>
        <td>${r.ticker}</td>
        <td>${fmtMoney(Number(r.amount), r.currency)}</td>
        <td>${r.note || ""}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  async function loadDividends() {
    if (!state.currentPortfolioId) {
      $("#dividends-table tbody").innerHTML = "";
      return;
    }
    const data = await api(`/api/dividends?portfolioId=${state.currentPortfolioId}`);
    renderDividends(data.dividends);
  }

  async function refreshAll() {
    await Promise.all([loadOverview(), loadPositions(), loadJournal(), loadCash(), loadDividends()]);
  }

  // ---------- Event wiring ----------

  $("#portfolio-select").addEventListener("change", async (e) => {
    state.currentPortfolioId = e.target.value ? Number(e.target.value) : null;
    $("#delete-portfolio-btn").hidden = !state.currentPortfolioId;
    try {
      await refreshAll();
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  $("#delete-portfolio-btn").addEventListener("click", async () => {
    if (!state.currentPortfolioId) return;
    const portfolio = state.portfolios.find((p) => p.id === state.currentPortfolioId);
    const label = portfolio ? `"${portfolio.name}"` : "deze portefeuille";
    const confirmed = window.confirm(
      `Weet je zeker dat je ${label} wilt verwijderen? Alle posities, transacties, cashmutaties en ` +
      `dividenden van deze portefeuille worden definitief verwijderd. Dit kan niet ongedaan gemaakt worden.`
    );
    if (!confirmed) return;

    try {
      await api(`/api/portfolios?id=${state.currentPortfolioId}`, { method: "DELETE" });
      state.currentPortfolioId = null;
      $("#delete-portfolio-btn").hidden = true;
      await loadPortfolios();
      $("#portfolio-select").value = "";
      await refreshAll();
      showFeedback("Portefeuille verwijderd.");
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  $("#new-portfolio-btn").addEventListener("click", () => {
    $("#new-portfolio-form").hidden = false;
  });
  $("#np-cancel").addEventListener("click", () => {
    $("#new-portfolio-form").hidden = true;
  });
  $("#new-portfolio-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const data = await api("/api/portfolios", {
        method: "POST",
        body: JSON.stringify({ name: $("#np-name").value, type: $("#np-type").value }),
      });
      $("#new-portfolio-form").hidden = true;
      $("#np-name").value = "";
      await loadPortfolios();
      $("#portfolio-select").value = data.portfolio.id;
      state.currentPortfolioId = data.portfolio.id;
      await refreshAll();
      showFeedback("Portefeuille aangemaakt.");
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  $("#transaction-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentPortfolioId) {
      showFeedback("Kies eerst een specifieke portefeuille.", true);
      return;
    }
    try {
      await api("/api/transactions", {
        method: "POST",
        body: JSON.stringify({
          portfolioId: state.currentPortfolioId,
          ticker: $("#tx-ticker").value,
          side: $("#tx-side").value,
          quantity: $("#tx-quantity").value,
          price: $("#tx-price").value,
          currency: $("#tx-currency").value,
          note: $("#tx-note").value,
          screenshotUrl: $("#tx-screenshot").value,
          executedAt: $("#tx-executed-at").value || undefined,
        }),
      });
      e.target.reset();
      $("#tx-currency").value = "USD";
      showFeedback("Transactie opgeslagen.");
      await refreshAll();
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  $("#cash-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentPortfolioId) {
      showFeedback("Kies eerst een specifieke portefeuille.", true);
      return;
    }
    try {
      await api("/api/cash", {
        method: "POST",
        body: JSON.stringify({
          portfolioId: state.currentPortfolioId,
          type: $("#cash-type").value,
          amount: $("#cash-amount").value,
          currency: $("#cash-currency").value,
          note: $("#cash-note").value,
        }),
      });
      e.target.reset();
      $("#cash-currency").value = "EUR";
      showFeedback("Cashmutatie toegevoegd.");
      await refreshAll();
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  $("#dividend-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentPortfolioId) {
      showFeedback("Kies eerst een specifieke portefeuille.", true);
      return;
    }
    try {
      await api("/api/dividends", {
        method: "POST",
        body: JSON.stringify({
          portfolioId: state.currentPortfolioId,
          ticker: $("#div-ticker").value,
          amount: $("#div-amount").value,
          currency: $("#div-currency").value,
          payDate: $("#div-pay-date").value || undefined,
          note: $("#div-note").value,
        }),
      });
      e.target.reset();
      $("#div-currency").value = "USD";
      showFeedback("Dividend geregistreerd.");
      await refreshAll();
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  $("#je-cancel").addEventListener("click", () => {
    $("#journal-edit-form").hidden = true;
  });

  $("#journal-edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = $("#je-id").value;
    try {
      await api(`/api/transactions?id=${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          note: $("#je-note").value,
          screenshotUrl: $("#je-screenshot").value,
        }),
      });
      $("#journal-edit-form").hidden = true;
      showFeedback("Transactie bijgewerkt.");
      await loadJournal();
    } catch (err) {
      showFeedback(err.message, true);
    }
  });

  // ---------- Init ----------
  (async () => {
    try {
      await loadPortfolios();
      await refreshAll();
    } catch (err) {
      showFeedback(err.message, true);
    }
  })();
})();
