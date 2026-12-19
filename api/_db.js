// Fase 1 — Gedeelde helper om een Neon SQL-client te krijgen.
// Alle Portfolio Management-routes gebruiken dezelfde connectie-logica,
// zodat de DATABASE_URL-check en foutafhandeling niet overal herhaald wordt.

import { neon } from "@neondatabase/serverless";

export function getSql() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is niet geconfigureerd.");
  }
  return neon(process.env.DATABASE_URL);
}

export function handleDbError(res, err) {
  console.error(err);
  const message = String(err && err.message ? err.message : err);
  const status = message.includes("DATABASE_URL") ? 500 : 500;
  return res.status(status).json({ ok: false, error: message });
}

// Kleine helper om binnenkomende getallen/strings veilig te parsen.
export function toNumber(value, fieldName) {
  const n = Number(value);
  if (value === undefined || value === null || value === "" || Number.isNaN(n)) {
    throw new Error(`Veld "${fieldName}" ontbreekt of is geen geldig getal.`);
  }
  return n;
}

export function requireString(value, fieldName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Veld "${fieldName}" ontbreekt of is leeg.`);
  }
  return value.trim();
}
