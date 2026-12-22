import { enroll } from "./campaigns";
import { emailMode } from "./config";
import { conditionMatches } from "./journey-conditions";
import { journal } from "./journey-runs";
import { contactById, logActivity, settings, stopEnrollments } from "./crm";
import { lockWorkspace, transaction, type Tx } from "./db";
import { matchesSegment, type SegmentContact, type PublishedGraph } from "./domain";
import { pruneIntakeRates } from "./intake";
import { claimMessage, deliver, enqueueMarketing, finishMessage, type Delivery, type Message, type MessageState } from "./outbox";
import { fetchInbound, recoverProviderEvents } from "./resend-events";
import { calendarDays, localDay, type Settings } from "./schedule";

type Snapshot = SegmentContact & { opted_in: boolean };
type JourneyEvent = { id: string; contact_id: string; kind: string; happened_at: Date;
  detail: { value?: string; eligibleAtEntry?: boolean; before?: Snapshot | null; after?: Snapshot } };
type Enrollment = { id: string; node_id: string; waiting_since: Date | null; due_at: Date; contact_id: string; graph: PublishedGraph };

async function processEntries(sql: Tx, now: Date) {
  const journeys = await sql<{ id: string; current_version_id: string; activated_at: Date; graph: PublishedGraph }[]>`select j.id, j.current_version_id, j.activated_at, v.graph
    from crm.journeys j join crm.journey_versions v on v.id = j.current_version_id
    where j.status = 'active'`;
  const events = await sql<JourneyEvent[]>`select * from crm.events where processed_at is null and happened_at <= ${now} order by id limit 200`;
  for (const event of events) {
    const contact = await contactById(sql, event.contact_id);
    const [blocked] = await sql`select 1 from crm.suppression where email = ${contact.email}`;
    if (contact.email && contact.opted_in && !blocked && contact.status !== "archived") {
      for (const journey of journeys) {
        if (event.happened_at < journey.activated_at || (journey.graph.exit && await conditionMatches(sql,contact,journey.graph.exit))) continue;
        const trigger = journey.graph.trigger;
        const filter = journey.graph.segment;
        const matches = trigger.kind === "segment" && filter && event.kind === "contact.changed" && event.detail.after?.opted_in
          && matchesSegment(event.detail.after, filter)
          && !(event.detail.before?.opted_in && matchesSegment(event.detail.before, filter)) && matchesSegment(contact, filter);
        const onEvent = event.detail.eligibleAtEntry !== false && trigger.kind === event.kind
          && (!("value" in trigger) || trigger.value === event.detail.value);
        if (matches || onEvent) await enroll(sql, journey, journey.graph, contact.id, now, event.id);
      }
    }
    await sql`update crm.events set processed_at = ${now} where id = ${event.id}`;
  }
}

async function advance(sql: Tx, row: Enrollment, config: Settings, now: Date) {
  const contact = await contactById(sql, row.contact_id);
  if (!contact.email || !contact.opted_in || contact.status === "archived" || (await sql`select 1 from crm.suppression where email = ${contact.email}`).length) {
    await stopEnrollments(sql, { enrollmentId: row.id }, "Recipient is no longer eligible.");
    return;
  }
  let key = row.node_id;
  let from = now;
  const cursor = (next: string, due: Date, waiting: Date | null = null) => sql`update crm.enrollments
    set node_id = ${next}, due_at = ${due}, waiting_since = ${waiting} where id = ${row.id}`;
  for (let transitions = 0; transitions < row.graph.nodes.length; transitions++) {
    const node = row.graph.nodes.find((item) => item.id === key);
    if (!node) throw new Error("Published journey has an invalid step.");
    switch (node.kind) {
      case "start":
        key = node.next;
        break;
      case "end":
        await sql`update crm.enrollments set node_id = ${key}, status = 'finished', waiting_since = null where id = ${row.id}`;
        await journal(sql,row.id,key,"finished","Reached the end.");
        return;
      case "delay": {
        const due = calendarDays(from, node.days, config.timezone);
        await journal(sql,row.id,key,"delay","Waiting " + node.days + " calendar day(s).",due);
        if (due > now) {
          await cursor(node.next, due);
          return;
        }
        from = due;
        key = node.next;
        break;
      }
      case "if": {
        const ok = await conditionMatches(sql,contact,node.condition);
        await journal(sql,row.id,key,"branch",ok ? "Yes path" : "No path");
        key = ok ? node.yes : node.no;
        break;
      }
      case "wait": {
        const started = key === row.node_id ? row.waiting_since : null;
        if (!started) {
          const due = calendarDays(from, node.days, config.timezone);
          await cursor(key,due,from);
          await journal(sql,row.id,key,"waiting",node.event,due);
          return;
        }
        const [found] = await sql`select 1 from crm.events where contact_id = ${contact.id} and kind = ${node.event}
          and happened_at > ${started} and happened_at <= ${row.due_at} and happened_at <= ${now}
          and (kind <> 'email.clicked' or detail->>'enrollmentId' = ${row.id}) limit 1`;
        if (!found && row.due_at > now) return;
        await journal(sql,row.id,key,found ? "event" : "timeout",node.event);
        key = found ? node.yes : node.no;
        break;
      }
      case "task": {
        const [assignee] = node.ownerId ? await sql`select id from crm.members where id=${node.ownerId} and active` : [];
        const due = localDay(calendarDays(now,node.days,config.timezone),config.timezone);
        await sql`insert into crm.tasks (contact_id,title,owner_id,due_on)
          values (${contact.id},${node.title},${assignee?.id ?? null},${due})`;
        await logActivity(sql,contact.id,null,"task","Journey created a task",node.title);
        await journal(sql,row.id,key,"task created",node.title + " · Due " + due);
        key = node.next;
        break;
      }
      case "email": {
        const [mail] = await sql<{ state: MessageState; accepted_at: Date | null }[]>`select state, accepted_at from crm.outbox
          where enrollment_id = ${row.id} and node_id = ${key}`;
        if (!mail) {
          await enqueueMarketing(sql, { kind: "journey", contact, enrollmentId: row.id, nodeId: key, now,
            template: row.graph.templates[node.templateId], config });
          await journal(sql,row.id,key,"queued","Email added to the outbox.",now);
        } else if (["accepted","delivered","simulated"].includes(mail.state)) {
          from = mail.accepted_at ?? now;
          await journal(sql,row.id,key,mail.state,"Email step complete.");
          key = node.next;
          break;
        } else if (["failed","cancelled","bounced","complained","suppressed"].includes(mail.state)) {
          await stopEnrollments(sql, { enrollmentId: row.id }, "The previous email could not be sent.");
          return;
        }
        await cursor(key, now);
        return;
      }
    }
  }
  throw new Error("Published journey exceeds the step limit.");
}

export async function planWork(now: Date) {
  await transaction(async (sql) => {
    await lockWorkspace(sql);
    await pruneIntakeRates(sql, now);
    await recoverProviderEvents(sql, now);
    await processEntries(sql, now);
    const goals = await sql<{ id:string }[]>`select e.id from crm.enrollments e join crm.journey_versions v on v.id=e.version_id
      join crm.contacts c on c.id=e.contact_id where e.status='active' and (
        (v.graph->'exit'->>'kind'='tag' and (v.graph->'exit'->>'value') = any(c.tags)) or
        (v.graph->'exit'->>'kind'='stage' and exists
          (select 1 from crm.deals d where d.contact_id=e.contact_id and d.stage_id::text=(v.graph->'exit'->>'value')))
      ) order by e.created_at,e.id limit 500`;
    for (const goal of goals) await stopEnrollments(sql,{enrollmentId:goal.id},"Exit goal matched.");
    const config = await settings(sql);
    if (!config.mailing_address) return;
    const entries = await sql<Enrollment[]>`select e.*, v.graph from crm.enrollments e
      join crm.journeys j on e.journey_id = j.id join crm.journey_versions v on e.version_id = v.id
      where e.status = 'active' and j.status = 'active' and e.paused_at is null
      and (e.due_at <= ${now} or (e.waiting_since is not null
        and exists (select 1 from crm.events ev where ev.contact_id = e.contact_id and ev.happened_at > e.waiting_since and ev.happened_at <= ${now})))
      and not exists (select 1 from crm.outbox o join crm.inbound i on i.outbound_id = o.id
        where o.enrollment_id = e.id and i.state in ('pending','review'))
      and not exists (select 1 from crm.outbox o where o.enrollment_id = e.id and o.node_id = e.node_id and o.state in ('queued','sending','review'))
      order by e.due_at, e.id limit 100`;
    for (const row of entries) await advance(sql, row, config, now);
  });
}

export async function runWorker(options: { now?: Date; send?: (message: Message) => Promise<Delivery> } = {}) {
  const mode = emailMode();
  const clock = () => options.now ?? new Date();
  if (mode === "disabled" && !options.send) {
    if (process.env.DATABASE_URL) await transaction(async (sql) => {
      await lockWorkspace(sql);
      await pruneIntakeRates(sql, clock());
    });
    return { processed: 0, mode };
  }
  const deadline = Date.now() + 43_000;
  await fetchInbound(clock(), deadline - 10_000);
  await planWork(clock());
  let processed = 0;
  while (processed < 30 && Date.now() < deadline) {
    const message = await claimMessage(clock());
    if (!message) break;
    const result = await (options.send ?? deliver)(message);
    await finishMessage(message, result, clock());
    processed++;
  }
  await planWork(clock());
  return { processed, mode };
}
