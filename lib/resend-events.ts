import sanitizeHtml from "sanitize-html";
import { Webhook } from "svix";
import { z } from "zod";
import { emailMode, demoMode, UserError } from "./config";
import { contactById, logActivity, stopEnrollments } from "./crm";
import { lockWorkspace, transaction, type Tx } from "./db";
import { plainMail } from "./content";
import { enqueue, type Message, type MessageState } from "./outbox";

const resendEvent = z.object({
  type: z.string(),
  created_at: z.iso.datetime({ offset: true }),
  data: z.object({
    email_id: z.uuid(), to: z.array(z.string()).optional(), received_for: z.array(z.string()).nullable().optional(),
    from: z.string().optional(), subject: z.string().optional(), message_id: z.string().nullable().optional(),
    tags: z.record(z.string(), z.string()).nullable().optional(),
    bounce: z.object({ type: z.string().optional() }).optional(),
  }),
});
type ProviderEvent = z.infer<typeof resendEvent>;
const deliveryStates: Record<string, MessageState> = {
  "email.sent": "accepted", "email.delivered": "delivered", "email.bounced": "bounced",
  "email.complained": "complained", "email.suppressed": "suppressed", "email.failed": "failed",
};
const rank: Partial<Record<MessageState, number>> = {
  accepted: 1, failed: 2, delivered: 3, bounced: 4, suppressed: 5, complained: 6,
};

const address = (value = "") => (value.match(/<([^<>]+)>/)?.[1] ?? value).trim().toLowerCase();
const headerIds = (value = "") => value.match(/<[a-z0-9.!#$%&'*+/=?^_\x60{|}~:@-]{1,240}>/gi) ?? [];
const safeSubject = (value = "") => value.replace(/[\r\n]/g, " ").slice(0, 250);

export function verifiedEvent(raw: string, headers: Headers) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const eventId = headers.get("svix-id") ?? "";
  if (!secret || !eventId || process.env.VERCEL_ENV === "preview") throw new UserError("Webhook is unavailable.", 401);
  let verified: unknown;
  try {
    verified = new Webhook(secret).verify(raw, {
      "svix-id": eventId,
      "svix-timestamp": headers.get("svix-timestamp") ?? "",
      "svix-signature": headers.get("svix-signature") ?? "",
    });
  } catch {
    throw new UserError("Invalid webhook signature.", 401);
  }
  const result = resendEvent.safeParse(verified);
  return result.success ? { id: eventId, event: result.data } : null;
}

export async function handleResendEvent(id: string, event: ProviderEvent) {
  const { type, data } = event;
  if (!Object.hasOwn(deliveryStates, type) && !["email.received","email.opened","email.clicked"].includes(type)) return;
  const happened = new Date(event.created_at);
  await transaction(async (sql) => {
    await lockWorkspace(sql);
    const [record] = await sql`insert into crm.provider_events (id,kind,provider_id,data,happened_at)
      values (${id},${type},${data.email_id},
        ${sql.json({ message_id: data.message_id, bounce: data.bounce, tags: data.tags })}::jsonb,${happened})
      on conflict do nothing returning id`;
    if (!record) return;
    if (type === "email.received") {
      const recipients = [...new Set([...(data.to ?? []), ...(data.received_for ?? [])].map(address))];
      if (recipients.length) {
        const messages = await sql<Message[]>`select * from crm.outbox where alias in ${sql(recipients)}
          and attempts > 0 and kind <> 'test' and contact_id is not null limit 2`;
        if (messages.length === 1) {
          const [outbound] = messages;
          await sql`insert into crm.inbound (outbound_id,provider_id,sender,message_id,subject,received_at)
            values (${outbound.id},${data.email_id},${address(data.from)},${headerIds(data.message_id ?? undefined)[0] ?? null},
              ${safeSubject(data.subject)},${happened}) on conflict (provider_id) do nothing`;
        }
      }
      await sql`update crm.provider_events set handled_at = now() where id = ${id}`;
    } else {
      await applyDelivery(sql, { id, kind: type, provider_id: data.email_id, data, happened_at: happened });
    }
  });
}

type PendingDelivery = { id: string; kind: string; provider_id: string; data: ProviderEvent["data"]; happened_at: Date };
async function applyDelivery(sql: Tx, event: PendingDelivery) {
  const crmId = z.uuid().safeParse(event.data.tags?.crm_id);
  const [message] = await sql<Message[]>`select * from crm.outbox where
    (provider_id = ${event.provider_id}) or
    (id = ${crmId.success ? crmId.data : null} and attempts > 0 and provider_id is null)
    order by (provider_id is not null) desc limit 1`;
  if (!message) return;
  const { kind, data, happened_at: time } = event;
  const messageId = headerIds(data.message_id ?? undefined)[0] ?? null;
  if (kind === "email.opened" || kind === "email.clicked") {
    if (process.env.EMAIL_TRACKING_ENABLED === "true" && ["journey","broadcast"].includes(message.kind) && message.tracking_at_send !== false) {
      const field = sql(kind === "email.opened" ? "opened_at" : "clicked_at");
      await sql`update crm.outbox set ${field} = coalesce(${field},${time}), message_id = coalesce(message_id,${messageId})
        where id = ${message.id}`;
      if (kind === "email.clicked" && message.enrollment_id && message.contact_id) {
        await sql`insert into crm.events (contact_id,kind,detail,happened_at)
          values (${message.contact_id},'email.clicked',${sql.json({ enrollmentId: message.enrollment_id, messageId: message.id })},${time})
          on conflict do nothing`;
      }
    }
  } else {
    const state = deliveryStates[kind];
    const updated = (rank[state] ?? 0) >= (rank[message.state] ?? 0) ? state : message.state;
    const accepted = ["accepted","delivered","bounced","complained"].includes(state) ? time : null;
    await sql`update crm.outbox set state = ${updated}, provider_id = coalesce(provider_id,${event.provider_id}),
          message_id = coalesce(message_id,${messageId}), accepted_at = coalesce(accepted_at,${accepted}),
          delivered_at = case when ${state === "delivered"} then coalesce(delivered_at,${time}) else delivered_at end,
          claim_id = null, claim_expires_at = null, note = null where id = ${message.id}`;
    const hardBounce = state === "bounced" && (data.bounce?.type ?? "permanent").toLowerCase() === "permanent";
    if (hardBounce || state === "complained" || state === "suppressed") {
      const reason = hardBounce ? "Hard bounce" : state === "complained" ? "Spam complaint" : "Blocked by Resend";
      await sql`insert into crm.suppression (email,reason) values (${message.recipient},${reason})
        on conflict (email) do update set reason = excluded.reason`;
      const [contact] = await sql`select id from crm.contacts where email = ${message.recipient}`;
      if (contact) {
        await stopEnrollments(sql, { contactId: contact.id }, reason);
        await sql`update crm.outbox set state = 'suppressed', note = ${reason}
          where recipient = ${message.recipient} and state = 'queued' and first_attempt_at is null`;
      }
    }
  }
  await sql`update crm.provider_events set handled_at = now() where id = ${event.id}`;
}

export async function recoverProviderEvents(sql: Tx, now: Date) {
  const unhandled = await sql<PendingDelivery[]>`select p.* from crm.provider_events p
    join crm.outbox o on o.provider_id = p.provider_id
    where p.handled_at is null order by p.happened_at limit 100`;
  for (const event of unhandled) await applyDelivery(sql, event);
  await sql`delete from crm.provider_events where handled_at is null and happened_at < ${new Date(now.getTime() - 7 * 86400_000)}`;
}

export type Received = {
  from: string; text?: string | null; html?: string | null; message_id?: string;
  headers?: Record<string, string | string[] | null>;
  authentication?: { dmarc?: string } | null;
};

export function classifyReply(mail: Received, recipient: string, originalMessageId: string | null) {
  const headers = Object.fromEntries(Object.entries(mail.headers ?? {}).map(([key, value]) =>
    [key.toLowerCase(), Array.isArray(value) ? value.join(" ") : value ?? ""]));
  const mentioned = [...headerIds(headers["in-reply-to"]), ...headerIds(headers.references)];
  const body = (mail.text || (mail.html ? sanitizeHtml(mail.html, { allowedTags: [], allowedAttributes: {} }) : "")).trim().slice(0, 12_000);
  const refs = [...new Set(mentioned)].slice(-12).join(" ");
  const messageId = headerIds(mail.message_id ?? headers["message-id"])[0] ?? null;
  if ((headers["auto-submitted"] && headers["auto-submitted"].toLowerCase() !== "no")
    || headers["x-autoreply"] || headers["x-autorespond"]
    || /^(bulk|list|junk)$/i.test(headers.precedence ?? "")) return { state: "automatic" as const, body, refs, messageId };
  if (address(mail.from) !== recipient || mail.authentication?.dmarc === "fail"
    || (originalMessageId && mentioned.length && !mentioned.includes(originalMessageId)) || !body) {
    return { state: "review" as const, body, refs, messageId };
  }
  return { state: "matched" as const, body, refs, messageId };
}

async function resolveInbound(sql: Tx, id: string, mail: Received) {
  const [row] = await sql<{
    id: string; contact_id: string; enrollment_id: string | null; recipient: string; original_id: string | null; subject: string;
  }[]>`select i.id, i.subject, o.contact_id, o.enrollment_id, o.recipient, o.message_id as original_id
    from crm.inbound i join crm.outbox o on o.id = i.outbound_id where i.id = ${id} and i.state = 'pending'`;
  if (!row) return;
  const result = classifyReply(mail, row.recipient, row.original_id);
  await sql`update crm.inbound set sender = ${address(mail.from)}, state = ${result.state}, body = ${result.body},
    message_id = coalesce(${result.messageId}, message_id), references_header = ${result.refs},
    note = ${result.state === "review" ? "Check the sender, thread, or message content." : null} where id = ${id}`;
  if (result.state === "matched" && row.enrollment_id) {
    await stopEnrollments(sql, { enrollmentId: row.enrollment_id }, "The contact replied.");
  }
}

export async function fetchInbound(now: Date, deadline: number) {
  if (emailMode() !== "live") return;
  const messages = await transaction(async (sql) => {
    await lockWorkspace(sql);
    return sql<{ id: string; provider_id: string; fetch_attempts: number }[]>`update crm.inbound
      set fetch_attempts = fetch_attempts + 1, next_at = ${new Date(now.getTime() + 5 * 60_000)}
      where id in (select id from crm.inbound where state = 'pending' and next_at <= ${now} order by received_at limit 3)
      returning id, provider_id, fetch_attempts`;
  });
  for (const message of messages) {
    if (Date.now() >= deadline) return;
    try {
      const response = await fetch("https://api.resend.com/emails/receiving/" + message.provider_id + "?html_format=cid", {
        headers: { Authorization: "Bearer " + (process.env.RESEND_RECEIVING_API_KEY || process.env.RESEND_API_KEY) },
        signal: AbortSignal.timeout(5500),
      });
      if (!response.ok) throw new Error("Receiving API rejected the request.");
      const mail = await response.json() as Received;
      await transaction(async (sql) => { await lockWorkspace(sql); await resolveInbound(sql, message.id, mail); });
    } catch {
      if (message.fetch_attempts >= 5) {
        await transaction(async (sql) => {
          await lockWorkspace(sql);
          await sql`update crm.inbound set state = 'review', note = 'Could not retrieve the message from Resend.'
            where id = ${message.id} and state = 'pending'`;
        });
      }
    }
  }
}

export async function reviewInbound(sql: Tx, id: string, stop: boolean) {
  const [row] = await sql`select i.id, o.enrollment_id from crm.inbound i join crm.outbox o on o.id = i.outbound_id
    where i.id = ${id} and i.state = 'review'`;
  if (!row) throw new UserError("This message no longer needs review.");
  await sql`update crm.inbound set state = ${stop ? "matched" : "ignored"}, note = ${stop ? "Sequence stopped by staff." : "Reviewed by staff."}
    where id = ${id}`;
  if (stop && row.enrollment_id) await stopEnrollments(sql, { enrollmentId: row.enrollment_id }, "Staff reviewed a reply.");
}

export async function replyToInbound(sql: Tx, id: string, body: string, actorId: string, now: Date, intentKey?: string) {
  if (emailMode() === "disabled") throw new UserError("Email delivery is disabled.");
  const [row] = await sql`select i.*, o.contact_id, o.recipient, o.enrollment_id, o.message_id as original_message_id
    from crm.inbound i join crm.outbox o on o.id = i.outbound_id where i.id = ${id} and i.state = 'matched'`;
  if (!row || row.sender !== row.recipient || !row.message_id) throw new UserError("This reply has no verified sender or thread.");
  const contact = await contactById(sql, row.contact_id);
  if (contact.email !== row.recipient || contact.status === "archived") throw new UserError("This contact’s email or status has changed.");
  const refs = [...new Set([...headerIds(row.original_message_id ?? ""), ...headerIds(row.references_header ?? ""), row.message_id])].slice(-12);
  const subject = /^re:/i.test(row.subject) ? row.subject : "Re: " + row.subject;
  const queued = await enqueue(sql, { kind: "reply", contactId: contact.id, enrollmentId: row.enrollment_id, now, intentKey,
    mail: plainMail(contact.email, safeSubject(subject), body, { "In-Reply-To": row.message_id, References: refs.join(" ") }) });
  if (!queued) return;
  await sql`update crm.inbound set replied_at = ${now} where id = ${id}`;
  await logActivity(sql, contact.id, actorId, "email", "Staff reply queued");
}

export async function simulateInbound(sql: Tx, id: string, now: Date) {
  if (!demoMode()) throw new UserError("Reply simulation is only available in the local demo.", 404);
  const [message] = await sql<Message[]>`select * from crm.outbox where id = ${id} and state = 'simulated' and kind <> 'test'`;
  if (!message) throw new UserError("Choose an email that was sent by the simulator.");
  const [row] = await sql`insert into crm.inbound (outbound_id,provider_id,sender,subject,received_at)
      values (${id}, ${"simulated-" + id}, ${message.recipient}, ${"Re: " + message.payload.subject}, ${now})
      on conflict (provider_id) do nothing returning id`;
  if (row) await resolveInbound(sql, row.id, {
    from: message.recipient,
    message_id: "<reply-" + id + "@sales-crm.example>",
    text: "Thanks for following up. Could we find a time next week to talk this through?",
    headers: { "in-reply-to": message.message_id },
  });
}
