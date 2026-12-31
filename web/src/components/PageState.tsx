import type { ReactNode } from "react";

export function PageState({ loading, error, children }: { loading: boolean; error: string; children: ReactNode }) {
  if (loading) return <p className="quiet">Loading…</p>;
  if (error) return <p className="error">{error}</p>;
  return children;
}
