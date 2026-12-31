import { useState, type FormEvent } from "react";
import type { ConnectionsResponse, ConsentCreateResponse, ConsentFetchResponse } from "../../../shared/api-types";
import { postJson } from "../api";

export function AccountAggregatorPanel({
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
  const [vua, setVua] = useState("9876543210");

  async function startConsent(event: FormEvent) {
    event.preventDefault();
    try {
      const consent = await postJson<ConsentCreateResponse>("/api/aa/consent", { vua });
      if (consent.url && consent.provider === "setu") {
        window.location.href = consent.url;
        return;
      }
      onMessage(consentMessage(consent));
    } catch (err) {
      onMessage(err instanceof Error ? err.message : "Request failed");
    }
  }

  async function fetchConsentedData() {
    const consentId = data.accountAggregator.latestConsent?.id;
    if (!consentId) return;
    try {
      const result = await postJson<ConsentFetchResponse>("/api/aa/fetch", { consentId });
      onMessage(`Fetched ${result.banks} bank account(s), ${result.nps} NPS account(s), and ${result.mutualFundTransactions} mutual-fund transaction(s).`);
      reload();
      onChanged();
    } catch (err) {
      onMessage(err instanceof Error ? err.message : "Request failed");
    }
  }

  return (
    <section className="panel">
      <h2>Account Aggregator</h2>
      <p>{aggregatorNote(data)}</p>
      <p className="quiet">
        Production Account Aggregator access needs a regulated FIU onboarded with Sahamati. A personal app can sign up for the OneMoney developer sandbox at developer.onemoney.in. Setu remains available if Bridge signup works. Finvu’s sandbox token is issued by emailing support@cookiejar.co.in. Choose the path with AA_PROVIDER.
      </p>
      <p className="quiet">EPF is still proposed on the Account Aggregator network, not live. This app will not collect a UAN password or call the EPFO website.</p>
      <form className="range" onSubmit={startConsent}>
        <label>{data.accountAggregator.providerId === "finvu" ? "Finvu handle" : "Mobile or AA handle"}<input value={vua} onChange={(event) => setVua(event.target.value)} /></label>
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
          onClick={fetchConsentedData}
        >
          Fetch consented data
        </button>
      </div>
    </section>
  );
}

function aggregatorNote(data: ConnectionsResponse): string {
  if (data.accountAggregator.credentialsConfigured) {
    return `${data.accountAggregator.provider} is configured. Start consent for deposits, NPS, and mutual-fund transactions.${data.accountAggregator.sandbox ? " This path is a sandbox. It returns test accounts, not your real bank, NPS, or mutual-fund data." : ""}`;
  }
  return `Demo balances for banks and NPS. The active path is ${data.accountAggregator.provider}. The server reads ${(data.accountAggregator.missing || []).join(", ")} from the environment.`;
}

function consentMessage(consent: ConsentCreateResponse): string {
  if (consent.url) return `Consent ${consent.consentId} created. Approve it at ${consent.url}, then fetch the data.`;
  return `Consent ${consent.consentId} created with status ${consent.status}. Approve it in the Account Aggregator app, then fetch the data.`;
}
