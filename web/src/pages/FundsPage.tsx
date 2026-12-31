import type { MutualFundsResponse } from "../../../shared/api-types";
import { PageState } from "../components/PageState";
import { money, unitFormat } from "../format";
import { useApi } from "../useApi";

export function FundsPage() {
  const state = useApi<MutualFundsResponse>("/api/mutual-funds");
  const data = state.data;
  return (
    <PageState loading={state.loading} error={state.error}>
      {data && (
        <>
          <header className="pagehead">
            <p className="eyebrow">Mutual funds</p>
            <h1>{money(data.value)}</h1>
            <p className="lede">Invested {money(data.invested)}. {data.transactionCount} transactions on file. Open the sell window to see which lots can be redeemed in a date range.</p>
          </header>
          <section className="panel">
            <table>
              <thead><tr><th>Scheme</th><th>Folio</th><th>Units</th><th>NAV</th><th>Value</th><th>P&L</th></tr></thead>
              <tbody>
                {data.holdings.map((row) => (
                  <tr key={`${row.folio}-${row.isin}`}>
                    <td>{row.scheme}<small className="sub">{row.schemeType}</small></td>
                    <td className="mono">{row.folio}</td>
                    <td>{unitFormat.format(row.units)}</td>
                    <td>{money(row.lastNav, true)}</td>
                    <td>{money(row.value)}</td>
                    <td className={row.pnl >= 0 ? "up" : "down"}>{money(row.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="panel">
            <h2>Latest transactions</h2>
            <table>
              <thead><tr><th>Date</th><th>Scheme</th><th>Side</th><th>Units</th><th>Amount</th></tr></thead>
              <tbody>
                {data.transactions.map((row) => (
                  <tr key={row.id}>
                    <td>{row.date}</td>
                    <td>{row.scheme}</td>
                    <td>{row.side}</td>
                    <td>{unitFormat.format(row.units)}</td>
                    <td>{money(row.amount)}</td>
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
