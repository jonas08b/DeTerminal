// Fase 0 — Login endpoint.
// Vergelijkt het ingevoerde wachtwoord server-side tegen process.env.APP_PASSWORD.
// Geen gebruikersbeheer/database nodig: single-user, zoals vastgelegd in Architectuuroverzicht.md.

export default function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { password } = req.body || {};
  const expected = process.env.APP_PASSWORD;

  if (!expected) {
    return res.status(500).json({ error: "APP_PASSWORD is niet geconfigureerd op de server." });
  }

  if (typeof password !== "string" || password !== expected) {
    return res.status(401).json({ error: "Onjuist wachtwoord." });
  }

  // httpOnly + secure cookie: niet via localStorage (voorkomt XSS-diefstal), 7 dagen geldig.
  const cookie = [
    "determinal_session=valid",
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Strict",
    `Max-Age=${60 * 60 * 24 * 7}`,
  ].join("; ");

  res.setHeader("Set-Cookie", cookie);
  return res.status(200).json({ ok: true });
}
