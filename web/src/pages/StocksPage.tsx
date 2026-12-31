import type { StocksResponse } from "../../../shared/api-types";
import { PageState } from "../components/PageState";
import { money, unitFormat } from "../format";
import { useApi } from "../useApi";

export function StocksPage() {
  const state = useApi<StocksResponse>("/api/stocks");
  const total = state.data?.holdings.reduce((sum, holding) => sum + holding.value, 0) || 0;
  return (
    <PageState loading={state.loading} error={state.error}>
      <header className="pagehead">
        <p className="eyebrow">Stocks</p>
        <h1>{money(total)}</h1>
        <p className="lede">Delivery holdings. With Kite credentials and a login, these come from Zerodha portfolio holdings.</p>
      </header>
      <section className="panel">
        <table>
          <thead><tr><th>Stock</th><th>Qty</th><th>Avg</th><th>Last</th><th>Value</th><th>P&L</th></tr></thead>
          <tbody>
            {state.data?.holdings.map((row) => (
              <tr key={row.id}>
                <td>{row.name}<small className="sub">{row.exchange}:{row.symbol}</small></td>
                <td>{unitFormat.format(row.quantity)}</td>
                <td>{money(row.averagePrice, true)}</td>
                <td>{money(row.lastPrice, true)}</td>
                <td>{money(row.value)}</td>
                <td className={row.pnl >= 0 ? "up" : "down"}>{money(row.pnl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </PageState>
  );
}
