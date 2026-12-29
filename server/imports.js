import { db, setSource } from "./db.js";
import { parseISODate } from "./tenure.js";

const MAX_BYTES = 1_000_000;
const MAX_ROWS = 5000;

export function parseCsv(text) {
  if (typeof text !== "string") throw new Error("Upload a CSV file.");
  if (Buffer.byteLength(text, "utf8") > MAX_BYTES) throw new Error("CSV is larger than 1 MB.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error("CSV needs a header row and at least one data row.");
  if (lines.length - 1 > MAX_ROWS) throw new Error("CSV has too many rows.");
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line, index) => {
    const cols = splitCsvLine(line);
    const row = {};
    headers.forEach((header, i) => {
      row[header] = (cols[i] || "").trim();
    });
    row.__line = index + 2;
    return row;
  });
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function num(value, label, line) {
  const n = Number(String(value).replace(/,/g, ""));
  if (!Number.isFinite(n)) throw new Error(`Row ${line}: ${label} is not a number.`);
  return n;
}

export function importPfCsv(text) {
  const rows = parseCsv(text);
  const required = ["uan_masked", "member_name", "establishment", "employee_balance", "employer_balance", "pension_balance", "as_of"];
  for (const key of required) {
    if (!(key in rows[0])) throw new Error(`PF CSV needs column ${key}.`);
  }
  const row = rows[0];
  parseISODate(row.as_of);
  db.prepare(`
    UPDATE pf SET uan_masked = ?, member_name = ?, establishment = ?, employee_balance = ?, employer_balance = ?, pension_balance = ?, as_of = ?, source = 'import'
    WHERE id = 1
  `).run(
    row.uan_masked.slice(0, 32),
    row.member_name.slice(0, 80),
    row.establishment.slice(0, 120),
    num(row.employee_balance, "employee_balance", row.__line),
    num(row.employer_balance, "employer_balance", row.__line),
    num(row.pension_balance, "pension_balance", row.__line),
    row.as_of,
  );
  setSource("pf", "import", "Imported from an EPFO passbook export supplied by the account holder.");
  return { imported: 1 };
}

export function importMfCsv(text) {
  const rows = parseCsv(text);
  const required = ["date", "folio", "isin", "scheme", "side", "units", "nav", "amount"];
  for (const key of required) {
    if (!(key in rows[0])) throw new Error(`Mutual-fund CSV needs column ${key}.`);
  }
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO mf_transactions (id, date, folio, isin, scheme, side, units, nav, amount, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'import')
  `);
  const schemeStmt = db.prepare(`
    INSERT INTO schemes (isin, scheme, scheme_type, exit_load_days, last_nav, nav_date)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(isin) DO UPDATE SET scheme = excluded.scheme, last_nav = excluded.last_nav, nav_date = excluded.nav_date
  `);

  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM mf_transactions WHERE source = 'demo'").run();
    let count = 0;
    for (const row of rows) {
      parseISODate(row.date);
      const side = row.side.toUpperCase();
      if (side !== "BUY" && side !== "SELL") throw new Error(`Row ${row.__line}: side must be BUY or SELL.`);
      const units = num(row.units, "units", row.__line);
      const nav = num(row.nav, "nav", row.__line);
      const amount = num(row.amount, "amount", row.__line);
      const schemeType = (row.scheme_type || "").toLowerCase() || guessType(row.scheme);
      const exitLoad = schemeType === "elss" ? 0 : schemeType === "liquid" ? 7 : schemeType === "debt" ? 90 : 365;
      stmt.run(`import-${row.date}-${row.folio}-${row.isin}-${count}`, row.date, row.folio.slice(0, 32), row.isin.slice(0, 20), row.scheme.slice(0, 160), side, units, nav, amount);
      schemeStmt.run(row.isin.slice(0, 20), row.scheme.slice(0, 160), schemeType, exitLoad, nav, row.date);
      count += 1;
    }
    db.exec("COMMIT");
    db.prepare("DELETE FROM mf_broker_holdings").run();
    setSource("mf-transactions", "import", "Imported from a consolidated account statement supplied by the account holder.");
    setSource("mutual-funds", "import", "Holdings rebuilt from the imported mutual-fund statement.");
    return { imported: count };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function guessType(name) {
  const n = String(name || "").toLowerCase();
  if (n.includes("elss") || n.includes("tax")) return "elss";
  if (n.includes("liquid")) return "liquid";
  if (n.includes("debt") || n.includes("short")) return "debt";
  return "equity";
}
