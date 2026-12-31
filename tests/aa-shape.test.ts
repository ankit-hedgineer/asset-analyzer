import test from "node:test";
import assert from "node:assert/strict";
import { accountsToPayload, finvuToPayload, onemoneyToPayload } from "../server/aa-shape.js";

test("wraps a flat deposit account in the Setu envelope", () => {
  const payload = accountsToPayload({
    fiType: "DEPOSIT",
    bank: "HDFC Bank",
    linkReferenceNumber: "link-9",
    maskedAccountNumber: "XXXX1111",
    Summary: { currentBalance: "10" },
  });
  assert.equal(payload.status, "COMPLETED");
  assert.equal(payload.fips.length, 1);
  assert.equal(payload.fips[0]?.fipID, "HDFC Bank");
  assert.equal(payload.fips[0]?.accounts[0]?.linkRefNumber, "link-9");
  assert.equal(payload.fips[0]?.accounts[0]?.maskedAccNumber, "XXXX1111");
  assert.equal(payload.fips[0]?.accounts[0]?.status, "DELIVERED");
  assert.equal(payload.fips[0]?.accounts[0]?.data.account.type, "deposit");
});

test("reads OneMoney FI rows from data.fiData when data is not an array", () => {
  const payload = onemoneyToPayload({
    data: {
      fiData: [{ fiType: "NPS", fipName: "PROTEAN", maskedPranId: "XXXX8841" }],
    },
  });
  assert.equal(payload.fips.length, 1);
  assert.equal(payload.fips[0]?.fipID, "PROTEAN");
  assert.equal(payload.fips[0]?.accounts[0]?.data.account.type, "nps");
});

test("collects Finvu fiObjects and inline FI blocks", () => {
  const payload = finvuToPayload({
    body: [
      { fiObjects: [{ type: "deposit", maskedAccNumber: "BOB1" }] },
      { type: "nps", Summary: { currentValue: "1" }, maskedPranId: "PRAN1" },
    ],
  });
  assert.equal(payload.fips.length, 2);
  assert.equal(payload.fips[0]?.accounts[0]?.maskedAccNumber, "BOB1");
  assert.equal(payload.fips[1]?.accounts[0]?.data.account.type, "nps");
});
