import test from "node:test";
import assert from "node:assert/strict";
import { finvuToPayload, onemoneyToPayload } from "../server/aa-shape.js";
import { parseFiPayload } from "../server/aa-parse.js";
import { aaConfig } from "../server/aa.js";
import { kiteConfig } from "../server/kite.js";

const PROVIDER_ENV = [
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

function snapshotEnv(keys: string[]): Record<string, string | undefined> {
  return Object.fromEntries(keys.map((key) => [key, process.env[key]]));
}

function restoreEnv(previous: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
}

test("maps OneMoney getallfidata deposits into the tracker parser", () => {
  const payload = onemoneyToPayload({
    status: "success",
    data: [
      {
        linkReferenceNumber: "link-1",
        maskedAccountNumber: "XXXXXX3551",
        fiType: "DEPOSIT",
        bank: "FinShareBankServer",
        Summary: { currentBalance: "101666.33", ifscCode: "HDFC0001234", type: "SAVINGS", balanceDateTime: "2026-12-30T10:00:00.000Z" },
        Profile: { Holders: { Holder: [{ name: "Sandbox User" }] } },
      },
    ],
  });
  const parsed = parseFiPayload(payload);
  assert.equal(parsed.deposits.length, 1);
  assert.equal(parsed.deposits[0]?.balance, 101666.33);
  assert.equal(parsed.deposits[0]?.holderName, "Sandbox User");
});

test("maps Finvu FIFetch objects into the tracker parser", () => {
  const payload = finvuToPayload({
    body: [
      {
        fiObjects: [
          {
            type: "deposit",
            maskedAccNumber: "BOB6857423",
            linkedAccRef: "REF6857423",
            Summary: { currentBalance: "322644.09", ifscCode: "SBIN0000454", type: "SAVINGS" },
          },
        ],
      },
    ],
  });
  const parsed = parseFiPayload(payload);
  assert.equal(parsed.deposits.length, 1);
  assert.equal(parsed.deposits[0]?.balance, 322644.09);
});

test("defaults the Account Aggregator path to OneMoney when no provider is configured", () => {
  const previous = snapshotEnv(PROVIDER_ENV);
  for (const key of PROVIDER_ENV) delete process.env[key];
  try {
    const config = aaConfig();
    assert.equal(config.provider, "onemoney");
    assert.equal(config.configured, false);
    assert.ok(config.missing.includes("ONEMONEY_CLIENT_ID"));
    assert.equal(config.providers.length, 3);
  } finally {
    restoreEnv(previous);
  }
});

test("reads Kite credentials from KITE_API_KEY and KITE_API_SECRET", () => {
  const previousKey = process.env.KITE_API_KEY;
  const previousSecret = process.env.KITE_API_SECRET;
  delete process.env.KITE_API_KEY;
  delete process.env.KITE_API_SECRET;
  try {
    const missing = kiteConfig();
    assert.deepEqual(missing.missing, ["KITE_API_KEY", "KITE_API_SECRET"]);
    process.env.KITE_API_KEY = "test-key";
    process.env.KITE_API_SECRET = "test-secret";
    const ready = kiteConfig();
    assert.equal(ready.configured, true);
    assert.equal(ready.apiKey, "test-key");
  } finally {
    if (previousKey == null) delete process.env.KITE_API_KEY;
    else process.env.KITE_API_KEY = previousKey;
    if (previousSecret == null) delete process.env.KITE_API_SECRET;
    else process.env.KITE_API_SECRET = previousSecret;
  }
});
