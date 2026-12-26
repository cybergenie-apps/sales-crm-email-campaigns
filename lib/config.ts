import { timingSafeEqual } from "node:crypto";

export class UserError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const isLocal = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

export function appOrigin() {
  const url = new URL(process.env.APP_URL ?? "http://127.0.0.1:4370");
  if (!isLocal(url.hostname) && url.protocol !== "https:") throw new Error("APP_URL must be HTTPS.");
  return url.origin;
}

function demoDatabaseIsLocal(value: string) {
  const url = URL.parse(value);
  if (!url || (url.protocol !== "postgres:" && url.protocol !== "postgresql:") || !Number(url.port)) return false;
  // postgres.js selects hosts from the original authority. Require the same single address in both forms.
  const authority = value.split("://", 2)[1]?.split(/[/?]/, 1)[0] ?? "";
  const host = authority.slice(authority.indexOf("@") + 1);
  if ((url.hostname !== "localhost" && url.hostname !== "127.0.0.1") || host !== url.host) return false;
  try {
    // postgres.js decodes the user information before opening a connection.
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
    return true;
  } catch {
    return false;
  }
}

/** Identify the first setting that prevents the app from running as a local demo. */
export function invalidDemoSetting(environment: Readonly<Record<string, string | undefined>>) {
  if (environment.EMAIL_MODE !== "demo") return "EMAIL_MODE";
  for (const name of ["APP_URL", "NEXT_PUBLIC_SUPABASE_URL"] as const) {
    const value = environment[name]?.trim() ?? "";
    const url = URL.parse(value);
    if (!/^https?:\/\//i.test(value) || !url || !isLocal(url.hostname)
      || url.port === "0" || url.username || url.password) return name;
  }
  if (!demoDatabaseIsLocal(environment.DATABASE_URL ?? "")) return "DATABASE_URL";
}

export function demoMode() {
  return invalidDemoSetting(process.env) === undefined;
}

export function emailMode(): "disabled" | "demo" | "live" {
  if (demoMode()) return "demo";
  if (process.env.EMAIL_MODE !== "live" || process.env.VERCEL_ENV === "preview") return "disabled";
  const complete = ["EMAIL_FROM", "RESEND_API_KEY", "RESEND_INBOUND_DOMAIN", "RESEND_WEBHOOK_SECRET", "APP_LINK_SECRET", "CRON_SECRET"]
    .every((key) => process.env[key]?.trim());
  if (!complete || isLocal(new URL(appOrigin()).hostname)) return "disabled";
  return "live";
}

export function secretEqual(value: string, secret: string | undefined) {
  if (!secret || Buffer.byteLength(value) !== Buffer.byteLength(secret)) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(secret));
}

export const idempotencyHours = 23;
