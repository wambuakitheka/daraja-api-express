import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, timingSafeEqual } from "node:crypto";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const SANDBOX = "https://sandbox.safaricom.co.ke";

export function readConfig() {
  const local = join(ROOT, "config.local.json");
  const value = JSON.parse(readFileSync(existsSync(local) ? local :
    join(ROOT, "config.example.json"), "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid local configuration.");
  return value;
}

export function validOrigin(value) {
  if (typeof value !== "string" || /\s/.test(value)) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password &&
      !u.port && !u.search && !u.hash && u.pathname === "/" &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(u.hostname) &&
      /[a-z]/i.test(u.hostname);
  } catch { return false; }
}

export function validCredentials(c) {
  return ["consumer_key", "consumer_secret", "passkey"].every(k =>
    typeof c[k] === "string" && /^[!-~]+$/.test(c[k])) &&
    typeof c.shortcode === "string" && /^[0-9]{5,7}$/.test(c.shortcode);
}

export const configured = c => validCredentials(c) && validOrigin(c.callback_base);

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function normalizePhone(value) {
  if (typeof value !== "string") throw new InputError("Enter a Kenyan mobile number.");
  let phone = value.replace(/[\s-]/g, "").replace(/^\+/, "");
  if (phone.startsWith("0")) phone = "254" + phone.slice(1);
  if (!/^254[17][0-9]{8}$/.test(phone))
    throw new InputError("Enter a valid Kenyan mobile number.");
  return phone;
}

export function normalizeAmount(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1000)
    throw new InputError("Enter a whole KES amount from 1 to 1,000.");
  return value;
}

export function resultCode(value) {
  if (typeof value === "string" && /^-?[0-9]{1,9}$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= -2147483648 && value <= 2147483647
    ? value : null;
}

export const validId = value => typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
export const callbackToken = () => randomBytes(32).toString("hex");
export const validToken = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export const validProviderId = value => typeof value === "string" && value.length > 0 && value.length <= 200;
export const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
export const now = () => new Date().toISOString();

export function validCsrf(cookie, token, origin, host, fetchSite) {
  return validToken(cookie) && validToken(token) &&
    origin === "http://" + host && fetchSite !== "cross-site" &&
    timingSafeEqual(Buffer.from(cookie), Buffer.from(token));
}

export function openDatabase(filename = join(ROOT, "data", "payments.sqlite3")) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 10000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      callback_token TEXT NOT NULL UNIQUE,
      reference TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000),
      status TEXT NOT NULL CHECK(status IN ('submitting','pending','unknown','confirmed')),
      merchant_request_id TEXT,
      checkout_request_id TEXT UNIQUE,
      callback_code INTEGER,
      callback_received_at TEXT,
      reported_receipt TEXT,
      query_result_code INTEGER,
      last_queried_at TEXT,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payment_status_idx ON payments(status, created_at);
  `);
  return db;
}
