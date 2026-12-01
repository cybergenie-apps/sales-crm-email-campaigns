"use client";

import { ArrowUpRight, BarChart3, Building2, CalendarCheck2, ChevronDown, CircleHelp, Columns3, Command, Inbox, LayoutGrid, ListChecks,
  LogOut, Menu, RefreshCw, Send, Settings2, UsersRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import type { Member } from "@/lib/auth";
import type { Section } from "@/lib/navigation";

import { Brand, post } from "./public-forms";
import { ActionProvider, initials } from "./ui";

const subscribeToHydration = () => () => {};

const sections = [
  { id: "today", title: "Today", icon: LayoutGrid },
  { id: "leads", title: "Leads", icon: ListChecks },
  { id: "contacts", title: "Contacts", icon: UsersRound },
  { id: "companies", title: "Companies", icon: Building2 },
  { id: "pipeline", title: "Pipeline", icon: Columns3 },
  { id: "tasks", title: "Tasks", icon: CalendarCheck2 },
  { id: "campaigns", title: "Campaigns", icon: Send },
  { id: "reports", title: "Reports", icon: BarChart3 },
  { id: "settings", title: "Settings", icon: Settings2 },
] as const;

export function WorkspaceShell({ section, member, business, mode, reviewCount, children }: {
  section: Section; member: Member; business: string; mode: "disabled" | "demo" | "live"; reviewCount: number; children: ReactNode;
}) {
  const [nav, setNav] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const active = sections.find((item) => item.id === section);
  async function signOut() {
    try {
      await post("/auth/session", {}, "DELETE");
      // Discard the in-memory data from the authenticated workspace.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/sign-in");
    }
    catch (failure) { setError((failure as Error).message); }
  }
  return <ActionProvider><div className="app-shell">
    <a className="skip-link" href="#main">Skip to main content</a>
    <aside className={"sidebar" + (nav ? " sidebar-open" : "")}>
      <div className="sidebar-brand"><Link href="/workspace/today" prefetch={false}><Brand /></Link>
        <button type="button" className="icon-button sidebar-toggle" aria-label={nav ? "Close navigation" : "Open navigation"} aria-expanded={nav} aria-controls="workspace-nav" onClick={() => setNav(!nav)}><Menu size={22}/></button>
      </div>
      <div className="sidebar-body" id="workspace-nav">
        <div className="workspace-name"><Command size={17}/><span>{business}</span></div>
        <nav aria-label="Workspace">
          {sections.map(({ id, title, icon: Icon }) => <a key={id} href={"/workspace/" + id} aria-current={section === id ? "page" : undefined}>
            <Icon size={18} aria-hidden="true"/><span>{title}</span>
            {id === "campaigns" && reviewCount > 0 && <span className="nav-dot" aria-label="Replies to review"/>}
          </a>)}
        </nav>
        <div className="sidebar-bottom">
          <Link className="sidebar-external" href="/inquiry" target="_blank"><Inbox size={18}/> Inquiry form <ArrowUpRight size={15}/></Link>
          <div className="profile"><span className="avatar">{initials(member.name)}</span><span>{member.name}<small>{member.role}</small></span>
            <button type="button" className="icon-button" onClick={signOut} aria-label="Sign out"><LogOut size={17}/></button></div>
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
    </aside>
    <div className="app-content">
      <header className="topbar"><span>{business}<ChevronDown size={12} className="crumb-separator"/><strong>{active?.title}</strong></span>
        <div className="topbar-tools"><button className="icon-button" type="button" onClick={() => router.refresh()}
          aria-label="Refresh workspace" title="Refresh workspace"><RefreshCw size={16}/></button>{mode === "demo" && <span className="demo-status"><span /> Demo workspace</span>}
          {mode === "disabled" && <Link className="top-note" href="/workspace/settings"><CircleHelp size={16}/> Email disabled</Link>}</div>
      </header>
      <main id="main" className="workspace-content" tabIndex={-1} inert={!ready} aria-busy={!ready}>{children}</main>
    </div>
  </div></ActionProvider>;
}
