// Fase 0 — Test-cronjob.
// Doel: alleen valideren dat het cron-mechanisme werkt.
// Schedule in vercel.json: dagelijks om 06:00 UTC — Vercel Hobby-tier staat alleen
// dagelijkse cron jobs toe (max. 1x per dag per cron); uurlijkse schedules vereisen Pro.
// Schrijft een timestamp + statusregel weg naar Vercel Blob, zodat je kunt verifiëren
// dat de job daadwerkelijk draait, zonder dat er al een echte databron bij betrokken is.

import { put } from "@vercel/blob";

// Vercel's nieuwe Blob-integratie (zichtbaar aan BLOB_STORE_ID, geen losse
// BLOB_READ_WRITE_TOKEN) werkt via OIDC: Vercel injecteert automatisch een
// VERCEL_OIDC_TOKEN in elke Function-runtime, en het @vercel/blob-SDK combineert
// die zelf met BLOB_STORE_ID om te authenticeren. Geen handmatige config nodig,
// zolang "Automatically expose System Environment Variables" aanstaat voor dit
// project (Project Settings → Environment Variables).
//
// LET OP voor latere fases: deze Blob store is ingesteld als "private" (niet
// publiek benaderbaar via een directe URL). Elke toekomstige put()-aanroep in
// dit project (macro-data, koersdata, nieuws, enz.) moet dus ook access: "private"
// gebruiken, anders krijg je dezelfde foutmelding. Dit past bovendien bij sectie 13
// van Concept_DeTerminal.md: alle data is standaard privé, geen publieke distributie.

export default async function handler(req, res) {
  const payload = {
    source: "cron-test",
    fetchedAt: new Date().toISOString(),
    status: "ok",
    note: "Dummy job ter validatie van het cron-mechanisme (Fase 0). Nog geen echte databron.",
  };

  if (!process.env.BLOB_STORE_ID) {
    return res.status(500).json({ ok: false, error: "BLOB_STORE_ID is niet geconfigureerd." });
  }

  try {
    const blob = await put("cron-test/latest.json", JSON.stringify(payload, null, 2), {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: false,
    });
    return res.status(200).json({ ok: true, blobUrl: blob.url, payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
