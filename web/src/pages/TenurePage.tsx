import { useEffect, useState } from "react";
import type { TenureResponse } from "../../../shared/api-types";
import { api } from "../api";
import { money } from "../format";
import { SellableFundCard } from "./SellableFundCard";

const DEFAULT_FROM = "2026-12-29";
const DEFAULT_TO = "2027-03-31";
const QUARTER_FROM = "2027-01-01";
const QUARTER_TO = "2027-03-31";

export function TenurePage() {
  const [from, setFrom] = useState(DEFAULT_FROM);
  const [to, setTo] = useState(DEFAULT_TO);
  const [data, setData] = useState<TenureResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = (nextFrom = from, nextTo = to) => {
    setLoading(true);
    api<TenureResponse>(`/api/mutual-funds/tenure?from=${nextFrom}&to=${nextTo}`)
      .then((json) => {
        setData(json);
        setError("");
      })
      .catch((err: unknown) => {
        setData(null);
        setError(err instanceof Error ? err.message : "Request failed");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  return (
    <>
      <header className="pagehead">
        <p className="eyebrow">Sell window</p>
        <h1>Funds you can redeem</h1>
        <p className="lede">
          Pick a date range. The app rebuilds lots from transaction history, applies FIFO, and lists units whose lock-in or exit-load window ends on or before the end date.
        </p>
      </header>
      <form
        className="range"
        onSubmit={(event) => {
          event.preventDefault();
          load();
        }}
      >
        <label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <button type="submit">Show funds</button>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setFrom(QUARTER_FROM);
            setTo(QUARTER_TO);
            load(QUARTER_FROM, QUARTER_TO);
          }}
        >
          Jan–Mar 2027
        </button>
      </form>
      {loading && <p className="quiet">Checking lots…</p>}
      {error && <p className="error">{error}</p>}
      {data && !loading && <TenureResults data={data} />}
    </>
  );
}

function TenureResults({ data }: { data: TenureResponse }) {
  return (
    <>
      <section className="split">
        <article><small>Schemes in window</small><strong>{data.fundCount}</strong></article>
        <article><small>Sellable value</small><strong>{money(data.value)}</strong></article>
        <article><small>Becomes eligible in range</small><strong>{money(data.becomesEligibleValue)}</strong></article>
      </section>
      <p className="quiet">
        {data.lotCount} lots from {data.lotUniverse} open lots. Already eligible {money(data.alreadyEligibleValue)}.
        Transaction sources: {data.transactionSources.map((source) => `${source.source} (${source.n})`).join(", ")}.
      </p>
      {data.funds.length === 0 && <p className="panel">No mutual-fund lots can be sold in this range.</p>}
      {data.funds.map((fund) => (
        <SellableFundCard key={`${fund.folio}-${fund.isin}`} fund={fund} range={data} />
      ))}
    </>
  );
}
