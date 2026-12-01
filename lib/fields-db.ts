import { requireOwner, type Member } from "./auth";
import { UserError } from "./config";
import type { Tx } from "./db";
import type { Action } from "./domain";
import { parseField, type CustomField, type EntityType, type FieldValues } from "./fields";

export async function activeFields(sql: Tx, entity: EntityType) {
  return sql<CustomField[]>`select * from crm.custom_fields where entity = ${entity} and active order by label,key`;
}

export function normalizeFields(definitions: CustomField[], input: FieldValues, prior: FieldValues = {}) {
  const custom = { ...prior };
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
  for (const [key, value] of Object.entries(input)) {
    const definition = byKey.get(key);
    if (!definition) throw new UserError("The custom field changed. Refresh the form and try again.");
    try {
      const normalized = parseField(definition, value);
      if (normalized === null) delete custom[key];
      else custom[key] = normalized;
    } catch {
      throw new UserError("Enter a valid value for " + definition.label + ".");
    }
  }
  return custom;
}

export async function saveField(sql: Tx, member: Member, input: Extract<Action, { action: "field.save" }>) {
  requireOwner(member);
  const { entity, key, label, kind, active } = input;
  const choices = [...new Set(input.choices)];
  if (kind === "select" && !choices.length) throw new UserError("Add at least one choice.");
  const [existing] = await sql<CustomField[]>`select * from crm.custom_fields where entity = ${entity} and key = ${key}`;
  if (existing && (existing.kind !== kind || existing.choices.some((choice) => !choices.includes(choice)))) {
    throw new UserError("Keep the saved field type and options. Add options or retire the field when needed.");
  }
  if (!existing) {
    const [total] = await sql<{ total: number }[]>`select count(*)::int as total from crm.custom_fields where entity = ${entity}`;
    if (total.total >= 40) throw new UserError("This record type has 40 custom fields.");
  }
  await sql`insert into crm.custom_fields (entity,key,label,kind,choices,active)
    values (${entity},${key},${label},${kind},${sql.array(kind === "select" ? choices : [])},${active})
    on conflict (entity,key) do update set label=excluded.label,choices=excluded.choices,active=excluded.active`;
  return {};
}
