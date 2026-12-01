"use client";

import { ArrowRight, CalendarDays, CalendarPlus, Check, CircleDollarSign, Columns3, List, Plus, SlidersHorizontal, UsersRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { Member } from "@/lib/auth";
import type { Deal, Stage, Task, Workspace } from "@/lib/workspace";
import { collectFields, CustomFields } from "./fields";
import { ExportLink, Badge, Dialog, EditorForm, Empty, field, initials, money, PageHeading, readDate, SearchBox, useOperation } from "./ui";

function localToday(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function DealForm({ deal, data, member, stageId, close }: { deal?: Deal; data: Workspace; member: Member; stageId?: string; close: () => void }) {
  const run = useOperation();
  const [selectedStage,setStage] = useState(deal?.stage_id ?? stageId ?? data.stages[0]?.id ?? "");
  const stage = data.stages.find((item) => item.id === selectedStage);
  const custom = data.fields.filter((item) => item.active && item.entity === "deal");
  return <Dialog title={deal ? "Edit deal" : "New deal"} close={close}><EditorForm close={close}
    onSave={(form) => run({ action: "deal.save", id: deal?.id, title: field(form, "title"),
      contactId: field(form, "contact"), stageId: field(form, "stage"),
      amountCents: Math.round(Number(field(form, "value")) * 100), ownerId: field(form, "owner") || null,
      closeOn: field(form, "close") || null, notes: field(form, "notes"), lossReason:field(form,"reason"), custom:collectFields(form,custom),
    }, deal ? "Deal updated" : "Deal created")}>
    <label>Deal name<input name="title" defaultValue={deal?.title} maxLength={120} required /></label>
    <div className="form-grid">
      <label>Contact<select name="contact" defaultValue={deal?.contact_id ?? ""} required>
        <option value="">Choose a contact</option>{data.contacts.filter((person) => person.status !== "archived" || person.id === deal?.contact_id)
          .map((person) => <option key={person.id} value={person.id}>{person.name} · {person.email || person.phone}</option>)}</select></label>
      <label>Stage<select name="stage" value={selectedStage} onChange={(event) => setStage(event.target.value)} required>
        {data.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select></label>
      <label>Value (USD)<input name="value" type="number" step="0.01" min="0" defaultValue={deal ? deal.amount_cents / 100 : ""} /></label>
      <label>Expected close<input name="close" type="date" defaultValue={deal?.close_on ?? ""} /></label>
    </div>
    <label>Assigned to<select name="owner" defaultValue={deal ? deal.owner_id ?? "" : member.id}><option value="">Unassigned</option>
      {data.members.filter((person) => person.active || person.id === deal?.owner_id).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
    <label>Deal notes<textarea name="notes" defaultValue={deal?.notes} rows={4}/></label>
    {stage?.outcome === "lost" && <label>Loss reason<input name="reason" defaultValue={deal?.loss_reason} maxLength={500} placeholder="Budget, timing, or another reason"/></label>}
    {deal?.closed_at && <p className="muted-copy">Recorded close {readDate(deal.closed_at,data.settings.timezone)}</p>}
    <CustomFields fields={custom} values={deal?.custom}/>
    {deal && <Link className="text-button" href={"/workspace/contacts?contact=" + deal.contact_id}>View related contact <ArrowRight size={15}/></Link>}
  </EditorForm></Dialog>;
}

function TaskForm({ task, data, member, close }: { task?: Task; data: Workspace; member: Member; close: () => void }) {
  const run = useOperation();
  const [dealId, setDeal] = useState(task?.deal_id ?? "");
  const deal = data.deals.find((item) => item.id === dealId);
  return <Dialog title={task ? "Edit task" : "New task"} close={close}><EditorForm close={close}
    onSave={(form) => run({ action: "task.save", id: task?.id, title: field(form, "title"),
      contactId: deal?.contact_id ?? (field(form, "contact") || null), dealId: dealId || null,
      ownerId: field(form, "owner") || null, dueOn: field(form, "due") || null, kind:field(form,"kind") as Task["kind"],
    }, task ? "Task updated" : "Task created")}>
    <label>Task<input name="title" defaultValue={task?.title} required maxLength={120}/></label>
    <label>Activity type<select name="kind" defaultValue={task?.kind ?? "task"}>
      <option value="task">To-do</option><option value="call">Call</option><option value="meeting">Meeting</option><option value="email">Email</option></select></label>
    <div className="form-grid"><label>Assigned to<select name="owner" defaultValue={task ? task.owner_id ?? "" : member.id}>
      <option value="">Unassigned</option>{data.members.filter((person) => person.active || person.id === task?.owner_id)
        .map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <label>Due date<input name="due" type="date" defaultValue={task?.due_on ?? ""}/></label></div>
    <label>Deal<select value={dealId} onChange={(event) => setDeal(event.target.value)}><option value="">No deal</option>
      {data.deals.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
    <label>Contact<select key={deal?.id ?? "independent"} name="contact" disabled={!!deal}
      defaultValue={deal?.contact_id ?? task?.contact_id ?? ""}><option value="">No contact</option>
      {data.contacts.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
  </EditorForm></Dialog>;
}

function TaskList({ items, data, edit, compact = false }: { items: Task[]; data: Workspace; edit: (task: Task) => void; compact?: boolean }) {
  const run = useOperation();
  const today = localToday(data.settings.timezone);
  return items.length ? <ul className="task-list">{items.map((task) => {
    const contact = data.contacts.find((item) => item.id === task.contact_id);
    const owner = data.members.find((item) => item.id === task.owner_id);
    return <li key={task.id}>
      <button className={"check-task" + (task.done_at ? " checked" : "")} aria-label={(task.done_at ? "Reopen " : "Complete ") + task.title}
        onClick={() => run({ action: "task.done", id: task.id, done: !task.done_at }, task.done_at ? "Task reopened" : "Task completed")}>
        {task.done_at && <Check size={14}/>}</button>
      <button className="row-name" onClick={() => edit(task)}><strong>{task.title}</strong><small>{[task.kind !== "task" && task.kind, contact?.name, !compact && (owner?.name ?? "Unassigned")].filter(Boolean).join(" · ") || "General task"}</small></button>
      {task.due_on && <Badge tone={!task.done_at && task.due_on < today ? "alert" : "muted"}>{task.due_on === today ? "Today" : readDate(task.due_on)}</Badge>}
    </li>;
  })}</ul> : <Empty>No tasks in this view.</Empty>;
}

export function Today({ data, member }: { data: Workspace; member: Member }) {
  const [editing, setEditing] = useState<"deal"|"task"|Task|null>(null);
  const openStages = data.stages.filter((stage) => stage.outcome === "open");
  const openDeals = data.deals.filter((deal) => openStages.some((stage) => deal.stage_id === stage.id));
  const openTotal = openDeals.reduce((total, deal) => total + deal.amount_cents, 0);
  const openTasks = data.tasks.filter((task) => !task.done_at);
  const due = openTasks.filter((task) => task.due_on && task.due_on <= localToday(data.settings.timezone));
  const max = Math.max(1, ...openStages.map((stage) => openDeals.filter((deal) => deal.stage_id === stage.id).length));
  return <>
    <PageHeading title="Today" description={"Welcome back, " + member.name.split(" ")[0] + ". Here’s what’s moving."}
      actions={<><button className="button" onClick={() => setEditing("task")}><CalendarPlus size={18}/> New task</button>
        <button className="button primary" onClick={() => setEditing("deal")}><Plus size={18}/> New deal</button></>}/>
    <div className="metrics">
      <Metric title="Open pipeline" value={money(openTotal)} detail={openDeals.length + " open deals"} icon={<CircleDollarSign size={21}/>} color="green"/>
      <Metric title="Due or overdue" value={String(due.length)} detail={openTasks.length + " open tasks"} icon={<CalendarDays size={21}/>} color="peach"/>
      <Metric title="Contacts" value={String(data.contacts.length)} detail={data.contacts.filter((person) => person.opted_in && !person.suppressed && person.status !== "archived").length + " opted into email"}
        icon={<UsersRound size={21}/>} color="violet"/>
    </div>
    <div className="dashboard-grid">
      <section className="panel dashboard-panel"><header><div><h2>Follow-up queue</h2><p>Open tasks ordered by due date.</p></div>
        <Link className="text-button" href="/workspace/tasks">All tasks <ArrowRight size={15}/></Link></header>
        <TaskList items={openTasks.slice(0, 5)} data={data} edit={setEditing} compact/>
      </section>
      <section className="panel dashboard-panel"><header><div><h2>Pipeline by stage</h2><p>Deal count and value in open stages.</p></div>
        <Link className="text-button" href="/workspace/pipeline">View pipeline <ArrowRight size={15}/></Link></header>
        {openStages.length ? <div className="funnel">{openStages.map((stage, index) => {
          const group = openDeals.filter((deal) => deal.stage_id === stage.id);
          return <div className="funnel-row" key={stage.id}>
            <div><span><i className={"stage-dot c" + index % 5}/>{stage.name}</span><strong>{money(group.reduce((total, deal) => total + deal.amount_cents, 0))}</strong></div>
            <div><div className="bar-track"><div className={"bar c" + index % 5} style={{ width: (group.length / max) * 100 + "%" }}/></div><span>{group.length}</span></div>
          </div>;
        })}</div> : <Empty>No open stages.</Empty>}
      </section>
    </div>
    <section className="panel dashboard-panel recent-panel"><header><div><h2>Recent contacts</h2><p>The latest additions to your workspace.</p></div>
      <Link className="text-button" href="/workspace/contacts">All contacts <ArrowRight size={15}/></Link></header>
      <div className="recent-grid">{data.contacts.slice(0, 3).map((person) => <Link key={person.id} className="recent-contact" href={"/workspace/contacts?contact=" + person.id}>
        <span className="avatar light">{initials(person.name)}</span><span><strong>{person.name}</strong><small>{person.email || person.phone}</small></span><ArrowRight size={15}/></Link>)}</div>
      {!data.contacts.length && <Empty>Add a contact or share your public inquiry form to get started.</Empty>}
    </section>
    {editing === "deal" && <DealForm data={data} member={member} close={() => setEditing(null)}/>}
    {editing && editing !== "deal" && <TaskForm task={editing === "task" ? undefined : editing} data={data} member={member} close={() => setEditing(null)}/>}
  </>;
}
function Metric({ title, value, detail, icon, color }: { title: string; value: string; detail: string; icon: React.ReactNode; color: string }) {
  return <article className="panel metric"><div><p>{title}</p><span className={"tile-icon " + color}>{icon}</span></div><strong>{value}</strong><small>{detail}</small></article>;
}

function StageEditor({ stages, close }: { stages: Stage[]; close: () => void }) {
  const run = useOperation();
  const [id, setId] = useState("");
  const stage = stages.find((item) => item.id === id);
  return <Dialog title="Pipeline stages" close={close}>
    <div className="dialog-body"><label>Choose a stage<select value={id} onChange={(event) => setId(event.target.value)}>
      <option value="">Add a new stage</option>{stages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
    <EditorForm key={id} close={close} button="Save stage" onSave={(form) => run({
      action: "stage.save", id: stage?.id, name: field(form, "name"), position: Number(field(form, "position")),
      outcome: field(form, "outcome") as Stage["outcome"], probability:Number(field(form,"probability")),
    }, "Stage saved")}>
      <label>Stage name<input name="name" defaultValue={stage?.name} required maxLength={120}/></label>
      <div className="form-grid"><label>Display order<input name="position" type="number" min={0} max={1000} defaultValue={stage?.position ?? ((stages.at(-1)?.position ?? 0) + 10)} required/></label>
      <label>Outcome<select name="outcome" defaultValue={stage?.outcome ?? "open"}><option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option></select></label></div>
      <label>Win probability (%)<input name="probability" type="number" min={0} max={100} defaultValue={stage?.probability ?? 50} required/></label>
    </EditorForm>
  </Dialog>;
}

export function Pipeline({ data, member, initialDeal }: { data: Workspace; member: Member; initialDeal?:string }) {
  const run = useOperation();
  const [view, setView] = useState<"board"|"list">("board");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Deal | { stage: string | undefined } | null>(() => data.deals.find((item) => item.id === initialDeal) ?? null);
  const [owner,setOwner] = useState("");
  const [stageEdit, setStageEdit] = useState(false);
  const [drop, setDrop] = useState("");
  const deals = data.deals.filter((deal) => (!owner || (deal.owner_id ?? "unassigned") === owner) && (deal.title + " " + (data.contacts.find((person) => person.id === deal.contact_id)?.name ?? "")).toLowerCase().includes(search.toLowerCase()));
  function move(id: string, stageId: string) {
    if (!id || data.deals.find((deal) => deal.id === id)?.stage_id === stageId) return;
    void run({ action: "deal.stage", id, stageId }, "Deal moved");
  }
  function stageSelect(deal: Deal) {
    return <select className="stage-select" aria-label={"Stage for " + deal.title} value={deal.stage_id} onChange={(event) => move(deal.id, event.target.value)}>
      {data.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select>;
  }
  return <>
    <PageHeading title="Pipeline" description="See what’s in progress and move each deal to its next stage."
      actions={<>{member.role !== "staff" && <><ExportLink entity="deals"/>
        <button className="button" onClick={() => setStageEdit(true)}><SlidersHorizontal size={17}/> Edit stages</button></>}
        <button className="button primary" onClick={() => setEdit({ stage: undefined })}><Plus size={18}/> New deal</button></>}/>
    <div className="table-tools pipeline-tools"><SearchBox value={search} onChange={setSearch} label="Search deals"/>
      <label className="compact-select"><span className="sr-only">Deal owner</span><select value={owner} onChange={(event) => setOwner(event.target.value)}>
        <option value="">All owners</option><option value="unassigned">Unassigned</option>
        {data.members.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="toggle"><button aria-pressed={view === "board"} onClick={() => setView("board")}><Columns3 size={16}/> Board</button>
        <button aria-pressed={view === "list"} onClick={() => setView("list")}><List size={17}/> List</button></div></div>
    {view === "board" ? <div className="kanban" aria-label="Pipeline board">{data.stages.map((stage, i) => {
      const group = deals.filter((item) => item.stage_id === stage.id);
      return <section key={stage.id} className={"lane" + (drop === stage.id ? " drop" : "")}
        onDragOver={(event) => { if (event.dataTransfer.types.includes("application/x-crm-deal")) { event.preventDefault(); setDrop(stage.id); } }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDrop(""); }}
        onDrop={(event) => { event.preventDefault(); setDrop(""); move(event.dataTransfer.getData("application/x-crm-deal"), stage.id); }}>
        <header><h2><i className={"stage-dot c" + i % 5}/>{stage.name}</h2><span>{group.length}</span></header>
        <p>{money(group.reduce((total, deal) => total + deal.amount_cents, 0))}</p>
        {group.map((deal) => <article className="deal-card" draggable key={deal.id} onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("application/x-crm-deal", deal.id);
        }} onDragEnd={() => setDrop("")}>
          <button className="row-name" onClick={() => setEdit(deal)}><strong>{deal.title}</strong><small>{data.contacts.find((person) => person.id === deal.contact_id)?.name}</small></button>
          <strong>{money(deal.amount_cents)}</strong>{stageSelect(deal)}
        </article>)}
        <button className="text-button lane-add" aria-label={"Add deal to " + stage.name} onClick={() => setEdit({ stage: stage.id })}><Plus size={15}/> Add deal</button>
      </section>;
    })}</div> : <div className="panel table-panel">{!deals.length ? <Empty>No deals match your search.</Empty> : <div className="table-scroll"><table>
      <thead><tr><th>Deal</th><th>Contact</th><th>Stage</th><th>Value</th><th>Expected close</th><th>Assigned to</th></tr></thead>
      <tbody>{deals.map((deal) => <tr key={deal.id}><td><button className="text-button" onClick={() => setEdit(deal)}>{deal.title}</button></td>
        <td>{data.contacts.find((person) => person.id === deal.contact_id)?.name}</td><td>{stageSelect(deal)}</td><td>{money(deal.amount_cents)}</td>
        <td>{readDate(deal.close_on)}</td><td>{data.members.find((person) => person.id === deal.owner_id)?.name ?? "Unassigned"}</td></tr>)}</tbody>
    </table></div>}</div>}
    {edit && <DealForm deal={"id" in edit ? edit : undefined} stageId={"stage" in edit ? edit.stage : undefined}
      data={data} member={member} close={() => setEdit(null)}/>}
    {stageEdit && <StageEditor stages={data.stages} close={() => setStageEdit(false)}/>}
  </>;
}

export function Tasks({ data, member }: { data: Workspace; member: Member }) {
  const [scope, setScope] = useState("Open");
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const tasks = data.tasks.filter((task) => scope === "Completed" ? !!task.done_at : !task.done_at && (scope !== "Assigned to me" || task.owner_id === member.id));
  return <>
    <PageHeading title="Tasks" description="Assign next steps and keep follow-up visible."
      actions={<>{member.role !== "staff" && <ExportLink entity="tasks"/>}
        <button className="button primary" onClick={() => setEditing("new")}><Plus size={18}/> New task</button></>}/>
    <div className="toggle task-filters">{["Open", "Assigned to me", "Completed"].map((item) => <button key={item}
      aria-pressed={scope === item} onClick={() => setScope(item)}>{item}</button>)}</div>
    <div className="panel"><TaskList items={tasks} data={data} edit={setEditing}/></div>
    {editing && <TaskForm task={editing === "new" ? undefined : editing} data={data} member={member} close={() => setEditing(null)}/>}
  </>;
}
