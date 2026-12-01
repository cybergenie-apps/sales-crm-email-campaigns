"use client";

import { FileDown, Search, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Action } from "@/lib/domain";
import { post } from "./public-forms";

type Operation = <T = Record<string, unknown>>(payload: Action, success?: string) => Promise<T | undefined>;
const Operations = createContext<Operation | null>(null);
const Feedback = createContext<{ message: string; error: boolean } | null>(null);
export function ActionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null);
  async function run<T>(payload: Action, success?: string) {
    try {
      const result = await post<T>("/api/workspace", payload);
      if (success) setNotice({ message: success, error: false });
      if (success || payload.action === "demo.tick") router.refresh();
      else setNotice(null);
      return result;
    } catch (failure) {
      setNotice({ message: (failure as Error).message, error: true });
      return undefined;
    }
  }
  return <Operations.Provider value={run}><Feedback.Provider value={notice}>{children}</Feedback.Provider>
    {notice && <div className={"toast" + (notice.error ? " toast-error" : "")} role={notice.error ? "alert" : "status"}>
      <span>{notice.message}</span><button className="icon-button" type="button" onClick={() => setNotice(null)} aria-label="Dismiss message"><X size={17}/></button>
    </div>}
  </Operations.Provider>;
}
export function useOperation() {
  const operation = useContext(Operations);
  if (!operation) throw new Error("Workspace actions need their provider.");
  return operation;
}
export function Badge({ tone = "muted", children }: { tone?: "muted"|"good"|"alert"|"violet"|"danger"; children: ReactNode }) {
  return <span className={"badge " + tone}>{children}</span>;
}
const colors: Record<string, "muted" | "good" | "alert" | "violet" | "danger"> = {
  active: "good", approved: "good", accepted: "good", delivered: "good", matched: "good", opted: "good",
  qualified: "good", review: "alert", sending: "alert", pending: "alert", paused: "alert",
  failed: "danger", complained: "danger", bounced: "danger", suppressed: "danger",
  simulated: "violet", customer: "violet",
};
const labels: Record<string, string> = { accepted: "Accepted by Resend", review: "Needs review", matched: "Human reply" };
export function Status({ value }: { value: string }) {
  return <Badge tone={colors[value] ?? "muted"}>{labels[value] ?? (value.charAt(0).toUpperCase() + value.slice(1))}</Badge>;
}
export function PageHeading({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="button-row">{actions}</div>}</div>;
}
export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p>; }

export function SearchBox({ value, onChange, label }: { value: string; onChange: (input: string) => void; label: string }) {
  return <label className="searchbox"><Search size={17} aria-hidden="true"/><input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
export function Dialog({ title, children, close, wide }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const feedback = useContext(Feedback);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={wide ? "dialog wide" : "dialog"} aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }}>
    <header className="dialog-header"><h2>{title}</h2><button type="button" className="icon-button" aria-label="Close dialog" onClick={close}><X size={20}/></button></header>
    {feedback?.error && <p className="form-error dialog-feedback" role="alert">{feedback.message}</p>}
    {children}
  </dialog>;
}
export function EditorForm({ children, onSave, close, button = "Save" }: {
  children: ReactNode; onSave: (form: FormData) => Promise<unknown>; close?: () => void; button?: string;
}) {
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await onSave(form);
      if (result !== undefined) close?.();
    } finally { setBusy(false); }
  }
  return <form className="form-stack" onSubmit={save}>{children}
    <div className="form-footer">{close && <button className="button" type="button" onClick={close}>Cancel</button>}
      <button className="button primary" disabled={busy}>{busy ? "Saving…" : button}</button></div></form>;
}
export const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
export const tagList = (input: string) => input.split(",").map((tag) => tag.trim()).filter(Boolean);
export const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
export const readDate = (value: string | null, zone = "UTC", withTime = false) => value
  ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone, ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}) })
    .format(new Date(value))
  : "—";
export const initials = (value: string) => value.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

export function ExportLink({ entity, label = "Export CSV" }: {
  entity:"contacts"|"companies"|"deals"|"leads"|"tasks"; label?:string;
}) {
  return <a className="button" href={"/api/export/" + entity} download><FileDown size={16}/> {label}</a>;
}
