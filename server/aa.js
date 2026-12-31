import { db, setSource } from "./db.js";
import { parseFiPayload } from "./aa-parse.js";
import { createSetuConsent, fetchSetuPayload, setuConfig, setuConsentStatus } from "./setu-aa.js";
import { createOnemoneyConsent, fetchOnemoneyPayload, onemoneyConfig, onemoneyConsentStatus } from "./onemoney-aa.js";
import { createFinvuConsent, fetchFinvuPayload, finvuConfig, finvuConsentStatus } from "./finvu-aa.js";

const PROVIDERS = {
  onemoney: onemoneyConfig,
  setu: setuConfig,
  finvu: finvuConfig,
};

export function aaConfig() {
  const requested = (process.env.AA_PROVIDER || "").trim().toLowerCase();
  const configs = {
    onemoney: onemoneyConfig(),
    setu: setuConfig(),
    finvu: finvuConfig(),
  };
  let chosen = requested && PROVIDERS[requested] ? requested : "";
  if (!chosen) {
    chosen = ["onemoney", "setu", "finvu"].find((id) => configs[id].configured) || "onemoney";
  }
  const active = configs[chosen];
  return {
    configured: active.configured,
    missing: active.missing,
    provider: active.id,
    providerLabel: active.label,
    sandbox: active.sandbox,
    base: active.base || null,
    authMode: active.authMode || null,
    providers: Object.values(configs).map((cfg) => ({
      id: cfg.id,
      label: cfg.label,
      configured: cfg.configured,
      missing: cfg.missing,
      sandbox: cfg.sandbox,
    })),
  };
}

function consentProvider(consentId) {
  const row = db.prepare("SELECT provider FROM aa_consent WHERE id = ?").get(String(consentId || ""));
  return row?.provider || aaConfig().provider;
}

export async function createConsent({ vua, redirectUrl }) {
  const cfg = aaConfig();
  if (!cfg.configured) {
    throw new Error(`Account Aggregator credentials are not configured. Missing: ${cfg.missing.join(", ")}.`);
  }
  let created;
  if (cfg.provider === "onemoney") created = await createOnemoneyConsent({ vua });
  else if (cfg.provider === "finvu") created = await createFinvuConsent({ vua });
  else created = await createSetuConsent({ vua, redirectUrl });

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
    cfg.provider,
    created.accountId || "",
    "",
  );
  return { consentId: created.consentId, status: created.status, url: created.url || "", provider: cfg.provider };
}

export async function consentStatus(consentId) {
  const provider = consentProvider(consentId);
  if (provider === "onemoney") return onemoneyConsentStatus(consentId);
  if (provider === "finvu") return finvuConsentStatus(consentId);
  return setuConsentStatus(consentId);
}

export async function fetchConsentData(consentId) {
  const provider = consentProvider(consentId);
  let payload;
  if (provider === "onemoney") payload = await fetchOnemoneyPayload(consentId);
  else if (provider === "finvu") payload = await fetchFinvuPayload(consentId);
  else payload = await fetchSetuPayload(consentId);
  const label = provider === "onemoney" ? "OneMoney sandbox" : provider === "finvu" ? "Finvu sandbox" : "Setu";
  return applyFiPayload(payload, label);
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

export function applyFiPayload(payload, providerLabel = "Account Aggregator") {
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

  if (parsed.deposits.length) setSource("banks", "live", `Account Aggregator deposit consent via ${providerLabel}`);
  if (parsed.nps.length) setSource("nps", "live", `Account Aggregator NPS consent via ${providerLabel}`);
  if (parsed.mutualFunds.some((block) => block.transactions.length)) {
    setSource("mf-transactions", "live", `Account Aggregator mutual-fund transactions via ${providerLabel}`);
  }
  if (!kiteHoldings && parsed.mutualFunds.some((block) => block.holdings.length)) {
    setSource("mutual-funds", "live", `Account Aggregator mutual-fund holdings via ${providerLabel}`);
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
  return db.prepare(`
    SELECT id, vua, status, consent_url, fi_types, created_at, provider, consent_id
    FROM aa_consent ORDER BY created_at DESC LIMIT 1
  `).get() || null;
}
