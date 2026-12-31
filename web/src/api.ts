import type { ApiErrorBody } from "../../shared/api-types";

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options);
  const data = await readBody(response);
  if (!response.ok) {
    const error = data && typeof data === "object" && "error" in data ? String((data as ApiErrorBody).error || "") : "";
    throw new Error(error || "Request failed");
  }
  return data as T;
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
