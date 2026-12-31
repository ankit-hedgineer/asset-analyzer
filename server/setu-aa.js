import { db } from "./db.js";
import { assertConsentId, assertMobileVua } from "./aa-ids.js";

const ALLOWED_BASES = new Set(["https://fiu-sandbox.setu.co", "https://fiu.setu.co"]);
const AUTH_URL = "https://orgservice-prod.setu.co/v1/users/login";

export function setuConfig() {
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
    id: "setu",
    label: "Setu",
    sandbox: base !== "https://fiu.setu.co",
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
  const cfg = setuConfig();
  if (!cfg.configured) {
    throw new Error(`Setu credentials are not configured. Missing: ${cfg.missing.join(", ")}.`);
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

export async function createSetuConsent({ vua, redirectUrl }) {
  const cfg = setuConfig();
  const headers = await authHeaders();
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const payload = {
    consentDuration: { unit: "MONTH", value: "6" },
    vua: assertMobileVua(vua),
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
  return {
    consentId: json.id,
    status: json.status || "PENDING",
    url: json.url || "",
    vua: payload.vua,
    accountId: "",
    fiTypes: payload.fiTypes.join(","),
  };
}

export async function setuConsentStatus(consentId) {
  const cfg = setuConfig();
  const headers = await authHeaders();
  const id = assertConsentId(consentId);
  const res = await fetch(`${cfg.base}/v2/consents/${encodeURIComponent(id)}`, { headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.errorMsg || json.message || "Could not read consent status.");
  db.prepare("UPDATE aa_consent SET status = ? WHERE id = ?").run(json.status || "PENDING", id);
  return { consentId: id, status: json.status || "PENDING", url: json.url || "" };
}

export async function fetchSetuPayload(consentId) {
  const cfg = setuConfig();
  const headers = await authHeaders();
  const status = await setuConsentStatus(consentId);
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
  return payload;
}
