/**
 * Parse Account Aggregator FI JSON (ReBIT shapes) into tracker rows.
 * Setu nests the financial information at fips[].accounts[].data.account.
 * OneMoney and Finvu payloads are wrapped into that same envelope before parsing.
 */

import { asList, asRecord, clipText, isoDatePrefix, parseFiniteNumber } from "./aa-values.js";

export interface FiAccountEntry {
  fipId: string;
  linkRefNumber: string;
  maskedAccNumber: string;
  status: string;
  account: Record<string, unknown>;
}

export interface ParsedDeposit {
  id: string;
  bank: string;
  accountType: string;
  maskedNumber: string;
  ifsc: string;
  balance: number;
  asOf: string | null;
  holderName: string;
}

export interface ParsedNpsAllocation {
  scheme: string;
  tier: string;
  value: number;
  pct: number;
}

export interface ParsedNps {
  pranMasked: string;
  cra: string;
  tier1Value: number;
  tier2Value: number;
  asOf: string | null;
  holderName: string;
  allocation: ParsedNpsAllocation[];
}

export interface ParsedMutualFundHolding {
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  units: number;
  nav: number;
  navDate: string;
}

export interface ParsedMutualFundTransaction {
  id: string;
  date: string;
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  side: "BUY" | "SELL";
  units: number;
  nav: number;
  amount: number;
}

export interface ParsedMutualFundBlock {
  holdings: ParsedMutualFundHolding[];
  transactions: ParsedMutualFundTransaction[];
}

export interface ParsedFiPayload {
  deposits: ParsedDeposit[];
  nps: ParsedNps[];
  mutualFunds: ParsedMutualFundBlock[];
  accountsSeen: number;
}

export function listFiAccounts(payload: unknown): FiAccountEntry[] {
  const accounts: FiAccountEntry[] = [];
  const root = asRecord(payload);
  for (const fipValue of asList(root.fips)) {
    const fip = asRecord(fipValue);
    for (const rowValue of asList(fip.accounts || fip.Accounts)) {
      const row = asRecord(rowValue);
      const data = asRecord(row.data);
      const account = asRecord(data.account || data.Account || row.account);
      if (!Object.keys(account).length && !(data.account || data.Account || row.account)) continue;
      if (!(data.account || data.Account || row.account)) continue;
      accounts.push({
        fipId: clipText(fip.fipID || fip.fipId || fip.fipName, 80),
        linkRefNumber: clipText(row.linkRefNumber || account.linkedAccRef, 80),
        maskedAccNumber: clipText(row.maskedAccNumber || account.maskedAccNumber || account.maskedFolioNo || account.maskedPranId, 40),
        status: clipText(row.status, 24).toUpperCase(),
        account: asRecord(data.account || data.Account || row.account),
      });
    }
  }
  return accounts;
}

function accountType(account: Record<string, unknown>): string {
  return clipText(account.type, 32).toLowerCase().replace(/[^a-z]/g, "");
}

export function parseDeposit(entry: FiAccountEntry): ParsedDeposit | null {
  const account = entry.account;
  const type = accountType(account);
  const summary = asRecord(account.summary || account.Summary);
  if (type && type !== "deposit") return null;
  const balance = parseFiniteNumber(summary.currentBalance ?? summary.CurrentBalance);
  if (balance == null) return null;
  const profile = asRecord(account.profile);
  const profileCaps = asRecord(account.Profile);
  const holders = asRecord(profile.holders);
  const holdersCaps = asRecord(profileCaps.Holders);
  const holder = holders.holder || holdersCaps.Holder;
  const holderName = clipText(asRecord(asList(holder)[0]).name, 80);
  return {
    id: `aa-${entry.linkRefNumber || entry.maskedAccNumber}`.slice(0, 80),
    bank: entry.fipId || "Bank",
    accountType: clipText(summary.type || "Savings", 32),
    maskedNumber: entry.maskedAccNumber || clipText(account.maskedAccNumber, 40) || "XXXX",
    ifsc: clipText(summary.ifscCode || summary.ifsc, 20),
    balance,
    asOf: isoDatePrefix(summary.balanceDateTime) || null,
    holderName,
  };
}

function tierHoldings(block: Record<string, unknown>, tier: string): ParsedNpsAllocation[] {
  const holdings = asList(block.Tier1Holding || block.tier1Holding || block.Tier2Holding || block.tier2Holding || block.holding);
  const rows: ParsedNpsAllocation[] = [];
  for (const holdingValue of holdings) {
    const holding = asRecord(holdingValue);
    const value = parseFiniteNumber(holding.totalValueOfScheme ?? holding.currentValue);
    if (value == null) continue;
    rows.push({
      scheme: clipText(holding.schemeName || holding.schemeId || "NPS scheme", 80),
      tier,
      value,
      pct: parseFiniteNumber(holding.allocationPercentage) ?? 0,
    });
  }
  return rows;
}

export function parseNps(entry: FiAccountEntry): ParsedNps | null {
  const account = entry.account;
  const type = accountType(account);
  if (type && type !== "nps") return null;
  const summary = asRecord(account.summary || account.Summary);
  if (!Object.keys(summary).length && !(account.summary || account.Summary)) return null;
  if (!(account.summary || account.Summary)) return null;
  const holdings = asRecord(summary.holdings || summary.Holdings);
  const tier1Block = asRecord(holdings.tier1Holdings || holdings.Tier1Holdings);
  const tier2Block = asRecord(holdings.tier2Holdings || holdings.Tier2Holdings);
  const tier1 = parseFiniteNumber(tier1Block.currentValue) ?? parseFiniteNumber(summary.currentValue);
  const tier2 = parseFiniteNumber(tier2Block.currentValue) ?? 0;
  if (tier1 == null) return null;
  const profile = asRecord(account.profile);
  const holders = asRecord(profile.holders);
  const holder = holders.holder || profile.holder;
  return {
    pranMasked: entry.maskedAccNumber || clipText(account.maskedPranId, 32) || "PRAN",
    cra: entry.fipId || "CRA",
    tier1Value: tier1,
    tier2Value: tier2 || 0,
    asOf: isoDatePrefix(summary.tier1NAVDate) || null,
    holderName: clipText(asRecord(asList(holder)[0]).name, 80),
    allocation: [...tierHoldings(tier1Block, "I"), ...tierHoldings(tier2Block, "II")],
  };
}

function schemeTypeFrom(name: string, category: unknown): string {
  const blob = `${name} ${category ?? ""}`.toLowerCase();
  if (blob.includes("elss") || blob.includes("tax")) return "elss";
  if (blob.includes("liquid") || blob.includes("overnight")) return "liquid";
  if (blob.includes("debt") || blob.includes("bond") || blob.includes("gilt")) return "debt";
  return "equity";
}

export function parseMutualFunds(entry: FiAccountEntry): ParsedMutualFundBlock | null {
  const account = entry.account;
  const type = accountType(account);
  if (type && type !== "mutualfunds" && type !== "mutualfund") return null;
  const summary = asRecord(account.summary || account.Summary);
  const investment = asRecord(summary.investment || summary.Investment || summary);
  const holdingNode = asRecord(investment.holdings || investment.Holdings);
  const holdings = parseFundHoldings(holdingNode, account, entry);
  const transactions = parseFundTransactions(account, entry);
  if (!holdings.length && !transactions.length) return null;
  return { holdings, transactions };
}

function parseFundHoldings(
  holdingNode: Record<string, unknown>,
  account: Record<string, unknown>,
  entry: FiAccountEntry,
): ParsedMutualFundHolding[] {
  const holdings: ParsedMutualFundHolding[] = [];
  for (const holdingValue of asList(holdingNode.holding || holdingNode.Holding)) {
    const holding = asRecord(holdingValue);
    const units = parseFiniteNumber(holding.closingUnits ?? holding.units);
    const nav = parseFiniteNumber(holding.nav);
    if (units == null || units <= 0) continue;
    const scheme = clipText(holding.isinDescription || holding.schemeCode || holding.isin || "Mutual fund", 160);
    holdings.push({
      folio: clipText(holding.folioNo || account.maskedFolioNo || entry.maskedAccNumber, 32),
      isin: clipText(holding.isin, 20),
      scheme,
      schemeType: schemeTypeFrom(scheme, holding.schemeTypes || holding.schemeCategory),
      units,
      nav: nav ?? 0,
      navDate: isoDatePrefix(holding.navDate),
    });
  }
  return holdings;
}

function parseFundTransactions(account: Record<string, unknown>, entry: FiAccountEntry): ParsedMutualFundTransaction[] {
  const txNode = asRecord(account.transactions || account.Transactions);
  const transactions: ParsedMutualFundTransaction[] = [];
  for (const txValue of asList(txNode.transaction || txNode.Transaction)) {
    const transaction = asRecord(txValue);
    const date = isoDatePrefix(transaction.transactionDate || transaction.navDate);
    const units = parseFiniteNumber(transaction.units);
    if (!date || units == null || units <= 0) continue;
    const sideRaw = clipText(transaction.type, 16).toUpperCase();
    const side = sideRaw.includes("SELL") || sideRaw.includes("RED") ? "SELL" : "BUY";
    const scheme = clipText(transaction.isinDescription || transaction.schemeCode || transaction.isin || "Mutual fund", 160);
    transactions.push({
      id: `aa-${clipText(transaction.txnId || `${date}-${transaction.isin}-${units}`, 80)}`,
      date,
      folio: clipText(transaction.folioNo || account.maskedFolioNo || entry.maskedAccNumber, 32),
      isin: clipText(transaction.isin, 20),
      scheme,
      schemeType: schemeTypeFrom(scheme, ""),
      side,
      units,
      nav: parseFiniteNumber(transaction.nav) ?? 0,
      amount: parseFiniteNumber(transaction.amount) ?? 0,
    });
  }
  return transactions;
}

export function parseFiPayload(payload: unknown): ParsedFiPayload {
  const deposits: ParsedDeposit[] = [];
  const nps: ParsedNps[] = [];
  const mutualFunds: ParsedMutualFundBlock[] = [];
  const accounts = listFiAccounts(payload);
  for (const entry of accounts) {
    if (entry.status && !["DELIVERED", "READY", ""].includes(entry.status)) continue;
    const deposit = parseDeposit(entry);
    if (deposit) deposits.push(deposit);
    const pension = parseNps(entry);
    if (pension) nps.push(pension);
    const funds = parseMutualFunds(entry);
    if (funds) mutualFunds.push(funds);
  }
  return { deposits, nps, mutualFunds, accountsSeen: accounts.length };
}
