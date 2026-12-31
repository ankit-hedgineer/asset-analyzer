import type { OverviewResponse, SourceStatus } from "../shared/api-types.js";

export type OverviewTotals = OverviewResponse["totals"];

const CATEGORY_SOURCES: Array<[keyof OverviewTotals, string]> = [
  ["banks", "banks"],
  ["pf", "pf"],
  ["nps", "nps"],
  ["mutualFunds", "mutual-funds"],
  ["stocks", "stocks"],
];

/** Overview counts a category only when that source is no longer sample data. */
export function overviewTotalsExcludingDemo(amounts: OverviewTotals, sources: SourceStatus[]): OverviewTotals {
  const modeBySource = new Map(sources.map((source) => [source.source, source.mode]));
  const totals: OverviewTotals = { banks: 0, pf: 0, nps: 0, mutualFunds: 0, stocks: 0 };
  for (const [key, source] of CATEGORY_SOURCES) {
    totals[key] = modeBySource.get(source) === "demo" ? 0 : amounts[key];
  }
  return totals;
}

export function overviewTotal(totals: OverviewTotals): number {
  return totals.banks + totals.pf + totals.nps + totals.mutualFunds + totals.stocks;
}
