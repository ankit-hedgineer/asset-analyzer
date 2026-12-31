import test from "node:test";
import assert from "node:assert/strict";
import { overviewTotal, overviewTotalsExcludingDemo } from "../server/overview-totals.js";
import type { SourceStatus } from "../shared/api-types.js";

const demoAmounts = {
  banks: 543460.65,
  pf: 1842600,
  nps: 1100340,
  mutualFunds: 2500000,
  stocks: 980000,
};

function status(source: string, mode: string): SourceStatus {
  return { source, mode, detail: `${source} ${mode}`, updated_at: "2026-12-31T00:00:00.000Z" };
}

test("overview totals are 0 when every wealth source is still demo", () => {
  const sources = [
    status("banks", "demo"),
    status("pf", "demo"),
    status("nps", "demo"),
    status("mutual-funds", "demo"),
    status("stocks", "demo"),
    status("mf-transactions", "demo"),
  ];
  const totals = overviewTotalsExcludingDemo(demoAmounts, sources);
  assert.deepEqual(totals, { banks: 0, pf: 0, nps: 0, mutualFunds: 0, stocks: 0 });
  assert.equal(overviewTotal(totals), 0);
});

test("overview totals exclude demo sources and keep live, import, and partial amounts", () => {
  const sources = [
    status("banks", "live"),
    status("pf", "import"),
    status("nps", "demo"),
    status("mutual-funds", "partial"),
    status("stocks", "demo"),
    status("mf-transactions", "demo"),
  ];
  const totals = overviewTotalsExcludingDemo(demoAmounts, sources);
  assert.deepEqual(totals, {
    banks: demoAmounts.banks,
    pf: demoAmounts.pf,
    nps: 0,
    mutualFunds: demoAmounts.mutualFunds,
    stocks: 0,
  });
  assert.equal(overviewTotal(totals), demoAmounts.banks + demoAmounts.pf + demoAmounts.mutualFunds);
});
