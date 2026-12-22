import { createHash } from "node:crypto";
import { z } from "zod";
import { appOrigin, emailMode, UserError } from "./config";
import { contactById, contactChanged, saveConsent } from "./crm";
import { lockWorkspace, transaction, type Tx } from "./db";
import { email, id, name, type Contact } from "./domain";
import { makeToken, plainMail, readToken } from "./content";
import { enqueue } from "./outbox";
import { createInquiry } from "./leads";

export const intakeInput = z.object({
  submissionId: id, name, email, phone: z.string().trim().max(60).default(""),
  message: z.string().trim().min(1).max(3000), optIn: z.boolean(), website: z.string().max(300).optional(),
});

async function useRate(sql: Tx, limits: [bucket: string, max: number][], spanSeconds: number, now: Date) {
  const start = new Date(Math.floor(now.getTime() / (spanSeconds * 1000)) * spanSeconds * 1000);
  const buckets = limits.map(([bucket, max]) => ({ bucket: createHash("sha256").update(bucket).digest("hex"), max }));
  const current = await sql<{ bucket: string; hits: number }[]>`select bucket, hits from crm.intake_rate
    where window_start = ${start} and bucket in ${sql(buckets.map(({ bucket }) => bucket))}`;
  // The caller holds the workspace lock, so all quotas can admit or reject together.
  if (buckets.some(({ bucket, max }) => (current.find((row) => row.bucket === bucket)?.hits ?? 0) >= max)) return false;
  await sql`insert into crm.intake_rate ${sql(buckets.map(({ bucket }) => ({ bucket, window_start: start, hits: 1 })))}
    on conflict (bucket, window_start) do update set hits = crm.intake_rate.hits + 1`;
  return true;
}

export async function pruneIntakeRates(sql: Tx, now: Date) {
  await sql`delete from crm.intake_rate where (bucket, window_start) in (
    select bucket, window_start from crm.intake_rate where window_start < ${new Date(now.getTime() - 2 * 86400_000)}
    order by window_start limit 1000)`;
}

export async function submitInquiry(input: z.infer<typeof intakeInput>, address: string | null, now = new Date()) {
  if (input.website) return { ok: true, confirmationQueued: false };
  const result = await transaction(async (sql) => {
    await lockWorkspace(sql);
    const [prior] = await sql`select confirmation_queued from crm.inquiries where submission_id = ${input.submissionId}`;
    if (prior) return { ok: true, confirmationQueued: !!prior.confirmation_queued };
    const limits: [string, number][] = [["intake-workspace", 80]];
    if (address) limits.push(["intake-visitor:" + address, 10]);
    if (!await useRate(sql, limits, 600, now)) return null;
    await pruneIntakeRates(sql, now);

    let [contact] = await sql<Contact[]>`select * from crm.contacts where email = ${input.email}`;
    if (!contact) {
      [contact] = await sql<Contact[]>`insert into crm.contacts (name,email,phone,source)
        values (${input.name}, ${input.email}, ${input.phone}, 'Website inquiry') returning *`;
      await contactChanged(sql, null, contact);
    }
    const primary = contact.merged_into_id ? await contactById(sql,contact.merged_into_id) : contact;
    const inquiry = await createInquiry(sql, primary, { source: "Website inquiry", message: input.message,
      email: input.email, submissionId: input.submissionId, ownerId: primary.owner_id });

    let confirmationQueued = false;
    if (input.optIn && primary.id === contact.id && !contact.opted_in && contact.status !== "archived" && emailMode() !== "disabled"
      && !(await sql`select 1 from crm.suppression where email = ${contact.email}`).length
      && await useRate(sql, [["confirm-email:" + contact.email, 1], ["confirm-workspace", 80]], 86400, now)) {
      // Consent history IDs reflect the order of writes under the workspace lock.
      const [history] = await sql<{ id:string; issued_at:Date }[]>`select coalesce(max(id),0)::text as id, clock_timestamp() as issued_at
        from crm.consent_history where email = ${contact.email}`;
      const issuedAt = history.issued_at.getTime();
      const token = makeToken({ purpose: "confirm", contactId: contact.id, email: contact.email, issuedAt,
        consentHistoryId: history.id, expiresAt: issuedAt + 48 * 3600 * 1000 });
      const [business] = await sql`select name from crm.settings`;
      const body = "You asked to receive updates from " + business.name + ". Confirm that request here:\n\n" + appOrigin() + "/confirm/" + token
        + "\n\nIf you did not ask for updates, you can ignore this email.";
      await enqueue(sql, { kind: "confirmation", contactId: contact.id, mail: plainMail(contact.email, "Confirm your email preferences", body), now: history.issued_at });
      await sql`update crm.inquiries set confirmation_queued = true where id = ${inquiry.id}`;
      confirmationQueued = true;
    }
    return { ok: true, confirmationQueued };
  });
  if (!result) throw new UserError("This form has received multiple requests. Please wait and try again.", 429);
  return result;
}

async function lastWithdrawalWithoutNewConfirmation(sql: Tx, address: string) {
  const [last] = await sql<{ contact_id:string; source:string; message_id:string|null; recorded_at:Date }[]>`
    select contact_id, source, message_id, recorded_at from (
      select contact_id, source, message_id, recorded_at, opted_in from crm.consent_history
      where email = ${address} order by id desc limit 1
    ) last where not opted_in and not exists (select 1 from crm.outbox where recipient = ${address}
      and kind = 'confirmation' and created_at >= date_trunc('milliseconds', last.recorded_at))`;
  return last;
}

export async function updatePreference(value: string, mode: "confirm" | "unsubscribe") {
  const token = readToken(value, mode);
  if (!token.contactId || !token.email) throw new UserError("This link is invalid or expired.");
  await transaction(async (sql) => {
    await lockWorkspace(sql);
    let contact = await contactById(sql, token.contactId!);
    let messageId: string | null = null;
    if (mode === "unsubscribe" && token.messageId) {
      const [outbound] = await sql`select id from crm.outbox where id = ${token.messageId} and
        contact_id = ${token.contactId ?? null} and recipient = ${token.email ?? null} and kind in ('journey','broadcast')`;
      messageId = outbound?.id ?? null;
    }
    if (contact.email !== token.email) {
      if (mode === "confirm") throw new UserError("This link belongs to an older email address.");
      const [sameAddress] = await sql<Contact[]>`select * from crm.contacts where email = ${token.email ?? null}`;
      if (sameAddress) contact = sameAddress;
      else {
        const last = await lastWithdrawalWithoutNewConfirmation(sql, token.email!);
        const repeat = last && (messageId ? last.message_id === messageId : last.message_id === null
          && last.source === "Unsubscribe from prior address" && last.recorded_at.getTime() >= token.issuedAt);
        if (!repeat) {
          await sql`insert into crm.consent_history (contact_id, email, opted_in, source, effective_at, message_id, recorded_at)
            values (${contact.id}, ${token.email ?? ""}, false, 'Unsubscribe from prior address', clock_timestamp(), ${messageId}, clock_timestamp())`;
        }
        return;
      }
    }
    if (mode === "confirm") {
      const cutoff = token.consentHistoryId === undefined ? sql`recorded_at > ${new Date(token.issuedAt)}`
        : sql`id > ${token.consentHistoryId}::bigint`;
      const [newer] = await sql`select 1 from crm.consent_history where email = ${contact.email}
        and ${cutoff} and (contact_id = ${contact.id} or not opted_in) limit 1`;
      if (newer && !contact.opted_in) throw new UserError("This confirmation link has expired.");
    }
    if (mode === "unsubscribe" && !contact.opted_in) {
      await sql`update crm.outbox set state = case when first_attempt_at is null then 'cancelled' else 'review' end,
        note = 'Marketing permission was withdrawn.' where contact_id = ${contact.id} and kind = 'confirmation' and state = 'queued'`;
      const last = await lastWithdrawalWithoutNewConfirmation(sql, contact.email);
      if (last?.contact_id === contact.id) return;
    }
    if (mode === "confirm" && contact.opted_in) return;
    await saveConsent(sql, contact, mode === "confirm", mode === "confirm" ? "Website confirmation" : "Unsubscribe link", new Date(), null, mode === "confirm", messageId);
  });
}
