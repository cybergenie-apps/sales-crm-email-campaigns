import { parse } from "csv-parse/sync";
import { contactInput, type Contact } from "./domain";
import { parseField, type CustomField, type FieldValues } from "./fields";
import { UserError } from "./config";

export const importFields = ["name", "email", "phone", "tags", "status", "source", "company"] as const;
type Lookup = { companies?: { id: string; name: string }[]; custom?: CustomField[] };

export function readContacts(source: string, existing: (Pick<Contact,"email"> & Partial<Pick<Contact,"phone">>)[],
  provided?: Record<string, number>, lookup: Lookup = {}) {
  let data: string[][];
  try { data = parse(source, { bom: true, skip_empty_lines: true, relax_column_count: true, max_record_size: 24_000 }); }
  catch { throw new UserError("Could not read the CSV. Check that quoted fields and row breaks are valid."); }
  const [columns, ...rows] = data;
  if (!columns?.length || columns.length > 100 || rows.length > 2000) {
    throw new UserError("Provide a header row, up to 100 columns, and up to 2,000 contacts.");
  }
  const definitions = lookup.custom ?? [];
  const selected = [...importFields.map((key) => ({ key, label: key })),
    ...definitions.map(({ key, label }) => ({ key: "custom." + key, label }))];
  const guessed = (key: string, label: string) => columns.findIndex((column) => [key, label.toLowerCase()].includes(column.toLowerCase().trim()));
  const mapping = Object.fromEntries(selected.map(({ key, label }) => [key, provided ? (provided[key] ?? -1) : guessed(key,label)]));
  const phoneKey = (value = "") => value.replace(/\D/g,"");
  const known = new Set(existing.map((row) => row.email).filter(Boolean));
  const knownPhones = new Set(existing.map((row) => phoneKey(row.phone)).filter(Boolean));
  const result = rows.map((row, index) => {
    const value = (key: string) => row[mapping[key]]?.trim() ?? "";
    const invalid = (issue: string) => ({ row: index + 2, name: value("name"), email: value("email"),
      phone: value("phone"), status: "invalid" as const, issue });
    const company = value("company");
    const matches = company ? (lookup.companies ?? []).filter((item) => item.name.toLowerCase() === company.toLowerCase()) : [];
    if (company && matches.length !== 1) return invalid("Company name must match one company already in the CRM.");
    const custom: FieldValues = {};
    for (const definition of definitions) {
      const input = value("custom." + definition.key);
      if (!input) continue;
      try { custom[definition.key] = parseField(definition, input); }
      catch { return invalid("Check " + definition.label + "."); }
    }
    const checked = contactInput.safeParse({
      name: value("name"), email: value("email"), phone: value("phone"), companyId: matches[0]?.id ?? null,
      status: value("status").toLowerCase() || "lead", source: value("source"), custom,
      tags: value("tags").split(/[;|]/).map((tag) => tag.trim()).filter(Boolean),
    });
    if (!checked.success) return invalid(checked.error.issues[0].message);
    const { name, email, phone } = checked.data;
    const phoneDigits = phoneKey(phone);
    const duplicate = email ? known.has(email) : !!phoneDigits && knownPhones.has(phoneDigits);
    if (email) known.add(email);
    if (phoneDigits) knownPhones.add(phoneDigits);
    return { row: index + 2, name, email, phone, status: duplicate ? "duplicate" as const : "ready" as const, contact: checked.data };
  });
  return { columns, mapping, fields: selected, rows: result };
}

type Cell = string | number | boolean | Date | null | undefined;
export function serializeCsv(headers: string[], rows: Cell[][]) {
  function escape(value: Cell) {
    const text = value instanceof Date ? value.toISOString() : String(value ?? "");
    const safe = typeof value === "string" && /^(?:[\t\r\n]|[\s\uFEFF]*[=+@-])/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"','""') + '"';
  }
  return [headers, ...rows].map((row) => row.map(escape).join(",")).join("\r\n") + "\r\n";
}
