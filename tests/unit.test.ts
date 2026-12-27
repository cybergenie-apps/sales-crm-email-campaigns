import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { parse } from "csv-parse/sync";
import { calendarDays, localDay, nextWindow, type Settings } from "../lib/schedule";
import { graphProblem, firstGraph, matchesSegment, type Graph } from "../lib/domain";
import { cleanHtml, makeToken, mergeTemplate, readToken } from "../lib/content";
import { classifyReply } from "../lib/resend-events";
import { readContacts, serializeCsv } from "../lib/csv";
import { demoMode } from "../lib/config";

const config: Settings = { name: "Test", mailing_address: "Synthetic address", timezone: "America/Los_Angeles",
  window_start: 540, window_end: 1020, sending_days: [1,2,3,4,5] };

test("local calendar delays retain the wall clock across spring and fall DST", () => {
  assert.equal(calendarDays(new Date("2026-03-07T18:00:00Z"), 1, config.timezone).toISOString(), "2026-03-08T17:00:00.000Z");
  assert.equal(calendarDays(new Date("2026-10-31T17:00:00Z"), 1, config.timezone).toISOString(), "2026-11-01T18:00:00.000Z");
  assert.equal(localDay(new Date("2026-11-25T02:05:00Z"), config.timezone), "2026-11-24");
});
test("sending windows skip weekends and keep time inside the current window", () => {
  assert.equal(nextWindow(new Date("2026-11-27T23:00:00Z"), config).toISOString(), "2026-11-27T23:00:00.000Z");
  assert.equal(nextWindow(new Date("2026-11-28T01:00:00Z"), config).toISOString(), "2026-11-30T17:00:00.000Z");
  assert.equal(nextWindow(new Date("2026-11-27T23:00:00Z"), config, true).toISOString(), "2026-11-30T17:00:00.000Z");
});
test("journey graphs reject cycles, missing destinations, and inaccessible steps", () => {
  const bad = (graph: Graph["nodes"]) => graphProblem({ ...firstGraph, nodes: graph });
  assert.equal(graphProblem(firstGraph), undefined);
  assert.match(bad([{ id: "start", kind: "start", next: "absent" }, { kind: "end", id: "end" }]) ?? "", /existing step/);
  assert.match(bad([{ id: "start", kind: "start", next: "delay" },
    { id: "delay", kind: "delay", days: 1, next: "start" }, { kind: "end", id: "end" }]) ?? "", /loop/);
  assert.match(bad([...firstGraph.nodes, { id: "extra", kind: "end" }]) ?? "", /Connect every step/);
});
test("saved segments match all tags and exclude archived contacts", () => {
  assert.equal(matchesSegment({ status: "active", tags: ["a","b"] }, { status: null, tags: ["b"] }), true);
  assert.equal(matchesSegment({ status: "archived", tags: ["a"] }, { status: null, tags: ["a"] }), false);
  assert.equal(matchesSegment({ status: "lead", tags: ["b"] }, { status: "lead", tags: ["a","b"] }), false);
});
test("CSV preview detects existing and in-file duplicate emails without importing consent", () => {
  const csv = 'Full name,Email,Tags,Opted in\r\n"Ada, Lee",ada@example.com,renewal;new,true\r\nAda,ADA@EXAMPLE.COM,,true\r\nBob,bob@example.com,,true\r\nBad,not-an-email,,true';
  const result = readContacts(csv, [{ email: "bob@example.com" }], { name: 0, email: 1, tags: 2 });
  assert.deepEqual(result.rows.map((row) => row.status), ["ready","duplicate","duplicate","invalid"]);
  const first = result.rows[0];
  assert.ok(first.status !== "invalid");
  assert.deepEqual(first.contact.tags, ["renewal","new"]);
  assert.equal("opted_in" in first.contact, false);
});
test("rich text sanitization and merge fields escape contact and business data", () => {
  const html = cleanHtml('<p onclick="bad()">Hello {{name}}</p><script>alert(1)</script><a href="javascript:test">bad</a>');
  const result = mergeTemplate({ subject: "Welcome, {{first_name}}", html }, { name: "<tag> Customer", email: "test@example.com" }, "Business");
  assert.equal(result.subject, "Welcome, <tag>");
  assert.match(result.html, /&lt;tag&gt;/);
  assert.doesNotMatch(result.html, /onclick|<script|javascript:/);
});
test("signed tokens reject tampering, expiry, and purpose substitution", () => {
  process.env.APP_LINK_SECRET = "unit-test-only-secret".repeat(3);
  const token = makeToken({ purpose: "confirm", email: "x@example.com", issuedAt: 100, expiresAt: 200 });
  assert.equal(readToken(token,"confirm",150).email,"x@example.com");
  assert.throws(() => readToken(token + "x","confirm",150));
  assert.throws(() => readToken(token,"confirm",210));
  assert.throws(() => readToken(token,"unsubscribe",150));
});
test("reply classification keeps automated replies active and isolates mismatched threads", () => {
  const expected = "customer@example.com";
  const reply = { from: "Person <customer@example.com>", text: "I’m free Tuesday.", message_id: "<reply@example.com>",
    headers: { "In-Reply-To": "<original@example.com>" } };
  assert.equal(classifyReply(reply, expected, "<original@example.com>").state, "matched");
  assert.equal(classifyReply(reply, expected, "<another@example.com>").state, "review");
  assert.equal(classifyReply({ ...reply, from: "forwarded@example.com" }, expected, "<original@example.com>").state, "review");
  assert.equal(classifyReply({ ...reply, authentication: { dmarc: "fail" } }, expected, "<original@example.com>").state, "review");
  assert.equal(classifyReply({ ...reply, headers: { "Auto-Submitted": "auto-replied" } }, expected, "<original@example.com>").state, "automatic");
});

test("exports guard spreadsheet cells and preserve numeric data", () => {
  const csv = serializeCsv(["Name", "Value"], [[" =SUM(A1)", -3], ['Quoted "value"', true], ["+14155550123", "Normal"]]);
  assert.deepEqual(parse(csv), [
    ["Name", "Value"], ["' =SUM(A1)", "-3"], ['Quoted "value"', "true"], ["'+14155550123", "Normal"],
  ]);
});

test("demo setup reports a redacted CLI failure beside its warnings", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "sales-crm-setup-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cli = join(directory, "node_modules", ".bin");
  mkdirSync(cli, { recursive: true });
  mkdirSync(join(directory, "supabase"));
  writeFileSync(join(directory, "supabase", "config.toml"), "[api]\nport = 54721\n[db]\nport = 54722\n");
  const failure = {
    _tag: "Error", error: { code: "DockerLifecycleInspectError", message: "Could not reach postgresql://127.0.0.1:54722/postgres" },
  };
  const fixture = [
    '#!/usr/bin/env node',
    'if (process.argv[2] === "start") {',
    '  const format = process.env.CRM_TEST_CLI_FORMAT;',
    '  if (format !== "stdout") console.error("WARN: legacy configuration");',
    '  if (format === "json") console.log(' + JSON.stringify(JSON.stringify(failure)) + ');',
    '  else console.log("Database unavailable at postgresql://127.0.0.1:54722/postgres");',
    '}',
    'process.exitCode = 1;',
  ].join("\n");
  if (process.platform === "win32") {
    writeFileSync(join(cli, "supabase.cjs"), fixture);
    writeFileSync(join(cli, "supabase.cmd"), '@"' + process.execPath + '" "%~dp0supabase.cjs" %*\r\n');
  } else {
    writeFileSync(join(cli, "supabase"), fixture, { mode: 0o700 });
  }

  for (const format of ["json", "text", "stdout"]) {
    const setup = spawnSync(process.execPath, [resolve("scripts/local.mjs")], {
      cwd: directory, encoding: "utf8", timeout: 30_000,
      env: { ...process.env, SALES_CRM_SUPABASE_WORKDIR: directory, CRM_TEST_CLI_FORMAT: format },
    });
    assert.ifError(setup.error);
    assert.equal(setup.status, 1);
    assert.doesNotMatch(setup.stderr, /postgresql:\/\//);
    if (format !== "stdout") assert.match(setup.stderr, /WARN: legacy configuration/);
    if (format === "json") assert.match(setup.stderr, /DockerLifecycleInspectError: Could not reach \[redacted\]/);
    else assert.match(setup.stderr, /Database unavailable at \[redacted\]/);
  }
});

test("demo mode requires loopback Auth, Postgres, and app URLs", (t) => {
  const demo = {
    EMAIL_MODE: "demo", APP_URL: "http://127.0.0.1:4370",
    DATABASE_URL: "postgresql://127.0.0.1:54722/postgres",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54721",
  };
  const original = Object.entries(demo).map(([key]) => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  Object.assign(process.env, demo);
  assert.equal(demoMode(), true);
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://auth.example.invalid";
  assert.equal(demoMode(), false);
  Object.assign(process.env, demo, { DATABASE_URL: "postgresql://database.example.invalid/postgres" });
  assert.equal(demoMode(), false);
  Object.assign(process.env, demo, { APP_URL: "https://crm.example.invalid" });
  assert.equal(demoMode(), false);
  Object.assign(process.env, demo, { NEXT_PUBLIC_SUPABASE_URL: "invalid-url" });
  assert.equal(demoMode(), false);
  Object.assign(process.env, demo, { DATABASE_URL: "postgresql://localhost:54722/postgres" });
  assert.equal(demoMode(), true);
  Object.assign(process.env, demo, { DATABASE_URL: "postgresql://localhost/postgres" });
  assert.equal(demoMode(), false);
  Object.assign(process.env, demo, { DATABASE_URL: "postgresql://[::1]:54722/postgres" });
  assert.equal(demoMode(), false);
  Object.assign(process.env, demo, { NEXT_PUBLIC_SUPABASE_URL: "http:localhost:54721" });
  assert.equal(demoMode(), false);
  for (const invalid of [
    { APP_URL: "http://127.0.0.1:0" },
    { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:0" },
    { NEXT_PUBLIC_SUPABASE_URL: "http://demo-user@127.0.0.1:54721" },
    { DATABASE_URL: "postgresql://demo%user@localhost:54722/postgres" },
  ]) {
    Object.assign(process.env, demo, invalid);
    assert.equal(demoMode(), false, Object.keys(invalid)[0]);
  }
});

test("demo startup rejects a conflicting Auth setting without printing its value", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "sales-crm-demo-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const settings = {
    EMAIL_MODE: "demo",
    APP_URL: "http://127.0.0.1:4471",
    DATABASE_URL: "postgresql://127.0.0.1:54722/postgres",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54721",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic-placeholder",
  };
  writeFileSync(join(directory, ".env.local"), Object.entries(settings).map(([name, value]) => name + "=" + value).join("\n"));

  const env: NodeJS.ProcessEnv = { ...process.env, ...settings, NEXT_PUBLIC_SUPABASE_URL: "https://auth.example.invalid" };
  delete env.SALES_CRM_PORT;
  const start = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), resolve("scripts/demo-dev.ts")], {
    cwd: directory,
    env,
    encoding: "utf8", timeout: 30_000,
  });
  assert.ifError(start.error);
  assert.equal(start.status, 1);
  assert.match(start.stderr, /Unset NEXT_PUBLIC_SUPABASE_URL in the shell/);
  assert.doesNotMatch(start.stderr, /auth\.example\.invalid/);
});
