import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "csv-parse/sync";
import { calendarDays, localDay, nextWindow, type Settings } from "../lib/schedule";
import { graphProblem, firstGraph, matchesSegment, type Graph } from "../lib/domain";
import { cleanHtml, makeToken, mergeTemplate, readToken } from "../lib/content";
import { classifyReply } from "../lib/resend-events";
import { readContacts, serializeCsv } from "../lib/csv";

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
