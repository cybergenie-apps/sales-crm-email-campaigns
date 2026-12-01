"use client";

import { useState } from "react";
import type { CampaignReport } from "@/lib/campaign-report";
import type { Graph } from "@/lib/domain";
import type { RunEntry, RunView, Simulation } from "@/lib/journey-runs";
import type { JourneyView, Workspace } from "@/lib/workspace";
import { Badge, Dialog, Empty, readDate, Status, useOperation } from "./ui";

type Preview = Omit<Simulation,"steps"> & {steps:(Omit<Simulation["steps"][number],"at"> & {at:string})[]};
export function JourneySimulation({ graph,data,close }: {graph:Graph;data:Workspace;close:()=>void}) {
  const run=useOperation();
  const [result,setResult]=useState<Preview>();
  const [contact,setContact]=useState("");
  const [wait,setWait]=useState<"timeout"|"event">("timeout");
  const [busy,setBusy]=useState(false);
  function simulate() {
    setBusy(true);
    void run<Preview>({action:"journey.simulate",graph,contactId:contact,waitResult:wait})
      .then(setResult).finally(() => setBusy(false));
  }
  return <Dialog title="Preview journey path" close={close} wide><div className="dialog-body form-stack">
    <p className="muted-copy">Walk through the draft with a contact. The preview creates zero enrollments, emails, or tasks.</p>
    <div className="form-grid"><label>Contact<select value={contact} onChange={(event) => { setContact(event.target.value);setResult(undefined); }}>
      <option value="">Choose contact</option>{data.contacts.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.email || item.phone}</option>)}</select></label>
      <label>When a step waits for an event<select value={wait} onChange={(event) => { setWait(event.target.value as typeof wait);setResult(undefined); }}>
        <option value="timeout">Preview the timeout path</option><option value="event">Assume the event arrives promptly</option></select></label></div>
    <button className="button primary" disabled={!contact || busy} onClick={simulate}>{busy ? "Previewing…" : "Simulate path"}</button>
    {result && <>
      <div><Badge tone={result.eligible ? "good" : "alert"}>{result.eligible ? "Eligible recipient" : "Excluded today"}</Badge><p>{result.trigger}</p></div>
      {result.notes.map((note) => <p className="muted-copy" key={note}>{note}</p>)}
      <ol className="timeline">{result.steps.map((step) => <li key={step.id}>
        <span className="timeline-dot"><span/></span><div><strong>{step.action}</strong><p>{step.detail}</p></div>
        <time>{readDate(step.at,data.settings.timezone,true)}</time></li>)}</ol>
    </>}
  </div></Dialog>;
}

export function EnrollmentHistory({ journey,data,manager,close }: {journey:JourneyView;data:Workspace;manager:boolean;close:()=>void}) {
  const run = useOperation();
  const [search,setSearch]=useState("");
  const [history,setHistory]=useState<{rows:RunView[];more:boolean}>();
  const [timeline,setTimeline]=useState<{id:string;rows:RunEntry[]}>();
  const [busy,setBusy]=useState(false);
  async function refresh() {
    setBusy(true);
    try { setHistory(await run({action:"journey.runs",id:journey.id,search})); }
    finally { setBusy(false); }
  }
  async function show(id:string) {
    const result=await run<{rows:RunEntry[]}>({action:"journey.runLog",id});
    if (result) setTimeline({id,rows:result.rows});
  }
  return <Dialog title="Enrollment history" close={close} wide><div className="dialog-body form-stack">
    <div><h3>{journey.name}</h3><p className="muted-copy">Find a contact, see the pinned version and next step, or inspect the activity for a run.</p></div>
    <form className="inline-form" onSubmit={(event) => { event.preventDefault();setTimeline(undefined);void refresh(); }}>
      <label>Find an enrollment<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Contact name or email"/></label>
      <button className="button primary" disabled={busy}>{busy ? "Loading…" : "Load enrollments"}</button></form>
    {history && <>
      {history.more && <p className="notice">Showing the most recent 100 matches. Search by contact to narrow the list.</p>}
      {history.rows.length ? <div className="table-scroll preview-table enrollment-table" role="region" aria-label="Enrollment results" tabIndex={0}><table><thead><tr><th>Contact</th><th>Current step</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{history.rows.map((item) => <tr key={item.id}><td><strong>{item.name}</strong><small>{item.email}</small></td>
          <td className="capital">{item.step} · V{item.revision}
            {item.status === "active" && <small>{item.waiting_since ? "Wait until " : "Due "} {readDate(item.message_next ?? item.due_at,data.settings.timezone,true)}</small>}</td>
          <td><Status value={item.paused_at ? "paused" : item.status}/>{item.reply_hold && <small>On hold for a reply</small>}
            {item.message_state === "review" && <small>Delivery needs review</small>}{item.reason && <small>{item.reason}</small>}</td>
          <td><div className="button-row">
            <button className="button small" onClick={() => show(item.id)}>View log</button>
            {manager && item.status==="active" && <>
              <button className="button small" disabled={busy} onClick={async () => {
                setBusy(true);
                try { if (await run({action:"journey.runControl",id:item.id,operation:item.paused_at?"resume":"pause"},"Enrollment updated")) {
                  await refresh();if (timeline?.id===item.id) await show(item.id);
                } } finally {setBusy(false);}
              }}>{item.paused_at ? "Resume contact" : "Pause contact"}</button>
              <button className="button small destructive" disabled={busy} onClick={async () => {
                setBusy(true);
                try {if (await run({action:"journey.runControl",id:item.id,operation:"stop"},"Enrollment stopped")) {
                  await refresh();await show(item.id);
                }} finally {setBusy(false);}
              }}>Stop contact</button></>}</div></td></tr>)}</tbody></table></div> : <Empty>No matching enrollments.</Empty>}
    </>}
    {timeline && <section>
      <h3>Run log</h3>
      {timeline.rows.length ? <ol className="timeline">{timeline.rows.map((entry) => <li key={entry.id}>
        <span className="timeline-dot"><span/></span><div><strong className="capital">{entry.event}</strong><p>{entry.detail}</p>
          <small>{entry.node_id}{entry.actor && " · " + entry.actor}
            {entry.next_at && " · Next " + readDate(entry.next_at,data.settings.timezone,true)}</small></div>
        <time>{readDate(entry.happened_at,data.settings.timezone,true)}</time></li>)}</ol> : <Empty>No execution steps have been recorded for this enrollment.</Empty>}
    </section>}
  </div></Dialog>;
}

export function CampaignResults({ entity,id,name,close }: {entity:"journey"|"broadcast";id:string;name:string;close:()=>void}) {
  const run = useOperation();
  const [result,setResult] = useState<CampaignReport>();
  const [busy,setBusy] = useState(false);
  return <Dialog title="Campaign results" close={close} wide><div className="dialog-body form-stack">
    <h3>{name}</h3>
    <button className="button" disabled={busy} onClick={() => {
      setBusy(true);void run<CampaignReport>({action:"campaign.report",entity,id}).then(setResult).finally(() => setBusy(false));
    }}>{busy ? "Loading…" : result ? "Refresh results" : "Load campaign results"}</button>
    {result && <>
      <div className="campaign-report-stats">
        <div><strong>{result.total}</strong><span>Campaign messages</span></div>
        <div><strong>{result.accepted}</strong><span>Provider accepted</span></div>
        <div><strong>{result.delivered}</strong><span>Delivery confirmed</span></div>
        <div><strong>{result.replies}</strong><span>Messages with replies</span></div>
        <div><strong>{result.unsubscribes}</strong><span>Attributed opt-outs</span></div>
        {result.simulated>0 && <div><strong>{result.simulated}</strong><span>Simulated</span></div>}
      </div>
      <p className="muted-copy">{result.queued} pending · {result.bounced} bounced · {result.complained} complained · {result.suppressed} suppressed ·
        {" "}{result.failed} failed · {result.review} need review · {result.cancelled} cancelled</p>
      <p className="notice">Tracking was enabled at send time for {result.tracked} of {result.delivered} confirmed deliveries.
        {" "}{result.opens || result.clicks || result.tracked ? result.opens + " messages with an observed open · " + result.clicks + " with an observed click." : "Engagement coverage is unavailable."}
        {" "}Opt-outs count actions attributed through this campaign’s links.</p>
      {result.rows.length > 0 && <div className="table-scroll preview-table"><table><thead><tr><th>Recipient</th><th>Email</th><th>Delivery</th><th>Engagement</th></tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row.id}><td>{row.name}<small>{row.recipient}</small></td><td>{row.subject}</td>
          <td><Status value={row.state}/></td><td>{[row.opened_at && "Opened",row.clicked_at && "Clicked"].filter(Boolean).join(" · ")
            || (row.tracking_at_send === true ? "No events recorded" : "Coverage unavailable")}</td></tr>)}</tbody></table></div>}
      {result.total>result.rows.length && <p className="muted-copy">Totals include every campaign message. The table shows the latest 100.</p>}
    </>}
  </div></Dialog>;
}
