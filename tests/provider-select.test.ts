import test from "node:test";
import assert from "node:assert/strict";
import { aaConfig } from "../server/aa.js";
import { kiteConfig } from "../server/kite.js";

const AA_KEYS = [
  "AA_PROVIDER",
  "ONEMONEY_CLIENT_ID",
  "ONEMONEY_CLIENT_SECRET",
  "ONEMONEY_ORGANISATION_ID",
  "ONEMONEY_APP_IDENTIFIER",
  "ONEMONEY_PRODUCT_ID",
  "SETU_CLIENT_ID",
  "SETU_CLIENT_SECRET",
  "SETU_PRODUCT_INSTANCE_ID",
  "FINVU_BEARER_TOKEN",
];

function snapshot(keys: string[]): Record<string, string | undefined> {
  return Object.fromEntries(keys.map((key) => [key, process.env[key]]));
}

function restore(previous: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
}

test("AA_PROVIDER selects Finvu even when that path is not configured", () => {
  const previous = snapshot(AA_KEYS);
  for (const key of AA_KEYS) delete process.env[key];
  process.env.AA_PROVIDER = "finvu";
  try {
    const config = aaConfig();
    assert.equal(config.provider, "finvu");
    assert.equal(config.configured, false);
    assert.ok(config.missing.includes("FINVU_BEARER_TOKEN"));
  } finally {
    restore(previous);
  }
});

test("blank AA_PROVIDER uses the first configured provider", () => {
  const previous = snapshot(AA_KEYS);
  for (const key of AA_KEYS) delete process.env[key];
  process.env.SETU_CLIENT_ID = "setu-client";
  process.env.SETU_CLIENT_SECRET = "setu-secret";
  process.env.SETU_PRODUCT_INSTANCE_ID = "setu-product";
  try {
    const config = aaConfig();
    assert.equal(config.provider, "setu");
    assert.equal(config.configured, true);
  } finally {
    restore(previous);
  }
});

test("Kite config reads KITE_ACCESS_TOKEN without requiring a browser session", () => {
  const previous = snapshot(["KITE_API_KEY", "KITE_API_SECRET", "KITE_ACCESS_TOKEN"]);
  process.env.KITE_API_KEY = "test-key";
  process.env.KITE_API_SECRET = "test-secret";
  process.env.KITE_ACCESS_TOKEN = "test-token";
  try {
    const config = kiteConfig();
    assert.equal(config.configured, true);
    assert.equal(config.envToken, "test-token");
    assert.equal(config.canCall, true);
    assert.deepEqual(config.missing, []);
  } finally {
    restore(previous);
  }
});
