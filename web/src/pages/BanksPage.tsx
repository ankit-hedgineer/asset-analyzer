import type { BanksResponse } from "../../../shared/api-types";
import { PageState } from "../components/PageState";
import { money } from "../format";
import { useApi } from "../useApi";

export function BanksPage() {
  const state = useApi<BanksResponse>("/api/banks");
  const total = state.data?.accounts.reduce((sum, account) => sum + account.balance, 0) || 0;
  return (
    <PageState loading={state.loading} error={state.error}>
      <header className="pagehead">
        <p className="eyebrow">Bank balances</p>
        <h1>{money(total, true)}</h1>
        <p className="lede">Savings and salary accounts. Live balances use Account Aggregator consent, the same path Kuvera and Dezerv use for deposits.</p>
      </header>
      <div className="cards">
        {state.data?.accounts.map((account) => (
          <article key={account.id} className="card">
            <small>{account.accountType}</small>
            <h2>{account.bank}</h2>
            <p className="mono">{account.maskedNumber} · {account.ifsc}</p>
            <strong>{money(account.balance, true)}</strong>
            <footer>As of {account.asOf} · {account.source}</footer>
          </article>
        ))}
      </div>
    </PageState>
  );
}
