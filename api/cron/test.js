// Fase 0 — Test-cronjob.
// Doel: alleen valideren dat het cron-mechanisme werkt.
// Schedule in vercel.json: dagelijks om 06:00 UTC — Vercel Hobby-tier staat alleen
// dagelijkse cron jobs toe (max. 1x per dag per cron); uurlijkse schedules vereisen Pro.
// Schrijft een timestamp + statusregel weg naar Vercel Blob, zodat je kunt verifiëren
// dat de job daadwerkelijk draait, zonder dat er al een echte databron bij betrokken is.

import { put } from "@vercel/blob";

export default async function handler(req, res) {
  // Bescherm tegen handmatige aanroep van buitenaf (Vercel voegt dit secret-pattern
  // niet automatisch toe; je kunt evt. CRON_SECRET header-check toevoegen later).
  const payload = {
    source: "cron-test",
    fetchedAt: new Date().toISOString(),
    status: "ok",
    note: "Dummy job ter validatie van het cron-mechanisme (Fase 0). Nog geen echte databron.",
  };

  try {
    const blob = await put("cron-test/latest.json", JSON.stringify(payload, null, 2), {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: false,
    });
    return res.status(200).json({ ok: true, blobUrl: blob.url, payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
