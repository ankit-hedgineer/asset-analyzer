import { NavLink, Route, Routes } from "react-router-dom";
import type { OverviewResponse } from "../../shared/api-types";
import { useApi } from "./useApi";
import { OverviewPage } from "./pages/OverviewPage";
import { BanksPage } from "./pages/BanksPage";
import { PfPage } from "./pages/PfPage";
import { NpsPage } from "./pages/NpsPage";
import { FundsPage } from "./pages/FundsPage";
import { TenurePage } from "./pages/TenurePage";
import { StocksPage } from "./pages/StocksPage";
import { ConnectionsPage } from "./pages/ConnectionsPage";

const NAV: Array<[string, string]> = [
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
  const overview = useApi<OverviewResponse>("/api/overview");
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
