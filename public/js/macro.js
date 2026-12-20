// Fase 3 — Macro Dashboard (sectie 3, Concept_DeTerminal.md).
// Haalt /api/macro-indicators, /api/macro-central-banks en /api/macro-global-markets
// op en rendert ze als metric-cards/tabel, conform sectie 13 (source/status tonen).

(() => {
  const grid = document.getElementById("macro-indicators-grid");
  if (!grid) return; // niet op macro.html

  const $ = (sel) => document.querySelector(sel);

  async function api(path) {
    const resp = await fetch(path);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) throw new Error(data.error || `Request naar ${path} mislukt.`);
    return data;
  }

  function fmtNumber(n, maxDigits = 2) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "n/b";
    return Number(n).toLocaleString("nl-BE", { maximumFractionDigits: maxDigits });
  }

  function statusLabel(meta) {
    if (!meta) return "onbekend";
    if (meta.status === "ok") return `${meta.source}`;
    if (meta.status === "stale-fallback") return `${meta.source} (verouderd — zie tooltip)`;
    return "niet beschikbaar";
  }

  function statusTitle(meta) {
    if (!meta) return "";
    const parts = [];
    if (meta.fetchedAt) parts.push(`opgehaald: ${meta.fetchedAt}`);
    if (meta.error) parts.push(meta.error);
    return parts.join(" — ");
  }

  function metricCard(item, unit) {
    const unavailable = item.meta && item.meta.status === "unavailable";
    const valueText = unavailable || item.value === null || item.value === undefined
      ? "n/b"
      : `${fmtNumber(item.value)}${unit || item.unit || ""}`;
    const card = document.createElement("div");
    card.className = "metric-card";
    card.title = statusTitle(item.meta);
    card.innerHTML = `
      <div class="metric-label">${item.label}</div>
      <div class="metric-value${unavailable ? " metric-pending" : ""}">${valueText}</div>
      <div class="metric-sub">${statusLabel(item.meta)}${item.dataTimestamp ? ` · ${item.dataTimestamp}` : ""}</div>
    `;
    return card;
  }

  function renderGrid(containerId, items, unit) {
    const container = document.getElementById(containerId);
    container.innerHTML = "";
    if (!items || items.length === 0) {
      container.innerHTML = `<div class="empty-note">Geen data.</div>`;
      return;
    }
    for (const item of items) container.appendChild(metricCard(item, unit));
  }

  async function loadIndicators() {
    try {
      const data = await api("/api/macro-indicators");
      renderGrid("macro-indicators-grid", data.indicators);
    } catch (err) {
      grid.innerHTML = `<div class="empty-note">Kon macro-indicatoren niet laden: ${err.message}</div>`;
    }
  }

  async function loadCentralBanks() {
    try {
      const data = await api("/api/macro-central-banks");
      renderGrid("fed-grid", data.centralBanks.fed);
      renderGrid("ecb-grid", data.centralBanks.ecb);
      renderGrid("boe-grid", data.centralBanks.boe);
    } catch (err) {
      $("#fed-grid").innerHTML = `<div class="empty-note">Kon central banks niet laden: ${err.message}</div>`;
      $("#ecb-grid").innerHTML = "";
      $("#boe-grid").innerHTML = "";
    }
  }

  async function loadGlobalMarkets() {
    const tbody = document.querySelector("#global-markets-table tbody");
    try {
      const data = await api("/api/macro-global-markets");
      tbody.innerHTML = "";
      for (const item of data.globalMarkets) {
        const unavailable = item.meta && item.meta.status === "unavailable";
        const changeText = item.change === null || item.change === undefined
          ? "—"
          : `${item.change >= 0 ? "+" : ""}${fmtNumber(item.change, 3)}`;
        const tr = document.createElement("tr");
        if (item.meta && item.meta.error) tr.title = item.meta.error;
        tr.innerHTML = `
          <td>${item.label}</td>
          <td>${unavailable ? "n/b" : fmtNumber(item.value, 3)}</td>
          <td class="${item.change >= 0 ? "pnl-positive" : item.change < 0 ? "pnl-negative" : ""}">${changeText}</td>
          <td>${item.dataTimestamp || "—"}</td>
          <td class="price-status">${statusLabel(item.meta)}</td>
        `;
        tbody.appendChild(tr);
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-note">Kon global markets niet laden: ${err.message}</td></tr>`;
    }
  }

  loadIndicators();
  loadCentralBanks();
  loadGlobalMarkets();
})();
