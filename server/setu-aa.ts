import { db } from "./db.js";
import { readEnv } from "./env.js";
import { assertConsentId, assertMobileVua } from "./aa-ids.js";
import { jsonText, readJson } from "./json.js";

const ALLOWED_BASES = new Set(["https://fiu-sandbox.setu.co", "https://fiu.setu.co"]);
const AUTH_URL = "https://orgservice-prod.setu.co/v1/users/login";

export interface SetuConfig {
  id: "setu";
  label: string;
  sandbox: boolean;
  configured: boolean;
  missing: string[];
  clientId: string;
  clientSecret: string;
  productInstanceId: string;
  base: string;
  authMode: "headers" | "oauth";
}

export function setuConfig(): SetuConfig {
  const clientId = readEnv("SETU_CLIENT_ID");
  const clientSecret = readEnv("SETU_CLIENT_SECRET");
  const productInstanceId = readEnv("SETU_PRODUCT_INSTANCE_ID");
  const base = (process.env.SETU_BASE_URL || "https://fiu-sandbox.setu.co").trim().replace(/\/$/, "");
  const authMode = readEnv("SETU_AUTH_MODE").toLowerCase() === "oauth" || (process.env.SETU_AUTH_MODE || "headers").trim().toLowerCase() === "oauth" ? "oauth" : "headers";
  const missing: string[] = [];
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

let cachedToken: string | null = null;
let cachedUntil = 0;

async function authHeaders(): Promise<Record<string, string>> {
  const config = setuConfig();
  if (!config.configured) {
    throw new Error(`Setu credentials are not configured. Missing: ${config.missing.join(", ")}.`);
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "x-product-instance-id": config.productInstanceId,
  };
  if (config.authMode === "headers") {
    headers["x-client-id"] = config.clientId;
    headers["x-client-secret"] = config.clientSecret;
    return headers;
  }
  headers.Authorization = `Bearer ${await oauthToken(config)}`;
  return headers;
}

async function oauthToken(config: SetuConfig): Promise<string> {
  if (cachedToken && Date.now() < cachedUntil - 60000) return cachedToken;
  const response = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ clientID: config.clientId, secret: config.clientSecret, grant_type: "client_credentials" }),
  });
  const json = await readJson(response);
  if (!response.ok || !json.access_token) throw new Error("Setu sign-in failed. Check SETU_CLIENT_ID and SETU_CLIENT_SECRET.");
  cachedToken = String(json.access_token);
  cachedUntil = Date.now() + (Number(json.expires_in) || 900) * 1000;
  return cachedToken;
}

export async function createSetuConsent(input: { vua: unknown; redirectUrl: string }) {
  const config = setuConfig();
  const headers = await authHeaders();
  const payload = setuConsentPayload(input.vua, input.redirectUrl);
  const response = await fetch(`${config.base}/v2/consents`, { method: "POST", headers, body: JSON.stringify(payload) });
  const json = await readJson(response);
  if (!response.ok || !json.id) {
    throw new Error(jsonText(json.errorMsg || json.message) || `Could not create Account Aggregator consent (${response.status}).`);
  }
  return {
    consentId: String(json.id),
    status: jsonText(json.status) || "PENDING",
    url: jsonText(json.url),
    vua: payload.vua,
    accountId: "",
    fiTypes: payload.fiTypes.join(","),
  };
}

function setuConsentPayload(vua: unknown, redirectUrl: string) {
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  return {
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
}

export async function setuConsentStatus(consentId: unknown) {
  const config = setuConfig();
  const headers = await authHeaders();
  const id = assertConsentId(consentId);
  const response = await fetch(`${config.base}/v2/consents/${encodeURIComponent(id)}`, { headers });
  const json = await readJson(response);
  if (!response.ok) throw new Error(jsonText(json.errorMsg || json.message) || "Could not read consent status.");
  db.prepare("UPDATE aa_consent SET status = ? WHERE id = ?").run(jsonText(json.status) || "PENDING", id);
  return { consentId: id, status: jsonText(json.status) || "PENDING", url: jsonText(json.url) };
}

export async function fetchSetuPayload(consentId: unknown) {
  const config = setuConfig();
  const headers = await authHeaders();
  const status = await setuConsentStatus(consentId);
  const state = String(status.status).toUpperCase();
  if (state !== "ACTIVE" && state !== "APPROVED") {
    throw new Error(`Consent is ${status.status}. Approve it in the Account Aggregator screen first.`);
  }
  const session = await startSetuSession(config.base, headers, status.consentId);
  const payload = await waitForSetuSession(config.base, headers, session);
  const combined = String(payload.status || "").toUpperCase();
  if (combined !== "COMPLETED" && combined !== "PARTIAL") {
    throw new Error("Account Aggregator data is not ready yet. Wait a moment and fetch again.");
  }
  return payload;
}

async function startSetuSession(base: string, headers: Record<string, string>, consentId: string) {
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const created = await fetch(`${base}/v2/sessions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      consentId,
      dataRange: { from: from.toISOString(), to: to.toISOString() },
      format: "json",
    }),
  });
  const session = await readJson(created);
  if (!created.ok || !session.id) {
    throw new Error(jsonText(session.errorMsg) || "Could not start the Account Aggregator data session.");
  }
  return session;
}

async function waitForSetuSession(base: string, headers: Record<string, string>, session: Record<string, unknown>) {
  let payload = session;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const response = await fetch(`${base}/v2/sessions/${encodeURIComponent(String(session.id))}`, { headers });
    payload = await readJson(response);
    const combined = String(payload.status || "").toUpperCase();
    if (combined === "COMPLETED" || combined === "PARTIAL" || combined === "FAILED" || combined === "EXPIRED") break;
    await delay(1500);
  }
  return payload;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
