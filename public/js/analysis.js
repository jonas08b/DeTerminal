// Fase 2 — Technical Analysis (sectie 2, Concept_DeTerminal.md).
// Haalt ruwe OHLCV-candles op via /api/candles (Twelve Data, gecached server-side,
// zie api/_market.js) en berekent alle indicatoren hier client-side in JavaScript.
// Chart-library: TradingView "lightweight-charts" (via CDN, zie analysis.html) —
// een lichte, gratis library specifiek gebouwd voor financiële kaarsengrafieken.

(() => {
  const state = {
    candles: [], // [{time, open, high, low, close, volume}], chronologisch oplopend
    charts: {},  // referenties naar actieve lightweight-charts instanties
    series: {},  // referenties naar actieve series binnen die charts (voor indicator-overlays)
  };

  const $ = (sel) => document.querySelector(sel);

  // ---------- Indicator-berekeningen (pure functies op de candle-array) ----------

  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function ema(values, period) {
    const out = new Array(values.length).fill(null);
    const k = 2 / (period + 1);
    let prev = null;
    for (let i = 0; i < values.length; i++) {
      if (i === period - 1) {
        prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
        out[i] = prev;
      } else if (i >= period) {
        prev = values[i] * k + prev * (1 - k);
        out[i] = prev;
      }
    }
    return out;
  }

  function bollinger(closes, period = 20, mult = 2) {
    const middle = sma(closes, period);
    const upper = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
      const slice = closes.slice(i - period + 1, i + 1);
      const mean = middle[i];
      const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / period;
      const sd = Math.sqrt(variance);
      upper[i] = mean + mult * sd;
      lower[i] = mean - mult * sd;
    }
    return { middle, upper, lower };
  }

  function vwap(candles) {
    // Cumulatieve VWAP over de opgehaalde reeks (intraday meest zinvol; op dagbasis
    // is dit een cumulatief gemiddelde sinds de start van de geladen candles).
    const out = new Array(candles.length).fill(null);
    let cumPV = 0;
    let cumVol = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const typicalPrice = (c.high + c.low + c.close) / 3;
      const vol = c.volume || 0;
      cumPV += typicalPrice * vol;
      cumVol += vol;
      out[i] = cumVol > 0 ? cumPV / cumVol : null;
    }
    return out;
  }

  function rsi(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gains += diff; else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function macd(closes, fast = 12, slow = 26, signalPeriod = 9) {
    const emaFast = ema(closes, fast);
    const emaSlow = ema(closes, slow);
    const macdLine = closes.map((_, i) => (emaFast[i] !== null && emaSlow[i] !== null ? emaFast[i] - emaSlow[i] : null));
    const macdValuesOnly = macdLine.filter((v) => v !== null);
    const signalRaw = ema(macdValuesOnly, signalPeriod);
    const signalLine = new Array(closes.length).fill(null);
    let j = 0;
    for (let i = 0; i < macdLine.length; i++) {
      if (macdLine[i] !== null) {
        signalLine[i] = signalRaw[j] !== undefined ? signalRaw[j] : null;
        j++;
      }
    }
    const histogram = closes.map((_, i) => (macdLine[i] !== null && signalLine[i] !== null ? macdLine[i] - signalLine[i] : null));
    return { macdLine, signalLine, histogram };
  }

  function atr(candles, period = 14) {
    const out = new Array(candles.length).fill(null);
    const trs = candles.map((c, i) => {
      if (i === 0) return c.high - c.low;
      const prevClose = candles[i - 1].close;
      return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    });
    let sum = 0;
    for (let i = 0; i < trs.length; i++) {
      sum += trs[i];
      if (i >= period) sum -= trs[i - period];
      if (i >= period - 1) {
        out[i] = i === period - 1 ? sum / period : (out[i - 1] * (period - 1) + trs[i]) / period;
      }
    }
    return out;
  }

  function fibonacciLevels(candles) {
    if (candles.length === 0) return null;
    let high = -Infinity, low = Infinity;
    for (const c of candles) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
    }
    const diff = high - low;
    const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
    return ratios.map((r) => ({ ratio: r, price: high - diff * r }));
  }

  // ---------- Charts ----------

  function toTime(t) {
    // lightweight-charts verwacht 'YYYY-MM-DD' voor dagdata of UNIX-seconden voor intraday.
    if (t.length <= 10) return t;
    return Math.floor(new Date(t.replace(" ", "T") + "Z").getTime() / 1000);
  }

  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].remove();
      delete state.charts[key];
      state.series[key] = {};
    }
  }

  // Chart moet de volledige breedte van zijn paneel vullen (zijkant tot zijkant) en
  // mee resizen met het venster/paneel — lightweight-charts zet de breedte alleen
  // vast bij createChart, dus we houden 'm met een ResizeObserver synchroon.
  const resizeObservers = [];

  function makeChart(containerId, height) {
    const el = $(containerId);
    el.innerHTML = "";
    const chart = LightweightCharts.createChart(el, {
      width: el.clientWidth,
      height,
      layout: { background: { color: "transparent" }, textColor: "#8b9aa8" },
      grid: { vertLines: { color: "#22303c" }, horzLines: { color: "#22303c" } },
      timeScale: { borderColor: "#22303c" },
      rightPriceScale: { borderColor: "#22303c" },
    });
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        chart.applyOptions({ width: entry.contentRect.width });
      }
    });
    ro.observe(el);
    resizeObservers.push(ro);
    return chart;
  }

  function clearResizeObservers() {
    while (resizeObservers.length) resizeObservers.pop().disconnect();
  }

  function syncTimeScale(charts) {
    // Koppel de tijdassen van de subgrafieken (volume/RSI/MACD/ATR) aan de hoofdgrafiek.
    const main = charts[0];
    for (let i = 1; i < charts.length; i++) {
      main.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (range) charts[i].timeScale().setVisibleLogicalRange(range);
      });
    }
  }

  function render() {
    const candles = state.candles;
    if (candles.length === 0) return;
    const times = candles.map((c) => toTime(c.time));
    const closes = candles.map((c) => c.close);

    clearResizeObservers();
    destroyChart("main");
    const mainChart = makeChart("#chart-container", 380);
    const candleSeries = mainChart.addCandlestickSeries({
      upColor: "#3fb950", downColor: "#f85149", borderVisible: false,
      wickUpColor: "#3fb950", wickDownColor: "#f85149",
    });
    candleSeries.setData(candles.map((c, i) => ({ time: times[i], open: c.open, high: c.high, low: c.low, close: c.close })));
    state.charts.main = mainChart;
    state.series.main = { candleSeries };

    destroyChart("volume");
    const volChart = makeChart("#volume-container", 110);
    const volSeries = volChart.addHistogramSeries({ priceFormat: { type: "volume" } });
    volSeries.setData(candles.map((c, i) => ({
      time: times[i], value: c.volume || 0, color: c.close >= c.open ? "rgba(63,185,80,0.5)" : "rgba(248,81,73,0.5)",
    })));
    state.charts.volume = volChart;

    syncTimeScale([mainChart, volChart]);

    const toggles = getToggles();

    if (toggles.sma20) addLine(mainChart, times, sma(closes, 20), "#58a6ff");
    if (toggles.sma50) addLine(mainChart, times, sma(closes, 50), "#d29922");
    if (toggles.ema20) addLine(mainChart, times, ema(closes, 20), "#bc8cff");
    if (toggles.vwap) addLine(mainChart, times, vwap(candles), "#39c5cf");

    if (toggles.bollinger) {
      const bb = bollinger(closes);
      addLine(mainChart, times, bb.upper, "rgba(139,154,168,0.8)");
      addLine(mainChart, times, bb.middle, "rgba(139,154,168,0.5)");
      addLine(mainChart, times, bb.lower, "rgba(139,154,168,0.8)");
    }

    if (toggles.fibonacci) {
      const levels = fibonacciLevels(candles);
      if (levels) {
        for (const lvl of levels) {
          const line = mainChart.addLineSeries({ color: "rgba(210,153,34,0.5)", lineWidth: 1, lineStyle: 2, crosshairMarkerVisible: false, lastValueVisible: true, title: `Fib ${lvl.ratio}` });
          line.setData([{ time: times[0], value: lvl.price }, { time: times[times.length - 1], value: lvl.price }]);
        }
      }
    }

    $("#rsi-container").hidden = !toggles.rsi;
    if (toggles.rsi) {
      destroyChart("rsi");
      const rsiChart = makeChart("#rsi-container", 130);
      const rsiSeries = rsiChart.addLineSeries({ color: "#58a6ff" });
      const rsiValues = rsi(closes);
      rsiSeries.setData(times.map((t, i) => rsiValues[i] !== null ? { time: t, value: rsiValues[i] } : null).filter(Boolean));
      state.charts.rsi = rsiChart;
      syncTimeScale([mainChart, rsiChart]);
    }

    $("#macd-container").hidden = !toggles.macd;
    if (toggles.macd) {
      destroyChart("macd");
      const macdChart = makeChart("#macd-container", 130);
      const { macdLine, signalLine, histogram } = macd(closes);
      const histSeries = macdChart.addHistogramSeries({});
      histSeries.setData(times.map((t, i) => histogram[i] !== null ? { time: t, value: histogram[i], color: histogram[i] >= 0 ? "#3fb950" : "#f85149" } : null).filter(Boolean));
      const macdSeries = macdChart.addLineSeries({ color: "#58a6ff" });
      macdSeries.setData(times.map((t, i) => macdLine[i] !== null ? { time: t, value: macdLine[i] } : null).filter(Boolean));
      const signalSeries = macdChart.addLineSeries({ color: "#d29922" });
      signalSeries.setData(times.map((t, i) => signalLine[i] !== null ? { time: t, value: signalLine[i] } : null).filter(Boolean));
      state.charts.macd = macdChart;
      syncTimeScale([mainChart, macdChart]);
    }

    $("#atr-container").hidden = !toggles.atr;
    if (toggles.atr) {
      destroyChart("atr");
      const atrChart = makeChart("#atr-container", 130);
      const atrSeries = atrChart.addLineSeries({ color: "#bc8cff" });
      const atrValues = atr(candles);
      atrSeries.setData(times.map((t, i) => atrValues[i] !== null ? { time: t, value: atrValues[i] } : null).filter(Boolean));
      state.charts.atr = atrChart;
      syncTimeScale([mainChart, atrChart]);
    }
  }

  function addLine(chart, times, values, color) {
    const series = chart.addLineSeries({ color, lineWidth: 2 });
    series.setData(times.map((t, i) => values[i] !== null ? { time: t, value: values[i] } : null).filter(Boolean));
    return series;
  }

  function getToggles() {
    const out = {};
    document.querySelectorAll("#indicator-toggles input[type=checkbox]").forEach((cb) => {
      out[cb.dataset.ind] = cb.checked;
    });
    return out;
  }

  const OUTPUTSIZE = 500; // chart vult altijd ~500 candles (zijkant tot zijkant), geen aparte keuze meer

  async function loadCandles() {
    const ticker = $("#ta-ticker").value.trim().toUpperCase();
    const interval = $("#ta-interval").value;
    const outputsize = OUTPUTSIZE;
    const note = $("#ta-meta-note");
    note.textContent = "Candles laden…";

    try {
      const resp = await fetch(`/api/candles?symbol=${encodeURIComponent(ticker)}&interval=${interval}&outputsize=${outputsize}`);
      const data = await resp.json();
      if (!resp.ok || data.ok === false) throw new Error(data.error || "Kon candles niet ophalen.");
      if (!data.candles || data.candles.length === 0) {
        const reason = data.meta && data.meta.error ? ` — ${data.meta.error}` : "";
        note.textContent = `Geen data voor ${ticker} (status: ${data.meta ? data.meta.status : "onbekend"}${reason}). Dit kan een tijdelijke rate-limit van Twelve Data zijn (gratis plan) — probeer over een paar minuten opnieuw.`;
        state.candles = [];
        return;
      }
      state.candles = data.candles;
      render();
      note.textContent =
        `${ticker} · ${data.candles.length} candles (${interval}) · bron: ${data.meta.source} · ` +
        `status: ${data.meta.status} · opgehaald: ${new Date(data.meta.fetchedAt).toLocaleString("nl-BE")}`;
    } catch (err) {
      note.textContent = `Fout: ${err.message}`;
    }
  }

  $("#ticker-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadCandles();
  });
  document.querySelectorAll("#indicator-toggles input[type=checkbox]").forEach((cb) => {
    cb.addEventListener("change", () => state.candles.length && render());
  });

  loadCandles();
})();
