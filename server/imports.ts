import { db, setSource } from "./db.js";
import { parseISODate } from "./tenure.js";

const MAX_BYTES = 1_000_000;
const MAX_ROWS = 5000;

export interface CsvRow {
  [column: string]: string | number;
  __line: number;
}

export function parseCsv(text: string): CsvRow[] {
  if (typeof text !== "string") throw new Error("Upload a CSV file.");
  if (Buffer.byteLength(text, "utf8") > MAX_BYTES) throw new Error("CSV is larger than 1 MB.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error("CSV needs a header row and at least one data row.");
  if (lines.length - 1 > MAX_ROWS) throw new Error("CSV has too many rows.");
  const headers = splitCsvLine(lines[0] || "").map((header) => header.trim().toLowerCase());
  return lines.slice(1).map((line, index) => csvRow(headers, line, index));
}

function csvRow(headers: string[], line: string, index: number): CsvRow {
  const columns = splitCsvLine(line);
  const row: CsvRow = { __line: index + 2 };
  headers.forEach((header, columnIndex) => {
    row[header] = (columns[columnIndex] || "").trim();
  });
  return row;
}

function cell(row: CsvRow, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : String(value ?? "");
}

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quoted) {
      if (character === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else current += character;
    } else if (character === '"') quoted = true;
    else if (character === ",") {
      fields.push(current);
      current = "";
    } else current += character;
  }
  fields.push(current);
  return fields;
}

function parseAmount(value: string, label: string, line: number): number {
  const parsed = Number(String(value).replace(/,/g, ""));
  if (!Number.isFinite(parsed)) throw new Error(`Row ${line}: ${label} is not a number.`);
  return parsed;
}

export function importPfCsv(text: string): { imported: number } {
  const rows = parseCsv(text);
  const row = rows[0];
  if (!row) throw new Error("CSV needs a header row and at least one data row.");
  const required = ["uan_masked", "member_name", "establishment", "employee_balance", "employer_balance", "pension_balance", "as_of"];
  for (const key of required) {
    if (!(key in row)) throw new Error(`PF CSV needs column ${key}.`);
  }
  parseISODate(cell(row, "as_of"));
  db.prepare(`
    UPDATE pf SET uan_masked = ?, member_name = ?, establishment = ?, employee_balance = ?, employer_balance = ?, pension_balance = ?, as_of = ?, source = 'import'
    WHERE id = 1
  `).run(
    cell(row, "uan_masked").slice(0, 32),
    cell(row, "member_name").slice(0, 80),
    cell(row, "establishment").slice(0, 120),
    parseAmount(cell(row, "employee_balance"), "employee_balance", row.__line),
    parseAmount(cell(row, "employer_balance"), "employer_balance", row.__line),
    parseAmount(cell(row, "pension_balance"), "pension_balance", row.__line),
    cell(row, "as_of"),
  );
  setSource("pf", "import", "Imported from an EPFO passbook export supplied by the account holder.");
  return { imported: 1 };
}

export function importMfCsv(text: string): { imported: number } {
  const rows = parseCsv(text);
  const first = rows[0];
  if (!first) throw new Error("CSV needs a header row and at least one data row.");
  const required = ["date", "folio", "isin", "scheme", "side", "units", "nav", "amount"];
  for (const key of required) {
    if (!(key in first)) throw new Error(`Mutual-fund CSV needs column ${key}.`);
  }

  db.exec("BEGIN");
  try {
    const imported = replaceMutualFundRows(rows);
    db.exec("COMMIT");
    db.prepare("DELETE FROM mf_broker_holdings").run();
    setSource("mf-transactions", "import", "Imported from a consolidated account statement supplied by the account holder.");
    setSource("mutual-funds", "import", "Holdings rebuilt from the imported mutual-fund statement.");
    return { imported };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function replaceMutualFundRows(rows: CsvRow[]): number {
  const insertTransaction = db.prepare(`
    INSERT OR REPLACE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'import')
  `);
  const upsertScheme = db.prepare(`
    INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(isin) DO UPDATE SET scheme = excluded.scheme, last_nav = excluded.last_nav, nav_date = excluded.nav_date
  `);

  db.prepare("DELETE FROM mf_transactions WHERE source = 'demo'").run();
  let count = 0;
  for (const row of rows) {
    parseISODate(cell(row, "date"));
    const side = cell(row, "side").toUpperCase();
    if (side !== "BUY" && side !== "SELL") throw new Error(`Row ${row.__line}: side must be BUY or SELL.`);
    const units = parseAmount(cell(row, "units"), "units", row.__line);
    const nav = parseAmount(cell(row, "nav"), "nav", row.__line);
    const amount = parseAmount(cell(row, "amount"), "amount", row.__line);
    const schemeType = cell(row, "scheme_type").toLowerCase() || guessSchemeType(cell(row, "scheme"));
    const exitLoadDays = schemeType === "elss" ? 0 : schemeType === "liquid" ? 7 : schemeType === "debt" ? 90 : 365;
    insertTransaction.run(
      `import-${cell(row, "date")}-${cell(row, "folio")}-${cell(row, "isin")}-${count}`,
      cell(row, "date"),
      cell(row, "folio").slice(0, 32),
      cell(row, "isin").slice(0, 20),
      cell(row, "scheme").slice(0, 160),
      side,
      units,
      nav,
      amount,
    );
    upsertScheme.run(cell(row, "isin").slice(0, 20), cell(row, "scheme").slice(0, 160), schemeType, exitLoadDays, nav, cell(row, "date"));
    count += 1;
  }
  return count;
}

function guessSchemeType(name: string): string {
  const normalized = String(name || "").toLowerCase();
  if (normalized.includes("elss") || normalized.includes("tax")) return "elss";
  if (normalized.includes("liquid")) return "liquid";
  if (normalized.includes("debt") || normalized.includes("short")) return "debt";
  return "equity";
}
