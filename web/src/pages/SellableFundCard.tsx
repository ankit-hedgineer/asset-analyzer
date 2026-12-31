import type { TenureFund, TenureResponse } from "../../../shared/api-types";
import { money, unitFormat } from "../format";

export function SellableFundCard({ fund, range }: { fund: TenureFund; range: TenureResponse }) {
  const unlocking = fund.lots.filter((lot) => lot.status === "becomes_eligible");
  const already = fund.lots.filter((lot) => lot.status === "already_eligible");
  const alreadyUnits = already.reduce((sum, lot) => sum + lot.units, 0);
  const alreadyValue = already.reduce((sum, lot) => sum + lot.value, 0);

  return (
    <section className="panel">
      <div className="fundhead">
        <div>
          <h2>{fund.scheme}</h2>
          <small>Folio {fund.folio} · {fund.schemeType} · {unitFormat.format(fund.units)} units sellable by {range.to}</small>
        </div>
        <strong>{money(fund.value)}</strong>
      </div>
      {already.length > 0 && (
        <p className="quiet">
          Already sellable on {range.from}: {unitFormat.format(alreadyUnits)} units across {already.length} lots, {money(alreadyValue)}.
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
                <td>{unitFormat.format(lot.units)}</td>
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
}
