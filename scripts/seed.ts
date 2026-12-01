import { createClient } from "@supabase/supabase-js";
import type { Member } from "../lib/auth";
import { campaignAction } from "../lib/campaigns";
import { demoMode, isLocal } from "../lib/config";
import { crmAction } from "../lib/crm";
import { database, lockWorkspace, transaction, type Tx } from "../lib/db";
import type { Action, Graph } from "../lib/domain";
import { runWorker } from "../lib/journey-worker";
import { calendarDays, localDay } from "../lib/schedule";

if (!demoMode()) throw new Error("Seed data is only allowed in an isolated local demo.");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_LOCAL_ADMIN_KEY;
if (!url || !isLocal(new URL(url).hostname) || !secret) throw new Error("Use npm run demo:setup to read local Auth credentials.");
const auth = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } }).auth.admin;
const users = await auth.listUsers();
if (users.error) throw new Error("Could not load local Supabase Auth fixtures.");
async function localUser(email: string) {
  const existing = users.data.users.find((item) => item.email === email);
  if (existing) return existing.id;
  const result = await auth.createUser({ email, password: "Cedar-demo-only-2026", email_confirm: true });
  if (result.error || !result.data.user) throw new Error("Could not create a local demo user.");
  return result.data.user.id;
}
const owner: Member = { id: await localUser("owner@cedar.example"), name: "Avery Brooks", role: "owner" };
const staff: Member = { id: await localUser("staff@cedar.example"), name: "Noah Reed", role: "staff" };
await localUser("visitor@cedar.example");
const now = new Date();
const zone = "America/Los_Angeles";
const today = localDay(now, zone);
const day = (offset: number) => localDay(calendarDays(now, offset, zone), zone);

function getId(result: unknown) {
  const value = result as { id?: unknown };
  if (typeof value?.id !== "string") throw new Error("Could not seed a CRM record.");
  return value.id;
}
function create(sql: Tx, action: Action) {
  return crmAction(sql, owner, action).then(getId);
}

try {
  const seeded = await transaction(async (sql) => {
    await lockWorkspace(sql);
    const [found] = await sql`select id from crm.members where role = 'owner'`;
    if (found) {
      if (found.id !== owner.id) throw new Error("This local database already belongs to a different workspace owner.");
      return false;
    }
    for (const person of [owner, staff]) await sql`insert into crm.members (id,name,role) values (${person.id},${person.name},${person.role})`;
    await crmAction(sql, owner, { action: "settings.save", settings: {
      name: "Cedar & Finch Studio", mailingAddress: "100 Example Avenue, Suite 2, Test City, CA 90000",
      timeZone: zone, start: 0, end: 1440, days: [1,2,3,4,5,6,7],
    }});
    const studio = await create(sql, { action: "company.save", name: "Harbor House", website: "https://harbor-house.example", notes: "Interior design studio and showroom." });
    const fieldnote = await create(sql, { action: "company.save", name: "Fieldnote Coffee", website: "https://fieldnote.example", notes: "Independent café opening a second location." });
    const juniper = await create(sql, { action: "company.save", name: "Juniper Workshop", website: "", notes: "Small-batch furniture maker." });
    await crmAction(sql, owner, { action: "field.save", entity: "contact", key: "service_interest",
      label: "Service interest", kind: "select", choices: ["Launch", "Consultation", "Photography"], active: true });
    const contacts = [
      ["Jordan Lee", "jordan@fieldnote.example", fieldnote, "active", ["newsletter", "website"]],
      ["Maya Patel", "maya@harbor-house.example", studio, "active", ["newsletter", "referral"]],
      ["Sam Rivera", "sam@juniper.example", juniper, "lead", ["newsletter"]],
      ["Ellis Morgan", "ellis@cedar.example", null, "lead", ["website"]],
      ["Toni Wilson", "toni@cedar.example", null, "customer", ["newsletter"]],
      ["Casey Park", "casey@cedar.example", null, "lead", ["referral"]],
    ] as const;
    const people: string[] = [];
    for (const [index, [name, email, companyId, status, tags]] of contacts.entries()) {
      const id = await create(sql, { action: "contact.save", contact: { name, email, companyId, status, tags: [...tags], phone: "",
        source: index % 2 ? "Referral" : "Website inquiry", ownerId: index % 2 ? staff.id : owner.id,
        custom: { service_interest: index > 3 ? "Photography" : index === 3 ? "Consultation" : "Launch" } } });
      people.push(id);
      if ([0, 1, 4].includes(index)) await crmAction(sql, owner, { action: "contact.consent", id, optedIn: true,
        source: "Synthetic demo newsletter sign-up", effectiveOn: day(-3) });
    }
    const stages = await sql<{ id: string }[]>`select id from crm.stages order by position`;
    const deals = [
      ["Second café launch", 0, 2, 885_000, 12],
      ["Showroom refresh", 1, 1, 640_000, 17],
      ["Spring collection", 2, 0, 450_000, 20],
      ["Website consultation", 3, 0, 275_000, 9],
      ["Seasonal catalog", 4, 3, 560_000, -8],
      ["Workshop photo day", 5, 1, 315_000, 15],
    ] as const;
    for (const [title, person, stage, amountCents, closeIn] of deals) {
      await create(sql, { action: "deal.save", title, contactId: people[person], stageId: stages[stage].id, amountCents,
        ownerId: person % 2 ? staff.id : owner.id, closeOn: day(closeIn), notes: "Demo opportunity." });
    }
    await create(sql, { action: "lead.create", contactId: people[3], ownerId: owner.id, source: "Website inquiry",
      message: "We’re updating our showroom website and would like to understand the setup and timeline." });
    const referral = await create(sql, { action: "lead.create", contactId: people[5], ownerId: staff.id, source: "Referral",
      message: "A colleague recommended the studio. Can we discuss new product photography?" });
    await crmAction(sql, owner, { action: "lead.update", id: referral, ownerId: staff.id, state: "working", note: "Confirm the number of products." });

    const tasks = [
      ["Follow up on the café proposal", 0, today], ["Confirm showroom walkthrough", 1, today],
      ["Review the spring collection brief", 2, day(1)], ["Reply to the website inquiry", 3, day(2)],
      ["Book an introduction with Casey", 5, day(5)],
    ] as const;
    for (const [title, person, dueOn] of tasks) {
      await create(sql, { action: "task.save", title, contactId: people[person], dealId: null, ownerId: person % 2 ? staff.id : owner.id, dueOn });
    }
    await crmAction(sql, owner, { action: "contact.note", id: people[0], note: "Jordan is available next week and wants an outline before the call." });
    const segment = await create(sql, { action: "segment.save", name: "Studio newsletter", filter: { tags: ["newsletter"], status: null } });
    const template = getId(await campaignAction(sql, owner, { action: "template.save", name: "First follow-up",
      subject: "Picking this up, {{first_name}}", html: "<p>Hi {{first_name}},</p><p>Thanks for getting in touch. Would you like to find a time to talk through next steps?</p><p>Avery<br>{{business_name}}</p>" }));
    const second = getId(await campaignAction(sql, owner, { action: "template.save", name: "A few days later",
      subject: "A quick check-in, {{first_name}}", html: "<p>Hi {{first_name}},</p><p>I wanted to see if there is anything else you need from us.</p>" }));
    const graph: Graph = { trigger: { kind: "manual" }, nodes: [
      { id: "start", kind: "start", next: "welcome" },
      { id: "welcome", kind: "email", templateId: template, next: "pause" },
      { id: "pause", kind: "delay", days: 3, next: "second" },
      { id: "second", kind: "email", templateId: second, next: "end" },
      { id: "end", kind: "end" },
    ] };
    const journey = getId(await campaignAction(sql, owner, { action: "journey.save", name: "New inquiry follow-up", graph }));
    await campaignAction(sql, owner, { action: "journey.publish", id: journey });
    await campaignAction(sql, owner, { action: "journey.enroll", id: journey, contactIds: [people[0]] });
    await campaignAction(sql, owner, { action: "journey.save", name: "Qualified deal check-in", graph: {
      trigger: { kind: "deal.stage", value: stages[1].id },
      nodes: [{ id: "start", kind: "start", next: "check" },
        { id: "check", kind: "if", condition: { kind: "tag", value: "referral" }, yes: "follow", no: "wait" },
        { id: "follow", kind: "email", templateId: template, next: "end" },
        { id: "wait", kind: "wait", event: "tag.added", days: 2, yes: "follow", no: "end" },
        { id: "end", kind: "end" }],
    } });
    await campaignAction(sql, owner, { action: "broadcast.save", name: "December studio update", segmentId: segment, templateId: template });
    return true;
  });
  if (seeded) await runWorker();
  console.log(seeded ? "Synthetic contacts, deals, tasks and campaigns loaded." : "Existing demo workspace preserved.");
} finally {
  await database().end();
}
