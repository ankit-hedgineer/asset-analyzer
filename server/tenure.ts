/**
 * Mutual-fund lot tenure and exit eligibility.
 *
 * Remaining units are rebuilt from transaction history with FIFO.
 * A lot can be sold on a date when both are true:
 *   - any statutory lock-in (ELSS: 3 years from the purchase date) has ended
 *   - the scheme exit-load window used by this app has ended
 *
 * Exit-load days are scheme rules stored with the holding. They are not
 * tax advice. Confirm the scheme information document before redeeming.
 */

export interface SchemeInput {
  schemeType?: string;
  scheme_type?: string;
  scheme?: string;
  name?: string;
  exitLoadDays?: number;
  exit_load_days?: number;
}

export interface SchemeRules {
  schemeType: string;
  lockInDays: number;
  lockInYears: number;
  exitLoadDays: number;
  exitLabel: string;
}

export interface FundTransaction {
  id: string;
  date: string;
  folio: string;
  isin: string;
  scheme: string;
  side: string;
  units: number;
  nav: number;
  amount?: number;
}

export interface OpenLot {
  id: string;
  folio: string;
  isin: string;
  scheme: string;
  purchaseDate: string;
  units: number;
  nav: number;
  amount: number;
  schemeType: string;
  rules: SchemeRules;
  eligibleOn: string;
}

export interface TenureLotRow {
  lotId: string;
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  purchaseDate: string;
  units: number;
  nav: number;
  value: number;
  eligibleOn: string;
  status: "already_eligible" | "becomes_eligible";
  reason: string;
  holdingDaysAtEnd: number;
}

export interface TenureFundRow {
  folio: string;
  isin: string;
  scheme: string;
  schemeType: string;
  units: number;
  value: number;
  lots: TenureLotRow[];
  becomesEligible: number;
  alreadyEligible: number;
}

export function parseISODate(value: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Dates must be YYYY-MM-DD.");
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 0));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== (month ?? 1) - 1 || date.getUTCDate() !== day) {
    throw new Error("Invalid calendar date.");
  }
  return value;
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 0) + days));
  return date.toISOString().slice(0, 10);
}

export function addYears(iso: string, years: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC((year ?? 0) + years, (month ?? 1) - 1, day ?? 0));
  // 29 Feb rolls to 1 Mar in non-leap years; clamp to month end.
  if (date.getUTCMonth() !== (month ?? 1) - 1) {
    const monthEnd = new Date(Date.UTC((year ?? 0) + years, month ?? 0, 0));
    return monthEnd.toISOString().slice(0, 10);
  }
  return date.toISOString().slice(0, 10);
}

export function compareISO(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function schemeRules(scheme: SchemeInput): SchemeRules {
  const type = String(scheme.schemeType || scheme.scheme_type || "equity").toLowerCase();
  const name = String(scheme.scheme || scheme.name || "").toLowerCase();
  if (isElss(type, name)) {
    return { schemeType: "elss", lockInDays: 0, lockInYears: 3, exitLoadDays: 0, exitLabel: "ELSS 3-year lock-in" };
  }
  if (isLiquid(type, name)) {
    return { schemeType: "liquid", lockInDays: 0, lockInYears: 0, exitLoadDays: 7, exitLabel: "Liquid fund exit window (7 days)" };
  }
  if (isDebt(type, name)) {
    const days = Number(scheme.exitLoadDays ?? scheme.exit_load_days ?? 90);
    const exitLoadDays = Number.isFinite(days) ? days : 90;
    return {
      schemeType: "debt",
      lockInDays: 0,
      lockInYears: 0,
      exitLoadDays,
      exitLabel: `Debt exit-load window (${exitLoadDays} days)`,
    };
  }
  const days = Number(scheme.exitLoadDays ?? scheme.exit_load_days ?? 365);
  const exitLoadDays = Number.isFinite(days) ? days : 365;
  return {
    schemeType: "equity",
    lockInDays: 0,
    lockInYears: 0,
    exitLoadDays,
    exitLabel: `Equity exit-load window (${exitLoadDays} days)`,
  };
}

function isElss(type: string, name: string): boolean {
  return type === "elss" || name.includes("elss") || name.includes("tax saver") || name.includes("tax plan");
}

function isLiquid(type: string, name: string): boolean {
  return type === "liquid" || name.includes("liquid") || name.includes("overnight");
}

function isDebt(type: string, name: string): boolean {
  return type === "debt" || name.includes("short term") || name.includes("debt") || name.includes("bond");
}

export function eligibilityDate(purchaseDate: string, rules: SchemeRules): string {
  let date = purchaseDate;
  if (rules.lockInYears) date = laterDate(date, addYears(purchaseDate, rules.lockInYears));
  if (rules.lockInDays) date = laterDate(date, addDays(purchaseDate, rules.lockInDays));
  if (rules.exitLoadDays) date = laterDate(date, addDays(purchaseDate, rules.exitLoadDays));
  return date;
}

function laterDate(left: string, right: string): string {
  return left >= right ? left : right;
}

/**
 * Rebuild open lots from chronological transactions.
 * BUY adds a lot. SELL consumes oldest lots first.
 */
export function buildLots(transactions: FundTransaction[], schemesByKey: Map<string, SchemeInput>): OpenLot[] {
  const sorted = [...transactions].sort(compareTransactions);
  const lotsByKey = collectLots(sorted);
  return openLotsFrom(lotsByKey, schemesByKey);
}

function compareTransactions(left: FundTransaction, right: FundTransaction): number {
  const byDate = compareISO(left.date, right.date);
  if (byDate) return byDate;
  return String(left.id).localeCompare(String(right.id));
}

function collectLots(transactions: FundTransaction[]): Map<string, Array<Omit<OpenLot, "schemeType" | "rules" | "eligibleOn">>> {
  const lotsByKey = new Map<string, Array<Omit<OpenLot, "schemeType" | "rules" | "eligibleOn">>>();

  for (const transaction of transactions) {
    const key = lotKey(transaction);
    if (!lotsByKey.has(key)) lotsByKey.set(key, []);
    const lots = lotsByKey.get(key);
    if (!lots) continue;
    const units = Number(transaction.units);
    if (!Number.isFinite(units) || units <= 0) continue;

    if (String(transaction.side).toUpperCase() === "SELL") {
      consumeOldestLots(lots, units);
      continue;
    }

    lots.push({
      id: transaction.id,
      folio: transaction.folio,
      isin: transaction.isin,
      scheme: transaction.scheme,
      purchaseDate: transaction.date,
      units: roundUnits(units),
      nav: Number(transaction.nav) || 0,
      amount: Number(transaction.amount) || 0,
    });
  }
  return lotsByKey;
}

function consumeOldestLots(lots: Array<{ units: number }>, soldUnits: number): void {
  let remaining = soldUnits;
  for (const lot of lots) {
    if (remaining <= 0) break;
    const take = Math.min(lot.units, remaining);
    lot.units = roundUnits(lot.units - take);
    remaining = roundUnits(remaining - take);
  }
}

function openLotsFrom(
  lotsByKey: Map<string, Array<Omit<OpenLot, "schemeType" | "rules" | "eligibleOn">>>,
  schemesByKey: Map<string, SchemeInput>,
): OpenLot[] {
  const open: OpenLot[] = [];
  for (const [key, lots] of lotsByKey) {
    const scheme = schemesByKey.get(key) || schemesByKey.get(key.split("|")[1] || "") || {};
    const rules = schemeRules({ ...scheme, scheme: lots[0]?.scheme, schemeType: scheme.schemeType });
    for (const lot of lots) {
      if (lot.units <= 0.0000005) continue;
      open.push({
        ...lot,
        schemeType: rules.schemeType,
        rules,
        eligibleOn: eligibilityDate(lot.purchaseDate, rules),
      });
    }
  }
  return open;
}

export function lotKey(transaction: { folio?: string; isin?: string; scheme?: string }): string {
  return `${transaction.folio || ""}|${transaction.isin || transaction.scheme || ""}`;
}

function roundUnits(units: number): number {
  return Math.round(units * 1e6) / 1e6;
}

/**
 * Lots that can be sold inside [from, to]:
 * eligibleOn is on or before `to`, and the lot is still held.
 * Status:
 *   already_eligible — eligibleOn <= from
 *   becomes_eligible — from < eligibleOn <= to
 */
export function tenureInRange(
  lots: OpenLot[],
  from: string,
  to: string,
  navByIsin: Map<string, number> = new Map(),
) {
  parseISODate(from);
  parseISODate(to);
  if (from > to) throw new Error("The start date must be on or before the end date.");

  const rows = sellableLots(lots, from, to, navByIsin);
  const funds = groupLotsByFund(rows);
  return {
    from,
    to,
    lotCount: rows.length,
    fundCount: funds.length,
    units: roundUnits(rows.reduce((sum, row) => sum + row.units, 0)),
    value: roundMoney(rows.reduce((sum, row) => sum + row.value, 0)),
    becomesEligibleValue: roundMoney(rows.filter((row) => row.status === "becomes_eligible").reduce((sum, row) => sum + row.value, 0)),
    alreadyEligibleValue: roundMoney(rows.filter((row) => row.status === "already_eligible").reduce((sum, row) => sum + row.value, 0)),
    funds,
    lots: rows,
  };
}

function sellableLots(lots: OpenLot[], from: string, to: string, navByIsin: Map<string, number>): TenureLotRow[] {
  const rows: TenureLotRow[] = [];
  for (const lot of lots) {
    if (lot.eligibleOn > to) continue;
    const nav = Number(navByIsin.get(lot.isin) ?? lot.nav) || 0;
    const status = lot.eligibleOn <= from ? "already_eligible" : "becomes_eligible";
    rows.push({
      lotId: lot.id,
      folio: lot.folio,
      isin: lot.isin,
      scheme: lot.scheme,
      schemeType: lot.schemeType,
      purchaseDate: lot.purchaseDate,
      units: lot.units,
      nav,
      value: roundMoney(lot.units * nav),
      eligibleOn: lot.eligibleOn,
      status,
      reason: lot.rules.exitLabel,
      holdingDaysAtEnd: daysBetween(lot.purchaseDate, to),
    });
  }
  rows.sort((left, right) => compareISO(left.eligibleOn, right.eligibleOn) || left.scheme.localeCompare(right.scheme));
  return rows;
}

function groupLotsByFund(rows: TenureLotRow[]): TenureFundRow[] {
  const funds = new Map<string, TenureFundRow>();
  for (const row of rows) {
    const key = `${row.folio}|${row.isin}`;
    if (!funds.has(key)) {
      funds.set(key, {
        folio: row.folio,
        isin: row.isin,
        scheme: row.scheme,
        schemeType: row.schemeType,
        units: 0,
        value: 0,
        lots: [],
        becomesEligible: 0,
        alreadyEligible: 0,
      });
    }
    const fund = funds.get(key);
    if (!fund) continue;
    fund.units = roundUnits(fund.units + row.units);
    fund.value = roundMoney(fund.value + row.value);
    fund.lots.push(row);
    if (row.status === "becomes_eligible") fund.becomesEligible += 1;
    else fund.alreadyEligible += 1;
  }
  return [...funds.values()].sort((left, right) => right.value - left.value);
}

export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86400000);
}

export function roundMoney(amount: number): number {
  return Math.round((Number(amount) || 0) * 100) / 100;
}
