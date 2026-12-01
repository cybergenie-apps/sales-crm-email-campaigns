"use client";

import { ArrowUpRight, Mail, Plus, UserRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { Member } from "@/lib/auth";
import type { Workspace } from "@/lib/workspace";
import { FieldSettings } from "./field-settings";
import { Badge, Dialog, EditorForm, field, initials, PageHeading, useOperation } from "./ui";

const days = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const toTime = (minutes: number) => String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
const toMinutes = (value: string) => Number(value.split(":")[0]) * 60 + Number(value.split(":")[1]);

export function Settings({ data, member }: { data: Workspace; member: Member }) {
  const run = useOperation();
  const [edit, setEdit] = useState<(Member & { active: boolean }) | "new" | null>(null);
  const { settings } = data;
  const canEdit = member.role === "owner";
  const user = edit !== "new" ? edit : null;
  return <>
    <PageHeading title="Settings" description="Manage your workspace, team access, and email sending window."/>
    <div className="settings-grid">
      <section className="panel settings-panel"><h2>Business and send schedule</h2>
        {canEdit ? <EditorForm button="Save settings" onSave={(form) => run({
          action: "settings.save", settings: { name: field(form, "name"), mailingAddress: field(form, "address"),
            timeZone: field(form, "timezone"), start: toMinutes(field(form, "start")),
            end: form.get("midnight") ? 1440 : toMinutes(field(form, "end")), days: form.getAll("days").map(Number) },
        }, "Settings saved")}>
          <label>Business name<input name="name" defaultValue={settings.name} required/></label>
          <label>Business mailing address<textarea name="address" defaultValue={settings.mailing_address} rows={2}/></label>
          <label>Business time zone<input name="timezone" defaultValue={settings.timezone} required /></label>
          <div className="form-grid"><label>Send from<input name="start" type="time" defaultValue={toTime(settings.window_start)} required/></label>
            <label>Send until<input name="end" type="time" defaultValue={toTime(Math.min(settings.window_end, 1439))} required/></label></div>
          <label className="check-label"><input type="checkbox" name="midnight" defaultChecked={settings.window_end === 1440}/> Send until midnight</label>
          <fieldset className="day-options"><legend>Sending days</legend>{days.map((day, i) => <label key={day} className="check-label">
            <input type="checkbox" name="days" value={i + 1} defaultChecked={settings.sending_days.includes(i + 1)}/>{day}</label>)}</fieldset>
        </EditorForm> : <dl className="details-list"><div><dt>Business</dt><dd>{settings.name}</dd></div>
          <div><dt>Time zone</dt><dd>{settings.timezone}</dd></div><div><dt>Sending window</dt><dd>{toTime(settings.window_start)} – {toTime(settings.window_end)}</dd></div></dl>}
      </section>
      <div className="stack">
        <section className="panel settings-panel"><div className="company-title"><span className="tile-icon green"><Mail size={19}/></span><h2>Email and inquiry intake</h2></div>
          <p>Email mode <Badge tone={data.mode === "live" ? "good" : "muted"}>{data.mode}</Badge></p>
          <p>Campaigns send at most one email per address each local day. Resend usage limits apply. {data.tracking ? "Engagement tracking is on." : "Engagement tracking is off."}</p>
          <Link className="text-button" href="/inquiry" target="_blank">Open the inquiry form <ArrowUpRight size={16}/></Link>
        </section>
        <section className="panel settings-panel"><div className="company-title"><span className="tile-icon violet"><UserRound size={19}/></span><h2>Team access</h2></div>
          <ul className="team-list">{data.members.map((person) => <li key={person.id}><span className="avatar light">{initials(person.name)}</span>
            <span><strong>{person.name}</strong><small>{person.role}{!person.active && " · disabled"}</small></span>
            {canEdit && person.role !== "owner" && <button className="text-button" onClick={() => setEdit(person)}>Edit</button>}</li>)}</ul>
          {canEdit && <button className="button" onClick={() => setEdit("new")}><Plus size={17}/> Add teammate</button>}
        </section>
      </div>
    </div>
    <FieldSettings fields={data.fields} owner={canEdit}/>
    {edit && <Dialog title={user ? "Edit teammate" : "Add teammate"} close={() => setEdit(null)}><EditorForm close={() => setEdit(null)}
      onSave={(form) => run({ action: "member.save", id: user?.id ?? field(form, "id"), name: field(form, "name"),
        role: field(form, "role") === "manager" ? "manager" : "staff", active: form.get("active") === "on" }, "Team access saved")}>
      {!user && <><p className="muted-copy">Create the user in Supabase Authentication first, then copy their user ID.</p>
        <label>Supabase user ID<input name="id" placeholder="00000000-0000-0000-0000-000000000000" required/></label></>}
      <label>Name<input name="name" defaultValue={user?.name} required/></label>
      <label>Role<select name="role" defaultValue={user?.role ?? "staff"}><option value="staff">Staff</option><option value="manager">Manager</option></select></label>
      <label className="check-label"><input type="checkbox" name="active" defaultChecked={user?.active ?? true}/> Can sign in</label>
    </EditorForm></Dialog>}
  </>;
}
