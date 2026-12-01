import type { Tx } from "./db";
import type { MessageState } from "./outbox";

export type CampaignReport = {
  total: number; accepted: number; delivered: number; failed: number; queued: number; simulated: number;
  bounced: number; complained: number; suppressed: number; review: number; cancelled: number;
  tracked: number; opens: number; clicks: number; replies: number; unsubscribes: number;
  rows: { id:string; name:string | null; recipient:string; subject:string; state:MessageState; created_at:string;
    opened_at:string | null; clicked_at:string | null; tracking_at_send:boolean | null }[];
};
type Totals = Omit<CampaignReport,"rows">;

export async function campaignReport(sql: Tx, entity: "journey"|"broadcast", id: string) {
  const scope = entity === "broadcast" ? sql`o.broadcast_id=${id}`
    : sql`exists (select 1 from crm.enrollments e where e.id=o.enrollment_id and e.journey_id=${id})`;
  const [counts] = await sql<Totals[]>`select count(*)::int as total,
    count(*) filter (where o.accepted_at is not null and o.state <> 'simulated')::int as accepted,
    count(*) filter (where o.delivered_at is not null)::int as delivered,
    count(*) filter (where o.state='failed')::int as failed,
    count(*) filter (where o.state in ('queued','sending'))::int as queued,
    count(*) filter (where o.state='simulated')::int as simulated,
    count(*) filter (where o.state='bounced')::int as bounced,
    count(*) filter (where o.state='complained')::int as complained,
    count(*) filter (where o.state='suppressed')::int as suppressed,
    count(*) filter (where o.state='review')::int as review,
    count(*) filter (where o.state='cancelled')::int as cancelled,
    count(*) filter (where o.delivered_at is not null and o.tracking_at_send is true)::int as tracked,
    count(*) filter (where o.opened_at is not null)::int as opens,
    count(*) filter (where o.clicked_at is not null)::int as clicks,
    count(*) filter (where exists (select 1 from crm.inbound i where i.outbound_id=o.id and i.state='matched'))::int as replies,
    count(*) filter (where exists (select 1 from crm.consent_history c where c.message_id=o.id and not c.opted_in))::int as unsubscribes
    from crm.outbox o where o.kind=${entity} and ${scope}`;
  const rows = await sql<CampaignReport["rows"]>`select o.id,c.name,o.recipient,o.payload->>'subject' as subject,
    o.state,o.created_at,o.opened_at,o.clicked_at,o.tracking_at_send
    from crm.outbox o left join crm.contacts c on c.id=o.contact_id
    where o.kind=${entity} and ${scope} order by o.created_at desc,o.id desc limit 100`;
  return { ...counts, rows };
}
