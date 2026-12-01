"use client";

import type { ContactView, Workspace } from "@/lib/workspace";
import { Dialog, EditorForm, field, tagList, useOperation } from "./ui";

export function MergeContact({ contact, data, close }: { contact: ContactView; data: Workspace; close: () => void }) {
  const run = useOperation();
  function rank(other: ContactView) {
    const digits = (value: string) => value.replace(/\D/g,"");
    return (other.name.toLowerCase() === contact.name.toLowerCase() ? 1 : 0)
      + (digits(contact.phone) && digits(contact.phone) === digits(other.phone) ? 2 : 0);
  }
  const candidates = data.contacts.filter((item) => item.id !== contact.id && !item.merged_into_id)
    .sort((a,b) => rank(b)-rank(a) || a.name.localeCompare(b.name));
  return <Dialog title="Merge duplicate contact" close={close}><EditorForm close={close} button="Merge contacts" onSave={(form) =>
    run({action:"contact.merge",targetId:contact.id,sourceId:field(form,"source")},"Duplicate merged")}>
    <p><strong>{contact.name}</strong> remains the primary contact. Its address and email permission stay separate. The duplicate is archived, its CRM history stays accessible, and its queued campaigns stop.</p>
    <label>Duplicate record<select name="source" required defaultValue=""><option value="">Choose a contact</option>
      {candidates.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.email || item.phone}</option>)}</select></label>
    <label className="check-label"><input type="checkbox" required/> I verified that these records belong to the same person.</label>
  </EditorForm></Dialog>;
}

export function BulkContacts({ ids, data, close }: { ids:string[]; data:Workspace; close:() => void }) {
  const run = useOperation();
  return <Dialog title={"Update " + ids.length + " contacts"} close={close}>
    <EditorForm close={close} button="Apply to selected contacts" onSave={(form) => run({ action:"contact.bulk",ids,change:
      field(form,"tags") ? {kind:"tags",tags:tagList(field(form,"tags"))} : {kind:"owner",ownerId:field(form,"owner") || null} }, "Contacts updated")}>
      <p>Enter tags to add them to every selected contact. Leave tags blank to change the owner instead.</p>
      <label>Add tags<input name="tags" placeholder="referral, follow-up"/></label>
      <label>Assign owner<select name="owner" defaultValue=""><option value="">Unassigned</option>
        {data.members.filter((person) => person.active).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
    </EditorForm>
  </Dialog>;
}

export function LogContactActivity({ contactId, close }: {contactId:string;close:() => void}) {
  const run = useOperation();
  return <Dialog title="Log contact activity" close={close}><EditorForm close={close} button="Log activity" onSave={(form) => run({
    action:"contact.activity",id:contactId,kind:field(form,"kind") as "call"|"meeting"|"email",title:field(form,"title"),note:field(form,"note"),
  },"Activity logged")}>
    <label>Activity type<select name="kind"><option value="call">Call</option><option value="meeting">Meeting</option><option value="email">Email</option></select></label>
    <label>Subject<input name="title" maxLength={120} required/></label>
    <label>Notes<textarea name="note" rows={4} maxLength={8000}/></label>
  </EditorForm></Dialog>;
}
