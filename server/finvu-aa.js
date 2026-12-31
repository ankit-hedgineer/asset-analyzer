import crypto from "node:crypto";
import { db } from "./db.js";
import { assertConsentId, assertFinvuCustId } from "./aa-ids.js";
import { finvuToPayload } from "./aa-shape.js";

const ALLOWED_BASES = new Set(["https://finsense.finvu.in/ConnectHub/FIU/API/V1"]);

export function finvuConfig() {
  const token = (process.env.FINVU_BEARER_TOKEN || "").trim().replace(/^Bearer:?\s+/i, "");
  const base = (process.env.FINVU_BASE_URL || "https://finsense.finvu.in/ConnectHub/FIU/API/V1").trim().replace(/\/$/, "");
  const template = (process.env.FINVU_TEMPLATE || "ONETIME_DEV_TEMPLATE").trim();
  const missing = [];
  if (!token) missing.push("FINVU_BEARER_TOKEN");
  if (!ALLOWED_BASES.has(base)) missing.push("FINVU_BASE_URL");
  if (!/^[A-Za-z0-9_]{3,80}$/.test(template)) missing.push("FINVU_TEMPLATE");
  return {
    id: "finvu",
    label: "Finvu sandbox",
    sandbox: true,
    configured: missing.length === 0,
    missing,
    token,
    base: ALLOWED_BASES.has(base) ? base : "",
    template,
  };
}

function headers(cfg) {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: `Bearer ${cfg.token}`,
  };
}

function envelope(body) {
  return {
    header: {
      rid: crypto.randomUUID(),
      ts: new Date().toISOString(),
      channelId: "finsense",
    },
    body,
  };
}

async function call(method, path, body) {
  const cfg = finvuConfig();
  if (!cfg.configured) {
    throw new Error(`Finvu sandbox token is not configured. Missing: ${cfg.missing.join(", ")}.`);
  }
  const res = await fetch(`${cfg.base}${path}`, {
    method,
    headers: headers(cfg),
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.errorMsg || json.message || `Finvu request failed (${res.status}).`);
  }
  return json;
}

export async function createFinvuConsent({ vua }) {
  const cfg = finvuConfig();
  const custId = assertFinvuCustId(vua);
  const json = await call("POST", "/SubmitConsentRequest", envelope({
    custId,
    consentDescription: "Wealth management service",
    templateName: cfg.template,
  }));
  const handle = json.body?.consentHandle;
  if (!handle) throw new Error("Finvu did not return a consent handle.");
  return {
    consentId: handle,
    status: json.body?.consentStatus || "REQUESTED",
    url: "",
    vua: custId,
    accountId: custId,
    fiTypes: "DEPOSIT,NPS,MUTUAL_FUNDS",
  };
}

function consentRow(consentId) {
  const id = assertConsentId(consentId);
  const row = db.prepare("SELECT id, vua, consent_id, status FROM aa_consent WHERE id = ?").get(id);
  if (!row) throw new Error("Unknown consent.");
  return row;
}

export async function finvuConsentStatus(consentId) {
  const row = consentRow(consentId);
  const custId = assertFinvuCustId(row.vua);
  const json = await call("GET", `/ConsentStatus/${encodeURIComponent(row.id)}/${encodeURIComponent(custId)}`);
  const status = json.body?.consentStatus || "PENDING";
  const consentID = json.body?.consentId || row.consent_id || "";
  db.prepare("UPDATE aa_consent SET status = ?, consent_id = ? WHERE id = ?").run(status, consentID, row.id);
  return { consentId: row.id, status, url: "" };
}

export async function fetchFinvuPayload(consentId) {
  const status = await finvuConsentStatus(consentId);
  const state = String(status.status).toUpperCase();
  if (state !== "ACCEPTED" && state !== "ACTIVE" && state !== "APPROVED") {
    throw new Error(`Consent is ${status.status}. Approve it in the Finvu AA app or web screen, then fetch again.`);
  }
  const row = consentRow(consentId);
  const custId = assertFinvuCustId(row.vua);
  if (!row.consent_id) throw new Error("Finvu has not issued a consent id yet.");

  const to = new Date();
  const from = new Date(to);
  from.setUTCMonth(from.getUTCMonth() - 6);
  const created = await call("POST", "/FIRequest", envelope({
    custId,
    consentId: row.consent_id,
    consentHandleId: row.id,
    dateTimeRangeFrom: from.toISOString(),
    dateTimeRangeTo: to.toISOString(),
  }));
  const sessionId = created.body?.sessionId;
  if (!sessionId) throw new Error("Finvu did not start a data session.");

  let ready = false;
  for (let i = 0; i < 12; i += 1) {
    const json = await call(
      "GET",
      `/FIStatus/${encodeURIComponent(row.consent_id)}/${encodeURIComponent(sessionId)}/${encodeURIComponent(row.id)}/${encodeURIComponent(custId)}`,
    );
    const fiStatus = String(json.body?.fiRequestStatus || "").toUpperCase();
    if (fiStatus === "READY") {
      ready = true;
      break;
    }
    if (fiStatus === "DENIED" || fiStatus === "FAILED" || fiStatus === "TIMEOUT") {
      throw new Error(`Finvu data request is ${fiStatus}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (!ready) throw new Error("Finvu data is not ready yet. Wait a moment and fetch again.");

  const fetched = await call(
    "GET",
    `/FIFetch/${encodeURIComponent(custId)}/${encodeURIComponent(row.consent_id)}/${encodeURIComponent(sessionId)}`,
  );
  return finvuToPayload(fetched);
}
