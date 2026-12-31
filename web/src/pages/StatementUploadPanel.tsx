import type { ImportResponse } from "../../../shared/api-types";
import { postJson } from "../api";

export function StatementUploadPanel({
  onMessage,
  onChanged,
  reload,
}: {
  onMessage: (message: string) => void;
  onChanged: () => void;
  reload: () => void;
}) {
  async function upload(kind: "pf" | "mf", file: File) {
    const csv = await file.text();
    const path = kind === "pf" ? "/api/import/pf" : "/api/import/mutual-funds";
    try {
      const result = await postJson<ImportResponse>(path, { csv });
      onMessage(`Imported ${result.imported} row${result.imported === 1 ? "" : "s"}.`);
      reload();
      onChanged();
    } catch (err) {
      onMessage(err instanceof Error ? err.message : "Request failed");
    }
  }

  return (
    <section className="panel">
      <h2>Statements you download yourself</h2>
      <p>For PF, upload a passbook export from the official EPFO member portal. For mutual funds, upload a consolidated account statement with purchase dates.</p>
      <div className="actions">
        <label className="file">PF CSV<input type="file" accept=".csv,text/csv" onChange={(event) => event.target.files?.[0] && upload("pf", event.target.files[0])} /></label>
        <label className="file">Mutual-fund CSV<input type="file" accept=".csv,text/csv" onChange={(event) => event.target.files?.[0] && upload("mf", event.target.files[0])} /></label>
      </div>
      <p className="quiet"><a href="/samples/pf-passbook.csv">PF sample</a> · <a href="/samples/mf-transactions.csv">Mutual-fund sample</a></p>
    </section>
  );
}
