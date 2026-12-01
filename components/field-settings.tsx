"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import type { CustomField } from "@/lib/fields";
import { Badge, Dialog, EditorForm, Empty, field, useOperation } from "./ui";

function FieldForm({ definition, close }: { definition?:CustomField; close:()=>void }) {
  const run=useOperation();
  const [kind,setKind]=useState<CustomField["kind"]>(definition?.kind ?? "text");
  return <Dialog title={definition ? "Edit custom field" : "New custom field"} close={close}>
    <EditorForm close={close} onSave={(form) => run({
      action:"field.save", entity:definition?.entity ?? field(form,"entity") as CustomField["entity"],
      key:definition?.key ?? field(form,"key"), label:field(form,"label"), kind,
      choices:kind === "select" ? field(form,"choices").split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [],
      active:form.get("active")==="on",
    },"Custom field saved")}>
      <div className="form-grid"><label>Record type<select name="entity" defaultValue={definition?.entity ?? "contact"} disabled={!!definition}>
        <option value="contact">Contact</option><option value="company">Company</option><option value="deal">Deal</option></select></label>
        <label>Field type<select value={kind} disabled={!!definition} onChange={(event) => setKind(event.target.value as CustomField["kind"])}>
          <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option>
          <option value="boolean">Yes / No</option><option value="select">Single choice</option></select></label></div>
      <label>Label<input name="label" maxLength={120} defaultValue={definition?.label} required/></label>
      <label>Field key <small>Lowercase letters, numbers, underscores</small><input name="key" pattern="[a-z][a-z0-9_]{0,39}"
        defaultValue={definition?.key} disabled={!!definition} placeholder="service_interest" required/></label>
      {kind==="select" && <label>Choices <small>One per line</small><textarea name="choices" defaultValue={definition?.choices.join("\n")} rows={4} required/></label>}
      <label className="check-label"><input type="checkbox" name="active" defaultChecked={definition?.active ?? true}/> Show in record forms</label>
    </EditorForm>
  </Dialog>;
}

export function FieldSettings({ fields, owner }: {fields:CustomField[];owner:boolean}) {
  const [editing,setEditing]=useState<CustomField|"new"|null>(null);
  return <section className="panel settings-panel settings-fields">
    <div className="card-heading"><div><h2>Custom fields</h2><p className="muted-copy">Add information to contact, company, and deal records.</p></div>
      {owner && <button className="button" onClick={() => setEditing("new")}><Plus size={16}/> New field</button>}</div>
    {fields.length ? <div className="table-scroll"><table><thead><tr><th>Label</th><th>Record</th><th>Key</th><th>Status</th>{owner && <th>Edit</th>}</tr></thead>
      <tbody>{fields.map((item) => <tr key={item.entity + item.key}><td>{item.label}</td><td className="capital">{item.entity}</td><td><code>{item.key}</code></td>
        <td><Badge tone={item.active ? "good" : "muted"}>{item.active ? "In use" : "Retired"}</Badge></td>
        {owner && <td><button className="text-button" onClick={() => setEditing(item)}>Edit {item.label}</button></td>}</tr>)}</tbody></table></div>
      : <Empty>No custom fields are configured.</Empty>}
    {editing && <FieldForm definition={editing==="new" ? undefined : editing} close={() => setEditing(null)}/>}
  </section>;
}
