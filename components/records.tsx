"use client";

import { ArrowLeft, ArrowRight, Building2, FileUp, Filter, Mail, Plus, UserRound } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Member } from "@/lib/auth";
import { BulkContacts, LogContactActivity, MergeContact } from "./contact-tools";
import { collectFields, CustomDetails, CustomFields, FieldInput } from "./fields";
import { matchesSegment } from "@/lib/domain";
import type { Company, ContactView, Segment, Workspace } from "@/lib/workspace";
import { ExportLink, Badge, Dialog, EditorForm, Empty, field, initials, PageHeading, readDate, SearchBox, Status, tagList, useOperation } from "./ui";

const contactStates = ["lead", "active", "customer", "archived"] as const;
export function MarketingStatus({ contact }: { contact: ContactView }) {
  if (!contact.email) return <Badge>Phone only</Badge>;
  return contact.suppressed ? <Badge tone="danger">Suppressed</Badge> : contact.opted_in
    ? <Badge tone="good">Opted in</Badge> : <Badge>Not opted in</Badge>;
}

function ContactForm({ person, data, close }: { person?: ContactView; data: Workspace; close: () => void }) {
  const run = useOperation();
  const custom = data.fields.filter((item) => item.active && item.entity === "contact");
  return <Dialog title={person ? "Edit contact" : "New contact"} close={close}>
    <EditorForm close={close} onSave={(form) => run({
      action: "contact.save",
      contact: { id: person?.id, name: field(form, "name"), email: field(form, "email"), phone: field(form, "phone"),
        status: field(form, "status") as ContactView["status"], tags: tagList(field(form, "tags")), companyId: field(form, "company") || null,
        ownerId: field(form,"owner") || null, source: field(form,"source"), custom:collectFields(form,custom) },
    }, person ? "Contact updated" : "Contact created")}>
      <label>Name<input name="name" defaultValue={person?.name} required maxLength={120}/></label>
      <label>Email<input name="email" type="email" defaultValue={person?.email}/></label>
      <div className="form-grid"><label>Phone<input name="phone" type="tel" defaultValue={person?.phone} /></label>
        <label>Status<select name="status" defaultValue={person?.status ?? "lead"}>
          {contactStates.map((status) => <option key={status} value={status}>{status}</option>)}</select></label></div>
      <label>Company<select name="company" defaultValue={person?.company_id ?? ""}><option value="">No company</option>
        {data.companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select></label>
      <div className="form-grid"><label>Owner<select name="owner" defaultValue={person?.owner_id ?? ""}><option value="">Unassigned</option>
        {data.members.filter((item) => item.active || item.id === person?.owner_id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Source<input name="source" maxLength={120} defaultValue={person?.source} placeholder="Referral"/></label></div>
      <label>Tags <small>Comma-separated</small><input name="tags" defaultValue={person?.tags.join(", ")} placeholder="referral, newsletter" /></label>
      <CustomFields fields={custom} values={person?.custom}/>
    </EditorForm>
  </Dialog>;
}

function ConsentForm({ person, close }: { person: ContactView; close: () => void }) {
  const run = useOperation();
  return <Dialog title="Record email permission" close={close}><EditorForm close={close} onSave={(form) => run({
    action: "contact.consent", id: person.id, optedIn: field(form, "permission") === "yes", source: field(form, "source"),
    effectiveOn: field(form, "date"),
  }, "Email permission updated")}>
    <p className="muted-copy">Record an explicit opt-in you can verify or a request to stop campaign email.</p>
    <label>Permission<select name="permission" defaultValue={person.opted_in ? "yes" : "no"}><option value="no">Opted out</option><option value="yes">Explicit opt-in</option></select></label>
    <label>Source or evidence<input name="source" required maxLength={500} placeholder="Signed newsletter form" /></label>
    <label>Date provided<input name="date" required type="date" defaultValue={new Date().toISOString().slice(0, 10)}/></label>
  </EditorForm></Dialog>;
}

function ContactSummary({ person, data, member, edit, close }: {
  person: ContactView; data: Workspace; member: Member; edit: () => void; close: () => void;
}) {
  const run = useOperation();
  const [consent, setConsent] = useState(false);
  const [activity,setActivity] = useState(false);
  const [merge,setMerge] = useState(false);
  const historical = new Set([person.id,...data.contacts.filter((item) => item.merged_into_id===person.id).map((item) => item.id)]);
  const primary = data.contacts.find((item) => item.id === person.merged_into_id);
  const [note, setNote] = useState("");
  const related = [
    ...data.timeline.filter((item) => historical.has(item.contact_id ?? "")),
    ...data.outbox.filter((item) => historical.has(item.contact_id ?? "")).map((item) => ({
      id: item.id, kind: "email", title: item.subject, detail: "", created_at: item.created_at, state: item.state,
    })),
    ...data.inbound.filter((item) => historical.has(item.contact_id ?? "") && item.state !== "pending").map((item) => ({
      id: item.id, kind: "reply", title: item.subject || "Incoming reply", detail: item.body, created_at: item.received_at, state: item.state,
    })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return <>
    <button className="text-button back" onClick={close}><ArrowLeft size={16}/> Contacts</button>
    <PageHeading title={person.name} description={person.email || person.phone} actions={!primary && <div className="button-row">
      <button className="button" onClick={() => setActivity(true)}>Log activity</button><button className="button" onClick={edit}>Edit contact</button></div>} />
    {primary && <p className="notice report-notice">Merged into <Link href={"/workspace/contacts?contact=" + primary.id}>{primary.name}</Link>.</p>}
    <div className="record-grid">
      <section className="panel"><h2>Contact details</h2><dl className="details-list">
        <div><dt>Status</dt><dd><Status value={person.status}/></dd></div>
        <div><dt>Phone</dt><dd>{person.phone || "—"}</dd></div>
        <div><dt>Company</dt><dd>{data.companies.find((row) => row.id === person.company_id)?.name || "—"}</dd></div>
        <div><dt>Owner</dt><dd>{data.members.find((item) => item.id === person.owner_id)?.name ?? "Unassigned"}</dd></div>
        <div><dt>Source</dt><dd>{person.source || "—"}</dd></div>
        <div><dt>Marketing email</dt><dd><MarketingStatus contact={person}/></dd></div>
        <CustomDetails fields={data.fields.filter((item) => item.entity === "contact")} values={person.custom}/>
      </dl>
      <div className="tags">{person.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>
      {member.role !== "staff" && !primary && <div className="button-row">
        {person.email && <button className="button" onClick={() => setConsent(true)}>Record email permission</button>}
        {person.status !== "archived" && <button className="text-button" onClick={() => setMerge(true)}>Merge duplicates</button>}</div>}
      </section>
      <section className="panel"><h2>Activity</h2>
        <form className="note-form" onSubmit={async (event) => {
          event.preventDefault();
          if (await run({ action: "contact.note", id: person.id, note }, "Note added")) setNote("");
        }}><label className="sr-only" htmlFor="contact-note">Add a note</label>
          <textarea id="contact-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note" maxLength={8000} required rows={2}/>
          <button className="button" disabled={!note.trim()}>Add note</button>
        </form>
        {related.length === 0 ? <Empty>Inquiries, tasks, deal updates, and email will appear here.</Empty> :
          <ol className="timeline">{related.map((item) => <li key={item.id}>
            <span className="timeline-dot">{item.kind === "email" || item.kind === "reply" ? <Mail size={14}/> : <span />}</span>
            <div><strong>{item.title}</strong>{"state" in item && <Status value={String(item.state)}/>}
              {item.detail && <p>{item.detail}</p>}</div><time>{readDate(item.created_at, data.settings.timezone, true)}</time>
          </li>)}</ol>}
      </section>
    </div>
    {consent && <ConsentForm person={person} close={() => setConsent(false)}/>}
    {activity && <LogContactActivity contactId={person.id} close={() => setActivity(false)}/>}
    {merge && <MergeContact contact={person} data={data} close={() => setMerge(false)}/>}
  </>;
}

type CsvPreview = {
  columns: string[]; mapping: Record<string, number>; fields: {key:string;label:string}[];
  rows: { row: number; name: string; email: string; phone: string; status: "ready"|"duplicate"|"invalid"; issue?:string }[];
};
function ImportContacts({ close }: { close: () => void }) {
  const run = useOperation();
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<CsvPreview>();
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [validPreview, setValidPreview] = useState(false);
  const [fileError, setFileError] = useState("");
  const [busy, setBusy] = useState(false);
  async function check(csv: string, selected?: Record<string, number>) {
    setBusy(true);
    const result = await run<CsvPreview>({ action: "csv.preview", csv, mapping: selected });
    setBusy(false);
    if (result) {
      setPreview(result);
      setMapping(result.mapping);
      setValidPreview(true);
    }
  }
  return <Dialog title="Import contacts" close={close} wide>
    <div className="dialog-body form-stack">
      <p className="muted-copy">Map the columns, then review new and duplicate contacts. Marketing permission is recorded separately.</p>
      <label>CSV file<input aria-label="CSV file" type="file" accept=".csv,text/csv" onChange={async (event) => {
        const file = event.target.files?.[0];
        setValidPreview(false);
        setPreview(undefined);
        setFileError("");
        if (!file) return setSource("");
        if (file.size > 500_000) return setFileError("Choose a CSV under 500 KB.");
        const csv = await file.text();
        setSource(csv);
        await check(csv);
      }}/></label>
      {fileError && <p className="form-error" role="alert">{fileError}</p>}
      {preview && <>
        <div className="form-grid">{preview.fields.map(({key,label}) => <label className="capital" key={key}>{label}
          <select value={mapping[key] ?? -1} onChange={(event) => { setMapping({ ...mapping, [key]: Number(event.target.value) }); setValidPreview(false); }}>
            <option value={-1}>Skip column</option>{preview.columns.map((column, i) => <option key={i} value={i}>{column}</option>)}
          </select></label>)}</div>
        <button className="button" disabled={busy} onClick={() => check(source, mapping)}>Refresh mapping preview</button>
        {validPreview && <><p>{preview.rows.filter((row) => row.status === "ready").length} ready to import · {preview.rows.filter((row) => row.status !== "ready").length} skipped</p>
          <div className="table-scroll preview-table"><table><thead><tr><th>Row</th><th>Name</th><th>Email or phone</th><th>Result</th></tr></thead>
            <tbody>{preview.rows.map((row) => <tr key={row.row}><td>{row.row}</td><td>{row.name}</td><td>{row.email || row.phone}</td><td>
              <Badge tone={row.status === "ready" ? "good" : "alert"}>{row.status}</Badge>{row.issue && <small>{row.issue}</small>}</td></tr>)}</tbody></table></div>
          <div className="button-row"><button className="button primary" disabled={busy || !preview.rows.some((row) => row.status === "ready")} onClick={async () => {
            setBusy(true);
            const result = await run<{ imported: number }>({ action: "csv.import", csv: source, mapping }, "Contact import complete");
            setBusy(false);
            if (result) close();
          }}>Import ready contacts</button></div></>}
      </>}
    </div>
  </Dialog>;
}

function SegmentForm({ segment, data, close }: { segment?: Segment; data: Workspace; close: () => void }) {
  const run = useOperation();
  const [customKey,setCustomKey] = useState(segment?.filter.customEquals?.key ?? "");
  const contactFields = data.fields.filter((item) => item.active && item.entity === "contact");
  const custom = contactFields.find((item) => item.key === customKey);
  return <Dialog title={segment ? "Edit segment" : "Save a segment"} close={close}><EditorForm close={close} onSave={(form) => run({
    action: "segment.save", id: segment?.id, name: field(form, "name"),
    filter: { tags: tagList(field(form, "tags")), status: (field(form, "status") || null) as Segment["filter"]["status"],
      excludeTags:tagList(field(form,"exclude")),source:field(form,"source"),
      ownerId:field(form,"owner") === "unassigned" ? null : field(form,"owner") || undefined,
      customEquals:custom ? {key:custom.key,value:field(form,"custom") || null} : undefined },
  }, "Segment saved")}>
    <label>Name<input name="name" defaultValue={segment?.name} required maxLength={120} /></label>
    <div className="form-grid"><label>Contact status<select name="status" defaultValue={segment?.filter.status ?? ""}>
      <option value="">Any active record</option>{contactStates.filter((status) => status !== "archived").map((status) => <option key={status}>{status}</option>)}
    </select></label>
      <label>Owner<select name="owner" defaultValue={segment?.filter.ownerId === null ? "unassigned" : segment?.filter.ownerId ?? ""}>
        <option value="">Any owner</option><option value="unassigned">Unassigned</option>
        {data.members.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Match all tags<input name="tags" defaultValue={segment?.filter.tags.join(", ")} /></label>
      <label>Exclude any of these tags<input name="exclude" defaultValue={segment?.filter.excludeTags?.join(", ")} /></label>
    </div>
    <label>Source<input name="source" defaultValue={segment?.filter.source} placeholder="Exact source name"/></label>
    {!!contactFields.length && <label>Custom field<select value={customKey} onChange={(event) => setCustomKey(event.target.value)}>
      <option value="">Any</option>{contactFields.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>}
    {custom && <FieldInput key={custom.key} definition={custom} fieldName="custom"
      value={custom.key === segment?.filter.customEquals?.key ? segment.filter.customEquals.value : undefined}/>}
  </EditorForm></Dialog>;
}

export function Contacts({ data, member, initialContact }: { data: Workspace; member: Member; initialContact?: string }) {
  const [search, setSearch] = useState("");
  const router = useRouter();
  const selected = initialContact;
  const openContact = (id: string) => router.push("/workspace/contacts?contact=" + id);
  const [segmentId, setSegmentId] = useState("");
  const [modal, setModal] = useState<"contact"|"import"|"segment"|"bulk"|null>(null);
  const [status,setStatus] = useState("");
  const [owner,setOwner] = useState("");
  const [selectedIds,setSelectedIds] = useState<string[]>([]);
  const manager = member.role !== "staff";
  const contact = data.contacts.find((person) => person.id === selected);
  const segment = data.segments.find((item) => item.id === segmentId);
  const results = data.contacts.filter((item) => (!segment || matchesSegment(item, segment.filter)) && (!status || item.status === status)
    && (!owner || (item.owner_id ?? "unassigned") === owner) &&
    [item.name, item.email, item.phone, item.source, ...item.tags].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <>
    {contact ? <ContactSummary person={contact} data={data} member={member} edit={() => setModal("contact")} close={() => router.push("/workspace/contacts")}/> : <>
      <PageHeading title="Contacts" description="Keep inquiries, notes, and email history together." actions={<>
        {manager && <ExportLink entity="contacts"/>}
        <button className="button" onClick={() => setModal("import")}><FileUp size={17}/> Import CSV</button>
        <button className="button primary" onClick={() => setModal("contact")}><Plus size={18}/> New contact</button></>}/>
      <div className="panel table-panel">
        <div className="table-tools">
          <SearchBox value={search} onChange={setSearch} label="Search contacts or tags" />
          <label className="compact-select"><Filter size={16}/><span className="sr-only">Saved segment</span><select value={segmentId} onChange={(event) => setSegmentId(event.target.value)}>
            <option value="">All contacts</option>{data.segments.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select></label>
          <label className="compact-select"><span className="sr-only">Contact status</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>
              {contactStates.map((state) => <option key={state} value={state}>{state}</option>)}</select></label>
          <label className="compact-select"><span className="sr-only">Contact owner</span>
            <select value={owner} onChange={(event) => setOwner(event.target.value)}><option value="">All owners</option><option value="unassigned">Unassigned</option>
              {data.members.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {manager && selectedIds.length > 0 && <button className="button small" onClick={() => setModal("bulk")}>Update {selectedIds.length} selected</button>}
          <button className="button small" onClick={() => setModal("segment")}>{segment ? "Edit segment" : "Save segment"}</button>
          <span className="table-count">{results.length} {results.length === 1 ? "contact" : "contacts"}</span>
        </div>
        {results.length === 0 ? <Empty>There are no contacts in this view.</Empty> :
          <div className="table-scroll"><table><thead><tr>{manager && <th><span className="sr-only">Select</span></th>}<th>Contact</th><th>Company</th><th>Status</th><th>Tags</th><th>Marketing email</th><th><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{results.map((person) => <tr key={person.id}>
              {manager && <td>{person.status !== "archived" && <input type="checkbox" aria-label={"Select " + person.name}
                checked={selectedIds.includes(person.id)} disabled={selectedIds.length >= 1000 && !selectedIds.includes(person.id)}
                onChange={(event) => setSelectedIds(event.target.checked ? [...selectedIds,person.id] : selectedIds.filter((id) => id !== person.id))}/>}</td>}
              <td><button className="person-link" onClick={() => openContact(person.id)}><span className="avatar light">{initials(person.name)}</span>
                <span><strong>{person.name}</strong><small>{person.email || person.phone}</small></span></button></td>
              <td>{data.companies.find((item) => item.id === person.company_id)?.name ?? "—"}</td><td><Status value={person.status}/></td>
              <td><div className="tags">{person.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div></td>
              <td><MarketingStatus contact={person}/></td><td><button className="icon-button" aria-label={"Open " + person.name} onClick={() => openContact(person.id)}><ArrowRight size={17}/></button></td>
            </tr>)}</tbody></table></div>}
      </div>
    </>}
    {modal === "contact" && <ContactForm person={contact} data={data} close={() => setModal(null)}/>}
    {modal === "import" && <ImportContacts close={() => setModal(null)}/>}
    {modal === "segment" && <SegmentForm segment={segment} data={data} close={() => setModal(null)}/>}
    {modal === "bulk" && <BulkContacts ids={selectedIds} data={data} close={() => { setModal(null); setSelectedIds([]); }}/>}
  </>;
}

export function Companies({ data, member }: { data: Workspace; member: Member }) {
  const run = useOperation();
  const [editing, setEditing] = useState<Company | "new" | null>(null);
  const [search, setSearch] = useState("");
  const companies = data.companies.filter((company) => company.name.toLowerCase().includes(search.toLowerCase()));
  const current = editing !== "new" ? editing : null;
  const custom = data.fields.filter((item) => item.entity === "company" && item.active);
  return <>
    <PageHeading title="Companies" description="Keep client organizations and their contacts in one place."
      actions={<>{member.role !== "staff" && <ExportLink entity="companies"/>}
        <button className="button primary" onClick={() => setEditing("new")}><Plus size={18}/> New company</button></>}/>
    <div className="table-tools"><SearchBox value={search} onChange={setSearch} label="Search companies"/></div>
    {companies.length ? <div className="card-grid">{companies.map((company) => <article className="panel company-card" key={company.id}>
      <div className="company-title"><span className="tile-icon"><Building2 size={20}/></span><h2>{company.name}</h2></div>
      {company.website && <a href={company.website} target="_blank" rel="noreferrer">{company.website}</a>}
      {company.notes && <p>{company.notes}</p>}
      {!!Object.keys(company.custom).length && <dl className="details-list"><CustomDetails fields={data.fields.filter((item) => item.entity==="company")} values={company.custom}/></dl>}
      <div className="company-foot"><span><UserRound size={16}/>{data.contacts.filter((item) => item.company_id === company.id).length} contacts</span>
        <button className="text-button" onClick={() => setEditing(company)}>Edit</button></div>
    </article>)}</div> : <Empty>No companies found.</Empty>}
    {editing && <Dialog title={current ? "Edit company" : "New company"} close={() => setEditing(null)}><EditorForm close={() => setEditing(null)}
      onSave={(form) => run({ action: "company.save", id: current?.id, name: field(form, "name"), website: field(form, "website"), notes: field(form, "notes"), custom:collectFields(form,custom) }, "Company saved")}>
      <label>Company name<input name="name" required defaultValue={current?.name}/></label>
      <label>Website<input name="website" type="url" defaultValue={current?.website} placeholder="https://"/></label>
      <label>Notes<textarea name="notes" rows={3} defaultValue={current?.notes}/></label><CustomFields fields={custom} values={current?.custom}/>
    </EditorForm></Dialog>}
  </>;
}
