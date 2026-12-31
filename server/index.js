import fs from "node:fs";
import path from "node:path";
import express from "express";
import { loadEnvFile } from "./env.js";
import { seedIfEmpty } from "./seed.js";
import { bankRows, connections, mutualFundView, npsView, overview, pfView, stockRows, tenureView } from "./wealth.js";
import { clearKiteSession, exchangeRequestToken, kiteConfig, kiteLoginUrl, syncKitePortfolio } from "./kite.js";
import { aaConfig, consentStatus, createConsent, fetchConsentData } from "./aa.js";
import { importMfCsv, importPfCsv } from "./imports.js";
import { parseISODate } from "./tenure.js";

loadEnvFile();
seedIfEmpty();

const app = express();
const port = Number(process.env.PORT) || 8787;
const baseUrl = (process.env.APP_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/$/, "");

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

function sendError(res, err, status = 400) {
  const message = err instanceof Error ? err.message : "Request failed.";
  res.status(err.status && err.status >= 400 && err.status < 600 ? err.status : status).json({ error: message });
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/overview", (_req, res) => {
  res.json(overview());
});

app.get("/api/connections", (_req, res) => {
  res.json(connections());
});

app.get("/api/banks", (_req, res) => {
  res.json({ accounts: bankRows() });
});

app.get("/api/pf", (_req, res) => {
  res.json(pfView());
});

app.get("/api/nps", (_req, res) => {
  res.json(npsView());
});

app.get("/api/stocks", (_req, res) => {
  res.json({ holdings: stockRows() });
});

app.get("/api/mutual-funds", (_req, res) => {
  res.json(mutualFundView());
});

app.get("/api/mutual-funds/tenure", (req, res) => {
  try {
    const from = parseISODate(String(req.query.from || ""));
    const to = parseISODate(String(req.query.to || ""));
    res.json(tenureView(from, to));
  } catch (err) {
    sendError(res, err);
  }
});

app.get("/api/kite/login", (_req, res) => {
  const login = kiteLoginUrl(baseUrl);
  if (!login) {
    res.status(409).json({ error: "Set KITE_API_KEY and KITE_API_SECRET on the server before connecting Zerodha." });
    return;
  }
  res.json(login);
});

app.get("/api/kite/callback", async (req, res) => {
  try {
    if (String(req.query.status || "").toLowerCase() === "error" || !req.query.request_token) {
      throw new Error("Zerodha login did not return a request token.");
    }
    const token = String(req.query.request_token || "");
    await exchangeRequestToken(token);
    await syncKitePortfolio();
    res.redirect("/connections?kite=connected");
  } catch (err) {
    const message = encodeURIComponent(err instanceof Error ? err.message : "Kite login failed");
    res.redirect(`/connections?kite=error&reason=${message}`);
  }
});

app.post("/api/kite/sync", async (_req, res) => {
  try {
    const kite = kiteConfig();
    if (!kite.apiKey) {
      res.status(409).json({ error: "KITE_API_KEY is not set." });
      return;
    }
    const result = await syncKitePortfolio();
    res.json(result);
  } catch (err) {
    sendError(res, err, 502);
  }
});

app.post("/api/kite/disconnect", (_req, res) => {
  clearKiteSession();
  res.json({ ok: true });
});

app.post("/api/aa/consent", async (req, res) => {
  try {
    if (!aaConfig().configured) {
      res.status(409).json({ error: "Set SETU_CLIENT_ID, SETU_CLIENT_SECRET, and SETU_PRODUCT_INSTANCE_ID before starting Account Aggregator consent." });
      return;
    }
    const result = await createConsent({
      vua: req.body?.vua,
      redirectUrl: `${baseUrl}/connections?aa=return`,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err, 502);
  }
});

app.get("/api/aa/consent/:id", async (req, res) => {
  try {
    res.json(await consentStatus(req.params.id));
  } catch (err) {
    sendError(res, err, 502);
  }
});

app.post("/api/aa/fetch", async (req, res) => {
  try {
    res.json(await fetchConsentData(String(req.body?.consentId || "")));
  } catch (err) {
    sendError(res, err, 502);
  }
});

app.post("/api/import/pf", (req, res) => {
  try {
    res.json(importPfCsv(String(req.body?.csv || "")));
  } catch (err) {
    sendError(res, err);
  }
});

app.post("/api/import/mutual-funds", (req, res) => {
  try {
    res.json(importMfCsv(String(req.body?.csv || "")));
  } catch (err) {
    sendError(res, err);
  }
});

const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api")) return next();
    res.sendFile(path.join(dist, "index.html"));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Asset Analyzer listening on ${baseUrl}`);
});
