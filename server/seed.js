import { db, getMeta, setMeta, setSource } from "./db.js";
import { buildLots, lotKey, roundMoney } from "./tenure.js";

const SCHEMES = [
  { isin: "INF879O01027", scheme: "Parag Parikh Flexi Cap Fund Direct Growth", schemeType: "equity", exitLoadDays: 365, lastNav: 91.84, navDate: "2026-12-26" },
  { isin: "INF769K01DM9", scheme: "Mirae Asset Large Cap Fund Direct Growth", schemeType: "equity", exitLoadDays: 365, lastNav: 128.42, navDate: "2026-12-26" },
  { isin: "INF179K01CR2", scheme: "HDFC Mid-Cap Opportunities Fund Direct Growth", schemeType: "equity", exitLoadDays: 365, lastNav: 214.65, navDate: "2026-12-26" },
  { isin: "INF846K01EW2", scheme: "Axis ELSS Tax Saver Fund Direct Growth", schemeType: "elss", exitLoadDays: 0, lastNav: 112.37, navDate: "2026-12-26" },
  { isin: "INF109K01VQ1", scheme: "ICICI Prudential Short Term Fund Direct Growth", schemeType: "debt", exitLoadDays: 90, lastNav: 61.28, navDate: "2026-12-26" },
  { isin: "INF200K01UT4", scheme: "SBI Liquid Fund Direct Growth", schemeType: "liquid", exitLoadDays: 7, lastNav: 4126.55, navDate: "2026-12-26" },
];

const FOLIOS = {
  INF879O01027: "18442291",
  INF769K01DM9: "22019834",
  INF179K01CR2: "77341028",
  INF846K01EW2: "55102947",
  INF109K01VQ1: "30918820",
  INF200K01UT4: "66120448",
};

function navOn(scheme, iso) {
  const start = Date.parse("2021-01-01T00:00:00Z");
  const at = Date.parse(`${iso}T00:00:00Z`);
  const years = (at - start) / (365.25 * 86400000);
  const growth = {
    equity: 0.13,
    elss: 0.12,
    debt: 0.07,
    liquid: 0.065,
  }[scheme.schemeType] || 0.1;
  const base = scheme.lastNav / Math.pow(1 + growth, (Date.parse("2026-12-26T00:00:00Z") - start) / (365.25 * 86400000));
  const wobble = 1 + 0.015 * Math.sin(years * 6);
  return roundMoney(base * Math.pow(1 + growth, years) * wobble);
}

function addSip({ isin, start, months, day, amount, stepEvery = 12, step = 0 }) {
  const scheme = SCHEMES.find((s) => s.isin === isin);
  const [sy, sm] = start.split("-").map(Number);
  const rows = [];
  let instalment = amount;
  for (let i = 0; i < months; i += 1) {
    if (i > 0 && step && i % stepEvery === 0) instalment += step;
    const monthIndex = sm - 1 + i;
    const year = sy + Math.floor(monthIndex / 12);
    const month = (monthIndex % 12) + 1;
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (date > "2026-12-26") break;
    const nav = navOn(scheme, date);
    const units = Math.round((instalment / nav) * 1000) / 1000;
    rows.push({
      id: `${isin}-${date}`,
      date,
      folio: FOLIOS[isin],
      isin,
      scheme: scheme.scheme,
      side: "BUY",
      units,
      nav,
      amount: instalment,
      source: "demo",
    });
  }
  return rows;
}

function lump({ id, date, isin, amount }) {
  const scheme = SCHEMES.find((s) => s.isin === isin);
  const nav = navOn(scheme, date);
  return {
    id,
    date,
    folio: FOLIOS[isin],
    isin,
    scheme: scheme.scheme,
    side: "BUY",
    units: Math.round((amount / nav) * 1000) / 1000,
    nav,
    amount,
    source: "demo",
  };
}

export function seedIfEmpty() {
  if (getMeta("seeded") === "demo-v1") return;

  const tx = db.prepare(`
    INSERT INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
    VALUES (@id, @date, @folio, @isin, @scheme, @side, @units, @nav, @amount, @source)
  `);
  const schemeStmt = db.prepare(`
    INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
    VALUES (@isin, @scheme, @schemeType, @exitLoadDays, @lastNav, @navDate)
  `);

  const transactions = [
    ...addSip({ isin: "INF879O01027", start: "2021-04", months: 69, day: 5, amount: 20000, step: 2500 }),
    ...addSip({ isin: "INF769K01DM9", start: "2022-01", months: 60, day: 10, amount: 15000, step: 1000 }),
    ...addSip({ isin: "INF179K01CR2", start: "2023-06", months: 43, day: 12, amount: 10000 }),
    ...addSip({ isin: "INF846K01EW2", start: "2023-01", months: 48, day: 15, amount: 12500 }),
    lump({ id: "st-2024-08-20", date: "2024-08-20", isin: "INF109K01VQ1", amount: 250000 }),
    lump({ id: "st-2026-11-18", date: "2026-11-18", isin: "INF109K01VQ1", amount: 75000 }),
    lump({ id: "liq-2025-11-03", date: "2025-11-03", isin: "INF200K01UT4", amount: 180000 }),
    lump({ id: "liq-2026-12-22", date: "2026-12-22", isin: "INF200K01UT4", amount: 40000 }),
    {
      id: "ppfas-sell-2025-09-16",
      date: "2025-09-16",
      folio: FOLIOS.INF879O01027,
      isin: "INF879O01027",
      scheme: "Parag Parikh Flexi Cap Fund Direct Growth",
      side: "SELL",
      units: 180,
      nav: 84.2,
      amount: 15156,
      source: "demo",
    },
  ];

  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM mf_transactions").run();
    db.prepare("DELETE FROM schemes").run();
    db.prepare("DELETE FROM banks").run();
    db.prepare("DELETE FROM stocks").run();
    db.prepare("DELETE FROM pf_contributions").run();
    db.prepare("DELETE FROM pf").run();
    db.prepare("DELETE FROM nps").run();
    db.prepare("DELETE FROM profile").run();

    db.prepare(`
      INSERT INTO profile (id, name, city, email, pan_masked)
      VALUES (1, 'Meera Iyer', 'Bengaluru', 'meera.iyer@example.com', 'AFMPI****K')
    `).run();

    const banks = [
      ["hdfc", "HDFC Bank", "Salary", "XXXX4821", "HDFC0001234", 384210.45, "2026-12-28"],
      ["icici", "ICICI Bank", "Savings", "XXXX1190", "ICIC0000456", 112450.0, "2026-12-28"],
      ["sbi", "State Bank of India", "Savings", "XXXX7732", "SBIN0007788", 46800.2, "2026-12-27"],
    ];
    const bankStmt = db.prepare(`
      INSERT INTO banks (id, bank, account_type, masked_number, ifsc, balance, as_of, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'demo')
    `);
    for (const row of banks) bankStmt.run(...row);

    db.prepare(`
      INSERT INTO pf (id, uan_masked, member_name, establishment, employee_balance, employer_balance, pension_balance, as_of, source)
      VALUES (1, '1009XXXX2214', 'Meera Iyer', 'Northline Analytics Pvt Ltd', 984220, 612480, 245900, '2026-11-30', 'demo')
    `).run();

    const pfStmt = db.prepare(`
      INSERT INTO pf_contributions (wage_month, employee_share, employer_share, pension_share)
      VALUES (?, ?, ?, ?)
    `);
    const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    for (const month of months) pfStmt.run(month, 21600, 15090, 1250);

    db.prepare(`
      INSERT INTO nps (id, pran_masked, cra, tier1_value, tier2_value, as_of, source, allocation_json)
      VALUES (1, '1100XXXX8841', 'Protean CRA', 976340, 124000, '2026-12-26', 'demo', ?)
    `).run(JSON.stringify([
      { scheme: "E — Equity", tier: "I", value: 488170, pct: 50 },
      { scheme: "C — Corporate bonds", tier: "I", value: 292902, pct: 30 },
      { scheme: "G — Government securities", tier: "I", value: 195268, pct: 20 },
      { scheme: "E — Equity", tier: "II", value: 74400, pct: 60 },
      { scheme: "G — Government securities", tier: "II", value: 49600, pct: 40 },
    ]));

    for (const scheme of SCHEMES) schemeStmt.run(scheme);
    for (const row of transactions) tx.run(row);

    const stocks = [
      ["hdfcbank", "HDFCBANK", "NSE", "INE040A01034", "HDFC Bank", 120, 1498.4, 1786.5],
      ["infy", "INFY", "NSE", "INE009A01021", "Infosys", 85, 1422.0, 1688.75],
      ["reliance", "RELIANCE", "NSE", "INE002A01018", "Reliance Industries", 40, 1288.6, 1416.2],
      ["tcs", "TCS", "NSE", "INE467B01029", "Tata Consultancy Services", 22, 3480.0, 3912.4],
      ["itc", "ITC", "NSE", "INE154A01025", "ITC", 350, 312.5, 468.9],
      ["asianpaint", "ASIANPAINT", "NSE", "INE021A01026", "Asian Paints", 28, 2890.0, 2468.3],
      ["tatamotors", "TATAMOTORS", "NSE", "INE155A01022", "Tata Motors", 140, 642.8, 798.15],
    ];
    const stockStmt = db.prepare(`
      INSERT INTO stocks (id, symbol, exchange, isin, name, quantity, average_price, last_price, as_of, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-12-26', 'demo')
    `);
    for (const row of stocks) stockStmt.run(...row);

    setMeta("seeded", "demo-v1");
    setMeta("dataMode", "demo");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  const now = "Sample data for Meera Iyer. Not fetched from a live institution.";
  for (const source of ["banks", "pf", "nps", "mutual-funds", "stocks", "mf-transactions"]) {
    setSource(source, "demo", now);
  }
}

export function schemesMap() {
  const rows = db.prepare("SELECT * FROM schemes").all();
  const map = new Map();
  for (const row of rows) {
    const scheme = {
      isin: row.isin,
      scheme: row.scheme,
      schemeType: row.scheme_type,
      exitLoadDays: row.exit_load_days,
      lastNav: row.last_nav,
      navDate: row.nav_date,
    };
    map.set(row.isin, scheme);
    map.set(`|${row.isin}`, scheme);
  }
  const folios = db.prepare("SELECT DISTINCT folio, isin FROM mf_transactions").all();
  for (const row of folios) {
    const scheme = map.get(row.isin);
    if (scheme) map.set(`${row.folio}|${row.isin}`, scheme);
  }
  return map;
}

export function openLots() {
  const transactions = db.prepare("SELECT * FROM mf_transactions").all();
  return buildLots(transactions, schemesMap());
}

export function mfHoldingsFromLots() {
  const lots = openLots();
  const schemes = schemesMap();
  const byKey = new Map();
  for (const lot of lots) {
    const key = lotKey(lot);
    if (!byKey.has(key)) {
      const scheme = schemes.get(lot.isin) || {};
      byKey.set(key, {
        folio: lot.folio,
        isin: lot.isin,
        scheme: lot.scheme || scheme.scheme,
        schemeType: scheme.schemeType || lot.schemeType,
        units: 0,
        invested: 0,
        lastNav: scheme.lastNav || lot.nav,
        navDate: scheme.navDate || "",
        source: db.prepare("SELECT source FROM mf_transactions WHERE isin = ? LIMIT 1").get(lot.isin)?.source || "demo",
      });
    }
    const holding = byKey.get(key);
    holding.units += lot.units;
    holding.invested += lot.units * lot.nav;
  }
  return [...byKey.values()].map((h) => {
    const units = Math.round(h.units * 1000) / 1000;
    const value = roundMoney(units * h.lastNav);
    const invested = roundMoney(h.invested);
    return {
      ...h,
      units,
      invested,
      value,
      pnl: roundMoney(value - invested),
    };
  }).sort((a, b) => b.value - a.value);
}
