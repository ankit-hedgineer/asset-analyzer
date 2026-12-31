import test from "node:test";
import assert from "node:assert/strict";
import { assertConsentId, assertFinvuCustId, assertMobileVua, mobileFromVua } from "../server/aa-ids.js";

test("accepts a 10-digit mobile and an optional AA handle", () => {
  assert.equal(assertMobileVua("9876543210"), "9876543210");
  assert.equal(assertMobileVua(" 9876543210@onemoney "), "9876543210@onemoney");
});

test("rejects a mobile number that is not 10 digits", () => {
  assert.throws(() => assertMobileVua("98765"), /10-digit mobile/);
  assert.throws(() => assertMobileVua("98765432101"), /10-digit mobile/);
});

test("accepts consent ids in the stored handle format", () => {
  assert.equal(assertConsentId("abcd1234"), "abcd1234");
  assert.equal(assertConsentId("consent-handle-01"), "consent-handle-01");
});

test("rejects consent ids that are too short or contain spaces", () => {
  assert.throws(() => assertConsentId("short"), /Unknown consent/);
  assert.throws(() => assertConsentId("bad id!!"), /Unknown consent/);
  assert.throws(() => assertConsentId(""), /Unknown consent/);
});

test("reads the OneMoney mobile from a VUA and rejects a missing mobile", () => {
  assert.equal(mobileFromVua("1999999999@onemoney"), "1999999999");
  assert.equal(mobileFromVua("1999999999"), "1999999999");
  assert.throws(() => mobileFromVua("customer1@finvu"), /10-digit mobile number for OneMoney/);
});

test("accepts a Finvu sandbox handle and rejects a bare mobile", () => {
  assert.equal(assertFinvuCustId("customer1@finvu"), "customer1@finvu");
  assert.throws(() => assertFinvuCustId("9876543210"), /Finvu sandbox handle/);
});
