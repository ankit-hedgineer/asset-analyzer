import crypto from "node:crypto";
import { db } from "./db.js";
import { assertConsentId, mobileFromVua } from "./aa-ids.js";
import { onemoneyToPayload } from "./aa-shape.js";

const ALLOWED_BASES = new Set(["https://sandbox.moneyone.in/finpro_sandbox"]);
const AA_WEB = "https://aa.sandbox.onemoney.in/";

export function onemoneyConfig() {
  const clientId = (process.env.ONEMONEY_CLIENT_ID || "").trim();
  const clientSecret = (process.env.ONEMONEY_CLIENT_SECRET || "").trim();
  const organisationId = (process.env.ONEMONEY_ORGANISATION_ID || "").trim();
  const appIdentifier = (process.env.ONEMONEY_APP_IDENTIFIER || "").trim();
  const productId = (process.env.ONEMONEY_PRODUCT_ID || "").trim();
  const base = (process.env.ONEMONEY_BASE_URL || "https://sandbox.moneyone.in/finpro_sandbox").trim().replace(/\/$/, "");
  const missing = [];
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

function headers(cfg) {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    organisationId: cfg.organisationId,
    appIdentifier: cfg.appIdentifier,
  };
}

async function post(path, body) {
  const cfg = onemoneyConfig();
  if (!cfg.configured) {
    throw new Error(`OneMoney sandbox credentials are not configured. Missing: ${cfg.missing.join(", ")}.`);
  }
  const res = await fetch(`${cfg.base}${path}`, { method: "POST", headers: headers(cfg), body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || String(json.status || "").toLowerCase() === "failure" || json.errorMsg) {
    throw new Error(json.errorMsg || json.message || `OneMoney request failed (${res.status}).`);
  }
  return json;
}

function remember(id, fields) {
  const sets = [];
  const values = [];
  for (const [key, value] of Object.entries(fields)) {
    sets.push(`${key} = ?`);
    values.push(value);
  }
  values.push(id);
  db.prepare(`UPDATE aa_consent SET ${sets.join(", ")} WHERE id = ?`).run(...values);
}

export async function createOnemoneyConsent({ vua }) {
  const cfg = onemoneyConfig();
  const mobile = mobileFromVua(vua);
  const accountId = `wealth${crypto.randomBytes(4).toString("hex")}`;
  const json = await post("/v2/requestconsent", {
    productID: cfg.productId,
    vua: `${mobile}@onemoney`,
    partyIdentifierType: "MOBILE",
    partyIdentifierValue: mobile,
    accountID: accountId,
  });
  const handle = json.data?.consent_handle || json.data?.consentHandle;
  if (!handle) throw new Error("OneMoney did not return a consent handle.");
  return {
    consentId: handle,
    status: json.data?.status || "PENDING",
    url: cfg.aaWeb,
    vua: `${mobile}@onemoney`,
    accountId,
    fiTypes: "DEPOSIT,NPS,MUTUAL_FUNDS",
  };
}

async function consentRow(consentId) {
  const id = assertConsentId(consentId);
  const row = db.prepare("SELECT id, vua, account_id, consent_id, status FROM aa_consent WHERE id = ?").get(id);
  if (!row) throw new Error("Unknown consent.");
  return row;
}

export async function onemoneyConsentStatus(consentId) {
  const cfg = onemoneyConfig();
  const row = await consentRow(consentId);
  const mobile = mobileFromVua(row.vua);
  const json = await post("/v2/getconsentslist", {
    partyIdentifierValue: mobile,
    partyIdentifierType: "MOBILE",
    productID: cfg.productId,
    accountID: row.account_id || "",
  });
  const match = (Array.isArray(json.data) ? json.data : []).find((item) => item.consentHandle === row.id || item.consentID === row.consent_id);
  const status = match?.status || row.status || "PENDING";
  remember(row.id, { status, consent_id: match?.consentID || row.consent_id || "" });
  return { consentId: row.id, status, url: cfg.aaWeb };
}

export async function fetchOnemoneyPayload(consentId) {
  const status = await onemoneyConsentStatus(consentId);
  const state = String(status.status).toUpperCase();
  if (state !== "ACTIVE" && state !== "APPROVED" && state !== "ACCEPTED") {
    throw new Error(`Consent is ${status.status}. Approve it on the OneMoney sandbox screen, then fetch again.`);
  }
  const row = await consentRow(consentId);
  const consentID = row.consent_id;
  if (!consentID) throw new Error("OneMoney has not issued a consent id yet. Approve the consent, then fetch again.");

  let lastError = "OneMoney data is not ready yet. Wait a moment and fetch again.";
  for (let i = 0; i < 8; i += 1) {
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
