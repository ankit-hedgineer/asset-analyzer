/**
 * Parse Account Aggregator FI JSON (ReBIT shapes) into tracker rows.
 * Setu nests the financial information at fips[].accounts[].data.account.
 * OneMoney and Finvu payloads are wrapped into that same envelope before parsing.
 */

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function num(value) {
  const n = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function text(value, max = 120) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function isoDate(value) {
  const raw = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

export function listFiAccounts(payload) {
  const accounts = [];
  for (const fip of asArray(payload?.fips)) {
    for (const row of asArray(fip.accounts || fip.Accounts)) {
      const account = row?.data?.account || row?.data?.Account || row?.account || null;
      if (!account) continue;
      accounts.push({
        fipId: text(fip.fipID || fip.fipId || fip.fipName, 80),
        linkRefNumber: text(row.linkRefNumber || account.linkedAccRef, 80),
        maskedAccNumber: text(row.maskedAccNumber || account.maskedAccNumber || account.maskedFolioNo || account.maskedPranId, 40),
        status: text(row.status, 24).toUpperCase(),
        account,
      });
    }
  }
  return accounts;
}

function accountType(account) {
  return text(account?.type, 32).toLowerCase().replace(/[^a-z]/g, "");
}

export function parseDeposit(entry) {
  const account = entry.account;
  const type = accountType(account);
  const summary = account.summary || account.Summary || {};
  if (type && type !== "deposit") return null;
  const balance = num(summary.currentBalance ?? summary.CurrentBalance);
  if (balance == null) return null;
  const holder = account.profile?.holders?.holder || account.Profile?.Holders?.Holder;
  const holderName = text(asArray(holder)[0]?.name, 80);
  return {
    id: `aa-${entry.linkRefNumber || entry.maskedAccNumber}`.slice(0, 80),
    bank: entry.fipId || "Bank",
    accountType: text(summary.type || "Savings", 32),
    maskedNumber: entry.maskedAccNumber || text(account.maskedAccNumber, 40) || "XXXX",
    ifsc: text(summary.ifscCode || summary.ifsc, 20),
    balance,
    asOf: isoDate(summary.balanceDateTime) || null,
    holderName,
  };
}

function tierHoldings(block, tier) {
  const holdings = asArray(block?.Tier1Holding || block?.tier1Holding || block?.Tier2Holding || block?.tier2Holding || block?.holding);
  const rows = [];
  for (const holding of holdings) {
    const value = num(holding.totalValueOfScheme ?? holding.currentValue);
    if (value == null) continue;
    rows.push({
      scheme: text(holding.schemeName || holding.schemeId || "NPS scheme", 80),
      tier,
      value,
      pct: num(holding.allocationPercentage) ?? 0,
    });
  }
  return rows;
}

export function parseNps(entry) {
  const account = entry.account;
  const type = accountType(account);
  if (type && type !== "nps") return null;
  const summary = account.summary || account.Summary;
  if (!summary) return null;
  const holdings = summary.holdings || summary.Holdings || {};
  const tier1Block = holdings.tier1Holdings || holdings.Tier1Holdings || {};
  const tier2Block = holdings.tier2Holdings || holdings.Tier2Holdings || {};
  const tier1 = num(tier1Block.currentValue) ?? num(summary.currentValue);
  const tier2 = num(tier2Block.currentValue) ?? 0;
  if (tier1 == null) return null;
  const holder = account.profile?.holders?.holder || account.profile?.holder;
  return {
    pranMasked: entry.maskedAccNumber || text(account.maskedPranId, 32) || "PRAN",
    cra: entry.fipId || "CRA",
    tier1Value: tier1,
    tier2Value: tier2 || 0,
    asOf: isoDate(summary.tier1NAVDate) || null,
    holderName: text(asArray(holder)[0]?.name, 80),
    allocation: [...tierHoldings(tier1Block, "I"), ...tierHoldings(tier2Block, "II")],
  };
}

function schemeTypeFrom(name, category) {
  const blob = `${name} ${category}`.toLowerCase();
  if (blob.includes("elss") || blob.includes("tax")) return "elss";
  if (blob.includes("liquid") || blob.includes("overnight")) return "liquid";
  if (blob.includes("debt") || blob.includes("bond") || blob.includes("gilt")) return "debt";
  return "equity";
}

export function parseMutualFunds(entry) {
  const account = entry.account;
  const type = accountType(account);
  if (type && type !== "mutualfunds" && type !== "mutualfund") return null;
  const summary = account.summary || account.Summary || {};
  const investment = summary.investment || summary.Investment || summary;
  const holdingNode = investment.holdings || investment.Holdings || {};
  const holdings = [];
  for (const holding of asArray(holdingNode.holding || holdingNode.Holding)) {
    const units = num(holding.closingUnits ?? holding.units);
    const nav = num(holding.nav);
    if (units == null || units <= 0) continue;
    const scheme = text(holding.isinDescription || holding.schemeCode || holding.isin || "Mutual fund", 160);
    holdings.push({
      folio: text(holding.folioNo || account.maskedFolioNo || entry.maskedAccNumber, 32),
      isin: text(holding.isin, 20),
      scheme,
      schemeType: schemeTypeFrom(scheme, holding.schemeTypes || holding.schemeCategory),
      units,
      nav: nav ?? 0,
      navDate: isoDate(holding.navDate),
    });
  }

  const txNode = account.transactions || account.Transactions || {};
  const transactions = [];
  for (const tx of asArray(txNode.transaction || txNode.Transaction)) {
    const date = isoDate(tx.transactionDate || tx.navDate);
    const units = num(tx.units);
    if (!date || units == null || units <= 0) continue;
    const sideRaw = text(tx.type, 16).toUpperCase();
    const side = sideRaw.includes("SELL") || sideRaw.includes("RED") ? "SELL" : "BUY";
    const scheme = text(tx.isinDescription || tx.schemeCode || tx.isin || "Mutual fund", 160);
    transactions.push({
      id: `aa-${text(tx.txnId || `${date}-${tx.isin}-${units}`, 80)}`,
      date,
      folio: text(tx.folioNo || account.maskedFolioNo || entry.maskedAccNumber, 32),
      isin: text(tx.isin, 20),
      scheme,
      schemeType: schemeTypeFrom(scheme, ""),
      side,
      units,
      nav: num(tx.nav) ?? 0,
      amount: num(tx.amount) ?? 0,
    });
  }

  if (!holdings.length && !transactions.length) return null;
  return { holdings, transactions };
}

export function parseFiPayload(payload) {
  const deposits = [];
  const nps = [];
  const mutualFunds = [];
  for (const entry of listFiAccounts(payload)) {
    if (entry.status && !["DELIVERED", "READY", ""].includes(entry.status)) continue;
    const deposit = parseDeposit(entry);
    if (deposit) deposits.push(deposit);
    const pension = parseNps(entry);
    if (pension) nps.push(pension);
    const funds = parseMutualFunds(entry);
    if (funds) mutualFunds.push(funds);
  }
  return { deposits, nps, mutualFunds, accountsSeen: listFiAccounts(payload).length };
}
