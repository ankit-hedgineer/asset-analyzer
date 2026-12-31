import type { Express, Request, Response } from "express";
import { bankRows, connections, mutualFundView, npsView, overview, pfView, stockRows, tenureView } from "./wealth.js";
import { clearKiteSession, exchangeRequestToken, kiteConfig, kiteLoginUrl, syncKitePortfolio } from "./kite.js";
import { aaConfig, consentStatus, createConsent, fetchConsentData } from "./aa.js";
import { importMfCsv, importPfCsv } from "./imports.js";
import { parseISODate } from "./tenure.js";
import { errorMessage, errorStatus } from "./http-error.js";

export function registerRoutes(app: Express, baseUrl: string): void {
  registerReadRoutes(app);
  registerTenureRoute(app);
  registerKiteRoutes(app, baseUrl);
  registerAggregatorRoutes(app, baseUrl);
  registerImportRoutes(app);
}

function sendError(res: Response, err: unknown, fallbackStatus = 400): void {
  res.status(errorStatus(err, fallbackStatus)).json({ error: errorMessage(err) });
}

function registerReadRoutes(app: Express): void {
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
}

function registerTenureRoute(app: Express): void {
  app.get("/api/mutual-funds/tenure", (req, res) => {
    try {
      const from = parseISODate(String(req.query.from || ""));
      const to = parseISODate(String(req.query.to || ""));
      res.json(tenureView(from, to));
    } catch (err) {
      sendError(res, err);
    }
  });
}

function registerKiteRoutes(app: Express, baseUrl: string): void {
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
      await completeKiteLogin(req);
      res.redirect("/connections?kite=connected");
    } catch (err) {
      const message = encodeURIComponent(errorMessage(err, "Kite login failed"));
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
      res.json(await syncKitePortfolio());
    } catch (err) {
      sendError(res, err, 502);
    }
  });

  app.post("/api/kite/disconnect", (_req, res) => {
    clearKiteSession();
    res.json({ ok: true });
  });
}

async function completeKiteLogin(req: Request): Promise<void> {
  if (String(req.query.status || "").toLowerCase() === "error" || !req.query.request_token) {
    throw new Error("Zerodha login did not return a request token.");
  }
  const token = String(req.query.request_token || "");
  await exchangeRequestToken(token);
  await syncKitePortfolio();
}

function registerAggregatorRoutes(app: Express, baseUrl: string): void {
  app.post("/api/aa/consent", async (req, res) => {
    try {
      const aggregator = aaConfig();
      if (!aggregator.configured) {
        res.status(409).json({ error: `Set ${aggregator.missing.join(", ")} before starting Account Aggregator consent.` });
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
}

function registerImportRoutes(app: Express): void {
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
}
