import crypto from "node:crypto";
import { db } from "./db.js";
import { readEnv } from "./env.js";
import { assertConsentId, mobileFromVua } from "./aa-ids.js";
import { onemoneyToPayload } from "./aa-shape.js";
import { asRecord, jsonText, readJson } from "./json.js";
import { asString, type SqlRow } from "./sqlite.js";

const ALLOWED_BASES = new Set(["https://sandbox.moneyone.in/finpro_sandbox"]);
const AA_WEB = "https://aa.sandbox.onemoney.in/";

export interface OnemoneyConfig {
  id: "onemoney";
  label: string;
  sandbox: true;
  configured: boolean;
  missing: string[];
  clientId: string;
  clientSecret: string;
  organisationId: string;
  appIdentifier: string;
  productId: string;
  base: string;
  aaWeb: string;
}

export function onemoneyConfig(): OnemoneyConfig {
  const clientId = readEnv("ONEMONEY_CLIENT_ID");
  const clientSecret = readEnv("ONEMONEY_CLIENT_SECRET");
  const organisationId = readEnv("ONEMONEY_ORGANISATION_ID");
  const appIdentifier = readEnv("ONEMONEY_APP_IDENTIFIER");
  const productId = readEnv("ONEMONEY_PRODUCT_ID");
  const base = (process.env.ONEMONEY_BASE_URL || "https://sandbox.moneyone.in/finpro_sandbox").trim().replace(/\/$/, "");
  const missing: string[] = [];
  if (!clientId) missing.push("ONEMONEY_CLIENT_ID");
  if (!clientSecret) missing.push("ONEMONEY_CLIENT_SECRET");
  if (!organisationId) missing.push("ONEMONEY_ORGANISATION_ID");
  if (!appIdentifier) missing.push("ONEMONEY_APP_IDENTIFIER");
  if (!productId) missing.push("ONEMONEY_PRODUCT_ID");
  if (!ALLOWED_BASES.has(base)) missing.push("ONEMONEY_BASE_URL");
  return {
    id: "onemoney",
    label: "OneMoney sandbox",
    sandbox: true,
    configured: missing.length === 0,
    missing,
    clientId,
    clientSecret,
    organisationId,
    appIdentifier,
    productId,
    base: ALLOWED_BASES.has(base) ? base : "",
    aaWeb: AA_WEB,
  };
}

function requestHeaders(config: OnemoneyConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    organisationId: config.organisationId,
    appIdentifier: config.appIdentifier,
  };
}

async function post(path: string, body: unknown): Promise<Record<string, unknown>> {
  const config = onemoneyConfig();
  if (!config.configured) {
    throw new Error(`OneMoney sandbox credentials are not configured. Missing: ${config.missing.join(", ")}.`);
  }
  const response = await fetch(`${config.base}${path}`, {
    method: "POST",
    headers: requestHeaders(config),
    body: JSON.stringify(body),
  });
  const json = await readJson(response);
  if (!response.ok || String(json.status || "").toLowerCase() === "failure" || json.errorMsg) {
    throw new Error(jsonText(json.errorMsg || json.message) || `OneMoney request failed (${response.status}).`);
  }
  return json;
}

function rememberConsent(id: string, fields: Record<string, string>): void {
  const assignments: string[] = [];
  const values: string[] = [];
  for (const [column, value] of Object.entries(fields)) {
    assignments.push(`${column} = ?`);
    values.push(value);
  }
  values.push(id);
  db.prepare(`UPDATE aa_consent SET ${assignments.join(", ")} WHERE id = ?`).run(...values);
}

export async function createOnemoneyConsent(input: { vua: unknown }) {
  const config = onemoneyConfig();
  const mobile = mobileFromVua(input.vua);
  const accountId = `wealth${crypto.randomBytes(4).toString("hex")}`;
  const json = await post("/v2/requestconsent", {
    productID: config.productId,
    vua: `${mobile}@onemoney`,
    partyIdentifierType: "MOBILE",
    partyIdentifierValue: mobile,
    accountID: accountId,
  });
  const data = asRecord(json.data);
  const handle = data.consent_handle || data.consentHandle;
  if (!handle) throw new Error("OneMoney did not return a consent handle.");
  return {
    consentId: String(handle),
    status: jsonText(data.status) || "PENDING",
    url: config.aaWeb,
    vua: `${mobile}@onemoney`,
    accountId,
    fiTypes: "DEPOSIT,NPS,MUTUAL_FUNDS",
  };
}

function consentRow(consentId: unknown) {
  const id = assertConsentId(consentId);
  const row = db.prepare("SELECT id, vua, account_id, consent_id, status FROM aa_consent WHERE id = ?").get(id) as SqlRow | undefined;
  if (!row) throw new Error("Unknown consent.");
  return {
    id: asString(row.id),
    vua: asString(row.vua),
    account_id: row.account_id == null ? "" : asString(row.account_id),
    consent_id: row.consent_id == null ? "" : asString(row.consent_id),
    status: asString(row.status),
  };
}

export async function onemoneyConsentStatus(consentId: unknown) {
  const config = onemoneyConfig();
  const row = consentRow(consentId);
  const mobile = mobileFromVua(row.vua);
  const json = await post("/v2/getconsentslist", {
    partyIdentifierValue: mobile,
    partyIdentifierType: "MOBILE",
    productID: config.productId,
    accountID: row.account_id || "",
  });
  const match = (Array.isArray(json.data) ? json.data : [])
    .map((item) => asRecord(item))
    .find((item) => item.consentHandle === row.id || item.consentID === row.consent_id);
  const status = jsonText(match?.status) || row.status || "PENDING";
  rememberConsent(row.id, { status, consent_id: jsonText(match?.consentID) || row.consent_id || "" });
  return { consentId: row.id, status, url: config.aaWeb };
}

export async function fetchOnemoneyPayload(consentId: unknown) {
  const status = await onemoneyConsentStatus(consentId);
  const state = String(status.status).toUpperCase();
  if (state !== "ACTIVE" && state !== "APPROVED" && state !== "ACCEPTED") {
    throw new Error(`Consent is ${status.status}. Approve it on the OneMoney sandbox screen, then fetch again.`);
  }
  const row = consentRow(consentId);
  const consentID = row.consent_id;
  if (!consentID) throw new Error("OneMoney has not issued a consent id yet. Approve the consent, then fetch again.");
  return waitForOnemoneyData(consentID);
}

async function waitForOnemoneyData(consentID: string) {
  let lastError = "OneMoney data is not ready yet. Wait a moment and fetch again.";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const json = await post("/getallfidata", { consentID });
      const payload = onemoneyToPayload(json);
      if (payload.fips.length) return payload;
      lastError = "OneMoney returned no linked accounts yet. Link the sandbox accounts, then fetch again.";
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      if (!/not ready|not available|pending/i.test(lastError)) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(lastError);
}
