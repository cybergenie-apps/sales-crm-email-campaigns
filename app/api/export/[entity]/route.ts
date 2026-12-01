import { requireManager, requireMember } from "@/lib/auth";
import { UserError } from "@/lib/config";
import { serializeCsv } from "@/lib/csv";
import { database } from "@/lib/db";
import { errorResponse } from "@/lib/http";
import type { CustomField, FieldValues } from "@/lib/fields";

export const dynamic = "force-dynamic";

type Datum = string | number | boolean | Date | null | undefined;
type Row = Record<string, Datum | FieldValues>;

export async function GET(_request: Request, route: RouteContext<"/api/export/[entity]">) {
  try {
    requireManager(await requireMember());
    const { entity } = await route.params;
    const sql = database();
    let rows: Row[];
    let headers: string[];
    const customFields = entity === "contacts" || entity === "companies" || entity === "deals"
      ? await sql<CustomField[]>`select * from crm.custom_fields where entity = ${{ contacts:"contact", companies:"company", deals:"deal" }[entity]} order by key`
      : [];
    switch (entity) {
      case "contacts":
        headers = ["id","name","email","phone","company","status","owner","source","tags","opted_in","merged_into_id","created_at"];
        rows = await sql<Row[]>`select c.id,c.name,c.email,c.phone,o.name as company,c.status,m.name as owner,c.source,
          array_to_string(c.tags,';') as tags,c.opted_in,c.merged_into_id,c.created_at,c.custom
          from crm.contacts c left join crm.companies o on o.id=c.company_id left join crm.members m on m.id=c.owner_id order by c.created_at,c.id`;
        break;
      case "companies":
        headers = ["id","name","website","notes","created_at"];
        rows = await sql<Row[]>`select id,name,website,notes,created_at,custom from crm.companies order by created_at,id`;
        break;
      case "deals":
        headers = ["id","title","contact_id","stage","outcome","amount_usd","owner","expected_close","closed_at","loss_reason","notes","created_at"];
        rows = await sql<Row[]>`select d.id,d.title,d.contact_id,s.name as stage,s.outcome,d.amount_cents::float8/100 as amount_usd,
          m.name as owner,d.close_on::text as expected_close,d.closed_at,d.loss_reason,d.notes,d.created_at,d.custom
          from crm.deals d join crm.stages s on d.stage_id=s.id left join crm.members m on d.owner_id=m.id order by d.created_at,d.id`;
        break;
      case "leads":
        headers = ["id","contact_id","original_email","source","state","owner","deal_id","message","resolution_note","created_at","resolved_at"];
        rows = await sql<Row[]>`select i.id,i.contact_id,i.original_email,i.source,i.state,m.name as owner,i.deal_id,
          i.message,i.resolution_note,i.created_at,i.resolved_at from crm.inquiries i left join crm.members m on m.id=i.owner_id order by i.created_at,i.id`;
        break;
      case "tasks":
        headers = ["id","title","kind","contact_id","deal_id","owner","due_on","done_at","created_at"];
        rows = await sql<Row[]>`select t.id,t.title,t.kind,t.contact_id,t.deal_id,m.name as owner,t.due_on::text,t.done_at,t.created_at
          from crm.tasks t left join crm.members m on m.id=t.owner_id order by t.created_at,t.id`;
        break;
      default: throw new UserError("Unknown export.", 404);
    }
    const keys = customFields.map((field) => "custom." + field.key);
    const csv = serializeCsv([...headers,...keys],rows.map((row) => [
      ...headers.map((field) => row[field] as Datum),
      ...customFields.map((field) => (row.custom as FieldValues | undefined)?.[field.key]),
    ]));
    return new Response(csv, { headers: { "Content-Type":"text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="sales-crm-' + entity + '.csv"', "Cache-Control":"private, no-store" } });
  } catch (error) { return errorResponse(error); }
}
