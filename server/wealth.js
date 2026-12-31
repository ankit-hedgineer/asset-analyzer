import { db } from "./db.js";
import { mfHoldingsFromLots, openLots } from "./seed.js";
import { roundMoney, tenureInRange } from "./tenure.js";
import { aaConfig, latestConsent } from "./aa.js";
import { activeAccessToken, kiteConfig, storedSession } from "./kite.js";

function currentFundHoldings() {
  const broker = db.prepare("SELECT * FROM mf_broker_holdings ORDER BY scheme").all();
  if (!broker.length) return mfHoldingsFromLots();
  return broker.map((row) => {
    const value = roundMoney(row.units * row.last_price);
    const invested = roundMoney(row.units * row.average_price);
    return {
      folio: row.folio,
      isin: row.isin,
      scheme: row.scheme,
      schemeType: db.prepare("SELECT scheme_type FROM schemes WHERE isin = ?").get(row.isin)?.scheme_type || "",
      units: row.units,
      lastNav: row.last_price,
      navDate: row.as_of,
      invested,
      value,
      pnl: roundMoney(value - invested),
      source: row.source,
    };
  }).sort((a, b) => b.value - a.value);
}

export function sources() {
  return db.prepare("SELECT source, mode, detail, updated_at FROM source_status ORDER BY source").all();
}

function appBaseUrl() {
  const port = Number(process.env.PORT) || 8787;
  return (process.env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/$/, "");
}

export function connections() {
  const kite = kiteConfig();
  const aa = aaConfig();
  const session = storedSession();
  return {
    kite: {
      credentialsConfigured: kite.configured,
      connected: Boolean(kite.apiKey && activeAccessToken()),
      missing: kite.missing,
      userName: session?.user_name || null,
      userId: session?.user_id || null,
      redirectPath: "/api/kite/callback",
      redirectUrl: `${appBaseUrl()}/api/kite/callback`,
    },
    accountAggregator: {
      credentialsConfigured: aa.configured,
      missing: aa.missing,
      provider: aa.providerLabel,
      providerId: aa.provider,
      sandbox: aa.sandbox,
      providers: aa.providers,
      baseUrl: aa.base || null,
      authMode: aa.authMode,
      latestConsent: latestConsent(),
      fiTypes: ["DEPOSIT", "NPS", "MUTUAL_FUNDS"],
      epfLive: false,
      redirectPath: "/connections?aa=return",
    },
    sources: sources(),
  };
}

export function overview() {
  const profile = db.prepare("SELECT name, city, email, pan_masked AS panMasked FROM profile WHERE id = 1").get();
  const banks = db.prepare("SELECT * FROM banks ORDER BY balance DESC").all();
  const pf = db.prepare("SELECT * FROM pf WHERE id = 1").get();
  const nps = db.prepare("SELECT * FROM nps WHERE id = 1").get();
  const stocks = stockRows();
  const funds = currentFundHoldings();

  const bankTotal = roundMoney(banks.reduce((s, r) => s + r.balance, 0));
  const pfTotal = roundMoney((pf?.employee_balance || 0) + (pf?.employer_balance || 0) + (pf?.pension_balance || 0));
  const npsTotal = roundMoney((nps?.tier1_value || 0) + (nps?.tier2_value || 0));
  const mfTotal = roundMoney(funds.reduce((s, r) => s + r.value, 0));
  const stockTotal = roundMoney(stocks.reduce((s, r) => s + r.value, 0));
  const total = roundMoney(bankTotal + pfTotal + npsTotal + mfTotal + stockTotal);

  const allocation = [
    { key: "mutual-funds", label: "Mutual funds", value: mfTotal },
    { key: "pf", label: "Provident fund", value: pfTotal },
    { key: "nps", label: "NPS", value: npsTotal },
    { key: "stocks", label: "Stocks", value: stockTotal },
    { key: "banks", label: "Bank balances", value: bankTotal },
  ].map((row) => ({ ...row, pct: total ? Math.round((row.value / total) * 1000) / 10 : 0 }));

  const modes = sources();
  const liveCount = modes.filter((s) => s.mode === "live" || s.mode === "import" || s.mode === "partial").length;
  const demoCount = modes.filter((s) => s.mode === "demo").length;

  return {
    profile,
    asOf: new Date().toISOString(),
    demo: liveCount === 0,
    mixed: liveCount > 0 && demoCount > 0,
    total,
    totals: { banks: bankTotal, pf: pfTotal, nps: npsTotal, mutualFunds: mfTotal, stocks: stockTotal },
    allocation,
    sources: modes,
    connections: connections(),
  };
}

export function bankRows() {
  return db.prepare("SELECT id, bank, account_type AS accountType, masked_number AS maskedNumber, ifsc, balance, as_of AS asOf, source FROM banks ORDER BY balance DESC").all();
}

export function pfView() {
  const pf = db.prepare(`
    SELECT uan_masked AS uanMasked, member_name AS memberName, establishment,
           employee_balance AS employeeBalance, employer_balance AS employerBalance,
           pension_balance AS pensionBalance, as_of AS asOf, source
    FROM pf WHERE id = 1
  `).get();
  const contributions = db.prepare(`
    SELECT wage_month AS wageMonth, employee_share AS employeeShare, employer_share AS employerShare, pension_share AS pensionShare
    FROM pf_contributions ORDER BY wage_month
  `).all();
  const total = roundMoney((pf?.employeeBalance || 0) + (pf?.employerBalance || 0) + (pf?.pensionBalance || 0));
  return { ...pf, total, contributions };
}

export function npsView() {
  const nps = db.prepare(`
    SELECT pran_masked AS pranMasked, cra, tier1_value AS tier1Value, tier2_value AS tier2Value,
           as_of AS asOf, source, allocation_json AS allocationJson
    FROM nps WHERE id = 1
  `).get();
  return {
    ...nps,
    allocation: JSON.parse(nps?.allocationJson || "[]"),
    total: roundMoney((nps?.tier1Value || 0) + (nps?.tier2Value || 0)),
    allocationJson: undefined,
  };
}

export function stockRows() {
  return db.prepare(`
    SELECT id, symbol, exchange, isin, name, quantity, average_price AS averagePrice, last_price AS lastPrice, as_of AS asOf, source
    FROM stocks ORDER BY symbol
  `).all().map((row) => {
    const value = roundMoney(row.quantity * row.lastPrice);
    const invested = roundMoney(row.quantity * row.averagePrice);
    const day = 0;
    return { ...row, value, invested, pnl: roundMoney(value - invested), dayChange: day };
  }).sort((a, b) => b.value - a.value);
}

export function mutualFundView() {
  const holdings = currentFundHoldings();
  const transactions = db.prepare(`
    SELECT id, date, folio, isin, scheme, side, units, nav, amount, source
    FROM mf_transactions ORDER BY date DESC, id DESC LIMIT 40
  `).all();
  const txCount = db.prepare("SELECT COUNT(*) AS n FROM mf_transactions").get().n;
  return {
    holdings,
    transactions,
    transactionCount: txCount,
    value: roundMoney(holdings.reduce((s, r) => s + r.value, 0)),
    invested: roundMoney(holdings.reduce((s, r) => s + r.invested, 0)),
  };
}

export function tenureView(from, to) {
  const lots = openLots();
  const nav = new Map(db.prepare("SELECT isin, last_nav FROM schemes").all().map((r) => [r.isin, r.last_nav]));
  const result = tenureInRange(lots, from, to, nav);
  const txSources = db.prepare("SELECT source, COUNT(*) AS n FROM mf_transactions GROUP BY source").all();
  return { ...result, transactionSources: txSources, lotUniverse: lots.length };
}
