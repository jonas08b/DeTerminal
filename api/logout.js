// Fase 0 — Logout endpoint: verwijdert de sessie-cookie.

export default function handler(req, res) {
  res.setHeader(
    "Set-Cookie",
    "determinal_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"
  );
  return res.status(200).json({ ok: true });
}
