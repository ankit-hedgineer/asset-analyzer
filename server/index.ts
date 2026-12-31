import fs from "node:fs";
import path from "node:path";
import express from "express";
import { loadEnvFile, appBaseUrl, appPort } from "./env.js";
import { seedIfEmpty } from "./seed.js";
import { registerRoutes } from "./routes.js";

loadEnvFile();
seedIfEmpty();

const app = express();
const port = appPort();
const baseUrl = appBaseUrl();

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
registerRoutes(app, baseUrl);
serveBuiltApp(app);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Asset Analyzer listening on ${baseUrl}`);
});

function serveBuiltApp(app: express.Express): void {
  const dist = path.resolve("dist");
  if (!fs.existsSync(dist)) return;
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api")) return next();
    res.sendFile(path.join(dist, "index.html"));
  });
}
