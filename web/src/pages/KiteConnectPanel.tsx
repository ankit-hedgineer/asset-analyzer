import { useMemo } from "react";
import type { ConnectionsResponse, KiteLoginResponse } from "../../../shared/api-types";
import { api } from "../api";

export function KiteConnectPanel({
  data,
  onMessage,
  onChanged,
  reload,
}: {
  data: ConnectionsResponse;
  onMessage: (message: string) => void;
  onChanged: () => void;
  reload: () => void;
}) {
  const kiteNote = useMemo(() => kiteStatusNote(data), [data]);

  async function startKite() {
    try {
      const login = await api<KiteLoginResponse>("/api/kite/login");
      window.location.href = login.url;
    } catch (err) {
      onMessage(err instanceof Error ? err.message : "Request failed");
    }
  }

  return (
    <section className="panel">
      <h2>Zerodha Kite Connect</h2>
      <p>{kiteNote}</p>
      <p className="quiet">Create an app at developers.kite.trade. Set the redirect URL to <span className="mono">{data.kite.redirectUrl || "http://localhost:8787/api/kite/callback"}</span>. The server reads <span className="mono">KITE_API_KEY</span> and <span className="mono">KITE_API_SECRET</span> from the environment. Kite returns mutual-fund orders for the last 7 days; older lots need a statement or Account Aggregator.</p>
      <div className="actions">
        <button type="button" onClick={startKite} disabled={!data.kite.credentialsConfigured}>Connect Zerodha</button>
        <button
          type="button"
          className="ghost"
          disabled={!data.kite.connected}
          onClick={() => api("/api/kite/sync", { method: "POST" }).then(() => {
            onMessage("Holdings refreshed.");
            reload();
            onChanged();
          }).catch((err: unknown) => onMessage(err instanceof Error ? err.message : "Request failed"))}
        >
          Refresh holdings
        </button>
        <button
          type="button"
          className="ghost"
          disabled={!data.kite.connected}
          onClick={() => api("/api/kite/disconnect", { method: "POST" }).then(() => {
            onMessage("Zerodha session cleared on this server.");
            reload();
          }).catch((err: unknown) => onMessage(err instanceof Error ? err.message : "Request failed"))}
        >
          Disconnect
        </button>
      </div>
    </section>
  );
}

function kiteStatusNote(data: ConnectionsResponse): string {
  if (data.kite.connected) return `Connected${data.kite.userName ? ` as ${data.kite.userName}` : ""}.`;
  if (data.kite.credentialsConfigured) return "API key and secret are set. Log in to Zerodha to fetch holdings.";
  const missing = data.kite.missing?.length ? data.kite.missing.join(", ") : "KITE_API_KEY, KITE_API_SECRET";
  return `Demo holdings. The server reads ${missing} from the environment.`;
}
