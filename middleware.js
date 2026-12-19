// Fase 0 — Edge Middleware voor single-user authenticatie.
// Draait op elk request (behalve de paden in `matcher` hieronder die zijn uitgesloten).
// Werkt zonder Next.js: Vercel Edge Middleware is framework-onafhankelijk.

export const config = {
  matcher: [
    /*
     * Match alles BEHALVE:
     * - /index.html (loginpagina zelf)
     * - /api/login (de login-endpoint)
     * - /css, /js, /favicon, afbeeldingen (statische assets)
     */
    "/((?!index.html|api/login|css/|js/|favicon.ico|assets/).*)",
  ],
};

export default function middleware(request) {
  const cookie = request.headers.get("cookie") || "";
  const authenticated = cookie
    .split(";")
    .map((c) => c.trim())
    .some((c) => c.startsWith("determinal_session=valid"));

  if (!authenticated) {
    const loginUrl = new URL("/index.html", request.url);
    return Response.redirect(loginUrl, 302);
  }

  // Ingelogd: request doorlaten.
  return undefined;
}
