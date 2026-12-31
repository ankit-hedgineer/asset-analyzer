import fs from "node:fs";
import path from "node:path";

const ENV_KEY = /^[A-Z_][A-Z0-9_]*$/;

/** Load KEY=VALUE pairs from a local .env file. Existing environment values win. */
export function loadEnvFile(file = path.resolve(".env")): void {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    applyEnvLine(rawLine);
  }
}

function applyEnvLine(rawLine: string): void {
  const line = rawLine.trim();
  if (!line || line.startsWith("#")) return;
  const equalsIndex = line.indexOf("=");
  if (equalsIndex <= 0) return;
  const key = line.slice(0, equalsIndex).trim();
  if (!ENV_KEY.test(key)) return;
  if (process.env[key]) return;
  process.env[key] = unquote(line.slice(equalsIndex + 1).trim());
}

function unquote(value: string): string {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

export function readEnv(name: string): string {
  return (process.env[name] || "").trim();
}

export function appPort(): number {
  return Number(process.env.PORT) || 8787;
}

export function appBaseUrl(): string {
  const port = appPort();
  return (process.env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/$/, "");
}
