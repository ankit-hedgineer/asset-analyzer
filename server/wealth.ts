import { db } from "./db.js";
import { mfHoldingsFromLots, openLots } from "./seed.js";
import { roundMoney, tenureInRange } from "./tenure.js";
import { aaConfig, latestConsent } from "./aa.js";
import { activeAccessToken, kiteConfig, storedSession } from "./kite.js";
import { appBaseUrl } from "./env.js";
import { overviewTotal, overviewTotalsExcludingDemo } from "./overview-totals.js";
import { asNumber, asString, type SqlRow } from "./sqlite.js";
import type {
  BankAccount,
  ConnectionsResponse,
  MutualFundHolding,
  MutualFundsResponse,
  NpsAllocation,
  NpsResponse,
  OverviewResponse,
  PfContribution,
  PfResponse,
  Profile,
  SourceStatus,
  StockHolding,
  TenureResponse,
} from "../shared/api-types.js";

function currentFundHoldings(): MutualFundHolding[] {
  const broker = db.prepare("SELECT * FROM mf_broker_holdings ORDER BY scheme").all() as SqlRow[];
  if (!broker.length) return mfHoldingsFromLots();
  return broker.map((row) => brokerHolding(row)).sort((left, right) => right.value - left.value);
}

function brokerHolding(row: SqlRow): MutualFundHolding {
  const units = asNumber(row.units);
  const lastPrice = asNumber(row.last_price);
  const averagePrice = asNumber(row.average_price);
  const value = roundMoney(units * lastPrice);
  const invested = roundMoney(units * averagePrice);
  const scheme = db.prepare("SELECT scheme_type FROM schemes WHERE isin = ?").get(asString(row.isin)) as SqlRow | undefined;
  return {
    folio: asString(row.folio),
    isin: asString(row.isin),
    scheme: asString(row.scheme),
    schemeType: scheme ? asString(scheme.scheme_type) : "",
    units,
    lastNav: lastPrice,
    navDate: asString(row.as_of),
    invested,
    value,
    pnl: roundMoney(value - invested),
    source: asString(row.source),
  };
}

export function sources(): SourceStatus[] {
  return (db.prepare("SELECT source, mode, detail, updated_at FROM source_status ORDER BY source").all() as SqlRow[]).map((row) => ({
    source: asString(row.source),
    mode: asString(row.mode),
    detail: asString(row.detail),
    updated_at: asString(row.updated_at),
  }));
}

export function connections(): ConnectionsResponse {
  const kite = kiteConfig();
  const aggregator = aaConfig();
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
      credentialsConfigured: aggregator.configured,
      missing: aggregator.missing,
      provider: aggregator.providerLabel,
      providerId: aggregator.provider,
      sandbox: aggregator.sandbox,
      providers: aggregator.providers,
      baseUrl: aggregator.base || null,
      authMode: aggregator.authMode,
      latestConsent: latestConsent(),
      fiTypes: ["DEPOSIT", "NPS", "MUTUAL_FUNDS"],
      epfLive: false,
      redirectPath: "/connections?aa=return",
    },
    sources: sources(),
  };
}

export function overview(): OverviewResponse {
  const profile = readProfile();
  const banks = db.prepare("SELECT * FROM banks ORDER BY balance DESC").all() as SqlRow[];
  const pf = db.prepare("SELECT * FROM pf WHERE id = 1").get() as SqlRow | undefined;
  const nps = db.prepare("SELECT * FROM nps WHERE id = 1").get() as SqlRow | undefined;
  const stocks = stockRows();
  const funds = currentFundHoldings();

  const bankTotal = roundMoney(banks.reduce((sum, row) => sum + asNumber(row.balance), 0));
  const pfTotal = roundMoney((pf ? asNumber(pf.employee_balance) : 0) + (pf ? asNumber(pf.employer_balance) : 0) + (pf ? asNumber(pf.pension_balance) : 0));
  const npsTotal = roundMoney((nps ? asNumber(nps.tier1_value) : 0) + (nps ? asNumber(nps.tier2_value) : 0));
  const mfTotal = roundMoney(funds.reduce((sum, row) => sum + row.value, 0));
  const stockTotal = roundMoney(stocks.reduce((sum, row) => sum + row.value, 0));

  const modes = sources();
  const totals = overviewTotalsExcludingDemo(
    { banks: bankTotal, pf: pfTotal, nps: npsTotal, mutualFunds: mfTotal, stocks: stockTotal },
    modes,
  );
  const total = roundMoney(overviewTotal(totals));
  const liveCount = modes.filter((source) => source.mode === "live" || source.mode === "import" || source.mode === "partial").length;
  const demoCount = modes.filter((source) => source.mode === "demo").length;

  return {
    profile,
    asOf: new Date().toISOString(),
    demo: liveCount === 0,
    mixed: liveCount > 0 && demoCount > 0,
    total,
    totals,
    allocation: allocationSlices(totals, total),
    sources: modes,
    connections: connections(),
  };
}

function readProfile(): Profile {
  const row = db.prepare("SELECT name, city, email, pan_masked AS panMasked FROM profile WHERE id = 1").get() as SqlRow | undefined;
  return {
    name: row ? asString(row.name) : "",
    city: row ? asString(row.city) : "",
    email: row ? asString(row.email) : "",
    panMasked: row ? asString(row.panMasked) : "",
  };
}

function allocationSlices(
  totals: { mutualFunds: number; pf: number; nps: number; stocks: number; banks: number },
  total: number,
) {
  return [
    { key: "mutual-funds", label: "Mutual funds", value: totals.mutualFunds },
    { key: "pf", label: "Provident fund", value: totals.pf },
    { key: "nps", label: "NPS", value: totals.nps },
    { key: "stocks", label: "Stocks", value: totals.stocks },
    { key: "banks", label: "Bank balances", value: totals.banks },
  ].map((row) => ({ ...row, pct: total ? Math.round((row.value / total) * 1000) / 10 : 0 }));
}

export function bankRows(): BankAccount[] {
  return (db.prepare("SELECT id, bank, account_type AS accountType, masked_number AS maskedNumber, ifsc, balance, as_of AS asOf, source FROM banks ORDER BY balance DESC").all() as SqlRow[]).map((row) => ({
    id: asString(row.id),
    bank: asString(row.bank),
    accountType: asString(row.accountType),
    maskedNumber: asString(row.maskedNumber),
    ifsc: asString(row.ifsc),
    balance: asNumber(row.balance),
    asOf: asString(row.asOf),
    source: asString(row.source),
  }));
}

export function pfView(): PfResponse {
  const pf = db.prepare(`
    SELECT uan_masked AS uanMasked, member_name AS memberName, establishment,
           employee_balance AS employeeBalance, employer_balance AS employerBalance,
           pension_balance AS pensionBalance, as_of AS asOf, source
    FROM pf WHERE id = 1
  `).get() as SqlRow | undefined;
  const contributions = (db.prepare(`
    SELECT wage_month AS wageMonth, employee_share AS employeeShare, employer_share AS employerShare, pension_share AS pensionShare
    FROM pf_contributions ORDER BY wage_month
  `).all() as SqlRow[]).map((row): PfContribution => ({
    wageMonth: asString(row.wageMonth),
    employeeShare: asNumber(row.employeeShare),
    employerShare: asNumber(row.employerShare),
    pensionShare: asNumber(row.pensionShare),
  }));
  const employeeBalance = pf ? asNumber(pf.employeeBalance) : 0;
  const employerBalance = pf ? asNumber(pf.employerBalance) : 0;
  const pensionBalance = pf ? asNumber(pf.pensionBalance) : 0;
  return {
    uanMasked: pf ? asString(pf.uanMasked) : "",
    memberName: pf ? asString(pf.memberName) : "",
    establishment: pf ? asString(pf.establishment) : "",
    employeeBalance,
    employerBalance,
    pensionBalance,
    asOf: pf ? asString(pf.asOf) : "",
    source: pf ? asString(pf.source) : "",
    total: roundMoney(employeeBalance + employerBalance + pensionBalance),
    contributions,
  };
}

export function npsView(): NpsResponse {
  const nps = db.prepare(`
    SELECT pran_masked AS pranMasked, cra, tier1_value AS tier1Value, tier2_value AS tier2Value,
           as_of AS asOf, source, allocation_json AS allocationJson
    FROM nps WHERE id = 1
  `).get() as SqlRow | undefined;
  const tier1Value = nps ? asNumber(nps.tier1Value) : 0;
  const tier2Value = nps ? asNumber(nps.tier2Value) : 0;
  return {
    pranMasked: nps ? asString(nps.pranMasked) : "",
    cra: nps ? asString(nps.cra) : "",
    tier1Value,
    tier2Value,
    asOf: nps ? asString(nps.asOf) : "",
    source: nps ? asString(nps.source) : "",
    allocation: JSON.parse(nps ? asString(nps.allocationJson, "[]") : "[]") as NpsAllocation[],
    total: roundMoney(tier1Value + tier2Value),
  };
}

export function stockRows(): StockHolding[] {
  return (db.prepare(`
    SELECT id, symbol, exchange, isin, name, quantity, average_price AS averagePrice, last_price AS lastPrice, as_of AS asOf, source
    FROM stocks ORDER BY symbol
  `).all() as SqlRow[]).map((row) => {
    const quantity = asNumber(row.quantity);
    const lastPrice = asNumber(row.lastPrice);
    const averagePrice = asNumber(row.averagePrice);
    const value = roundMoney(quantity * lastPrice);
    const invested = roundMoney(quantity * averagePrice);
    return {
      id: asString(row.id),
      symbol: asString(row.symbol),
      exchange: asString(row.exchange),
      isin: asString(row.isin),
      name: asString(row.name),
      quantity,
      averagePrice,
      lastPrice,
      asOf: asString(row.asOf),
      source: asString(row.source),
      value,
      invested,
      pnl: roundMoney(value - invested),
      dayChange: 0,
    };
  }).sort((left, right) => right.value - left.value);
}

export function mutualFundView(): MutualFundsResponse {
  const holdings = currentFundHoldings();
  const transactions = (db.prepare(`
    SELECT id, date, folio, isin, scheme, side, units, nav, amount, source
    FROM mf_transactions ORDER BY date DESC, id DESC LIMIT 40
  `).all() as SqlRow[]).map((row) => ({
    id: asString(row.id),
    date: asString(row.date),
    folio: asString(row.folio),
    isin: asString(row.isin),
    scheme: asString(row.scheme),
    side: asString(row.side),
    units: asNumber(row.units),
    nav: asNumber(row.nav),
    amount: asNumber(row.amount),
    source: asString(row.source),
  }));
  const countRow = db.prepare("SELECT COUNT(*) AS n FROM mf_transactions").get() as SqlRow;
  return {
    holdings,
    transactions,
    transactionCount: asNumber(countRow.n),
    value: roundMoney(holdings.reduce((sum, row) => sum + row.value, 0)),
    invested: roundMoney(holdings.reduce((sum, row) => sum + row.invested, 0)),
  };
}

export function tenureView(from: string, to: string): TenureResponse {
  const lots = openLots();
  const nav = new Map(
    (db.prepare("SELECT isin, last_nav FROM schemes").all() as SqlRow[]).map((row) => [asString(row.isin), asNumber(row.last_nav)]),
  );
  const result = tenureInRange(lots, from, to, nav);
  const transactionSources = (db.prepare("SELECT source, COUNT(*) AS n FROM mf_transactions GROUP BY source").all() as SqlRow[]).map((row) => ({
    source: asString(row.source),
    n: asNumber(row.n),
  }));
  return { ...result, transactionSources, lotUniverse: lots.length };
}
