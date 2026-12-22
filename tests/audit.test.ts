import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { POST as intakePost } from "../app/api/intake/route";
import type { Member } from "../lib/auth";
import { campaignAction } from "../lib/campaigns";
import { crmAction, contactById } from "../lib/crm";
import { database, lockWorkspace, transaction } from "../lib/db";
import { action, type Action, type Graph } from "../lib/domain";
import { appOrigin, demoMode } from "../lib/config";
import { makeToken, plainMail } from "../lib/content";
import { updatePreference, submitInquiry } from "../lib/intake";
import { planWork, runWorker } from "../lib/journey-worker";
import { deliver, enqueue } from "../lib/outbox";
import { handleResendEvent } from "../lib/resend-events";

loadEnvFile(".env.local");
assert.ok(demoMode(),"Run against the isolated demo database.");
const sql=database();
const [owner]=await sql<Member[]>`select id,name,role from crm.members where role='owner'`;
const [staff]=await sql<Member[]>`select id,name,role from crm.members where role='staff'`;
assert.ok(owner && staff);
const suffix=randomUUID().slice(0,8);
const emailFor=(name:string) => name + "-" + suffix + "@audit.test";
const payload=async (value:Action, member=owner, time=new Date()) => transaction(async (db) => {
  await lockWorkspace(db);
  const input=action.parse(value);
  return await crmAction(db,member,input) ?? await campaignAction(db,member,input,time);
});
const record=async (value:Action) => (await payload(value) as {id:string}).id;
const dateToday = new Date().toISOString().slice(0,10);
async function person(name:string,options:{email?:string;phone?:string;opted?:boolean}={}) {
  const id=await record({action:"contact.save",contact:{name,email:options.email ?? emailFor(name.toLowerCase()),
    phone:options.phone ?? "",companyId:null,status:"lead",tags:[],ownerId:staff.id,source:"Referral"}});
  if (options.opted) await payload({action:"contact.consent",id,optedIn:true,source:"Synthetic audit fixture",effectiveOn:dateToday});
  return id;
}

try {
  {
    const quotaTime = new Date("2024-01-05T12:05:00Z");
    const quotaWindow = new Date("2024-01-05T12:00:00Z");
    const inquiryEmail = emailFor("inquiry-quota");
    const request = () => ({ submissionId: randomUUID(), name: "Intake fixture", email: inquiryEmail,
      phone: "", message: "Please contact me.", optIn: false });
    try {
      for (let visitor = 1; visitor <= 8; visitor++) {
        const allowance = visitor === 8 ? 9 : 10;
        for (let i = 0; i < allowance; i++) await submitInquiry(request(), `192.0.2.${visitor}`, quotaTime);
      }
      await assert.rejects(submitInquiry(request(), "192.0.2.1", quotaTime), { status: 429 });
      const last = request();
      assert.equal((await submitInquiry(last, "192.0.2.8", quotaTime)).ok, true);
      await assert.rejects(submitInquiry(request(), "192.0.2.9", quotaTime), { status: 429 });
      assert.equal((await submitInquiry(last, "192.0.2.8", quotaTime)).ok, true);
      const [counts] = await sql`select count(*)::int as inquiries, count(i.task_id)::int as tasks
        from crm.inquiries i where i.original_email = ${inquiryEmail}`;
      assert.deepEqual([counts.inquiries, counts.tasks], [80, 80]);
    } finally {
      await sql`delete from crm.intake_rate where window_start = ${quotaWindow}`;
    }
    console.log("Verified independent visitor admission, shared inquiry capacity and retry-safe follow-up.");
  }
  {
    const confirmTime = new Date("2024-01-05T13:05:00Z");
    const dayWindow = new Date("2024-01-05T00:00:00Z");
    const inquiryWindow = new Date("2024-01-05T13:00:00Z");
    const blockedEmail = emailFor("suppressed-inquiry");
    const permittedEmail = emailFor("confirmation");
    const request = (email:string) => ({ submissionId: randomUUID(), name: "Confirmation fixture", email,
      phone: "", message: "Please contact me.", optIn: true });
    const dailyHits = async () => (await sql`select coalesce(sum(hits),0)::int as hits from crm.intake_rate
      where window_start = ${dayWindow}`)[0].hits;
    try {
      await person("Suppressed inquiry", { email: blockedEmail });
      await sql`insert into crm.suppression (email,reason) values (${blockedEmail},'Synthetic suppression')`;
      assert.equal((await submitInquiry(request(blockedEmail), null, confirmTime)).confirmationQueued, false);
      assert.equal(await dailyHits(), 0);
      assert.equal((await submitInquiry(request(permittedEmail), null, confirmTime)).confirmationQueued, true);
      assert.equal((await submitInquiry(request(permittedEmail), null, confirmTime)).confirmationQueued, false);
      assert.equal(await dailyHits(), 2);
      const trapped = request(emailFor("honeypot"));
      assert.equal((await submitInquiry({...trapped, website: "example.test"}, null, confirmTime)).ok, true);
      assert.equal((await sql`select id from crm.inquiries where submission_id=${trapped.submissionId}`).length,0);
      assert.equal(await dailyHits(), 2);
    } finally {
      await sql`delete from crm.intake_rate where window_start in (${dayWindow},${inquiryWindow})`;
    }
    console.log("Verified confirmation quotas preserve capacity for eligible requests and form retries remain safe.");
  }
  {
    const subscribedEmail = emailFor("already-subscribed");
    const withdrawnEmail = emailFor("withdrawn-inquiry");
    await person("Already subscribed", { email: subscribedEmail, opted: true });
    const withdrawn = await person("Withdrawn inquiry", { email: withdrawnEmail, opted: true });
    await payload({action:"contact.consent", id:withdrawn, optedIn:false, source:"Synthetic withdrawal", effectiveOn:dateToday});
    const addresses = [emailFor("fresh-inquiry"), subscribedEmail, emailFor("suppressed-inquiry"), withdrawnEmail];
    const requests = addresses.map((email) => ({ submissionId: randomUUID(), name: "Inquiry fixture", email,
      phone: "", message: "Please contact me.", optIn: true }));
    const send = (input: typeof requests[number]) => intakePost(new Request(appOrigin()+"/api/intake", {
      method: "POST", headers: { Origin: appOrigin(), "Content-Type": "application/json" }, body: JSON.stringify(input),
    }));
    for (const input of [...requests, requests[0]]) {
      const response = await send(input);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    }
    const rows = await sql`select submission_id, confirmation_queued from crm.inquiries
      where submission_id in ${sql(requests.map(({submissionId})=>submissionId))}`;
    assert.equal(rows.length, requests.length);
    assert.deepEqual(requests.map(({submissionId})=>rows.find((row)=>row.submission_id===submissionId)?.confirmation_queued),
      [true,false,false,true]);
    console.log("Verified uniform inquiry acknowledgement with correct internal confirmation state.");
  }

  const key="interest_" + suffix;
  const field:Action={action:"field.save",entity:"contact",key,label:"Interest "+suffix,kind:"select",choices:["Install","Support"],active:true};
  await assert.rejects(payload(field,staff),/owner/);
  await payload(field);
  const phone=await person("Phone only",{email:"",phone:"+1 415-555-0158"});
  await assert.rejects(payload({action:"contact.consent",id:phone,optedIn:true,source:"Synthetic permission",effectiveOn:dateToday}),/email address/);
  await assert.rejects(payload({action:"contact.save",contact:{id:phone,name:"Phone only",email:"",phone:"+14155550158",companyId:null,
    status:"lead",tags:[],custom:{[key]:"Wrong"}}}),/valid value/);
  await payload({action:"contact.save",contact:{id:phone,name:"Phone only",email:"",phone:"+14155550158",companyId:null,
    status:"lead",tags:[],custom:{[key]:"Install"}}});
  const csv="name,phone,source,custom."+key+"\nExport Candidate,+1 415-555-0179,Event,Support\nDuplicate,+1 415-555-0158,Event,Install";
  const preview=await payload({action:"csv.preview",csv}) as {mapping:Record<string,number>;rows:{status:string}[]};
  assert.deepEqual(preview.rows.map((row)=>row.status),["ready","duplicate"]);
  const imported=await payload({action:"csv.import",csv,mapping:preview.mapping}) as {imported:number};
  assert.equal(imported.imported,1);
  await payload({...field,active:false});
  const [saved]=await sql`select custom,owner_id,source,opted_in from crm.contacts where id=${phone}`;
  assert.deepEqual([saved.custom[key],saved.owner_id,saved.source,saved.opted_in],["Install",staff.id,"Referral",false]);
  console.log("Verified phone-only records, ownership, custom-field validation and retirement, and mapped CSV duplicates.");

  const primary=await person("Primary",{opted:false});
  const aliasEmail=emailFor("alias");
  const duplicate=await person("Duplicate",{email:aliasEmail,opted:true});
  const inquiry=await record({action:"lead.create",contactId:duplicate,ownerId:staff.id,source:"Referral",message:"Quote for a new project."});
  const [firstTask]=await sql`select task_id from crm.inquiries where id=${inquiry}`;
  await payload({action:"lead.update",id:inquiry,ownerId:staff.id,state:"closed",note:"Declined before qualification."});
  assert.ok((await sql`select done_at from crm.tasks where id=${firstTask.task_id}`)[0].done_at);
  await payload({action:"lead.update",id:inquiry,ownerId:staff.id,state:"working",note:"Customer requested a new quote."});
  const [reopened]=await sql`select i.task_id,t.done_at from crm.inquiries i join crm.tasks t on t.id=i.task_id where i.id=${inquiry}`;
  assert.notEqual(reopened.task_id,firstTask.task_id);
  assert.equal(reopened.done_at,null);
  const [stage]=await sql`select id from crm.stages where outcome='open' order by position limit 1`;
  const convert={action:"lead.convert" as const,id:inquiry,title:"New project",stageId:stage.id,amountCents:125_000};
  const result=await Promise.all([payload(convert,staff),payload(convert,staff)]) as {id:string}[];
  assert.equal(result[0].id,result[1].id);
  const [converted]=await sql`select i.state,i.deal_id,d.owner_id,t.deal_id as task_deal from crm.inquiries i
    join crm.deals d on d.id=i.deal_id join crm.tasks t on t.id=i.task_id where i.id=${inquiry}`;
  assert.deepEqual([converted.state,converted.owner_id,converted.task_deal],["converted",staff.id,result[0].id]);
  const [lost]=await sql`select id from crm.stages where outcome='lost' limit 1`;
  await payload({action:"deal.save",id:result[0].id,title:"New project",contactId:duplicate,stageId:lost.id,amountCents:125_000,
    ownerId:staff.id,closeOn:null,notes:"",lossReason:"Timing"});
  const [closed]=await sql`select closed_at,loss_reason from crm.deals where id=${result[0].id}`;
  assert.ok(closed.closed_at);assert.equal(closed.loss_reason,"Timing");

  await assert.rejects(payload({action:"contact.merge",sourceId:duplicate,targetId:primary},staff),/manager/);
  await payload({action:"contact.merge",sourceId:duplicate,targetId:primary});
  const [retired]=await sql`select status,opted_in,merged_into_id from crm.contacts where id=${duplicate}`;
  assert.deepEqual([retired.status,retired.opted_in,retired.merged_into_id],["archived",false,primary]);
  const [destination]=await sql`select contact_id from crm.deals where id=${result[0].id}`;
  assert.equal(destination.contact_id,primary);
  const [permission]=await sql`select opted_in from crm.contacts where id=${primary}`;
  assert.equal(permission.opted_in,false);
  const request={submissionId:randomUUID(),email:aliasEmail,name:"Duplicate",phone:"",message:"A later inquiry",optIn:true};
  assert.equal((await submitInquiry(request,null)).confirmationQueued,false);
  const [followup]=await sql`select contact_id,original_email from crm.inquiries where submission_id=${request.submissionId}`;
  assert.deepEqual([followup.contact_id,followup.original_email],[primary,aliasEmail]);
  console.log("Verified duplicate-safe lead conversion and merge, historical identity, and consent isolation.");

  {
    const earlier = new Date(Date.now()-3*86400_000).toISOString().slice(0,10);
    const yesterday = new Date(Date.now()-86400_000).toISOString().slice(0,10);
    const address = emailFor("permission-history");
    const tag = "permission-"+suffix;
    const contact = { name:"Permission fixture", email:address, phone:"", companyId:null, status:"lead" as const, tags:[tag] };
    const id = await record({action:"contact.save",contact});
    const permission = (id:string, optedIn:boolean, effectiveOn:string) =>
      ({action:"contact.consent" as const,id,optedIn,source:"Synthetic permission evidence",effectiveOn});
    await assert.rejects(payload(permission(id,true,earlier),staff),/manager/);
    const manager: Member = {...staff,role:"manager"};
    await payload({action:"member.save",id:staff.id,name:staff.name,role:"manager",active:true});
    try {
      await payload(permission(id,true,earlier),manager);
      const templateId = await record({action:"template.save",name:"Permission fixture "+suffix,subject:"Project updates",html:"<p>Updates</p>"});
      const segmentId = await record({action:"segment.save",name:"Permission fixture "+suffix,filter:{tags:[tag],status:null}});
      const draft = () => record({action:"broadcast.save",name:"Permission fixture "+randomUUID().slice(0,8),templateId,segmentId});
      const approved = await draft();
      const preview = (id:string) => payload({action:"broadcast.preview",id,scheduledAt:null}) as Promise<{
        total:number;previewToken:string;entries:{id:string;reason:string}[]}>;
      const before = await preview(approved);
      assert.equal(before.total,1);
      await payload({action:"broadcast.approve",id:approved,scheduledAt:null,previewToken:before.previewToken},manager);
      const oldToken = makeToken({purpose:"confirm",contactId:id,email:address,issuedAt:Date.now()-1000,expiresAt:Date.now()+60_000});
      await payload(permission(id,false,yesterday),manager);
      const pending = await draft();
      const state = async () => ({
        flag:(await sql`select opted_in from crm.contacts where id=${id}`)[0].opted_in,
        evidence:await sql`select id,email,opted_in,effective_at from crm.consent_history where contact_id=${id} order by id`,
        events:await sql`select id,kind from crm.events where contact_id=${id} order by id`,
        outbox:await sql`select id,state,recipient from crm.outbox where broadcast_id=${approved} order by id`,
      });
      const withdrawn = await state();
      assert.equal(withdrawn.flag,false);
      assert.deepEqual(withdrawn.outbox.map((item)=>item.state),["cancelled"]);
      assert.equal((await preview(pending)).total,0);
      for (const date of [earlier,yesterday]) await assert.rejects(payload(permission(id,true,date),manager),/after the latest withdrawal/);
      await assert.rejects(updatePreference(oldToken,"confirm"),/expired/);
      assert.deepEqual(await state(),withdrawn);
      assert.equal((await preview(pending)).entries[0].reason,"No marketing permission");
      await payload(permission(id,true,dateToday),manager);
      assert.equal((await state()).flag,true);
      assert.equal((await preview(pending)).total,1);
      assert.deepEqual((await state()).outbox,withdrawn.outbox);

      await payload(permission(id,false,dateToday),manager);
      const replacement = emailFor("replacement-permission");
      await payload({action:"contact.save",contact:{...contact,id,email:replacement}});
      await payload(permission(id,true,dateToday),manager);
      assert.equal((await state()).flag,true);
      await assert.rejects(updatePreference(oldToken,"confirm"),/older email/);
      const historical = await sql`select contact_id,email,opted_in from crm.consent_history where email=${address} order by id`;
      assert.deepEqual(historical.map((row)=>[row.contact_id,row.email,row.opted_in]),
        [true,false,true,false].map((optedIn)=>[id,address,optedIn]));

      const reused = await record({action:"contact.save",contact:{...contact,tags:[],name:"Reused address"}});
      await assert.rejects(payload(permission(reused,true,dateToday),manager),/after the latest withdrawal/);
      const stale = makeToken({purpose:"confirm",contactId:reused,email:address,issuedAt:Date.now()-60_000,expiresAt:Date.now()+60_000});
      await assert.rejects(updatePreference(stale,"confirm"),/expired/);
      const request = {submissionId:randomUUID(),name:"Reused address",email:address,phone:"",message:"Please send updates.",optIn:true};
      assert.equal((await submitInquiry(request,null,new Date(Date.now()+1000))).confirmationQueued,true);
      const [queued] = await sql`select payload from crm.outbox where contact_id=${reused} and kind='confirmation'`;
      const fresh = String(queued.payload.text).match(/\/confirm\/(\S+)/)?.[1];
      assert.ok(fresh);
      await updatePreference(fresh,"confirm");
      await updatePreference(fresh,"confirm");
      assert.equal((await sql`select opted_in from crm.contacts where id=${reused}`)[0].opted_in,true);
      assert.equal((await sql`select count(*)::int as total from crm.events where contact_id=${reused} and kind='consent.confirmed'`)[0].total,1);
      assert.deepEqual(await sql`select contact_id,email,opted_in from crm.consent_history where email=${address} and contact_id=${id} order by id`,historical);
      await sql`insert into crm.suppression (email,reason) values (${replacement},'Synthetic suppression')`;
      assert.equal((await preview(pending)).entries[0].reason,"Suppressed");

      const formerEmail = emailFor("former-address");
      const alternateEmail = emailFor("alternate-address");
      const former = await record({action:"contact.save",contact:{...contact,name:"Former address",email:formerEmail}});
      await payload(permission(former,true,earlier),manager);
      const sentDraft = await draft();
      const sendPreview = await preview(sentDraft);
      assert.equal(sendPreview.total,1);
      await payload({action:"broadcast.approve",id:sentDraft,scheduledAt:null,previewToken:sendPreview.previewToken},manager);
      await runWorker({now:new Date(Date.now()+2000)});
      const [sent] = await sql`select id,payload,state from crm.outbox where broadcast_id=${sentDraft}`;
      assert.equal(sent.state,"simulated");
      const link = String(sent.payload.headers["List-Unsubscribe"]).split("/unsubscribe/")[1].slice(0,-1);
      const secondDraft = await draft();
      const secondPreview = await preview(secondDraft);
      await payload({action:"broadcast.approve",id:secondDraft,scheduledAt:null,previewToken:secondPreview.previewToken},manager);
      const [second] = await sql`select id,payload from crm.outbox where broadcast_id=${secondDraft}`;
      const secondLink = String(second.payload.headers["List-Unsubscribe"]).split("/unsubscribe/")[1].slice(0,-1);
      const legacyFormerLink = makeToken({purpose:"unsubscribe",contactId:former,email:formerEmail,issuedAt:Date.now()});
      await updatePreference(link,"unsubscribe");
      const reconfirm = {submissionId:randomUUID(),name:"Former address",email:formerEmail,phone:"",message:"Please send updates.",optIn:true};
      assert.equal((await submitInquiry(reconfirm,null)).confirmationQueued,true);
      const [notice] = await sql`select payload from crm.outbox where contact_id=${former} and kind='confirmation'`;
      const priorConfirmation = String(notice.payload.text).match(/\/confirm\/(\S+)/)?.[1];
      assert.ok(priorConfirmation);
      await runWorker({now:new Date(Date.now()+2000)});
      await payload({action:"contact.save",contact:{...contact,id:former,name:"Former address",email:alternateEmail}});
      await payload(permission(former,true,dateToday),manager);
      await updatePreference(link,"unsubscribe");
      await updatePreference(secondLink,"unsubscribe");
      await updatePreference(legacyFormerLink,"unsubscribe");
      await updatePreference(link,"unsubscribe");
      await updatePreference(secondLink,"unsubscribe");
      await updatePreference(legacyFormerLink,"unsubscribe");
      const formerHistory = await sql`select opted_in,message_id from crm.consent_history where email=${formerEmail} order by id`;
      assert.deepEqual(formerHistory.map((row)=>[row.opted_in,row.message_id]),[[true,null],[false,sent.id],[false,sent.id],[false,second.id],[false,null]]);
      assert.equal((await sql`select opted_in from crm.contacts where id=${former}`)[0].opted_in,true);
      await payload({action:"contact.save",contact:{...contact,id:former,name:"Former address",email:formerEmail}});
      await assert.rejects(updatePreference(priorConfirmation,"confirm"),/expired/);
      await assert.rejects(payload(permission(former,true,dateToday),manager),/after the latest withdrawal/);

      const legacyEmail = emailFor("legacy-address");
      const legacy = await person("Legacy address",{email:legacyEmail,opted:true});
      const legacyLink = makeToken({purpose:"unsubscribe",contactId:legacy,email:legacyEmail,issuedAt:Date.now()-1000});
      await payload({action:"contact.save",contact:{...contact,id:legacy,email:emailFor("legacy-current"),tags:[]}});
      await payload(permission(legacy,true,dateToday),manager);
      await updatePreference(legacyLink,"unsubscribe");
      await updatePreference(legacyLink,"unsubscribe");
      const legacyHistory = await sql`select opted_in,message_id from crm.consent_history where email=${legacyEmail} order by id`;
      assert.deepEqual(legacyHistory.map((row)=>[row.opted_in,row.message_id]),[[true,null],[false,null]]);
      assert.equal((await sql`select opted_in from crm.contacts where id=${legacy}`)[0].opted_in,true);
      const reassigned = await person("Reassigned address",{email:legacyEmail});
      await assert.rejects(payload(permission(reassigned,true,dateToday),manager),/after the latest withdrawal/);

      const firstEmail = emailFor("legacy-current-first");
      const current = await person("Legacy current first",{email:firstEmail,opted:true});
      const currentLink = makeToken({purpose:"unsubscribe",contactId:current,email:firstEmail,issuedAt:Date.now()});
      await updatePreference(currentLink,"unsubscribe");
      const beforeMove = await sql`select id,opted_in,source,effective_at from crm.consent_history where email=${firstEmail} order by id`;
      await payload({action:"contact.save",contact:{...contact,id:current,email:emailFor("legacy-current-moved"),tags:[]}});
      await updatePreference(currentLink,"unsubscribe");
      await updatePreference(currentLink,"unsubscribe");
      assert.deepEqual(await sql`select id,opted_in,source,effective_at from crm.consent_history where email=${firstEmail} order by id`,beforeMove);
    } finally {
      await payload({action:"member.save",id:staff.id,name:staff.name,role:"staff",active:true});
    }
    console.log("Verified dated permission precedence, address history, audience eligibility, queue cancellation and fresh confirmation.");
  }

  {
    const address = emailFor("serialized-permission");
    const id = await person("Serialized permission",{email:address});
    const ready = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const withdrawal = transaction(async (db) => {
      await db`select now()`;
      ready.resolve();
      await resume.promise;
      await lockWorkspace(db);
      await crmAction(db,owner,{action:"contact.consent",id,optedIn:false,source:"Synthetic withdrawal",effectiveOn:dateToday});
    });
    await ready.promise;
    let confirmation = "";
    let legacyConfirmation = "";
    try {
      // The already-open withdrawal transaction records its decision after this confirmation is issued.
      await new Promise((resolve)=>setTimeout(resolve,25));
      const request = {submissionId:randomUUID(),name:"Serialized permission",email:address,phone:"",message:"Please send updates.",optIn:true};
      assert.equal((await submitInquiry(request,null)).confirmationQueued,true);
      const [queued] = await sql`select id,payload from crm.outbox where contact_id=${id} and kind='confirmation'`;
      confirmation = String(queued.payload.text).match(/\/confirm\/(\S+)/)?.[1] ?? "";
      assert.ok(confirmation);
      legacyConfirmation = makeToken({purpose:"confirm",contactId:id,email:address,issuedAt:Date.now(),expiresAt:Date.now()+60_000});
      await runWorker({now:new Date(Date.now()+2000)});
      assert.equal((await sql`select state from crm.outbox where id=${queued.id}`)[0].state,"simulated");
    } finally {
      resume.resolve();
      await withdrawal;
    }
    await assert.rejects(updatePreference(confirmation,"confirm"),/expired/);
    await assert.rejects(updatePreference(legacyConfirmation,"confirm"),/expired/);
    assert.equal((await sql`select opted_in from crm.contacts where id=${id}`)[0].opted_in,false);
    console.log("Verified confirmation follows serialized withdrawal history across concurrent requests.");
  }

  const sender=await person("journeya",{opted:true});
  const goal=await person("journeyb",{opted:true});
  const template=await record({action:"template.save",name:"Follow up after quote "+suffix,subject:"Quote for {{first_name}}",html:"<p>Find out more.</p>"});
  const graph:Graph={trigger:{kind:"manual"},exit:{kind:"tag",value:"sale-"+suffix},nodes:[
    {id:"start",kind:"start",next:"task"}, {id:"task",kind:"task",title:"Prepare spec "+suffix,ownerId:staff.id,days:0,next:"email"},
    {id:"email",kind:"email",templateId:template,next:"wait"},
    {id:"wait",kind:"wait",event:"email.clicked",days:1,yes:"clicked",no:"end"},
    {id:"clicked",kind:"task",title:"Review recorded link click "+suffix,ownerId:staff.id,days:1,next:"end"},
    {id:"end",kind:"end"},
  ]};
  const journey=await record({action:"journey.save",name:"Audit journey "+suffix,graph});
  const before=await sql`select (select count(*) from crm.tasks) as tasks,(select count(*) from crm.outbox) as mail`;
  const simulation=await payload({action:"journey.simulate",graph,contactId:sender,waitResult:"event"},staff) as {eligible:boolean;steps:{action:string}[]};
  assert.equal(simulation.eligible,true);
  assert.equal(simulation.steps.filter((step)=>step.action==="Create task").length,2);
  assert.deepEqual(await sql`select (select count(*) from crm.tasks) as tasks,(select count(*) from crm.outbox) as mail`,before);
  const start=new Date(Date.now()+2000);
  await payload({action:"journey.publish",id:journey},owner,start);
  await payload({action:"journey.enroll",id:journey,contactIds:[sender,goal]},owner,start);
  const [held]=await sql`select id from crm.enrollments where contact_id=${goal} and journey_id=${journey}`;
  await assert.rejects(payload({action:"journey.runControl",id:held.id,operation:"pause"},staff),/manager/);
  await payload({action:"journey.runControl",id:held.id,operation:"pause"},owner,start);
  const [name]=await sql`select name,email from crm.contacts where id=${goal}`;
  await payload({action:"contact.save",contact:{id:goal,name:name.name,email:name.email,phone:"",companyId:null,status:"lead",tags:["sale-"+suffix]}});
  const providerId=randomUUID();
  await runWorker({now:start,send:async (message) => message.contact_id===sender ? {state:"accepted",providerId} : deliver(message)});
  assert.equal((await sql`select id from crm.tasks where contact_id=${goal}`).length,0);
  const [stopped]=await sql`select status,reason from crm.enrollments where id=${held.id}`;
  assert.deepEqual([stopped.status,stopped.reason],["stopped","Exit goal matched."]);
  const [sent]=await sql`select id,payload,enrollment_id from crm.outbox where provider_id=${providerId}`;
  assert.ok(sent);
  const after=new Date(start.getTime()+1000);
  const fixture={created_at:after.toISOString(),data:{email_id:providerId}};
  const oldTracking=process.env.EMAIL_TRACKING_ENABLED;
  process.env.EMAIL_TRACKING_ENABLED="true";
  try {
    await sql`update crm.outbox set tracking_at_send=true where id=${sent.id}`;
    await handleResendEvent("delivered-"+suffix,{...fixture,type:"email.delivered"});
    await handleResendEvent("open-"+suffix,{...fixture,type:"email.opened"});
    await sql`insert into crm.events(contact_id,kind,detail,happened_at)
      values(${sender},'email.clicked',${sql.json({enrollmentId:randomUUID(),messageId:randomUUID()})},${after})`;
    await runWorker({now:after});
    assert.equal((await sql`select id from crm.tasks where contact_id=${sender} and title=${"Review recorded link click "+suffix}`).length,0);
    await handleResendEvent("click-"+suffix,{...fixture,type:"email.clicked"});
    await handleResendEvent("click-again-"+suffix,{...fixture,type:"email.clicked"});
    await Promise.all([runWorker({now:after}),runWorker({now:after})]);
  } finally {
    if (oldTracking===undefined) delete process.env.EMAIL_TRACKING_ENABLED;
    else process.env.EMAIL_TRACKING_ENABLED=oldTracking;
  }
  const followTasks=await sql`select id from crm.tasks where contact_id=${sender} and title=${"Review recorded link click "+suffix}`;
  assert.equal(followTasks.length,1);
  const [signal]=await sql`select count(*)::int as total from crm.events where kind='email.clicked' and detail->>'messageId'=${sent.id}`;
  assert.equal(signal.total,1);
  const log=await payload({action:"journey.runLog",id:sent.enrollment_id},staff) as {rows:{event:string}[]};
  assert.deepEqual(log.rows.map((entry)=>entry.event),["finished","task created","event","waiting","accepted","queued","task created","enrolled"]);

  const unsubscribe=String(sent.payload.headers["List-Unsubscribe"]).split("/unsubscribe/")[1].slice(0,-1);
  await updatePreference(unsubscribe,"unsubscribe");
  await updatePreference(unsubscribe,"unsubscribe");
  const report=await payload({action:"campaign.report",entity:"journey",id:journey}) as Record<string,number>;
  assert.deepEqual([report.total,report.accepted,report.delivered,report.tracked,report.opens,report.clicks,report.unsubscribes],
    [1,1,1,1,1,1,1]);
  await transaction(async (db) => {
    assert.equal((await contactById(db,sender)).opted_in,false);
  });
  console.log("Verified side-effect-free preview, individual pause, exit goals, scoped click waits, exactly-once tasks, and measured campaign results.");

  const [demo]=await sql`select id from crm.outbox where kind='journey' and recipient='jordan@fieldnote.example' and state='simulated' order by created_at limit 1`;
  assert.ok(demo);
  await payload({action:"demo.reply",id:demo.id});
  const [inbound]=await sql`select id from crm.inbound where outbound_id=${demo.id} and state='matched'`;
  const intentId=randomUUID();
  await Promise.all([payload({action:"inbound.reply",id:inbound.id,body:"Synthetic reply.",intentId},staff),
    payload({action:"inbound.reply",id:inbound.id,body:"Synthetic reply.",intentId},staff)]);
  assert.equal((await sql`select id from crm.outbox where intent_key=${intentId}`).length,1);
  console.log("Verified retry-safe staff replies.");

  {
    const threadEmail = emailFor("thread-goal");
    const thread = await person("Thread goal",{email:threadEmail,opted:true});
    const retry = await person("Retry goal",{email:emailFor("retry-goal"),opted:true});
    const tag = "reply-goal-"+suffix;
    const followup: Graph = {trigger:{kind:"manual"},exit:{kind:"tag",value:tag},nodes:[
      {id:"start",kind:"start",next:"first"}, {id:"first",kind:"email",templateId:template,next:"delay"},
      {id:"delay",kind:"delay",days:1,next:"second"}, {id:"second",kind:"email",templateId:template,next:"end"},
      {id:"end",kind:"end"},
    ]};
    const flow = await record({action:"journey.save",name:"Reply continuity "+suffix,graph:followup});
    const first = new Date(Date.now()+2000);
    await payload({action:"journey.publish",id:flow},owner,first);
    await payload({action:"journey.enroll",id:flow,contactIds:[thread,retry]},owner,first);
    const reachGoal = async (id:string) => {
      const [contact] = await sql`select name,email from crm.contacts where id=${id}`;
      await payload({action:"contact.save",contact:{id,name:contact.name,email:contact.email,phone:"",companyId:null,status:"lead",tags:[tag]}});
    };
    let retryId = "";
    await runWorker({now:first,send:async (message) => {
      if (message.kind !== "journey" || message.contact_id !== retry) return deliver(message);
      retryId = message.id;
      await reachGoal(retry);
      await planWork(first);
      return {state:"retry",note:"Synthetic uncertain response"};
    }});
    assert.ok(retryId);
    const [original] = await sql`select id,enrollment_id,state from crm.outbox where contact_id=${thread} and kind='journey'`;
    assert.equal(original.state,"simulated");
    await reachGoal(thread);
    await planWork(first);
    const stoppedRuns = await sql`select status,reason from crm.enrollments where journey_id=${flow} order by id`;
    assert.deepEqual(stoppedRuns.map((row)=>[row.status,row.reason]),Array(2).fill(["stopped","Exit goal matched."]));
    const [beforeRetry] = await sql`select state,first_attempt_at,attempts from crm.outbox where id=${retryId}`;
    assert.deepEqual([beforeRetry.state,beforeRetry.attempts],["queued",1]);

    const later = new Date(first.getTime()+6*60_000);
    await payload({action:"demo.reply",id:original.id},owner,later);
    const [matched] = await sql`select id from crm.inbound where outbound_id=${original.id} and state='matched'`;
    assert.ok(matched);
    const intent = randomUUID();
    const reply = {action:"inbound.reply" as const,id:matched.id,body:"Thanks, let's discuss your project.",intentId:intent};
    await Promise.all([payload(reply,staff,later),payload(reply,staff,later)]);
    const [queuedReply] = await sql`select id,state,enrollment_id from crm.outbox where intent_key=${intent}`;
    assert.deepEqual([queuedReply.state,queuedReply.enrollment_id],["queued",original.enrollment_id]);
    const obsolete = await transaction(async (db) => {
      await lockWorkspace(db);
      // An existing stopped enrollment may still have work awaiting settlement.
      return enqueue(db,{kind:"journey",contactId:thread,enrollmentId:original.enrollment_id,nodeId:"second",
        mail:plainMail(threadEmail,"Later sequence step","Synthetic content"),now:new Date(later.getTime()-60_000)});
    });
    const unrelatedContact = await person("Unrelated journey",{email:emailFor("unrelated"),opted:true});
    await payload({action:"journey.enroll",id:flow,contactIds:[unrelatedContact]},owner,later);
    await planWork(later);
    const [unrelatedRow] = await sql`select id,state from crm.outbox where contact_id=${unrelatedContact} and kind='journey'`;
    const unrelated = unrelatedRow.id;
    assert.equal(unrelatedRow.state,"queued");
    assert.ok(obsolete && unrelated);
    const delivered: string[] = [];
    await runWorker({now:later,send:async (message) => { delivered.push(message.id);return deliver(message); }});
    const rows = await sql`select id,state,attempts,first_attempt_at,claim_id,accepted_at from crm.outbox
      where id in (${queuedReply.id},${retryId},${obsolete},${unrelated})`;
    assert.equal(rows.length,4);
    const row = (id:string) => rows.find((item)=>item.id===id)!;
    assert.deepEqual([row(queuedReply.id).state,row(queuedReply.id).attempts],["simulated",1]);
    assert.ok(row(queuedReply.id).accepted_at);
    assert.equal(delivered.filter((id)=>id===queuedReply.id).length,1);
    assert.deepEqual([row(unrelated).state,row(unrelated).attempts],["simulated",1]);
    assert.deepEqual([row(retryId).state,row(retryId).first_attempt_at,row(retryId).attempts,row(retryId).claim_id,row(retryId).accepted_at],
      ["review",beforeRetry.first_attempt_at,1,null,null]);
    assert.deepEqual([row(obsolete).state,row(obsolete).attempts],["cancelled",0]);
    assert.ok(!delivered.includes(retryId) && !delivered.includes(obsolete));
    await runWorker({now:later,send:async (message) => { delivered.push(message.id);return deliver(message); }});
    assert.equal(delivered.filter((id)=>id===queuedReply.id).length,1);
    assert.equal(delivered.filter((id)=>id===unrelated).length,1);

    await sql`insert into crm.suppression (email,reason) values (${threadEmail},'Synthetic suppression')`;
    const blockedIntent = randomUUID();
    await payload({...reply,intentId:blockedIntent},staff,later);
    await runWorker({now:later});
    const [blocked] = await sql`select state,attempts from crm.outbox where intent_key=${blockedIntent}`;
    assert.deepEqual([blocked.state,blocked.attempts],["suppressed",0]);
    console.log("Verified threaded reply continuity, stopped sequence settlement, preserved attempts and reply suppression.");
  }

  {
    const now = new Date();
    const expired = new Date(now.getTime() - 3 * 86400_000);
    const bucket = randomUUID();
    const seedRates = () => sql`insert into crm.intake_rate (bucket,window_start,hits)
      values (${bucket},${expired},1),(${bucket},${now},1) on conflict do nothing`;
    const assertPruned = async () => {
      const rows = await sql`select window_start from crm.intake_rate where bucket = ${bucket}`;
      assert.deepEqual(rows.map((row)=>row.window_start), [now]);
    };
    const previousMode = process.env.EMAIL_MODE;
    const [config] = await sql`select mailing_address from crm.settings`;
    try {
      process.env.EMAIL_MODE = "disabled";
      await seedRates();
      const request = { submissionId: randomUUID(), name: "Disabled intake", email: emailFor("disabled-inquiry"),
        phone: "", message: "Please contact me.", optIn: true };
      assert.equal((await submitInquiry(request,null,now)).confirmationQueued, false);
      await assertPruned();
      await seedRates();
      const before = await sql`select id,state from crm.outbox order by id`;
      assert.deepEqual(await runWorker({now}), { processed: 0, mode: "disabled" });
      await assertPruned();
      assert.deepEqual(await sql`select id,state from crm.outbox order by id`, before);
      process.env.EMAIL_MODE = "demo";
      await seedRates();
      await sql`update crm.settings set mailing_address=''`;
      await planWork(now);
      await assertPruned();
    } finally {
      await sql`update crm.settings set mailing_address=${config.mailing_address}`;
      await sql`delete from crm.intake_rate where bucket=${bucket}`;
      if (previousMode === undefined) delete process.env.EMAIL_MODE;
      else process.env.EMAIL_MODE = previousMode;
    }
    console.log("Verified intake rate maintenance in active intake, disabled sending and incomplete sender setup.");
  }
} finally {
  await sql.end();
}
