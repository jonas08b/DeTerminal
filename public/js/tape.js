// Fase 2 — Live Market Tape ticker strip (sectie 7, Concept_DeTerminal.md).
// Haalt /api/tape op (indices, VIX, grondstoffen, crypto, forex, dollarindex) en
// rendert een horizontale strip. Herbruikt op dashboard.html, analysis.html en
// market.html via #tape-strip.
//
// Databron: Twelve Data, gecached server-side (zie api/_market.js). Status per
// symbool wordt getoond conform sectie 13 (ok / stale-fallback / unavailable).

(() => {
  const container = document.getElementById("tape-strip");
  if (!container) return;

  function fmtPct(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return "—";
    const sign = n >= 0 ? "+" : "";
    return `${sign}${n.toFixed(2)}%`;
  }

  function renderTape(tape) {
    container.innerHTML = "";
    const track = document.createElement("div");
    track.className = "tape-track";

    for (const item of tape) {
      const el = document.createElement("div");
      const status = item.meta ? item.meta.status : "unavailable";
      const unavailable = status === "unavailable" || item.price === null || item.price === undefined;
      const pct = item.percentChange;
      const pctClass = unavailable ? "" : pct >= 0 ? "pnl-positive" : "pnl-negative";

      el.className = "tape-item" + (status === "stale-fallback" ? " tape-stale" : "");
      el.title =
        (item.proxyNote ? `${item.proxyNote} ` : "") +
        (item.meta
          ? `Bron: ${item.meta.source}, status: ${item.meta.status}` +
            (item.meta.fetchedAt ? `, opgehaald: ${item.meta.fetchedAt}` : "") +
            (item.meta.error ? ` — ${item.meta.error}` : "")
          : "Databron onbekend");
      el.innerHTML = unavailable
        ? `<span class="tape-label">${item.label}</span><span class="tape-value tape-na">n/b</span>`
        : `<span class="tape-label">${item.label}</span>
           <span class="tape-value">${Number(item.price).toLocaleString("nl-BE", { maximumFractionDigits: 2 })}</span>
           <span class="tape-pct ${pctClass}">${fmtPct(pct)}</span>`;
      track.appendChild(el);
    }

    container.appendChild(track);
    // Duplicaat voor een naadloze doorlopende scrollende strip op desktop.
    container.appendChild(track.cloneNode(true));
  }

  async function loadTape() {
    try {
      const resp = await fetch("/api/tape");
      const data = await resp.json();
      if (!resp.ok || data.ok === false) throw new Error(data.error || "Tape-request mislukt.");
      renderTape(data.tape);
    } catch (err) {
      container.innerHTML = `<div class="tape-loading">Live Market Tape kon niet geladen worden: ${err.message}</div>`;
    }
  }

  loadTape();
  // Client-side verversen elke 5 min; de server-cache (TTL 15 min, zie api/_market.js)
  // bepaalt uiteindelijk hoe vaak Twelve Data daadwerkelijk wordt aangeroepen.
  setInterval(loadTape, 5 * 60 * 1000);
})();
