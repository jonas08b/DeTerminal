document.getElementById("logout-btn")?.addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  window.location.href = "/index.html";
});

// Simpele check: haalt het resultaat van de dummy cron-job op (Vercel Blob)
// zodat je op het dashboard kunt zien of het cron-mechanisme daadwerkelijk draait.
// Pas de blob-URL/host aan zodra je het echte Vercel Blob store-domein kent.
(async () => {
  const statusEl = document.getElementById("cron-status");
  if (!statusEl) return;

  try {
    // Deze route bestaat nog niet als losse endpoint in Fase 0 — hier alvast
    // een placeholder-aanroep die je in Fase 1+ kunt vervangen door een
    // echte /api/status endpoint die de laatste blob-timestamp teruggeeft.
    statusEl.textContent =
      "Cron-mechanisme: roep handmatig /api/cron/test aan (of wacht op de dagelijkse trigger om 06:00 UTC) " +
      "en controleer het resultaat in je Vercel Blob store onder cron-test/latest.json.";
  } catch (err) {
    statusEl.textContent = "Kon cron-status niet ophalen.";
  }
})();
