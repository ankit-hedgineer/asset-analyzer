import type { NpsResponse } from "../../../shared/api-types";
import { PageState } from "../components/PageState";
import { money } from "../format";
import { useApi } from "../useApi";

export function NpsPage() {
  const state = useApi<NpsResponse>("/api/nps");
  const data = state.data;
  return (
    <PageState loading={state.loading} error={state.error}>
      {data && (
        <>
          <header className="pagehead">
            <p className="eyebrow">National Pension System</p>
            <h1>{money(data.total)}</h1>
            <p className="lede">{data.cra}. PRAN {data.pranMasked}. NPS balances are a live Account Aggregator data type, shared by the CRA after consent.</p>
          </header>
          <section className="split">
            <article><small>Tier I</small><strong>{money(data.tier1Value)}</strong></article>
            <article><small>Tier II</small><strong>{money(data.tier2Value)}</strong></article>
          </section>
          <section className="panel">
            <h2>Scheme allocation</h2>
            <table>
              <thead><tr><th>Scheme</th><th>Tier</th><th>Share</th><th>Value</th></tr></thead>
              <tbody>
                {data.allocation.map((row, index) => (
                  <tr key={index}>
                    <td>{row.scheme}</td>
                    <td>{row.tier}</td>
                    <td>{row.pct}%</td>
                    <td>{money(row.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </PageState>
  );
}
