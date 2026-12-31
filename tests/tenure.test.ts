import test from "node:test";
import assert from "node:assert/strict";
import { buildLots, eligibilityDate, schemeRules, tenureInRange, type FundTransaction, type SchemeInput } from "../server/tenure.js";

const schemes = new Map<string, SchemeInput>([
  ["INF846K01EW2", { schemeType: "elss", exitLoadDays: 0, scheme: "Axis ELSS" }],
  ["F1|INF846K01EW2", { schemeType: "elss", exitLoadDays: 0, scheme: "Axis ELSS" }],
  ["INF879O01027", { schemeType: "equity", exitLoadDays: 365, scheme: "Flexi Cap" }],
  ["F2|INF879O01027", { schemeType: "equity", exitLoadDays: 365, scheme: "Flexi Cap" }],
]);

test("ELSS lots unlock three years after purchase", () => {
  const rules = schemeRules({ schemeType: "elss" });
  assert.equal(eligibilityDate("2024-01-15", rules), "2027-01-15");
});

test("equity lots clear a 365-day exit-load window", () => {
  const rules = schemeRules({ schemeType: "equity", exitLoadDays: 365 });
  assert.equal(eligibilityDate("2026-02-05", rules), "2027-02-05");
});

test("FIFO sells remove the oldest units first", () => {
  const lots = buildLots([
    { id: "1", date: "2023-01-10", folio: "F2", isin: "INF879O01027", scheme: "Flexi Cap", side: "BUY", units: 10, nav: 50 },
    { id: "2", date: "2024-01-10", folio: "F2", isin: "INF879O01027", scheme: "Flexi Cap", side: "BUY", units: 10, nav: 60 },
    { id: "3", date: "2025-06-01", folio: "F2", isin: "INF879O01027", scheme: "Flexi Cap", side: "SELL", units: 12, nav: 70 },
  ], schemes);
  assert.equal(lots.length, 1);
  assert.equal(lots[0]?.purchaseDate, "2024-01-10");
  assert.equal(lots[0]?.units, 8);
});

test("time range returns lots that are sellable by the end date", () => {
  const transactions: FundTransaction[] = [
    { id: "a", date: "2023-01-15", folio: "F1", isin: "INF846K01EW2", scheme: "Axis ELSS", side: "BUY", units: 5, nav: 40 },
    { id: "b", date: "2024-02-15", folio: "F1", isin: "INF846K01EW2", scheme: "Axis ELSS", side: "BUY", units: 7, nav: 45 },
    { id: "c", date: "2025-06-15", folio: "F1", isin: "INF846K01EW2", scheme: "Axis ELSS", side: "BUY", units: 9, nav: 50 },
  ];
  const lots = buildLots(transactions, schemes);
  const view = tenureInRange(lots, "2027-01-01", "2027-03-31", new Map([["INF846K01EW2", 100]]));
  const ids = view.lots.map((lot) => lot.lotId).sort();
  assert.deepEqual(ids, ["a", "b"]);
  assert.equal(view.lots.find((lot) => lot.lotId === "a")?.status, "already_eligible");
  assert.equal(view.lots.find((lot) => lot.lotId === "b")?.status, "becomes_eligible");
  assert.equal(view.lots.find((lot) => lot.lotId === "b")?.eligibleOn, "2027-02-15");
});

test("rejects an inverted range", () => {
  assert.throws(() => tenureInRange([], "2027-03-01", "2027-01-01"), /start date/);
});
