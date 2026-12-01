import { createHash } from "node:crypto";
import type { Member } from "./auth";
import { requireManager } from "./auth";
import { demoMode, emailMode, UserError } from "./config";
import { cleanHtml, makeToken, mergeTemplate, plainMail, readToken } from "./content";
import { contactById, settings } from "./crm";
import type { Tx } from "./db";
import { graphProblem, matchesSegment, type Action, type Contact, type Graph, type PublishedGraph, type SegmentFilter, type TemplateContent } from "./domain";
import { enqueue, enqueueMarketing } from "./outbox";
import { conditionMatches } from "./journey-conditions";
import { journal, runAction } from "./journey-runs";
import { campaignReport } from "./campaign-report";
import { reviewInbound, replyToInbound, simulateInbound } from "./resend-events";
import { localDay, nextWindow, type Settings } from "./schedule";

export type Template = TemplateContent & { id: string; name: string };
export type Journey = { id: string; name: string; status: "draft"|"active"|"paused"; draft: Graph; current_version_id: string | null; activated_at: Date | null };
type Broadcast = { id: string; name: string; segment_id: string; template_id: string; status: "draft"|"approved"|"cancelled" };

async function getTemplate(sql: Tx, id: string) {
  const [template] = await sql<Template[]>`select id, name, subject, html from crm.templates where id = ${id}`;
  if (!template) throw new UserError("Email template not found.", 404);
  return template;
}

async function freezeTemplate(sql: Tx, id: string) {
  const template = await getTemplate(sql, id);
  const [latest] = await sql<(TemplateContent & { id: string; revision: number })[]>`select id, subject, html, revision from crm.template_versions
    where template_id = ${id} order by revision desc limit 1`;
  if (latest?.subject === template.subject && latest.html === template.html) {
    return { subject: latest.subject, html: latest.html, versionId: latest.id };
  }
  const [version] = await sql<{ id: string }[]>`insert into crm.template_versions (template_id,revision,subject,html)
    values (${id},${(latest?.revision ?? 0) + 1},${template.subject},${template.html}) returning id`;
  return { subject: template.subject, html: template.html, versionId: version.id };
}
async function getFilter(sql: Tx, id: string) {
  const [segment] = await sql<{ filter: SegmentFilter }[]>`select filter from crm.segments where id = ${id}`;
  if (!segment) throw new UserError("Select an existing saved segment.");
  return segment.filter;
}
async function getJourney(sql: Tx, id: string) {
  const [journey] = await sql<Journey[]>`select * from crm.journeys where id = ${id}`;
  if (!journey) throw new UserError("Journey not found.", 404);
  return journey;
}

function requireEmail(config: Settings) {
  if (emailMode() === "disabled") throw new UserError("Configure email delivery before approving a send or activating enrollment.");
  if (!config.mailing_address.trim()) throw new UserError("Add the business mailing address in Settings before sending.");
}

async function ensureStage(sql: Tx, value: string) {
  const [stage] = await sql`select id from crm.stages where id = ${value}`;
  if (!stage) throw new UserError("Select a pipeline stage.");
}

async function publishJourney(sql: Tx, id: string, now: Date) {
  requireEmail(await settings(sql));
  const journey = await getJourney(sql, id);
  const issue = graphProblem(journey.draft);
  if (issue) throw new UserError(issue);
  const published: PublishedGraph = { ...journey.draft, templates: {} };
  if (published.trigger.kind === "segment") published.segment = await getFilter(sql, published.trigger.value);
  if (published.trigger.kind === "deal.stage") await ensureStage(sql, published.trigger.value);
  if (published.exit?.kind === "stage") await ensureStage(sql,published.exit.value);
  for (const node of published.nodes) {
    if (node.kind === "email" && !published.templates[node.templateId]) published.templates[node.templateId] = await freezeTemplate(sql, node.templateId);
    if (node.kind === "if" && node.condition.kind === "stage") await ensureStage(sql, node.condition.value);
    if (node.kind === "task" && node.ownerId && !(await sql`select 1 from crm.members where id=${node.ownerId} and active`).length)
      throw new UserError("Each task step needs an active teammate or an unassigned owner.");
    if (node.kind === "wait" && node.event === "email.clicked" && !demoMode() && process.env.EMAIL_TRACKING_ENABLED !== "true")
      throw new UserError("Enable and verify click tracking before publishing a click-wait step.");
  }
  const [same] = await sql<{ id: string }[]>`select id from crm.journey_versions
    where id = ${journey.current_version_id} and graph = ${sql.json(published)}::jsonb`;
  if (same && journey.status === "active") return { id, versionId: same.id };
  const [version] = same ? [same] : await sql<{ id: string }[]>`insert into crm.journey_versions (journey_id,revision,graph)
    values (${id}, (select coalesce(max(revision),0) + 1 from crm.journey_versions where journey_id = ${id}),
     ${sql.json(published)}::jsonb) returning id`;
  await sql`update crm.journeys set status = 'active', current_version_id = ${version.id}, activated_at = ${now} where id = ${id}`;
  return { id, versionId: version.id };
}

export async function enroll(sql: Tx, journey: Pick<Journey, "id" | "current_version_id">, graph: Graph, contactId: string, now: Date, eventId?: string) {
  const start = graph.nodes.find((node) => node.kind === "start");
  if (!start || !journey.current_version_id) return false;
  const [row] = await sql`insert into crm.enrollments (journey_id,version_id,contact_id,event_id,node_id,due_at,created_at)
    values (${journey.id},${journey.current_version_id},${contactId},${eventId ?? null},${start.id},${now},${now})
    on conflict do nothing returning id`;
  if (row) await journal(sql,row.id,start.id,"enrolled",eventId ? "CRM trigger" : "Manual enrollment",now);
  return !!row;
}

export async function eligibility(sql: Tx, contact: Contact) {
  if (contact.status === "archived") return "Archived";
  if (!contact.email) return "No email address";
  if ((await sql`select 1 from crm.suppression where email = ${contact.email}`).length) return "Suppressed";
  if (!contact.opted_in) return "No marketing permission";
  return "Eligible";
}

async function audience(sql: Tx, id: string, scheduledAt: string | null, now: Date) {
  const [broadcast] = await sql<Broadcast[]>`select * from crm.broadcasts where id = ${id} and status = 'draft'`;
  if (!broadcast) throw new UserError("Choose a draft broadcast.");
  const filter = await getFilter(sql, broadcast.segment_id);
  const template = await getTemplate(sql, broadcast.template_id);
  const config = await settings(sql);
  const candidates = await sql<(Contact & { suppressed: boolean })[]>`select c.*, s.email is not null as suppressed
    from crm.contacts c left join crm.suppression s on s.email = c.email order by c.created_at, c.id`;
  const entries = candidates.filter((contact) => matchesSegment(contact, filter)).map((contact) => ({
    id: contact.id, name: contact.name, email: contact.email,
    reason: !contact.email ? "No email address" : contact.suppressed ? "Suppressed" : contact.opted_in ? "Eligible" : "No marketing permission",
  }));
  const eligible = entries.filter((entry) => entry.reason === "Eligible");
  const base = nextWindow(new Date(Math.max(now.getTime(), scheduledAt ? Date.parse(scheduledAt) : 0)), config);
  let first: Date | null = null;
  let last: Date | null = null;
  const due = new Map<string, Date>();
  const reserved = eligible.length ? await sql<{ day: string; recipient: string }[]>`select day::text, recipient from crm.marketing_slots
    where day >= ${localDay(base, config.timezone)} and recipient = any(${sql.array(eligible.map((entry) => entry.email))}::text[])` : [];
  const daysByRecipient = new Map<string, Set<string>>();
  for (const { day, recipient } of reserved) {
    const days = daysByRecipient.get(recipient) ?? new Set<string>();
    days.add(day);
    daysByRecipient.set(recipient, days);
  }
  for (const recipient of eligible) {
    let date = base;
    const reservedDays = daysByRecipient.get(recipient.email);
    while (reservedDays?.has(localDay(date, config.timezone))) {
      date = nextWindow(date, config, true);
    }
    due.set(recipient.id, date);
    if (!first || date < first) first = date;
    if (!last || date > last) last = date;
  }
  const fingerprint = createHash("sha256").update(JSON.stringify({ broadcast, filter, template, entries, scheduledAt, config })).digest("hex");
  return { broadcast, config, template, candidates, entries, eligible, fingerprint, due,
    first, last };
}

export async function campaignAction(sql: Tx, member: Member, input: Action, now = new Date()) {
  switch (input.action) {
    case "template.save": {
      const html = cleanHtml(input.html);
      if (!html.replace(/<[^>]*>/g, "").trim()) throw new UserError("Write the email body before saving.");
      const { id, name, subject } = input;
      const [row] = id
        ? await sql`update crm.templates set name = ${name}, subject = ${subject}, html = ${html} where id = ${id} returning id`
        : await sql`insert into crm.templates (name,subject,html) values (${name},${subject},${html}) returning id`;
      if (!row) throw new UserError("Template not found.", 404);
      return { id: row.id };
    }
    case "template.preview":
    case "template.test": {
      const template = await getTemplate(sql, input.id);
      const contact = await contactById(sql, input.contactId);
      const config = await settings(sql);
      const content = mergeTemplate(template, contact, config.name);
      if (input.action === "template.preview") return content;
      requireManager(member);
      requireEmail(config);
      const allow = (process.env.EMAIL_TEST_RECIPIENTS ?? "").toLowerCase().split(",").map((value) => value.trim());
      if (!allow.includes(input.recipient)) throw new UserError("Choose an address listed in EMAIL_TEST_RECIPIENTS.");
      await enqueue(sql, { kind: "test", now, mail: {
        ...plainMail(input.recipient, "[Test] " + content.subject, ""), text: undefined, html: content.html,
      } });
      return {};
    }
    case "journey.save": {
      const { id, name, graph } = input;
      const [row] = id
        ? await sql`update crm.journeys set name = ${name}, draft = ${sql.json(graph)}::jsonb where id = ${id} returning id`
        : await sql`insert into crm.journeys (name,draft) values (${name},${sql.json(graph)}::jsonb) returning id`;
      if (!row) throw new UserError("Journey not found.", 404);
      return { id: row.id };
    }
    case "journey.publish":
      requireManager(member);
      return publishJourney(sql, input.id, now);
    case "journey.pause": {
      requireManager(member);
      const journey = await getJourney(sql, input.id);
      if (!journey.current_version_id) throw new UserError("Publish this journey first.");
      if (!input.paused) requireEmail(await settings(sql));
      await sql`update crm.journeys set status = ${input.paused ? "paused" : "active"},
        activated_at = case when status = 'paused' and ${!input.paused} then ${now} else activated_at end where id = ${input.id}`;
      return {};
    }
    case "journey.enroll": {
      requireManager(member);
      requireEmail(await settings(sql));
      const journey = await getJourney(sql, input.id);
      if (journey.status !== "active") throw new UserError("Activate the journey first.");
      const [version] = await sql<{ graph: PublishedGraph }[]>`select graph from crm.journey_versions where id = ${journey.current_version_id}`;
      let enrolled = 0;
      for (const contactId of new Set(input.contactIds)) {
        const contact = await contactById(sql, contactId);
        if (await eligibility(sql, contact) !== "Eligible" || (version.graph.exit && await conditionMatches(sql,contact,version.graph.exit))) continue;
        if (await enroll(sql, journey, version.graph, contactId, now)) enrolled++;
      }
      return { enrolled, skipped: new Set(input.contactIds).size - enrolled };
    }
    case "broadcast.save": {
      const { id, segmentId, templateId, name } = input;
      const [row] = id
        ? await sql`update crm.broadcasts set name = ${name}, segment_id = ${segmentId}, template_id = ${templateId}
          where id = ${id} and status = 'draft' returning id`
        : await sql`insert into crm.broadcasts (name,segment_id,template_id) values (${name},${segmentId},${templateId}) returning id`;
      if (!row) throw new UserError("Only draft broadcasts can be edited.");
      return { id: row.id };
    }
    case "broadcast.preview":
    case "broadcast.approve": {
      const view = await audience(sql, input.id, input.scheduledAt, now);
      if (input.action === "broadcast.preview") {
        return { entries: view.entries, total: view.eligible.length, first: view.first, last: view.last,
          previewToken: makeToken({ purpose: "broadcast", change: input.id, fingerprint: view.fingerprint,
            issuedAt: now.getTime(), expiresAt: now.getTime() + 30 * 60_000 }) };
      }
      requireManager(member);
      requireEmail(view.config);
      const approval = readToken(input.previewToken, "broadcast", now.getTime());
      if (approval.change !== input.id || approval.fingerprint !== view.fingerprint) {
        throw new UserError("The audience or draft changed. Review a fresh preview before approving.");
      }
      if (!view.eligible.length) throw new UserError("There are no eligible contacts to send to.");
      const version = await freezeTemplate(sql, view.template.id);
      const eligibleIds = new Set(view.eligible.map((recipient) => recipient.id));
      for (const contact of view.candidates) {
        if (!eligibleIds.has(contact.id)) continue;
        await enqueueMarketing(sql, { kind: "broadcast", contact, broadcastId: input.id, now, due: view.due.get(contact.id),
          template: version, config: view.config });
      }
      await sql`update crm.broadcasts set status = 'approved', version_id = ${version.versionId}, approved_at = ${now},
        approved_by = ${member.id}, scheduled_at = ${input.scheduledAt ? new Date(input.scheduledAt) : now},
        audience = ${sql.json(view.entries)}::jsonb where id = ${input.id}`;
      return {};
    }
    case "broadcast.cancel":
      requireManager(member);
      await sql`update crm.broadcasts set status = 'cancelled' where id = ${input.id} and status = 'approved'`;
      await sql`update crm.outbox set state = case when first_attempt_at is null then 'cancelled' else 'review' end, note = 'Broadcast cancelled.'
        where broadcast_id = ${input.id} and state in ('queued','sending')
        and (state = 'queued' or claim_expires_at <= now())`;
      return {};
    case "journey.simulate":
    case "journey.runs":
    case "journey.runLog":
    case "journey.runControl":
      return runAction(sql,member,input,now);
    case "campaign.report":
      return campaignReport(sql,input.entity,input.id);
    case "campaign.duplicate": {
      const [row] = input.entity === "journey"
        ? await sql`insert into crm.journeys (name,draft) select left(name,110) || ' (copy)',draft from crm.journeys where id=${input.id} returning id`
        : input.entity === "broadcast"
          ? await sql`insert into crm.broadcasts (name,segment_id,template_id)
            select left(name,110) || ' (copy)',segment_id,template_id from crm.broadcasts where id=${input.id} returning id`
          : await sql`insert into crm.templates (name,subject,html)
            select left(name,110) || ' (copy)',subject,html from crm.templates where id=${input.id} returning id`;
      if (!row) throw new UserError("Campaign draft not found.",404);
      return { id:row.id };
    }
    case "inbound.review":
      await reviewInbound(sql, input.id, input.stop);
      return {};
    case "inbound.reply":
      await replyToInbound(sql, input.id, input.body, member.id, now, input.intentId);
      return {};
    case "outbox.resolve": {
      requireManager(member);
      const [row] = await sql`update crm.outbox set state = ${input.providerId ? "accepted" : "failed"},
          provider_id = ${input.providerId}, accepted_at = ${input.providerId ? now : null},
          note = ${input.providerId ? "Provider receipt verified by staff." : "Closed by staff after checking Resend."}
        where id = ${input.id} and state = 'review' returning id`;
      if (!row) throw new UserError("This message does not need review.");
      return {};
    }
    case "demo.reply":
      if (!demoMode()) throw new UserError("Demo mode is unavailable.", 404);
      await simulateInbound(sql, input.id, now);
      return {};
  }
}
