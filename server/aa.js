import { db, setSource } from "./db.js";
import { roundMoney } from "./tenure.js";

const ALLOWED_BASES = new Set(["https://fiu-sandbox.setu.co", "https://fiu.setu.co"]);
const AUTH_URL = "https://orgservice-prod.setu.co/v1/users/login";

export function aaConfig() {
  const clientId = (process.env.SETU_CLIENT_ID || "").trim();
  const clientSecret = (process.env.SETU_CLIENT_SECRET || "").trim();
  const productInstanceId = (process.env.SETU_PRODUCT_INSTANCE_ID || "").trim();
  const base = (process.env.SETU_BASE_URL || "https://fiu-sandbox.setu.co").trim().replace(/\/$/, "");
  const authMode = (process.env.SETU_AUTH_MODE || "headers").trim().toLowerCase() === "oauth" ? "oauth" : "headers";
  const baseAllowed = ALLOWED_BASES.has(base);
  return {
    configured: Boolean(clientId && clientSecret && productInstanceId && baseAllowed),
    clientId,
    clientSecret,
    productInstanceId,
    base,
    authMode,
    baseAllowed,
  };
}

let cachedToken = null;
let cachedUntil = 0;

async function authHeaders() {
  const cfg = aaConfig();
  if (!cfg.configured) throw new Error("Account Aggregator credentials are not configured.");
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
  if (!res.ok || !json.access_token) throw new Error("Setu sign-in failed. Check the client id and secret.");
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

export async function createConsent({ vua, redirectUrl }) {
  const cfg = aaConfig();
  const headers = await authHeaders();
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 2);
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
  const id = String(consentId || "");
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new Error("Unknown consent.");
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
  from.setUTCFullYear(from.getUTCFullYear() - 2);
  const created = await fetch(`${cfg.base}/v2/sessions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      consentId,
      dataRange: { from: from.toISOString(), to: to.toISOString() },
      format: "json",
    }),
  });
  const session = await created.json().catch(() => ({}));
  if (!created.ok || !session.id) throw new Error(session.errorMsg || "Could not start the Account Aggregator data session.");

  let payload = session;
  for (let i = 0; i < 6; i += 1) {
    const res = await fetch(`${cfg.base}/v2/sessions/${encodeURIComponent(session.id)}`, { headers });
    payload = await res.json().catch(() => ({}));
    const combined = String(payload.status || "").toUpperCase();
    if (combined === "COMPLETED" || combined === "PARTIAL") break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return applyFiPayload(payload);
}

function accountsFrom(payload) {
  const out = [];
  const blocks = payload?.fips || payload?.payload || payload?.data || [];
  const list = Array.isArray(blocks) ? blocks : [];
  for (const block of list) {
    const accounts = block.accounts || block.Accounts || [];
    for (const account of Array.isArray(accounts) ? accounts : []) out.push(account);
    if (block.fiType || block.FIType || block.summary || block.Summary) out.push(block);
  }
  return out;
}

function applyFiPayload(payload) {
  const accounts = accountsFrom(payload);
  let banks = 0;
  let nps = 0;
  let mfTx = 0;
  const today = new Date().toISOString().slice(0, 10);

  db.exec("BEGIN");
  try {
    for (const account of accounts) {
      const fiType = String(account.fiType || account.FIType || account.type || "").toUpperCase();
      const summary = account.summary || account.Summary || account.data?.summary || {};
      const profile = account.profile || account.Profile || {};
      if (fiType === "DEPOSIT" || summary.currentBalance != null || summary.CurrentBalance != null) {
        const balance = Number(summary.currentBalance ?? summary.CurrentBalance ?? summary.balance);
        if (!Number.isFinite(balance)) continue;
        const masked = String(account.maskedAccNumber || account.maskedAccountNumber || summary.maskedAccNumber || "XXXX");
        const bank = String(account.fipName || account.fipId || profile.bank || "Bank");
        const id = `aa-${masked}-${bank}`.slice(0, 80);
        db.prepare("DELETE FROM banks WHERE source = 'demo'").run();
        db.prepare(`
          INSERT INTO banks (id, bank, account_type, masked_number, ifsc, balance, as_of, source)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'aa')
          ON CONFLICT(id) DO UPDATE SET balance = excluded.balance, as_of = excluded.as_of, source = 'aa'
        `).run(id, bank, String(summary.type || summary.accountType || "Savings"), masked, String(summary.ifsc || summary.ifscCode || ""), balance, today);
        banks += 1;
      }
      if (fiType === "NPS" || summary.tier1Value != null || summary.currentValue != null && fiType.includes("NPS")) {
        const tier1 = Number(summary.tier1Value ?? summary.currentValue ?? summary.CurrentValue);
        const tier2 = Number(summary.tier2Value ?? 0) || 0;
        if (!Number.isFinite(tier1)) continue;
        db.prepare(`
          UPDATE nps SET tier1_value = ?, tier2_value = ?, as_of = ?, source = 'aa', cra = ?
          WHERE id = 1
        `).run(tier1, tier2, today, String(account.fipName || "CRA"));
        nps += 1;
      }
      const txns = account.transactions?.transaction || account.Transactions?.Transaction || account.transactions || [];
      if (Array.isArray(txns) && (fiType === "MUTUAL_FUNDS" || fiType === "MUTUALFUNDS")) {
        const stmt = db.prepare(`
          INSERT OR IGNORE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aa')
        `);
        for (const tx of txns) {
          const date = String(tx.transactionDate || tx.date || "").slice(0, 10);
          const units = Number(tx.units || tx.quantity);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(units) || units <= 0) continue;
          const side = String(tx.type || tx.transactionType || "BUY").toUpperCase().includes("RED") ? "SELL" : "BUY";
          stmt.run(
            `aa-${tx.txnId || tx.id || `${date}-${units}`}`,
            date,
            String(tx.folioNo || tx.folio || ""),
            String(tx.isin || ""),
            String(tx.schemeName || tx.scheme || "Mutual fund"),
            side,
            units,
            Number(tx.nav || tx.purchasePrice) || 0,
            Number(tx.amount) || 0,
          );
          mfTx += 1;
        }
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  if (banks) setSource("banks", "live", "Account Aggregator deposit consent via Setu");
  if (nps) setSource("nps", "live", "Account Aggregator NPS consent via Setu");
  if (mfTx) setSource("mf-transactions", "live", "Account Aggregator mutual-fund transactions via Setu");

  return { banks, nps, mutualFundTransactions: mfTx, accountsSeen: accounts.length, rawStatus: payload.status || null };
}

export function latestConsent() {
  return db.prepare("SELECT id, vua, status, consent_url, fi_types, created_at FROM aa_consent ORDER BY created_at DESC LIMIT 1").get() || null;
}

export function maskMoney(n) {
  return roundMoney(n);
}
