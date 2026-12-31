import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { asString, type SqlRow } from "./sqlite.js";

const dataDir = path.resolve("data");
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, "wealth.db"));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    email TEXT NOT NULL,
    pan_masked TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS banks (
    id TEXT PRIMARY KEY,
    bank TEXT NOT NULL,
    account_type TEXT NOT NULL,
    masked_number TEXT NOT NULL,
    ifsc TEXT NOT NULL,
    balance REAL NOT NULL,
    as_of TEXT NOT NULL,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pf (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    uan_masked TEXT NOT NULL,
    member_name TEXT NOT NULL,
    establishment TEXT NOT NULL,
    employee_balance REAL NOT NULL,
    employer_balance REAL NOT NULL,
    pension_balance REAL NOT NULL,
    as_of TEXT NOT NULL,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pf_contributions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wage_month TEXT NOT NULL,
    employee_share REAL NOT NULL,
    employer_share REAL NOT NULL,
    pension_share REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS nps (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pran_masked TEXT NOT NULL,
    cra TEXT NOT NULL,
    tier1_value REAL NOT NULL,
    tier2_value REAL NOT NULL,
    as_of TEXT NOT NULL,
    source TEXT NOT NULL,
    allocation_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schemes (
    isin TEXT PRIMARY KEY,
    scheme TEXT NOT NULL,
    scheme_type TEXT NOT NULL,
    exit_load_days INTEGER NOT NULL,
    last_nav REAL NOT NULL,
    nav_date TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mf_transactions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    folio TEXT NOT NULL,
    isin TEXT NOT NULL,
    scheme TEXT NOT NULL,
    side TEXT NOT NULL,
    units REAL NOT NULL,
    nav REAL NOT NULL,
    amount REAL NOT NULL,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mf_broker_holdings (
    id TEXT PRIMARY KEY,
    folio TEXT NOT NULL,
    isin TEXT NOT NULL,
    scheme TEXT NOT NULL,
    units REAL NOT NULL,
    average_price REAL NOT NULL,
    last_price REAL NOT NULL,
    as_of TEXT NOT NULL,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS stocks (
    id TEXT PRIMARY KEY,
    symbol TEXT NOT NULL,
    exchange TEXT NOT NULL,
    isin TEXT NOT NULL,
    name TEXT NOT NULL,
    quantity REAL NOT NULL,
    average_price REAL NOT NULL,
    last_price REAL NOT NULL,
    as_of TEXT NOT NULL,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kite_session (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    access_token TEXT NOT NULL,
    user_id TEXT,
    user_name TEXT,
    login_time TEXT
  );

  CREATE TABLE IF NOT EXISTS aa_consent (
    id TEXT PRIMARY KEY,
    vua TEXT NOT NULL,
    status TEXT NOT NULL,
    consent_url TEXT,
    fi_types TEXT NOT NULL,
    created_at TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'setu',
    account_id TEXT,
    consent_id TEXT
  );

  CREATE TABLE IF NOT EXISTS source_status (
    source TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    detail TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

ensureConsentColumns();

function ensureConsentColumns(): void {
  const consentColumns = db.prepare("PRAGMA table_info(aa_consent)").all().map((column) => asString((column as SqlRow).name));
  if (!consentColumns.includes("provider")) db.exec("ALTER TABLE aa_consent ADD COLUMN provider TEXT NOT NULL DEFAULT 'setu'");
  if (!consentColumns.includes("account_id")) db.exec("ALTER TABLE aa_consent ADD COLUMN account_id TEXT");
  if (!consentColumns.includes("consent_id")) db.exec("ALTER TABLE aa_consent ADD COLUMN consent_id TEXT");
}

export function getMeta(key: string, fallback: string | null = null): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as SqlRow | undefined;
  return row ? asString(row.value) : fallback;
}

export function setMeta(key: string, value: string): void {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
}

export function setSource(source: string, mode: string, detail: string): void {
  db.prepare(`
    INSERT INTO source_status (source, mode, detail, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(source) DO UPDATE SET mode = excluded.mode, detail = excluded.detail, updated_at = excluded.updated_at
  `).run(source, mode, detail, new Date().toISOString());
}
