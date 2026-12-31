import { db, setSource } from "./db.js";
import { parseFiPayload } from "./aa-parse.js";

const ALLOWED_BASES = new Set(["https://fiu-sandbox.setu.co", "https://fiu.setu.co"]);
const AUTH_URL = "https://orgservice-prod.setu.co/v1/users/login";

export function aaConfig() {
  const clientId = (process.env.SETU_CLIENT_ID || "").trim();
  const clientSecret = (process.env.SETU_CLIENT_SECRET || "").trim();
  const productInstanceId = (process.env.SETU_PRODUCT_INSTANCE_ID || "").trim();
  const base = (process.env.SETU_BASE_URL || "https://fiu-sandbox.setu.co").trim().replace(/\/$/, "");
  const authMode = (process.env.SETU_AUTH_MODE || "headers").trim().toLowerCase() === "oauth" ? "oauth" : "headers";
  const missing = [];
  if (!clientId) missing.push("SETU_CLIENT_ID");
  if (!clientSecret) missing.push("SETU_CLIENT_SECRET");
  if (!productInstanceId) missing.push("SETU_PRODUCT_INSTANCE_ID");
  if (!ALLOWED_BASES.has(base)) missing.push("SETU_BASE_URL");
  return {
    configured: missing.length === 0,
    missing,
    clientId,
    clientSecret,
    productInstanceId,
    base: ALLOWED_BASES.has(base) ? base : "",
    authMode,
  };
}

let cachedToken = null;
let cachedUntil = 0;

async function authHeaders() {
  const cfg = aaConfig();
  if (!cfg.configured) {
    throw new Error(`Account Aggregator credentials are not configured. Missing: ${cfg.missing.join(", ")}.`);
  }
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "x-product-instance-id": cfg.productInstanceId,
  };
  if (cfg.authMode === "headers") {
    headers["x-client-id"] = cfg.clientId;
    headers["x-client-secret"] = cfg.clientSecret;
    return headers;
  }
  if (cachedToken && Date.now() < cachedUntil - 60000) {
    headers.Authorization = `Bearer ${cachedToken}`;
    return headers;
  }
  const res = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ clientID: cfg.clientId, secret: cfg.clientSecret, grant_type: "client_credentials" }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Error("Setu sign-in failed. Check SETU_CLIENT_ID and SETU_CLIENT_SECRET.");
  cachedToken = json.access_token;
  cachedUntil = Date.now() + (Number(json.expires_in) || 900) * 1000;
  headers.Authorization = `Bearer ${cachedToken}`;
  return headers;
}

function assertVua(vua) {
  const value = String(vua || "").trim();
  if (!/^[0-9]{10}(@[a-z0-9.-]+)?$/i.test(value)) {
    throw new Error("Enter a 10-digit mobile number, optionally with an AA handle such as @onemoney.");
  }
  return value;
}

function assertConsentId(consentId) {
  const id = String(consentId || "");
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new Error("Unknown consent.");
  return id;
}

export async function createConsent({ vua, redirectUrl }) {
  const cfg = aaConfig();
  const headers = await authHeaders();
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const payload = {
    consentDuration: { unit: "MONTH", value: "6" },
    vua: assertVua(vua),
    dataRange: { from: from.toISOString(), to: to.toISOString() },
    context: [],
    fetchType: "ONETIME",
    purpose: {
      code: "101",
      refUri: "https://api.rebit.org.in/aa/purpose/101.xml",
      text: "Wealth management service",
      Category: { type: "Personal Finance" },
    },
    consentTypes: ["TRANSACTIONS", "PROFILE", "SUMMARY"],
    fiTypes: ["DEPOSIT", "NPS", "MUTUAL_FUNDS"],
    redirectUrl,
  };
  const res = await fetch(`${cfg.base}/v2/consents`, { method: "POST", headers, body: JSON.stringify(payload) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.id) {
    throw new Error(json.errorMsg || json.message || `Could not create Account Aggregator consent (${res.status}).`);
  }
  db.prepare(`
    INSERT INTO aa_consent (id, vua, status, consent_url, fi_types, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(json.id, payload.vua, json.status || "PENDING", json.url || "", payload.fiTypes.join(","), new Date().toISOString());
  return { consentId: json.id, status: json.status || "PENDING", url: json.url || "" };
}

export async function consentStatus(consentId) {
  const cfg = aaConfig();
  const headers = await authHeaders();
  const id = assertConsentId(consentId);
  const res = await fetch(`${cfg.base}/v2/consents/${encodeURIComponent(id)}`, { headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.errorMsg || json.message || "Could not read consent status.");
  db.prepare("UPDATE aa_consent SET status = ? WHERE id = ?").run(json.status || "PENDING", id);
  return { consentId: id, status: json.status || "PENDING", url: json.url || "" };
}

export async function fetchConsentData(consentId) {
  const cfg = aaConfig();
  const headers = await authHeaders();
  const status = await consentStatus(consentId);
  const state = String(status.status).toUpperCase();
  if (state !== "ACTIVE" && state !== "APPROVED") {
    throw new Error(`Consent is ${status.status}. Approve it in the Account Aggregator screen first.`);
  }
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const created = await fetch(`${cfg.base}/v2/sessions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      consentId: status.consentId,
      dataRange: { from: from.toISOString(), to: to.toISOString() },
      format: "json",
    }),
  });
  const session = await created.json().catch(() => ({}));
  if (!created.ok || !session.id) {
    throw new Error(session.errorMsg || "Could not start the Account Aggregator data session.");
  }

  let payload = session;
  for (let i = 0; i < 12; i += 1) {
    const res = await fetch(`${cfg.base}/v2/sessions/${encodeURIComponent(session.id)}`, { headers });
    payload = await res.json().catch(() => ({}));
    const combined = String(payload.status || "").toUpperCase();
    if (combined === "COMPLETED" || combined === "PARTIAL" || combined === "FAILED" || combined === "EXPIRED") break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  const combined = String(payload.status || "").toUpperCase();
  if (combined !== "COMPLETED" && combined !== "PARTIAL") {
    throw new Error("Account Aggregator data is not ready yet. Wait a moment and fetch again.");
  }
  return applyFiPayload(payload);
}

function exitLoadDays(schemeType) {
  if (schemeType === "elss") return 0;
  if (schemeType === "liquid") return 7;
  if (schemeType === "debt") return 90;
  return 365;
}

function rememberHolder(name) {
  const current = db.prepare("SELECT name FROM profile WHERE id = 1").get();
  if (!name || !current) return;
  if (current.name === "Meera Iyer") {
    db.prepare("UPDATE profile SET name = ?, city = ? WHERE id = 1").run(name.slice(0, 80), "India");
  }
}

export function applyFiPayload(payload) {
  const parsed = parseFiPayload(payload);
  const today = new Date().toISOString().slice(0, 10);
  const kiteHoldings = db.prepare("SELECT COUNT(*) AS n FROM mf_broker_holdings WHERE source = 'kite'").get().n;

  db.exec("BEGIN");
  try {
    if (parsed.deposits.length) {
      db.prepare("DELETE FROM banks WHERE source = 'demo' OR source = 'aa'").run();
      const stmt = db.prepare(`
        INSERT INTO banks (id, bank, account_type, masked_number, ifsc, balance, as_of, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'aa')
      `);
      for (const row of parsed.deposits) {
        stmt.run(row.id, row.bank, row.accountType, row.maskedNumber, row.ifsc, row.balance, row.asOf || today);
        rememberHolder(row.holderName);
      }
    }

    if (parsed.nps.length) {
      const row = parsed.nps[0];
      db.prepare(`
        UPDATE nps SET pran_masked = ?, cra = ?, tier1_value = ?, tier2_value = ?, as_of = ?, source = 'aa', allocation_json = ?
        WHERE id = 1
      `).run(row.pranMasked, row.cra, row.tier1Value, row.tier2Value, row.asOf || today, JSON.stringify(row.allocation));
      rememberHolder(row.holderName);
    }

    const transactions = parsed.mutualFunds.flatMap((block) => block.transactions);
    const holdings = parsed.mutualFunds.flatMap((block) => block.holdings);
    if (transactions.length) {
      db.prepare("DELETE FROM mf_transactions WHERE source = 'demo' OR source = 'aa'").run();
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aa')
      `);
      const schemeStmt = db.prepare(`
        INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(isin) DO UPDATE SET
          scheme = excluded.scheme,
          last_nav = CASE WHEN excluded.last_nav > 0 THEN excluded.last_nav ELSE schemes.last_nav END,
          nav_date = CASE WHEN excluded.nav_date != '' THEN excluded.nav_date ELSE schemes.nav_date END
      `);
      for (const tx of transactions) {
        stmt.run(tx.id, tx.date, tx.folio, tx.isin, tx.scheme, tx.side, tx.units, tx.nav, tx.amount);
        if (tx.isin) schemeStmt.run(tx.isin, tx.scheme, tx.schemeType, exitLoadDays(tx.schemeType), tx.nav, tx.date);
      }
    }

    if (holdings.length && !kiteHoldings) {
      db.prepare("DELETE FROM mf_broker_holdings WHERE source = 'aa' OR source = 'demo'").run();
      const stmt = db.prepare(`
        INSERT INTO mf_broker_holdings (id, folio, isin, scheme, units, average_price, last_price, as_of, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aa')
      `);
      for (const holding of holdings) {
        if (!holding.isin) continue;
        stmt.run(
          `${holding.folio}:${holding.isin}`,
          holding.folio,
          holding.isin,
          holding.scheme,
          holding.units,
          holding.nav,
          holding.nav,
          holding.navDate || today,
        );
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  if (parsed.deposits.length) setSource("banks", "live", "Account Aggregator deposit consent via Setu");
  if (parsed.nps.length) setSource("nps", "live", "Account Aggregator NPS consent via Setu");
  if (parsed.mutualFunds.some((block) => block.transactions.length)) {
    setSource("mf-transactions", "live", "Account Aggregator mutual-fund transactions via Setu");
  }
  if (!kiteHoldings && parsed.mutualFunds.some((block) => block.holdings.length)) {
    setSource("mutual-funds", "live", "Account Aggregator mutual-fund holdings via Setu");
  }

  return {
    banks: parsed.deposits.length,
    nps: parsed.nps.length,
    mutualFundTransactions: parsed.mutualFunds.reduce((sum, block) => sum + block.transactions.length, 0),
    mutualFundHoldings: parsed.mutualFunds.reduce((sum, block) => sum + block.holdings.length, 0),
    accountsSeen: parsed.accountsSeen,
    rawStatus: payload.status || null,
  };
}

export function latestConsent() {
  return db.prepare("SELECT id, vua, status, consent_url, fi_types, created_at FROM aa_consent ORDER BY created_at DESC LIMIT 1").get() || null;
}
