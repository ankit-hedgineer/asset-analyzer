import { db, setSource } from "./db.js";
import { parseFiPayload, type ParsedDeposit, type ParsedMutualFundBlock, type ParsedNps } from "./aa-parse.js";
import { createSetuConsent, fetchSetuPayload, setuConfig, setuConsentStatus } from "./setu-aa.js";
import { createOnemoneyConsent, fetchOnemoneyPayload, onemoneyConfig, onemoneyConsentStatus } from "./onemoney-aa.js";
import { createFinvuConsent, fetchFinvuPayload, finvuConfig, finvuConsentStatus } from "./finvu-aa.js";
import { asNumber, asNullableString, asString, type SqlRow } from "./sqlite.js";
import type { LatestConsent } from "../shared/api-types.js";

const PROVIDER_IDS = ["onemoney", "setu", "finvu"] as const;
type ProviderId = (typeof PROVIDER_IDS)[number];

export function aaConfig() {
  const requested = (process.env.AA_PROVIDER || "").trim().toLowerCase();
  const configs = {
    onemoney: onemoneyConfig(),
    setu: setuConfig(),
    finvu: finvuConfig(),
  };
  const chosen = chooseProvider(requested, configs);
  const active = configs[chosen];
  return {
    configured: active.configured,
    missing: active.missing,
    provider: active.id,
    providerLabel: active.label,
    sandbox: active.sandbox,
    base: active.base || null,
    authMode: "authMode" in active ? active.authMode || null : null,
    providers: Object.values(configs).map((config) => ({
      id: config.id,
      label: config.label,
      configured: config.configured,
      missing: config.missing,
      sandbox: config.sandbox,
    })),
  };
}

function chooseProvider(
  requested: string,
  configs: { onemoney: { configured: boolean }; setu: { configured: boolean }; finvu: { configured: boolean } },
): ProviderId {
  if (isProviderId(requested)) return requested;
  return PROVIDER_IDS.find((id) => configs[id].configured) || "onemoney";
}

function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

function consentProvider(consentId: unknown): string {
  const row = db.prepare("SELECT provider FROM aa_consent WHERE id = ?").get(String(consentId || "")) as SqlRow | undefined;
  return row ? asString(row.provider) : aaConfig().provider;
}

export async function createConsent(input: { vua: unknown; redirectUrl: string }) {
  const config = aaConfig();
  if (!config.configured) {
    throw new Error(`Account Aggregator credentials are not configured. Missing: ${config.missing.join(", ")}.`);
  }
  const created = await createConsentForProvider(config.provider, input);
  db.prepare(`
    INSERT INTO aa_consent (id, vua, status, consent_url, fi_types, created_at, provider, account_id, consent_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    created.consentId,
    created.vua,
    created.status,
    created.url || "",
    created.fiTypes,
    new Date().toISOString(),
    config.provider,
    created.accountId || "",
    "",
  );
  return { consentId: created.consentId, status: created.status, url: created.url || "", provider: config.provider };
}

async function createConsentForProvider(provider: string, input: { vua: unknown; redirectUrl: string }) {
  if (provider === "onemoney") return createOnemoneyConsent({ vua: input.vua });
  if (provider === "finvu") return createFinvuConsent({ vua: input.vua });
  return createSetuConsent({ vua: input.vua, redirectUrl: input.redirectUrl });
}

export async function consentStatus(consentId: unknown) {
  const provider = consentProvider(consentId);
  if (provider === "onemoney") return onemoneyConsentStatus(consentId);
  if (provider === "finvu") return finvuConsentStatus(consentId);
  return setuConsentStatus(consentId);
}

export async function fetchConsentData(consentId: unknown) {
  const provider = consentProvider(consentId);
  const payload = await fetchPayloadForProvider(provider, consentId);
  return applyFiPayload(payload, providerLabel(provider));
}

async function fetchPayloadForProvider(provider: string, consentId: unknown) {
  if (provider === "onemoney") return fetchOnemoneyPayload(consentId);
  if (provider === "finvu") return fetchFinvuPayload(consentId);
  return fetchSetuPayload(consentId);
}

function providerLabel(provider: string): string {
  if (provider === "onemoney") return "OneMoney sandbox";
  if (provider === "finvu") return "Finvu sandbox";
  return "Setu";
}

function exitLoadDays(schemeType: string): number {
  if (schemeType === "elss") return 0;
  if (schemeType === "liquid") return 7;
  if (schemeType === "debt") return 90;
  return 365;
}

function rememberHolder(name: string): void {
  const current = db.prepare("SELECT name FROM profile WHERE id = 1").get() as SqlRow | undefined;
  if (!name || !current) return;
  if (asString(current.name) === "Meera Iyer") {
    db.prepare("UPDATE profile SET name = ?, city = ? WHERE id = 1").run(name.slice(0, 80), "India");
  }
}

export function applyFiPayload(payload: unknown, providerLabelText = "Account Aggregator") {
  const parsed = parseFiPayload(payload);
  const today = new Date().toISOString().slice(0, 10);
  const kiteHoldings = asNumber((db.prepare("SELECT COUNT(*) AS n FROM mf_broker_holdings WHERE source = 'kite'").get() as SqlRow).n);

  db.exec("BEGIN");
  try {
    storeDeposits(parsed.deposits, today);
    storeNps(parsed.nps, today);
    storeMutualFundTransactions(parsed.mutualFunds);
    storeMutualFundHoldings(parsed.mutualFunds, today, kiteHoldings);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  markAggregatorSources(parsed, kiteHoldings, providerLabelText);
  const payloadRecord = payload && typeof payload === "object" ? payload as { status?: unknown } : {};
  return {
    banks: parsed.deposits.length,
    nps: parsed.nps.length,
    mutualFundTransactions: parsed.mutualFunds.reduce((sum, block) => sum + block.transactions.length, 0),
    mutualFundHoldings: parsed.mutualFunds.reduce((sum, block) => sum + block.holdings.length, 0),
    accountsSeen: parsed.accountsSeen,
    rawStatus: payloadRecord.status || null,
  };
}

function storeDeposits(deposits: ParsedDeposit[], today: string): void {
  if (!deposits.length) return;
  db.prepare("DELETE FROM banks WHERE source = 'demo' OR source = 'aa'").run();
  const insert = db.prepare(`
    INSERT INTO banks (id, bank, account_type, masked_number, ifsc, balance, as_of, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'aa')
  `);
  for (const row of deposits) {
    insert.run(row.id, row.bank, row.accountType, row.maskedNumber, row.ifsc, row.balance, row.asOf || today);
    rememberHolder(row.holderName);
  }
}

function storeNps(accounts: ParsedNps[], today: string): void {
  if (!accounts.length) return;
  const row = accounts[0];
  if (!row) return;
  db.prepare(`
    UPDATE nps SET pran_masked = ?, cra = ?, tier1_value = ?, tier2_value = ?, as_of = ?, source = 'aa', allocation_json = ?
    WHERE id = 1
  `).run(row.pranMasked, row.cra, row.tier1Value, row.tier2Value, row.asOf || today, JSON.stringify(row.allocation));
  rememberHolder(row.holderName);
}

function storeMutualFundTransactions(blocks: ParsedMutualFundBlock[]): void {
  const transactions = blocks.flatMap((block) => block.transactions);
  if (!transactions.length) return;
  db.prepare("DELETE FROM mf_transactions WHERE source = 'demo' OR source = 'aa'").run();
  const insert = db.prepare(`
    INSERT OR REPLACE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aa')
  `);
  const upsertScheme = db.prepare(`
    INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(isin) DO UPDATE SET
      scheme = excluded.scheme,
      last_nav = CASE WHEN excluded.last_nav > 0 THEN excluded.last_nav ELSE schemes.last_nav END,
      nav_date = CASE WHEN excluded.nav_date != '' THEN excluded.nav_date ELSE schemes.nav_date END
  `);
  for (const transaction of transactions) {
    insert.run(transaction.id, transaction.date, transaction.folio, transaction.isin, transaction.scheme, transaction.side, transaction.units, transaction.nav, transaction.amount);
    if (transaction.isin) {
      upsertScheme.run(transaction.isin, transaction.scheme, transaction.schemeType, exitLoadDays(transaction.schemeType), transaction.nav, transaction.date);
    }
  }
}

function storeMutualFundHoldings(blocks: ParsedMutualFundBlock[], today: string, kiteHoldings: number): void {
  const holdings = blocks.flatMap((block) => block.holdings);
  if (!holdings.length || kiteHoldings) return;
  db.prepare("DELETE FROM mf_broker_holdings WHERE source = 'aa' OR source = 'demo'").run();
  const insert = db.prepare(`
    INSERT INTO mf_broker_holdings (id, folio, isin, scheme, units, average_price, last_price, as_of, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aa')
  `);
  for (const holding of holdings) {
    if (!holding.isin) continue;
    insert.run(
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

function markAggregatorSources(
  parsed: { deposits: ParsedDeposit[]; nps: ParsedNps[]; mutualFunds: ParsedMutualFundBlock[] },
  kiteHoldings: number,
  providerLabelText: string,
): void {
  if (parsed.deposits.length) setSource("banks", "live", `Account Aggregator deposit consent via ${providerLabelText}`);
  if (parsed.nps.length) setSource("nps", "live", `Account Aggregator NPS consent via ${providerLabelText}`);
  if (parsed.mutualFunds.some((block) => block.transactions.length)) {
    setSource("mf-transactions", "live", `Account Aggregator mutual-fund transactions via ${providerLabelText}`);
  }
  if (!kiteHoldings && parsed.mutualFunds.some((block) => block.holdings.length)) {
    setSource("mutual-funds", "live", `Account Aggregator mutual-fund holdings via ${providerLabelText}`);
  }
}

export function latestConsent(): LatestConsent | null {
  const row = db.prepare(`
    SELECT id, vua, status, consent_url, fi_types, created_at, provider, consent_id
    FROM aa_consent ORDER BY created_at DESC LIMIT 1
  `).get() as SqlRow | undefined;
  if (!row) return null;
  return {
    id: asString(row.id),
    vua: asString(row.vua),
    status: asString(row.status),
    consent_url: asNullableString(row.consent_url),
    fi_types: asString(row.fi_types),
    created_at: asString(row.created_at),
    provider: asString(row.provider),
    consent_id: asNullableString(row.consent_id),
  };
}
