export class HttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function errorMessage(err: unknown, fallback = "Request failed."): string {
  return err instanceof Error ? err.message : fallback;
}

export function errorStatus(err: unknown, fallback: number): number {
  if (err && typeof err === "object" && "status" in err) {
    const status = Number((err as { status: unknown }).status);
    if (status >= 400 && status < 600) return status;
  }
  return fallback;
}
