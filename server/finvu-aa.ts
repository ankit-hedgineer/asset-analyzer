import crypto from "node:crypto";
import { db } from "./db.js";
import { readEnv } from "./env.js";
import { assertConsentId, assertFinvuCustId } from "./aa-ids.js";
import { finvuToPayload } from "./aa-shape.js";
import { asRecord, jsonText, readJson } from "./json.js";
import { asString, type SqlRow } from "./sqlite.js";

const ALLOWED_BASES = new Set(["https://finsense.finvu.in/ConnectHub/FIU/API/V1"]);

export interface FinvuConfig {
  id: "finvu";
  label: string;
  sandbox: true;
  configured: boolean;
  missing: string[];
  token: string;
  base: string;
  template: string;
}

export function finvuConfig(): FinvuConfig {
  const token = readEnv("FINVU_BEARER_TOKEN").replace(/^Bearer:?\s+/i, "");
  const base = (process.env.FINVU_BASE_URL || "https://finsense.finvu.in/ConnectHub/FIU/API/V1").trim().replace(/\/$/, "");
  const template = (process.env.FINVU_TEMPLATE || "ONETIME_DEV_TEMPLATE").trim();
  const missing: string[] = [];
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

function requestHeaders(config: FinvuConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: `Bearer ${config.token}`,
  };
}

function envelope(body: unknown) {
  return {
    header: {
      rid: crypto.randomUUID(),
      ts: new Date().toISOString(),
      channelId: "finsense",
    },
    body,
  };
}

async function call(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const config = finvuConfig();
  if (!config.configured) {
    throw new Error(`Finvu sandbox token is not configured. Missing: ${config.missing.join(", ")}.`);
  }
  const response = await fetch(`${config.base}${path}`, {
    method,
    headers: requestHeaders(config),
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await readJson(response);
  if (!response.ok) {
    throw new Error(jsonText(json.errorMsg || json.message) || `Finvu request failed (${response.status}).`);
  }
  return json;
}

export async function createFinvuConsent(input: { vua: unknown }) {
  const config = finvuConfig();
  const custId = assertFinvuCustId(input.vua);
  const json = await call("POST", "/SubmitConsentRequest", envelope({
    custId,
    consentDescription: "Wealth management service",
    templateName: config.template,
  }));
  const body = asRecord(json.body);
  const handle = body.consentHandle;
  if (!handle) throw new Error("Finvu did not return a consent handle.");
  return {
    consentId: String(handle),
    status: jsonText(body.consentStatus) || "REQUESTED",
    url: "",
    vua: custId,
    accountId: custId,
    fiTypes: "DEPOSIT,NPS,MUTUAL_FUNDS",
  };
}

function consentRow(consentId: unknown) {
  const id = assertConsentId(consentId);
  const row = db.prepare("SELECT id, vua, consent_id, status FROM aa_consent WHERE id = ?").get(id) as SqlRow | undefined;
  if (!row) throw new Error("Unknown consent.");
  return {
    id: asString(row.id),
    vua: asString(row.vua),
    consent_id: row.consent_id == null ? "" : asString(row.consent_id),
    status: asString(row.status),
  };
}

export async function finvuConsentStatus(consentId: unknown) {
  const row = consentRow(consentId);
  const custId = assertFinvuCustId(row.vua);
  const json = await call("GET", `/ConsentStatus/${encodeURIComponent(row.id)}/${encodeURIComponent(custId)}`);
  const body = asRecord(json.body);
  const status = jsonText(body.consentStatus) || "PENDING";
  const consentID = jsonText(body.consentId) || row.consent_id || "";
  db.prepare("UPDATE aa_consent SET status = ?, consent_id = ? WHERE id = ?").run(status, consentID, row.id);
  return { consentId: row.id, status, url: "" };
}

export async function fetchFinvuPayload(consentId: unknown) {
  const status = await finvuConsentStatus(consentId);
  const state = String(status.status).toUpperCase();
  if (state !== "ACCEPTED" && state !== "ACTIVE" && state !== "APPROVED") {
    throw new Error(`Consent is ${status.status}. Approve it in the Finvu AA app or web screen, then fetch again.`);
  }
  const row = consentRow(consentId);
  const custId = assertFinvuCustId(row.vua);
  if (!row.consent_id) throw new Error("Finvu has not issued a consent id yet.");
  const sessionId = await startFinvuSession(row, custId);
  await waitForFinvuSession(row, custId, sessionId);
  const fetched = await call(
    "GET",
    `/FIFetch/${encodeURIComponent(custId)}/${encodeURIComponent(row.consent_id)}/${encodeURIComponent(sessionId)}`,
  );
  return finvuToPayload(fetched);
}

async function startFinvuSession(row: { id: string; consent_id: string }, custId: string): Promise<string> {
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
  const sessionId = asRecord(created.body).sessionId;
  if (!sessionId) throw new Error("Finvu did not start a data session.");
  return String(sessionId);
}

async function waitForFinvuSession(row: { id: string; consent_id: string }, custId: string, sessionId: string): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const json = await call(
      "GET",
      `/FIStatus/${encodeURIComponent(row.consent_id)}/${encodeURIComponent(sessionId)}/${encodeURIComponent(row.id)}/${encodeURIComponent(custId)}`,
    );
    const fiStatus = String(asRecord(json.body).fiRequestStatus || "").toUpperCase();
    if (fiStatus === "READY") return;
    if (fiStatus === "DENIED" || fiStatus === "FAILED" || fiStatus === "TIMEOUT") {
      throw new Error(`Finvu data request is ${fiStatus}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("Finvu data is not ready yet. Wait a moment and fetch again.");
}
