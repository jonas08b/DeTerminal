// Fase 0 — Test-cronjob.
// Doel: alleen valideren dat het cron-mechanisme werkt.
// Schedule in vercel.json: dagelijks om 06:00 UTC — Vercel Hobby-tier staat alleen
// dagelijkse cron jobs toe (max. 1x per dag per cron); uurlijkse schedules vereisen Pro.
// Schrijft een timestamp + statusregel weg naar Vercel Blob, zodat je kunt verifiëren
// dat de job daadwerkelijk draait, zonder dat er al een echte databron bij betrokken is.

import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

// Nieuwe S3-compatibele Vercel Blob-integratie: geen BLOB_READ_WRITE_TOKEN,
// maar AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_ENDPOINT_URL_S3 / AWS_REGION
// + BLOB_STORE_ID als bucketnaam. Deze env vars worden automatisch gezet door Vercel
// zodra de Blob-store aan het project is gekoppeld.
const s3 = new S3Client({
  region: process.env.AWS_REGION,
  endpoint: process.env.AWS_ENDPOINT_URL_S3,
  // forcePathStyle is meestal vereist voor S3-compatibele endpoints zoals die van Vercel Blob.
  forcePathStyle: true,
});

export default async function handler(req, res) {
  // Bescherm tegen handmatige aanroep van buitenaf (Vercel voegt dit secret-pattern
  // niet automatisch toe; je kunt evt. CRON_SECRET header-check toevoegen later).
  const payload = {
    source: "cron-test",
    fetchedAt: new Date().toISOString(),
    status: "ok",
    note: "Dummy job ter validatie van het cron-mechanisme (Fase 0). Nog geen echte databron.",
  };

  const bucket = process.env.BLOB_STORE_ID;
  const key = "cron-test/latest.json";

  if (!bucket) {
    return res.status(500).json({ ok: false, error: "BLOB_STORE_ID is niet geconfigureerd." });
  }

  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: JSON.stringify(payload, null, 2),
        ContentType: "application/json",
      })
    );
    return res.status(200).json({ ok: true, bucket, key, payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
