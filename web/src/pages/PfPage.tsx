import type { PfResponse } from "../../../shared/api-types";
import { PageState } from "../components/PageState";
import { money } from "../format";
import { useApi } from "../useApi";

export function PfPage() {
  const state = useApi<PfResponse>("/api/pf");
  const data = state.data;
  return (
    <PageState loading={state.loading} error={state.error}>
      {data && (
        <>
          <header className="pagehead">
            <p className="eyebrow">Employees' Provident Fund</p>
            <h1>{money(data.total)}</h1>
            <p className="lede">{data.establishment}. UAN {data.uanMasked}. EPF is not live on Account Aggregator, so this app does not log in to the EPFO site.</p>
          </header>
          <section className="split">
            <article><small>Employee share</small><strong>{money(data.employeeBalance)}</strong></article>
            <article><small>Employer share</small><strong>{money(data.employerBalance)}</strong></article>
            <article><small>Pension share</small><strong>{money(data.pensionBalance)}</strong></article>
          </section>
          <section className="panel">
            <h2>Recent contributions</h2>
            <table>
              <thead><tr><th>Wage month</th><th>Employee</th><th>Employer</th><th>Pension</th></tr></thead>
              <tbody>
                {data.contributions.map((row) => (
                  <tr key={row.wageMonth}>
                    <td>{row.wageMonth}</td>
                    <td>{money(row.employeeShare)}</td>
                    <td>{money(row.employerShare)}</td>
                    <td>{money(row.pensionShare)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="quiet">As of {data.asOf} · source {data.source}</p>
          </section>
        </>
      )}
    </PageState>
  );
}
