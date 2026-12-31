import crypto from "node:crypto";
import { db, setSource } from "./db.js";
import { HttpError } from "./http-error.js";
import { readJson, asRecord, jsonText } from "./json.js";
import { readEnv } from "./env.js";
import { asNumber, asString, type SqlRow } from "./sqlite.js";

const KITE_API = "https://api.kite.trade";
const KITE_LOGIN = "https://kite.zerodha.com/connect/login";

export interface KiteConfig {
  configured: boolean;
  canCall: boolean;
  missing: string[];
  apiKey: string;
  apiSecret: string;
  envToken: string;
}

export interface KiteSession {
  access_token: string;
  user_id: string | null;
  user_name: string | null;
  login_time: string | null;
}

export function kiteConfig(): KiteConfig {
  const apiKey = readEnv("KITE_API_KEY");
  const apiSecret = readEnv("KITE_API_SECRET");
  const envToken = readEnv("KITE_ACCESS_TOKEN");
  const missing: string[] = [];
  if (!apiKey) missing.push("KITE_API_KEY");
  if (!apiSecret) missing.push("KITE_API_SECRET");
  return {
    configured: Boolean(apiKey && apiSecret),
    canCall: Boolean(apiKey && (envToken || storedSessionToken())),
    missing,
    apiKey,
    apiSecret,
    envToken,
  };
}

function storedSessionToken(): string {
  try {
    return storedSession()?.access_token || "";
  } catch {
    return "";
  }
}

export function storedSession(): KiteSession | null {
  const row = db.prepare("SELECT access_token, user_id, user_name, login_time FROM kite_session WHERE id = 1").get() as SqlRow | undefined;
  if (!row) return null;
  return {
    access_token: asString(row.access_token),
    user_id: row.user_id == null ? null : asString(row.user_id),
    user_name: row.user_name == null ? null : asString(row.user_name),
    login_time: row.login_time == null ? null : asString(row.login_time),
  };
}

export function activeAccessToken(): string {
  const config = kiteConfig();
  if (config.envToken) return config.envToken;
  return storedSession()?.access_token || "";
}

export function kiteLoginUrl(baseUrl: string): { url: string; redirectUrl: string } | null {
  const config = kiteConfig();
  if (!config.configured) return null;
  const redirectUrl = `${baseUrl.replace(/\/$/, "")}/api/kite/callback`;
  const params = new URLSearchParams({
    v: "3",
    api_key: config.apiKey,
    redirect_params: `next=${encodeURIComponent("/connections")}`,
  });
  return {
    url: `${KITE_LOGIN}?${params.toString()}`,
    redirectUrl,
  };
}

export async function exchangeRequestToken(requestToken: string): Promise<{ userId: unknown; userName: unknown }> {
  const config = kiteConfig();
  if (!config.configured) throw new Error("Kite API key and secret are not configured.");
  if (!requestToken || typeof requestToken !== "string" || requestToken.length > 200) {
    throw new Error("Missing Kite request token.");
  }
  const checksum = crypto.createHash("sha256").update(`${config.apiKey}${requestToken}${config.apiSecret}`).digest("hex");
  const body = new URLSearchParams({
    api_key: config.apiKey,
    request_token: requestToken,
    checksum,
  });
  const response = await fetch(`${KITE_API}/session/token`, {
    method: "POST",
    headers: { "X-Kite-Version": "3", "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = await readJson(response);
  const data = asRecord(json.data);
  if (!response.ok || json.status !== "success" || !data.access_token) {
    throw new Error(jsonText(json.message) || `Kite token exchange failed (${response.status}).`);
  }
  saveKiteSession(data);
  if (data.user_name) {
    db.prepare("UPDATE profile SET name = ?, city = ? WHERE id = 1").run(String(data.user_name).slice(0, 80), "India");
  }
  return { userId: data.user_id, userName: data.user_name };
}

function saveKiteSession(data: Record<string, unknown>): void {
  db.prepare(`
    INSERT INTO kite_session (id, access_token, user_id, user_name, login_time)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      access_token = excluded.access_token,
      user_id = excluded.user_id,
      user_name = excluded.user_name,
      login_time = excluded.login_time
  `).run(String(data.access_token), jsonText(data.user_id), jsonText(data.user_name), jsonText(data.login_time));
}

async function kiteGet(pathname: string): Promise<unknown> {
  const config = kiteConfig();
  const token = activeAccessToken();
  if (!config.apiKey || !token) throw new Error("Kite is not connected.");
  const response = await fetch(`${KITE_API}${pathname}`, {
    headers: {
      "X-Kite-Version": "3",
      Authorization: `token ${config.apiKey}:${token}`,
    },
  });
  const json = await readJson(response);
  if (!response.ok || json.status !== "success") {
    throw new HttpError(jsonText(json.message) || `Kite request failed (${response.status}).`, response.status);
  }
  return json.data;
}

function classifyScheme(name: unknown): { schemeType: string; exitLoadDays: number } {
  const normalized = String(name || "").toLowerCase();
  if (normalized.includes("elss") || normalized.includes("tax saver") || normalized.includes("tax plan")) {
    return { schemeType: "elss", exitLoadDays: 0 };
  }
  if (normalized.includes("liquid") || normalized.includes("overnight")) return { schemeType: "liquid", exitLoadDays: 7 };
  if (normalized.includes("debt") || normalized.includes("bond") || normalized.includes("short term") || normalized.includes("gilt")) {
    return { schemeType: "debt", exitLoadDays: 90 };
  }
  return { schemeType: "equity", exitLoadDays: 365 };
}

export async function syncKitePortfolio(): Promise<{ stocks: number; mutualFunds: number; recentOrders: number }> {
  const [mfHoldings, equityHoldings, mfOrders] = await Promise.all([
    kiteGet("/mf/holdings"),
    kiteGet("/portfolio/holdings"),
    kiteGet("/mf/orders"),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const holdings = asObjectList(mfHoldings);
  const stocks = asObjectList(equityHoldings);
  const orders = asObjectList(mfOrders);

  db.exec("BEGIN");
  try {
    replaceKiteStocks(stocks, today);
    replaceKiteMutualFunds(holdings, today);
    importRecentKiteOrders(orders, today);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  markKiteSources();
  return {
    stocks: stocks.length,
    mutualFunds: holdings.length,
    recentOrders: orders.length,
  };
}

function asObjectList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asRecord(item));
}

function replaceKiteStocks(holdings: Record<string, unknown>[], today: string): void {
  db.prepare("DELETE FROM stocks WHERE source = 'kite' OR source = 'demo'").run();
  const insert = db.prepare(`
    INSERT INTO stocks (id, symbol, exchange, isin, name, quantity, average_price, last_price, as_of, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'kite')
  `);
  for (const row of holdings) {
    const quantity = Number(row.quantity) || 0;
    if (quantity <= 0) continue;
    insert.run(
      `${row.exchange || "NSE"}:${row.tradingsymbol}`,
      jsonText(row.tradingsymbol),
      jsonText(row.exchange || "NSE"),
      jsonText(row.isin),
      jsonText(row.tradingsymbol),
      quantity,
      Number(row.average_price) || 0,
      Number(row.last_price) || 0,
      today,
    );
  }
}

function replaceKiteMutualFunds(holdings: Record<string, unknown>[], today: string): void {
  // Live holdings replace demo marks. Sample transaction lots are removed so
  // the sell window does not mix demo history with a real portfolio.
  db.prepare("DELETE FROM mf_transactions WHERE source = 'demo'").run();
  db.prepare("DELETE FROM schemes").run();
  db.prepare("DELETE FROM mf_broker_holdings").run();
  const insertScheme = db.prepare(`
    INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertHolding = db.prepare(`
    INSERT INTO mf_broker_holdings (id, folio, isin, scheme, units, average_price, last_price, as_of, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'kite')
  `);
  for (const row of holdings) {
    const isin = jsonText(row.tradingsymbol);
    const rules = classifyScheme(row.fund);
    insertScheme.run(isin, jsonText(row.fund), rules.schemeType, rules.exitLoadDays, Number(row.last_price) || 0, jsonText(row.last_price_date) || today);
    insertHolding.run(
      `${row.folio || ""}:${isin}`,
      jsonText(row.folio),
      isin,
      jsonText(row.fund),
      Number(row.quantity) || 0,
      Number(row.average_price) || 0,
      Number(row.last_price) || 0,
      jsonText(row.last_price_date) || today,
    );
  }
}

function importRecentKiteOrders(orders: Record<string, unknown>[], today: string): void {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'kite')
  `);
  for (const order of orders) {
    if (String(order.status).toUpperCase() !== "COMPLETE") continue;
    const units = Number(order.quantity) || 0;
    if (units <= 0) continue;
    const date = String(order.exchange_timestamp || order.order_timestamp || today).slice(0, 10);
    insert.run(
      `kite-${order.order_id}`,
      date,
      jsonText(order.folio),
      jsonText(order.tradingsymbol),
      jsonText(order.fund),
      String(order.transaction_type || "BUY").toUpperCase(),
      units,
      Number(order.average_price || order.price) || 0,
      Number(order.amount) || 0,
    );
  }
}

function markKiteSources(): void {
  setSource("stocks", "live", "Zerodha Kite Connect /portfolio/holdings");
  setSource("mutual-funds", "live", "Zerodha Kite Connect /mf/holdings");
  const history = db.prepare("SELECT source, COUNT(*) AS n FROM mf_transactions GROUP BY source").all() as SqlRow[];
  const olderCount = history
    .filter((row) => asString(row.source) === "aa" || asString(row.source) === "import")
    .reduce((sum, row) => sum + asNumber(row.n), 0);
  setSource(
    "mf-transactions",
    olderCount > 0 ? "live" : "partial",
    olderCount > 0
      ? "Mutual-fund lots come from Account Aggregator or an uploaded statement, plus Kite orders from the last 7 days."
      : "Kite returned holdings and only the last 7 days of mutual-fund orders. Upload a statement or approve Account Aggregator consent for older lots.",
  );
}

export function clearKiteSession(): void {
  db.prepare("DELETE FROM kite_session").run();
}
