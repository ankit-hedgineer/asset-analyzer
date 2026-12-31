import type { OverviewResponse } from "../../../shared/api-types";
import type { ApiState } from "../useApi";
import { PageState } from "../components/PageState";
import { money, sourceLabel } from "../format";

export function OverviewPage({ state }: { state: ApiState<OverviewResponse> }) {
  const data = state.data;
  return (
    <PageState loading={state.loading} error={state.error}>
      {data && (
        <>
          <header className="hero">
            <p className="eyebrow">Total wealth</p>
            <h1>{money(data.total)}</h1>
            <p className="lede">
              {data.profile.name}, {data.profile.city}. Bank balances, provident fund, NPS, mutual funds, and listed stocks.
            </p>
          </header>
          <section className="alloc">
            {data.allocation.map((row) => (
              <article key={row.key}>
                <div className="alloc-top">
                  <span>{row.label}</span>
                  <strong>{money(row.value)}</strong>
                </div>
                <div className="bar"><i style={{ width: `${row.pct}%` }} /></div>
                <small>{row.pct}% of wealth</small>
              </article>
            ))}
          </section>
          <section className="panel">
            <h2>Where the numbers come from</h2>
            <ul className="sources">
              {data.sources.map((source) => (
                <li key={source.source}>
                  <span>{sourceLabel(source.source)}</span>
                  <em className={source.mode}>{source.mode}</em>
                  <small>{source.detail}</small>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </PageState>
  );
}
