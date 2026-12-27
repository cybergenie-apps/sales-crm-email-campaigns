import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { invalidDemoSetting } from "../lib/config";

export function demoSettings() {
  const file = ".env.local";
  if (!existsSync(file)) throw new Error("Run npm run demo:setup to create the local demo .env.local.");
  const settings = parseEnv(readFileSync(file, "utf8"));
  const invalid = invalidDemoSetting(settings);
  if (invalid === "EMAIL_MODE") throw new Error("EMAIL_MODE must be demo. Run npm run demo:setup.");
  if (invalid === "DATABASE_URL") {
    throw new Error("DATABASE_URL must be a valid Postgres URL on localhost or 127.0.0.1 with an explicit port.");
  }
  if (invalid) throw new Error(invalid + " must be a loopback HTTP(S) URL with a valid port and no credentials.");
  if (!settings.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()) {
    throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is missing. Run npm run demo:setup.");
  }
  for (const [name, value] of Object.entries(settings)) {
    if (process.env[name] !== undefined && process.env[name] !== value) {
      throw new Error("Unset " + name + " in the shell to use the local demo settings.");
    }
  }
  return settings;
}

export function demoServerOrigin(settings: ReturnType<typeof demoSettings>) {
  const url = new URL(settings.APP_URL ?? "");
  const port = Number(url.port || 80);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") {
    throw new Error("APP_URL must use http://127.0.0.1 for the local demo server.");
  }
  if (process.env.SALES_CRM_PORT && Number(process.env.SALES_CRM_PORT) !== port) {
    throw new Error("SALES_CRM_PORT must match the app port in .env.local. Unset it or rerun npm run demo:setup.");
  }
  return { origin: url.origin, hostname: url.hostname, port };
}
