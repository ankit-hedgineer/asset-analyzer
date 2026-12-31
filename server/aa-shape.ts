import { asList, asRecord } from "./aa-values.js";

function fiType(value: unknown): string {
  return String(value || "").toLowerCase().replace(/[^a-z]/g, "");
}

export interface ShapedFiPayload {
  status: string;
  fips: Array<{
    fipID: unknown;
    accounts: Array<{
      linkRefNumber: unknown;
      maskedAccNumber: unknown;
      status: string;
      data: { account: Record<string, unknown> };
    }>;
  }>;
}

/** Wrap a flat FinPro or Finvu FI object in the Setu/ReBIT envelope the parser already reads. */
export function accountsToPayload(accounts: unknown): ShapedFiPayload {
  return {
    status: "COMPLETED",
    fips: asList(accounts).map((account, index) => wrapAccount(asRecord(account), index)),
  };
}

function wrapAccount(account: Record<string, unknown>, index: number) {
  return {
    fipID: account.fipName || account.bank || account.fipId || account.fipID || "Account Aggregator",
    accounts: [
      {
        linkRefNumber: account.linkReferenceNumber || account.linkedAccRef || account.linkRefNumber || `acct-${index}`,
        maskedAccNumber: account.maskedAccountNumber || account.maskedAccNumber || account.maskedFolioNo || account.maskedPranId || "",
        status: "DELIVERED",
        data: {
          account: {
            ...account,
            type: fiType(account.type || account.fiType) || account.type,
          },
        },
      },
    ],
  };
}

export function onemoneyToPayload(json: unknown): ShapedFiPayload {
  const body = asRecord(json);
  const nested = asRecord(body.data);
  const rows = Array.isArray(body.data) ? body.data : asList(nested.fiData || body.fiData);
  return accountsToPayload(rows);
}

export function finvuToPayload(json: unknown): ShapedFiPayload {
  const body = asRecord(json);
  const blocks = asList(body.body || json);
  const accounts: unknown[] = [];
  for (const block of blocks) {
    const record = asRecord(block);
    for (const obj of asList(record.fiObjects || record.FI)) accounts.push(obj);
    if (record.type || record.Summary || record.summary) accounts.push(block);
  }
  return accountsToPayload(accounts);
}
