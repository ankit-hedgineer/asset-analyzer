import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { ConnectionsResponse, ConsentFetchResponse, ConsentStatusResponse } from "../../../shared/api-types";
import { api, postJson } from "../api";
import { PageState } from "../components/PageState";
import { useApi } from "../useApi";
import { AccountAggregatorPanel } from "./AccountAggregatorPanel";
import { KiteConnectPanel } from "./KiteConnectPanel";
import { StatementUploadPanel } from "./StatementUploadPanel";

export function ConnectionsPage({ onChanged }: { onChanged: () => void }) {
  const state = useApi<ConnectionsResponse>("/api/connections");
  const [params] = useSearchParams();
  const [message, setMessage] = useState(initialMessage(params));
  const data = state.data;

  useEffect(() => {
    if (params.get("aa") !== "return" || !data?.accountAggregator.latestConsent?.id) return;
    const consentId = data.accountAggregator.latestConsent.id;
    finishAggregatorReturn(consentId, setMessage, state.reload, onChanged);
  }, [params, data?.accountAggregator.latestConsent?.id]);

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
          <KiteConnectPanel data={data} onMessage={setMessage} onChanged={onChanged} reload={state.reload} />
          <AccountAggregatorPanel data={data} onMessage={setMessage} onChanged={onChanged} reload={state.reload} />
          <StatementUploadPanel onMessage={setMessage} onChanged={onChanged} reload={state.reload} />
        </>
      )}
    </PageState>
  );
}

function initialMessage(params: URLSearchParams): string {
  if (params.get("kite") === "connected") return "Zerodha connected and holdings refreshed.";
  return params.get("reason") || "";
}

async function finishAggregatorReturn(
  consentId: string,
  setMessage: (message: string) => void,
  reload: () => void,
  onChanged: () => void,
): Promise<void> {
  try {
    const status = await api<ConsentStatusResponse>(`/api/aa/consent/${encodeURIComponent(consentId)}`);
    if (String(status.status).toUpperCase() !== "ACTIVE" && String(status.status).toUpperCase() !== "APPROVED") {
      setMessage(`Account Aggregator consent is ${status.status}. Approve it, then fetch again.`);
      return;
    }
    const result = await postJson<ConsentFetchResponse>("/api/aa/fetch", { consentId });
    setMessage(`Fetched ${result.banks} bank account(s), ${result.nps} NPS account(s), and ${result.mutualFundTransactions} mutual-fund transaction(s).`);
    reload();
    onChanged();
  } catch (err) {
    setMessage(err instanceof Error ? err.message : "Request failed");
  }
}
