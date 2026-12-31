import { useEffect, useState } from "react";
import { api } from "./api";

export interface ApiState<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

export function useApi<T>(path: string): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const reload = () => {
    setLoading(true);
    api<T>(path)
      .then((json) => {
        setData(json);
        setError("");
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Request failed"))
      .finally(() => setLoading(false));
  };

  useEffect(reload, [path]);
  return { data, error, loading, reload };
}
