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

export function demoMode() {
  if (process.env.EMAIL_MODE !== "demo") return false;
  return isLocal(new URL(appOrigin()).hostname) && !!process.env.DATABASE_URL
    && isLocal(new URL(process.env.DATABASE_URL).hostname);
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
