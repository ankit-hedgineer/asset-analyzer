const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrExact = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export const unitFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

export function money(value: unknown, exact = false): string {
  return (exact ? inrExact : inr).format(Number(value) || 0);
}

export function sourceLabel(source: string): string {
  const labels: Record<string, string> = {
    banks: "Bank balances",
    pf: "Provident fund",
    nps: "NPS",
    "mutual-funds": "Mutual fund holdings",
    "mf-transactions": "Mutual fund transactions",
    stocks: "Stocks",
  };
  return labels[source] || source;
}
