import crypto from "node:crypto";
import { db, setSource } from "./db.js";

const KITE_API = "https://api.kite.trade";
const KITE_LOGIN = "https://kite.zerodha.com/connect/login";

export function kiteConfig() {
  const apiKey = (process.env.KITE_API_KEY || "").trim();
  const apiSecret = (process.env.KITE_API_SECRET || "").trim();
  const envToken = (process.env.KITE_ACCESS_TOKEN || "").trim();
  const missing = [];
  if (!apiKey) missing.push("KITE_API_KEY");
  if (!apiSecret) missing.push("KITE_API_SECRET");
  return {
    configured: Boolean(apiKey && apiSecret),
    canCall: Boolean(apiKey && (envToken || storedSessionSafe())),
    missing,
    apiKey,
    apiSecret,
    envToken,
  };
}

function storedSessionSafe() {
  try {
    return storedSession()?.access_token || "";
  } catch {
    return "";
  }
}

export function storedSession() {
  return db.prepare("SELECT access_token, user_id, user_name, login_time FROM kite_session WHERE id = 1").get() || null;
}

export function activeAccessToken() {
  const cfg = kiteConfig();
  if (cfg.envToken) return cfg.envToken;
  return storedSession()?.access_token || "";
}

export function kiteLoginUrl(baseUrl) {
  const cfg = kiteConfig();
  if (!cfg.configured) return null;
  const redirect = `${baseUrl.replace(/\/$/, "")}/api/kite/callback`;
  const params = new URLSearchParams({
    v: "3",
    api_key: cfg.apiKey,
    redirect_params: `next=${encodeURIComponent("/connections")}`,
  });
  return {
    url: `${KITE_LOGIN}?${params.toString()}`,
    redirectUrl: redirect,
  };
}

export async function exchangeRequestToken(requestToken) {
  const cfg = kiteConfig();
  if (!cfg.configured) throw new Error("Kite API key and secret are not configured.");
  if (!requestToken || typeof requestToken !== "string" || requestToken.length > 200) {
    throw new Error("Missing Kite request token.");
  }
  const checksum = crypto.createHash("sha256").update(`${cfg.apiKey}${requestToken}${cfg.apiSecret}`).digest("hex");
  const body = new URLSearchParams({
    api_key: cfg.apiKey,
    request_token: requestToken,
    checksum,
  });
  const res = await fetch(`${KITE_API}/session/token`, {
    method: "POST",
    headers: { "X-Kite-Version": "3", "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status !== "success" || !json.data?.access_token) {
    throw new Error(json.message || `Kite token exchange failed (${res.status}).`);
  }
  db.prepare(`
    INSERT INTO kite_session (id, access_token, user_id, user_name, login_time)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      access_token = excluded.access_token,
      user_id = excluded.user_id,
      user_name = excluded.user_name,
      login_time = excluded.login_time
  `).run(json.data.access_token, json.data.user_id || "", json.data.user_name || "", json.data.login_time || "");
  if (json.data.user_name) {
    db.prepare("UPDATE profile SET name = ?, city = ? WHERE id = 1").run(String(json.data.user_name).slice(0, 80), "India");
  }
  return { userId: json.data.user_id, userName: json.data.user_name };
}

async function kiteGet(pathname) {
  const cfg = kiteConfig();
  const token = activeAccessToken();
  if (!cfg.apiKey || !token) throw new Error("Kite is not connected.");
  const res = await fetch(`${KITE_API}${pathname}`, {
    headers: {
      "X-Kite-Version": "3",
      Authorization: `token ${cfg.apiKey}:${token}`,
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status !== "success") {
    const message = json.message || `Kite request failed (${res.status}).`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return json.data;
}

function classifyScheme(name) {
  const n = String(name || "").toLowerCase();
  if (n.includes("elss") || n.includes("tax saver") || n.includes("tax plan")) return { schemeType: "elss", exitLoadDays: 0 };
  if (n.includes("liquid") || n.includes("overnight")) return { schemeType: "liquid", exitLoadDays: 7 };
  if (n.includes("debt") || n.includes("bond") || n.includes("short term") || n.includes("gilt")) return { schemeType: "debt", exitLoadDays: 90 };
  return { schemeType: "equity", exitLoadDays: 365 };
}

export async function syncKitePortfolio() {
  const [mfHoldings, equityHoldings, mfOrders] = await Promise.all([
    kiteGet("/mf/holdings"),
    kiteGet("/portfolio/holdings"),
    kiteGet("/mf/orders"),
  ]);

  const today = new Date().toISOString().slice(0, 10);

  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM stocks WHERE source = 'kite' OR source = 'demo'").run();
    const stockStmt = db.prepare(`
      INSERT INTO stocks (id, symbol, exchange, isin, name, quantity, average_price, last_price, as_of, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'kite')
    `);
    for (const row of equityHoldings || []) {
      const qty = Number(row.quantity) || 0;
      if (qty <= 0) continue;
      stockStmt.run(
        `${row.exchange || "NSE"}:${row.tradingsymbol}`,
        row.tradingsymbol,
        row.exchange || "NSE",
        row.isin || "",
        row.tradingsymbol,
        qty,
        Number(row.average_price) || 0,
        Number(row.last_price) || 0,
        today,
      );
    }

    // Live holdings replace demo marks. Sample transaction lots are removed so
    // the sell window does not mix demo history with a real portfolio.
    db.prepare("DELETE FROM mf_transactions WHERE source = 'demo'").run();
    db.prepare("DELETE FROM schemes").run();
    db.prepare("DELETE FROM mf_broker_holdings").run();
    const schemeStmt = db.prepare(`
      INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const holdingStmt = db.prepare(`
      INSERT INTO mf_broker_holdings (id, folio, isin, scheme, units, average_price, last_price, as_of, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'kite')
    `);
    for (const row of mfHoldings || []) {
      const isin = row.tradingsymbol;
      const rules = classifyScheme(row.fund);
      schemeStmt.run(isin, row.fund, rules.schemeType, rules.exitLoadDays, Number(row.last_price) || 0, row.last_price_date || today);
      holdingStmt.run(
        `${row.folio || ""}:${isin}`,
        row.folio || "",
        isin,
        row.fund,
        Number(row.quantity) || 0,
        Number(row.average_price) || 0,
        Number(row.last_price) || 0,
        row.last_price_date || today,
      );
    }

    const txStmt = db.prepare(`
      INSERT OR IGNORE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'kite')
    `);
    let importedOrders = 0;
    for (const order of mfOrders || []) {
      if (String(order.status).toUpperCase() !== "COMPLETE") continue;
      const units = Number(order.quantity) || 0;
      if (units <= 0) continue;
      const date = String(order.exchange_timestamp || order.order_timestamp || today).slice(0, 10);
      txStmt.run(
        `kite-${order.order_id}`,
        date,
        order.folio || "",
        order.tradingsymbol,
        order.fund,
        String(order.transaction_type || "BUY").toUpperCase(),
        units,
        Number(order.average_price || order.price) || 0,
        Number(order.amount) || 0,
      );
      importedOrders += 1;
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  setSource("stocks", "live", "Zerodha Kite Connect /portfolio/holdings");
  setSource("mutual-funds", "live", "Zerodha Kite Connect /mf/holdings");
  const history = db.prepare("SELECT source, COUNT(*) AS n FROM mf_transactions GROUP BY source").all();
  const older = history.filter((row) => row.source === "aa" || row.source === "import").reduce((sum, row) => sum + row.n, 0);
  setSource(
    "mf-transactions",
    older > 0 ? "live" : "partial",
    older > 0
      ? "Mutual-fund lots come from Account Aggregator or an uploaded statement, plus Kite orders from the last 7 days."
      : "Kite returned holdings and only the last 7 days of mutual-fund orders. Upload a statement or approve Account Aggregator consent for older lots.",
  );

  return {
    stocks: (equityHoldings || []).length,
    mutualFunds: (mfHoldings || []).length,
    recentOrders: (mfOrders || []).length,
  };
}

export function clearKiteSession() {
  db.prepare("DELETE FROM kite_session").run();
}
