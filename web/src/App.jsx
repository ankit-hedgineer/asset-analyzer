import { useEffect, useMemo, useState } from "react";
import { NavLink, Route, Routes, useSearchParams } from "react-router-dom";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrExact = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

function money(value, exact = false) {
  return (exact ? inrExact : inr).format(Number(value) || 0);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function useApi(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = () => {
    setLoading(true);
    api(path)
      .then((json) => {
        setData(json);
        setError("");
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };
  useEffect(reload, [path]);
  return { data, error, loading, reload };
}

const NAV = [
  ["/", "Overview"],
  ["/banks", "Banks"],
  ["/pf", "Provident fund"],
  ["/nps", "NPS"],
  ["/funds", "Mutual funds"],
  ["/tenure", "Sell window"],
  ["/stocks", "Stocks"],
  ["/connections", "Connections"],
];

export default function App() {
  const overview = useApi("/api/overview");
  const profile = overview.data?.profile;

  return (
    <div className="shell">
      <aside className="nav">
        <div className="brand">
          <span className="mark">आ</span>
          <div>
            <strong>Asset Analyzer</strong>
            <small>Wealth, in rupees</small>
          </div>
        </div>
        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="nav-foot">
          <span className="who">{profile ? profile.name : "Signed in"}</span>
          <span>{profile ? `${profile.city} · ${profile.panMasked}` : "India"}</span>
        </div>
      </aside>
      <main>
        {overview.data?.demo && (
          <div className="banner" role="status">
            Demo mode. Figures are sample data for Meera Iyer in Bengaluru. Connect Zerodha or an Account Aggregator provider to replace them. Nothing here is fetched from a bank, EPFO, or NPS until you do.
          </div>
        )}
        {overview.data?.mixed && (
          <div className="banner" role="status">
            Some sources are live and some are still sample data. Check Connections for which figures came from Zerodha, Account Aggregator, or an uploaded statement.
          </div>
        )}
        <Routes>
          <Route path="/" element={<OverviewPage state={overview} />} />
          <Route path="/banks" element={<BanksPage />} />
          <Route path="/pf" element={<PfPage />} />
          <Route path="/nps" element={<NpsPage />} />
          <Route path="/funds" element={<FundsPage />} />
          <Route path="/tenure" element={<TenurePage />} />
          <Route path="/stocks" element={<StocksPage />} />
          <Route path="/connections" element={<ConnectionsPage onChanged={overview.reload} />} />
        </Routes>
      </main>
    </div>
  );
}

function PageState({ loading, error, children }) {
  if (loading) return <p className="quiet">Loading…</p>;
  if (error) return <p className="error">{error}</p>;
  return children;
}

function OverviewPage({ state }) {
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
                  <span>{labelSource(source.source)}</span>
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

function labelSource(source) {
  return {
    banks: "Bank balances",
    pf: "Provident fund",
    nps: "NPS",
    "mutual-funds": "Mutual fund holdings",
    "mf-transactions": "Mutual fund transactions",
    stocks: "Stocks",
  }[source] || source;
}

function BanksPage() {
  const state = useApi("/api/banks");
  const total = state.data?.accounts.reduce((s, a) => s + a.balance, 0) || 0;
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

function PfPage() {
  const state = useApi("/api/pf");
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

function NpsPage() {
  const state = useApi("/api/nps");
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
                {data.allocation.map((row, i) => (
                  <tr key={i}>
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

function FundsPage() {
  const state = useApi("/api/mutual-funds");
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
                    <td>{num.format(row.units)}</td>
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
                    <td>{num.format(row.units)}</td>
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

function TenurePage() {
  const [from, setFrom] = useState("2026-12-29");
  const [to, setTo] = useState("2027-03-31");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = (nextFrom = from, nextTo = to) => {
    setLoading(true);
    api(`/api/mutual-funds/tenure?from=${nextFrom}&to=${nextTo}`)
      .then((json) => {
        setData(json);
        setError("");
      })
      .catch((err) => {
        setData(null);
        setError(err.message);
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
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="submit">Show funds</button>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setFrom("2027-01-01");
            setTo("2027-03-31");
            load("2027-01-01", "2027-03-31");
          }}
        >
          Jan–Mar 2027
        </button>
      </form>
      {loading && <p className="quiet">Checking lots…</p>}
      {error && <p className="error">{error}</p>}
      {data && !loading && (
        <>
          <section className="split">
            <article><small>Schemes in window</small><strong>{data.fundCount}</strong></article>
            <article><small>Sellable value</small><strong>{money(data.value)}</strong></article>
            <article><small>Becomes eligible in range</small><strong>{money(data.becomesEligibleValue)}</strong></article>
          </section>
          <p className="quiet">
            {data.lotCount} lots from {data.lotUniverse} open lots. Already eligible {money(data.alreadyEligibleValue)}.
            Transaction sources: {data.transactionSources.map((s) => `${s.source} (${s.n})`).join(", ")}.
          </p>
          {data.funds.length === 0 && <p className="panel">No mutual-fund lots can be sold in this range.</p>}
          {data.funds.map((fund) => {
            const unlocking = fund.lots.filter((lot) => lot.status === "becomes_eligible");
            const already = fund.lots.filter((lot) => lot.status === "already_eligible");
            const alreadyUnits = already.reduce((sum, lot) => sum + lot.units, 0);
            const alreadyValue = already.reduce((sum, lot) => sum + lot.value, 0);
            return (
              <section className="panel" key={`${fund.folio}-${fund.isin}`}>
                <div className="fundhead">
                  <div>
                    <h2>{fund.scheme}</h2>
                    <small>Folio {fund.folio} · {fund.schemeType} · {num.format(fund.units)} units sellable by {data.to}</small>
                  </div>
                  <strong>{money(fund.value)}</strong>
                </div>
                {already.length > 0 && (
                  <p className="quiet">
                    Already sellable on {data.from}: {num.format(alreadyUnits)} units across {already.length} lots, {money(alreadyValue)}.
                  </p>
                )}
                {unlocking.length === 0 ? (
                  <p className="quiet">No lots unlock inside this range. Units above were already eligible on the start date.</p>
                ) : (
                  <table>
                    <thead><tr><th>Purchased</th><th>Eligible on</th><th>Units</th><th>Value</th><th>Status</th><th>Rule</th></tr></thead>
                    <tbody>
                      {unlocking.map((lot) => (
                        <tr key={lot.lotId}>
                          <td>{lot.purchaseDate}</td>
                          <td>{lot.eligibleOn}</td>
                          <td>{num.format(lot.units)}</td>
                          <td>{money(lot.value)}</td>
                          <td>Unlocks in range</td>
                          <td>{lot.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

function StocksPage() {
  const state = useApi("/api/stocks");
  const total = state.data?.holdings.reduce((s, a) => s + a.value, 0) || 0;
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
                <td>{num.format(row.quantity)}</td>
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

function ConnectionsPage({ onChanged }) {
  const state = useApi("/api/connections");
  const [params] = useSearchParams();
  const [vua, setVua] = useState("9876543210");
  const [message, setMessage] = useState(params.get("kite") === "connected" ? "Zerodha connected and holdings refreshed." : params.get("reason") || "");
  const data = state.data;

  useEffect(() => {
    if (params.get("aa") !== "return" || !data?.accountAggregator.latestConsent?.id) return;
    const consentId = data.accountAggregator.latestConsent.id;
    api(`/api/aa/consent/${encodeURIComponent(consentId)}`)
      .then((status) => {
        if (String(status.status).toUpperCase() !== "ACTIVE" && String(status.status).toUpperCase() !== "APPROVED") {
          setMessage(`Account Aggregator consent is ${status.status}. Approve it, then fetch again.`);
          return null;
        }
        return api("/api/aa/fetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ consentId }),
        });
      })
      .then((result) => {
        if (!result) return;
        setMessage(`Fetched ${result.banks} bank account(s), ${result.nps} NPS account(s), and ${result.mutualFundTransactions} mutual-fund transaction(s).`);
        state.reload();
        onChanged();
      })
      .catch((err) => setMessage(err.message));
  }, [params, data?.accountAggregator.latestConsent?.id]);

  const kiteNote = useMemo(() => {
    if (!data) return "";
    if (data.kite.connected) return `Connected${data.kite.userName ? ` as ${data.kite.userName}` : ""}.`;
    if (data.kite.credentialsConfigured) return "API key and secret are set. Log in to Zerodha to fetch holdings.";
    const missing = data.kite.missing?.length ? data.kite.missing.join(", ") : "KITE_API_KEY, KITE_API_SECRET";
    return `Demo holdings. The server reads ${missing} from the environment.`;
  }, [data]);

  async function startKite() {
    try {
      const login = await api("/api/kite/login");
      window.location.href = login.url;
    } catch (err) {
      setMessage(err.message);
    }
  }

  async function startAa(event) {
    event.preventDefault();
    try {
      const consent = await api("/api/aa/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vua }),
      });
      if (consent.url && consent.provider === "setu") window.location.href = consent.url;
      else if (consent.url) setMessage(`Consent ${consent.consentId} created. Approve it at ${consent.url}, then fetch the data.`);
      else setMessage(`Consent ${consent.consentId} created with status ${consent.status}. Approve it in the Account Aggregator app, then fetch the data.`);
    } catch (err) {
      setMessage(err.message);
    }
  }

  async function upload(kind, file) {
    const csv = await file.text();
    const path = kind === "pf" ? "/api/import/pf" : "/api/import/mutual-funds";
    try {
      const result = await api(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      setMessage(`Imported ${result.imported} row${result.imported === 1 ? "" : "s"}.`);
      state.reload();
      onChanged();
    } catch (err) {
      setMessage(err.message);
    }
  }

  return (
    <PageState loading={state.loading} error={state.error}>
      {data && (
        <>
          <header className="pagehead">
            <p className="eyebrow">Connections</p>
            <h1>Live data, or a labeled demo</h1>
            <p className="lede">Secrets stay on the server. This page never asks for a Kite secret or an Account Aggregator client secret.</p>
          </header>
          {message && <p className="banner">{message}</p>}
          <section className="panel">
            <h2>Zerodha Kite Connect</h2>
            <p>{kiteNote}</p>
            <p className="quiet">Create an app at developers.kite.trade. Set the redirect URL to <span className="mono">{data.kite.redirectUrl || "http://localhost:8787/api/kite/callback"}</span>. The server reads <span className="mono">KITE_API_KEY</span> and <span className="mono">KITE_API_SECRET</span> from the environment. Kite returns mutual-fund orders for the last 7 days; older lots need a statement or Account Aggregator.</p>
            <div className="actions">
              <button type="button" onClick={startKite} disabled={!data.kite.credentialsConfigured}>Connect Zerodha</button>
              <button type="button" className="ghost" disabled={!data.kite.connected} onClick={() => api("/api/kite/sync", { method: "POST" }).then(() => { setMessage("Holdings refreshed."); state.reload(); onChanged(); }).catch((err) => setMessage(err.message))}>Refresh holdings</button>
              <button type="button" className="ghost" disabled={!data.kite.connected} onClick={() => api("/api/kite/disconnect", { method: "POST" }).then(() => { setMessage("Zerodha session cleared on this server."); state.reload(); }).catch((err) => setMessage(err.message))}>Disconnect</button>
            </div>
          </section>
          <section className="panel">
            <h2>Account Aggregator</h2>
            <p>
              {data.accountAggregator.credentialsConfigured
                ? `${data.accountAggregator.provider} is configured. Start consent for deposits, NPS, and mutual-fund transactions.${data.accountAggregator.sandbox ? " This path is a sandbox. It returns test accounts, not your real bank, NPS, or mutual-fund data." : ""}`
                : `Demo balances for banks and NPS. The active path is ${data.accountAggregator.provider}. The server reads ${(data.accountAggregator.missing || []).join(", ")} from the environment.`}
            </p>
            <p className="quiet">
              Production Account Aggregator access needs a regulated FIU onboarded with Sahamati. A personal app can sign up for the OneMoney developer sandbox at developer.onemoney.in. Setu remains available if Bridge signup works. Finvu’s sandbox token is issued by emailing support@cookiejar.co.in. Choose the path with AA_PROVIDER.
            </p>
            <p className="quiet">EPF is still proposed on the Account Aggregator network, not live. This app will not collect a UAN password or call the EPFO website.</p>
            <form className="range" onSubmit={startAa}>
              <label>{data.accountAggregator.providerId === "finvu" ? "Finvu handle" : "Mobile or AA handle"}<input value={vua} onChange={(e) => setVua(e.target.value)} /></label>
              <button type="submit" disabled={!data.accountAggregator.credentialsConfigured}>Request consent</button>
            </form>
            {data.accountAggregator.latestConsent && (
              <p className="quiet">
                Latest consent {data.accountAggregator.latestConsent.id}: {data.accountAggregator.latestConsent.status}.
                {data.accountAggregator.latestConsent.consent_url ? (
                  <> Approve it at <a href={data.accountAggregator.latestConsent.consent_url} target="_blank" rel="noreferrer">{data.accountAggregator.latestConsent.consent_url}</a>.</>
                ) : null}
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                className="ghost"
                disabled={!data.accountAggregator.credentialsConfigured || !data.accountAggregator.latestConsent}
                onClick={() => {
                  const consentId = data.accountAggregator.latestConsent.id;
                  api("/api/aa/fetch", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ consentId }),
                  })
                    .then((result) => {
                      setMessage(`Fetched ${result.banks} bank account(s), ${result.nps} NPS account(s), and ${result.mutualFundTransactions} mutual-fund transaction(s).`);
                      state.reload();
                      onChanged();
                    })
                    .catch((err) => setMessage(err.message));
                }}
              >
                Fetch consented data
              </button>
            </div>
          </section>
          <section className="panel">
            <h2>Statements you download yourself</h2>
            <p>For PF, upload a passbook export from the official EPFO member portal. For mutual funds, upload a consolidated account statement with purchase dates.</p>
            <div className="actions">
              <label className="file">PF CSV<input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && upload("pf", e.target.files[0])} /></label>
              <label className="file">Mutual-fund CSV<input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && upload("mf", e.target.files[0])} /></label>
            </div>
            <p className="quiet"><a href="/samples/pf-passbook.csv">PF sample</a> · <a href="/samples/mf-transactions.csv">Mutual-fund sample</a></p>
          </section>
        </>
      )}
    </PageState>
  );
}
