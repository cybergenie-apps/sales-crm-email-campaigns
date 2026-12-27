import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";

const envFile = ".env.local";
const port = process.env.SALES_CRM_PORT || "4370";
if (!/^\d{4,5}$/.test(port) || Number(port) === 0 || Number(port) > 65535) {
  throw new Error("Set SALES_CRM_PORT to a valid local port.");
}
const cliWorkdir = resolve(process.env.SALES_CRM_SUPABASE_WORKDIR || ".");
const stackConfig = readFileSync(resolve(cliWorkdir,"supabase","config.toml"),"utf8");
function localPort(section) {
  const block = stackConfig.split("[" + section + "]")[1]?.split("\n[")[0];
  const port = block?.match(/^port\s*=\s*(\d+)\s*$/m)?.[1];
  if (!port) throw new Error("Expected a local port in the Supabase " + section + " config.");
  return port;
}
const apiPort = localPort("api");
const dbPort = localPort("db");
const previous = existsSync(envFile) ? Object.fromEntries(readFileSync(envFile, "utf8").split(/\r?\n/)
  .filter((line) => /^[A-Z_]+=/.test(line)).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])) : {};
const loopback = (url) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
if (Object.keys(previous).length && (previous.EMAIL_MODE !== "demo" || !previous.DATABASE_URL || !loopback(previous.DATABASE_URL)
  || !previous.NEXT_PUBLIC_SUPABASE_URL || !loopback(previous.NEXT_PUBLIC_SUPABASE_URL))) {
  throw new Error("Move the existing non-demo .env.local before creating a local demo.");
}
const localEnvironment = { ...process.env, SUPABASE_INTERNAL_IMAGE_REGISTRY: process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY || "ghcr.io" };
delete localEnvironment.SUPABASE_ACCESS_TOKEN;
delete localEnvironment.SUPABASE_DB_PASSWORD;
const cliPath = resolve("node_modules", ".bin", process.platform === "win32" ? "supabase.cmd" : "supabase");
const redact = (value) => value.replace(/eyJ[\w.-]{30,}|sb_(?:secret|publishable)_[\w.-]+|postgres(?:ql)?:\/\/\S+/g, "[redacted]");
function reportedCliError(output) {
  const lines = output?.trimEnd().split(/\r?\n/).reverse() ?? [];
  for (const line of lines) {
    if (!line.trimStart().startsWith("{")) continue;
    try {
      const { _tag, error } = JSON.parse(line);
      if (_tag === "Error" && typeof error?.message === "string") {
        return typeof error.code === "string" ? error.code + ": " + error.message : error.message;
      }
    } catch {
      // Progress output may include lines that are not JSON.
    }
  }
  return output?.trim();
}
function cli(args, quiet = false) {
  const run = spawnSync(cliPath, args, { cwd:cliWorkdir, env: localEnvironment, encoding: "utf8", maxBuffer: 8_000_000, shell: process.platform === "win32" });
  if (run.status !== 0 && !quiet) {
    const detail = [run.stderr?.trim(), reportedCliError(run.stdout), run.error?.message].filter(Boolean).join("\n");
    throw new Error(redact(detail).slice(-3700) || "Supabase CLI failed.");
  }
  return run.status === 0 ? run.stdout : null;
}

console.log("Starting the isolated local Supabase project…");
if (!cli(["status", "-o", "json"], true)) {
  cli(["start", "--exclude", "studio,imgproxy,postgres-meta,realtime,edge-runtime,logflare,vector,supavisor"]);
}
if (process.argv.includes("--reset")) cli(["db", "reset", "--local"]);
else cli(["migration", "up", "--local"]);
const state = JSON.parse(cli(["status", "-o", "json"]));
const api = state.API_URL ?? state.SUPABASE_URL;
const admin = state.SECRET_KEY ?? state.SERVICE_ROLE_KEY;
const publishable = state.PUBLISHABLE_KEY ?? state.ANON_KEY;
if (!api || !admin || !publishable || !state.DB_URL || !loopback(api) || !loopback(state.DB_URL) ||
  new URL(api).port !== apiPort || new URL(state.DB_URL).port !== dbPort) {
  throw new Error("The local Sales CRM stack must match the configured loopback API and database ports.");
}
const databaseUrl = new URL(state.DB_URL);
const existing = previous.DATABASE_URL ? new URL(previous.DATABASE_URL) : null;
const dbPassword = existing?.username === "sales_crm_local" && /^[a-f0-9]{64}$/.test(existing.password) ? existing.password : randomBytes(32).toString("hex");
const sql = postgres(databaseUrl.toString(), { max: 1 });
try {
  await sql.begin(async (db) => {
    await db`select pg_advisory_xact_lock(218414907)`;
    const [local] = await db`select 1 from pg_roles where rolname = 'sales_crm_local'`;
    if (!local) await db`create role sales_crm_local login in role sales_crm_access`;
    // Only generated or previously validated hex is inserted into this DDL literal.
    await db.unsafe("alter role sales_crm_local password '" + dbPassword + "'");
  });
} finally { await sql.end(); }
databaseUrl.username = "sales_crm_local";
databaseUrl.password = dbPassword;
const secret = () => randomBytes(32).toString("hex");
const environment = {
  APP_URL: "http://127.0.0.1:" + port,
  NEXT_PUBLIC_SUPABASE_URL: api,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable,
  DATABASE_URL: databaseUrl.toString(),
  GOOGLE_SIGN_IN_ENABLED: "false",
  APP_LINK_SECRET: previous.APP_LINK_SECRET || secret(),
  CRON_SECRET: previous.CRON_SECRET || secret(),
  EMAIL_MODE: "demo",
  EMAIL_TEST_RECIPIENTS: "qa@cedar.example",
  RESEND_WEBHOOK_SECRET: previous.RESEND_WEBHOOK_SECRET || "whsec_" + randomBytes(32).toString("base64"),
  EMAIL_TRACKING_ENABLED: "false",
};
writeFileSync(envFile, Object.entries(environment).map(([name,value]) => name + "=" + value).join("\n") + "\n", { mode: 0o600 });
const seed = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed.ts"], {
  stdio: "inherit", env: { ...localEnvironment, ...environment, SUPABASE_LOCAL_ADMIN_KEY: admin },
});
if (seed.status !== 0) process.exit(seed.status ?? 1);
console.log("Demo ready at " + environment.APP_URL + " after starting the app.");
