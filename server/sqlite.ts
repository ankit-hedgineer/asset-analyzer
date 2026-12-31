import type { SQLInputValue, SQLOutputValue } from "node:sqlite";

export type SqlRow = Record<string, SQLOutputValue>;

export function asString(value: SQLOutputValue | undefined, fallback = ""): string {
  return value == null ? fallback : String(value);
}

export function asNumber(value: SQLOutputValue | undefined, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function asNullableString(value: SQLOutputValue | undefined): string | null {
  return value == null ? null : String(value);
}

export type SqlParams = SQLInputValue[];
