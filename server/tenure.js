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

export function parseISODate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Dates must be YYYY-MM-DD.");
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error("Invalid calendar date.");
  }
  return value;
}

export function addDays(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function addYears(iso, years) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y + years, m - 1, d));
  // 29 Feb rolls to 1 Mar in non-leap years; clamp to month end.
  if (dt.getUTCMonth() !== m - 1) {
    const end = new Date(Date.UTC(y + years, m, 0));
    return end.toISOString().slice(0, 10);
  }
  return dt.toISOString().slice(0, 10);
}

export function compareISO(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function schemeRules(scheme) {
  const type = String(scheme.schemeType || scheme.scheme_type || "equity").toLowerCase();
  const name = String(scheme.scheme || scheme.name || "").toLowerCase();
  if (type === "elss" || name.includes("elss") || name.includes("tax saver") || name.includes("tax plan")) {
    return { schemeType: "elss", lockInDays: 0, lockInYears: 3, exitLoadDays: 0, exitLabel: "ELSS 3-year lock-in" };
  }
  if (type === "liquid" || name.includes("liquid") || name.includes("overnight")) {
    return { schemeType: "liquid", lockInDays: 0, lockInYears: 0, exitLoadDays: 7, exitLabel: "Liquid fund exit window (7 days)" };
  }
  if (type === "debt" || name.includes("short term") || name.includes("debt") || name.includes("bond")) {
    const days = Number(scheme.exitLoadDays ?? scheme.exit_load_days ?? 90);
    return {
      schemeType: "debt",
      lockInDays: 0,
      lockInYears: 0,
      exitLoadDays: Number.isFinite(days) ? days : 90,
      exitLabel: `Debt exit-load window (${Number.isFinite(days) ? days : 90} days)`,
    };
  }
  const days = Number(scheme.exitLoadDays ?? scheme.exit_load_days ?? 365);
  return {
    schemeType: "equity",
    lockInDays: 0,
    lockInYears: 0,
    exitLoadDays: Number.isFinite(days) ? days : 365,
    exitLabel: `Equity exit-load window (${Number.isFinite(days) ? days : 365} days)`,
  };
}

export function eligibilityDate(purchaseDate, rules) {
  let date = purchaseDate;
  if (rules.lockInYears) date = maxISO(date, addYears(purchaseDate, rules.lockInYears));
  if (rules.lockInDays) date = maxISO(date, addDays(purchaseDate, rules.lockInDays));
  if (rules.exitLoadDays) date = maxISO(date, addDays(purchaseDate, rules.exitLoadDays));
  return date;
}

function maxISO(a, b) {
  return a >= b ? a : b;
}

/**
 * Rebuild open lots from chronological transactions.
 * BUY adds a lot. SELL consumes oldest lots first.
 */
export function buildLots(transactions, schemesByKey) {
  const sorted = [...transactions].sort((a, b) => {
    const byDate = compareISO(a.date, b.date);
    if (byDate) return byDate;
    return String(a.id).localeCompare(String(b.id));
  });

  /** @type {Map<string, object[]>} */
  const lotsByKey = new Map();

  for (const tx of sorted) {
    const key = lotKey(tx);
    if (!lotsByKey.has(key)) lotsByKey.set(key, []);
    const lots = lotsByKey.get(key);
    const units = Number(tx.units);
    if (!Number.isFinite(units) || units <= 0) continue;

    if (String(tx.side).toUpperCase() === "SELL") {
      let remaining = units;
      for (const lot of lots) {
        if (remaining <= 0) break;
        const take = Math.min(lot.units, remaining);
        lot.units = roundUnits(lot.units - take);
        remaining = roundUnits(remaining - take);
      }
      continue;
    }

    lots.push({
      id: tx.id,
      folio: tx.folio,
      isin: tx.isin,
      scheme: tx.scheme,
      purchaseDate: tx.date,
      units: roundUnits(units),
      nav: Number(tx.nav) || 0,
      amount: Number(tx.amount) || 0,
    });
  }

  const open = [];
  for (const [key, lots] of lotsByKey) {
    const scheme = schemesByKey.get(key) || schemesByKey.get(key.split("|")[1]) || {};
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

export function lotKey(tx) {
  return `${tx.folio || ""}|${tx.isin || tx.scheme || ""}`;
}

function roundUnits(n) {
  return Math.round(n * 1e6) / 1e6;
}

/**
 * Lots that can be sold inside [from, to]:
 * eligibleOn is on or before `to`, and the lot is still held.
 * Status:
 *   already_eligible — eligibleOn <= from
 *   becomes_eligible — from < eligibleOn <= to
 */
export function tenureInRange(lots, from, to, navByIsin = new Map()) {
  parseISODate(from);
  parseISODate(to);
  if (from > to) throw new Error("The start date must be on or before the end date.");

  const rows = [];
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

  rows.sort((a, b) => compareISO(a.eligibleOn, b.eligibleOn) || a.scheme.localeCompare(b.scheme));

  const funds = new Map();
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
    fund.units = roundUnits(fund.units + row.units);
    fund.value = roundMoney(fund.value + row.value);
    fund.lots.push(row);
    if (row.status === "becomes_eligible") fund.becomesEligible += 1;
    else fund.alreadyEligible += 1;
  }

  const fundList = [...funds.values()].sort((a, b) => b.value - a.value);
  return {
    from,
    to,
    lotCount: rows.length,
    fundCount: fundList.length,
    units: roundUnits(rows.reduce((s, r) => s + r.units, 0)),
    value: roundMoney(rows.reduce((s, r) => s + r.value, 0)),
    becomesEligibleValue: roundMoney(rows.filter((r) => r.status === "becomes_eligible").reduce((s, r) => s + r.value, 0)),
    alreadyEligibleValue: roundMoney(rows.filter((r) => r.status === "already_eligible").reduce((s, r) => s + r.value, 0)),
    funds: fundList,
    lots: rows,
  };
}

export function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

export function roundMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}
