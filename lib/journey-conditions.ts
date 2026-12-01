import type { Tx } from "./db";
import type { Condition, Contact } from "./domain";

export async function conditionMatches(sql: Tx, contact: Pick<Contact,"id"|"tags">, condition: Condition) {
  if (condition.kind === "tag") return contact.tags.includes(condition.value);
  return (await sql`select 1 from crm.deals where contact_id = ${contact.id} and stage_id = ${condition.value} limit 1`).length > 0;
}
