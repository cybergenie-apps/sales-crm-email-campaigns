import { test, expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

async function signIn(page: Page, email = "owner@cedar.example") {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill("Cedar-demo-only-2026");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
async function navigate(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
}
async function screenshot(page: Page, name: string) {
  await mkdir("artifacts", { recursive: true });
  await page.screenshot({ path: "artifacts/" + name + ".png", animations: "disabled", style: ".toast { visibility: hidden !important; }" });
}

test("member scope, inquiry, pipeline, template, opt-in, nurture, reply, and approval", async ({ page, request, context }) => {
  test.setTimeout(210_000);
  const uncaught: string[] = [];
  page.on("pageerror", (error) => uncaught.push(error.message));
  await page.goto("/workspace/today");
  await expect(page).toHaveURL(/sign-in/);
  await signIn(page, "visitor@cedar.example");
  await expect(page.getByRole("alert").filter({ hasText: "Ask the owner" })).toBeVisible();
  expect((await request.get("/api/cron/email")).status()).toBe(401);
  expect((await request.post("/api/webhooks/resend", { data: { type: "email.delivered" } })).status()).toBe(401);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await screenshot(page, "today");
  const lead = "Riley Wilson";
  const recipient = "riley-" + randomUUID().slice(0, 8) + "@cedar.example";
  const visitor = await context.newPage();
  await visitor.goto("/inquiry");
  await visitor.getByLabel("Your name").fill(lead);
  await visitor.getByLabel("Email address").fill(recipient);
  await visitor.getByLabel("How can we help?").fill("I'd like to review the work for our new studio.");
  const permission = visitor.getByRole("checkbox");
  await expect(permission).not.toBeChecked();
  await permission.check();
  await screenshot(visitor, "inquiry");
  await visitor.getByRole("button", { name: "Send inquiry" }).click();
  await expect(visitor.getByRole("heading", { name: "Thanks for reaching out" })).toBeVisible();
  await expect(visitor.getByText("If confirmation is needed, look for a separate email in your inbox.")).toBeVisible();
  await screenshot(visitor, "inquiry-acknowledgement");
  await visitor.close();

  await navigate(page, "Contacts");
  await page.getByRole("searchbox").fill(recipient);
  await expect(page.getByText("Not opted in", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open " + lead }).click();
  await expect(page.locator(".timeline").getByText("Website inquiry", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Add a note" }).fill("Ask which weekday works for a walkthrough.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText("Ask which weekday works for a walkthrough.", { exact: true })).toBeVisible();
  await navigate(page, "Pipeline");
  await page.getByRole("button", { name: "New deal", exact: true }).click();
  const deal = page.getByRole("dialog", { name: "New deal" });
  const dealName = "Studio walkthrough " + recipient.slice(6, 14);
  await deal.getByLabel("Deal name").fill(dealName);
  await deal.getByRole("combobox", { name: "Contact", exact: true }).selectOption({ label: lead + " · " + recipient });
  await deal.getByLabel("Value (USD)").fill("1200");
  await deal.getByLabel("Assigned to").selectOption({ label: "Noah Reed" });
  await deal.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Stage for " + dealName).selectOption({ label: "Qualified" });
  await expect(page.getByRole("status")).toContainText("Deal moved");
  await screenshot(page, "pipeline");

  await navigate(page, "Campaigns");
  await page.getByRole("button", { name: "Run email simulator" }).click();
  const confirmation = page.getByRole("row").filter({ hasText: recipient }).getByRole("link", { name: "Open demo confirmation" });
  await expect(confirmation).toBeVisible();
  const link = await confirmation.getAttribute("href");
  const newsletter = await context.newPage();
  await newsletter.goto(link!);
  await newsletter.getByRole("button", { name: "Confirm subscription" }).click();
  await expect(newsletter.getByRole("heading", { name: "Email preference saved" })).toBeVisible();
  await newsletter.close();
  await page.reload();

  await page.getByRole("button", { name: "Journeys", exact: true }).click();
  await page.locator("article").filter({ has: page.getByRole("heading", { name: "New inquiry follow-up" }) }).getByRole("button", { name: "Open journey" }).click();
  await expect(page.getByLabel("Journey diagram")).toBeVisible();
  await page.getByRole("button", { name: "Enroll contacts", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Enroll contacts" });
  await picker.getByRole("searchbox").fill(recipient);
  await picker.getByRole("checkbox").check();
  await picker.getByRole("button", { name: "Enroll 1 contact" }).click();
  await expect(picker.getByText("1 enrolled", { exact: false })).toBeVisible();
  await picker.getByRole("button", { name: "Close dialog" }).click();
  await screenshot(page, "journey");
  await page.getByRole("button", { name: "Run email simulator" }).click();
  const sent = page.getByRole("row").filter({ hasText: recipient }).filter({ hasText: "Picking this up" });
  await expect(sent.getByText("Simulated", { exact: true })).toBeVisible();
  await sent.getByRole("button", { name: "Simulate reply" }).click();
  await page.getByRole("button", { name: "Reply inbox", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Re: Picking this up/ })).toBeVisible();
  await expect(page.getByText("Human reply", { exact: true }).first()).toBeVisible();
  await page.getByLabel("Reply in this thread").fill("Tuesday works well. I’ll send a meeting time.");
  await page.getByRole("button", { name: "Queue reply" }).click();
  await expect(page.getByRole("status")).toContainText("Reply queued");
  await screenshot(page, "reply-inbox");
  await page.getByRole("button", { name: "Run email simulator" }).click();
  await expect(page.getByRole("row").filter({ hasText: recipient }).filter({ hasText: /Re: Picking this up/ }).getByText("Simulated", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Journeys", exact: true }).click();
  await expect(page.getByText("1 active · 0 finished · 1 stopped", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Broadcasts", exact: true }).click();
  await page.getByRole("button", { name: "Review audience", exact: true }).click();
  await page.getByRole("button", { name: "Preview audience" }).click();
  await expect(page.getByRole("dialog").getByText("No marketing permission", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Eligible", { exact: true }).first()).toBeVisible();
  await screenshot(page, "broadcast");
  await page.getByRole("button", { name: "Close dialog" }).click();

  await page.getByRole("button", { name: "Templates", exact: true }).click();
  await page.getByRole("button", { name: "New template", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New email template" });
  await editor.getByLabel("Template name").fill("Walkthrough " + recipient.slice(6,14));
  await editor.getByLabel("Subject line").fill("Hello {{first_name}}");
  await editor.getByRole("textbox", { name: "Email body" }).fill("Here are the details we discussed.");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Template saved");
  await page.getByRole("button", { name: "Journeys", exact: true }).click();
  const journeyName = "Welcome workflow " + recipient.slice(6, 14);
  await page.getByRole("button", { name: "All journeys" }).click();
  await page.getByRole("button", { name: "New journey", exact: true }).click();
  await page.getByLabel("Journey name").fill(journeyName);
  await page.getByRole("button", { name: "Add step", exact: true }).click();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.locator("article").filter({ has: page.getByRole("heading", { name: journeyName, exact: true }) })
    .getByRole("button", { name: "Open journey" }).click();
  await page.getByRole("button", { name: "Publish and activate" }).click();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
  expect(uncaught).toEqual([]);
});

test("staff cannot approve messages and mobile navigation fits", async ({ page, request, baseURL }) => {
  const unauthorized = await request.post("/api/workspace", {
    headers: { Origin: baseURL! }, data: { action: "demo.tick" },
  });
  expect(unauthorized.status()).toBe(401);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "staff@cedar.example");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await screenshot(page, "today-mobile");
  await page.getByRole("button", { name: "Open navigation", exact: true }).click();
  await navigate(page, "Campaigns");
  await expect(page.getByRole("heading", { name: "Campaigns", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run email simulator" })).toHaveCount(0);
  const signedIn = await page.request.post("/api/workspace", { headers: { Origin: baseURL! }, data: { action: "demo.tick" } });
  expect(signedIn.status()).toBe(403);
  expect((await page.request.get("/api/export/contacts")).status()).toBe(403);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("CSV mapping supports omitted optional columns and excludes duplicates", async ({ page }) => {
  const email = "csv-" + randomUUID().slice(0, 8) + "@cedar.example";
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await navigate(page, "Contacts");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const sheet = page.getByRole("dialog", { name: "Import contacts" });
  await sheet.getByLabel("CSV file").setInputFiles({
    name: "contacts.csv", mimeType: "text/csv", buffer: Buffer.from("Full name,Email address\nMorgan Lee," + email + "\nDuplicate," + email + "\n"),
  });
  await sheet.getByRole("combobox", { name: "name", exact: true }).selectOption({ label: "Full name" });
  await sheet.getByRole("combobox", { name: "email", exact: true }).selectOption({ label: "Email address" });
  await sheet.getByRole("button", { name: "Refresh mapping preview" }).click();
  await expect(sheet.getByText("1 ready to import · 1 skipped")).toBeVisible();
  await screenshot(page, "csv-import");
  await sheet.getByRole("button", { name: "Import ready contacts" }).click();
  await page.getByRole("searchbox").fill(email);
  const imported = page.getByRole("row").filter({ hasText: email });
  await expect(imported).toHaveCount(1);
  await expect(imported.getByText("Not opted in", { exact: true })).toBeVisible();
});

test("a phone-only lead can become a reported deal and export with its custom data", async ({ page }) => {
  test.setTimeout(110_000);
  const name = "Taylor Kim";
  const title = "Showroom consultation";
  const source = "Trade show";
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await navigate(page, "Contacts");
  await page.getByRole("button", { name: "New contact" }).click();
  const form = page.getByRole("dialog", { name: "New contact" });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Phone", { exact: true }).fill("+1 415-555-0180");
  await form.getByRole("combobox", { name: "Owner", exact: true }).selectOption({ label: "Noah Reed" });
  await form.getByLabel("Source", { exact: true }).fill(source);
  await form.getByRole("combobox", { name: "Service interest", exact: true }).selectOption({ label: "Consultation" });
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: name }).getByText("Phone only")).toBeVisible();
  await page.getByRole("button", { name: "Open " + name }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("Consultation", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record email permission" })).toHaveCount(0);
  await screenshot(page, "contact-fields");

  const csv = await page.request.get("/api/export/contacts");
  expect(csv.ok()).toBe(true);
  expect(csv.headers()["content-disposition"]).toContain("sales-crm-contacts.csv");
  const content = await csv.text();
  expect(content).toContain("custom.service_interest");
  expect(content.split(/\r?\n/).find((row) => row.includes(name))).toContain("Consultation");

  await navigate(page, "Leads");
  await page.getByRole("button", { name: "New inquiry" }).click();
  const inquiry = page.getByRole("dialog", { name: "New inquiry" });
  await inquiry.getByRole("combobox", { name: "Contact", exact: true }).selectOption({ label: name + " · +1 415-555-0180" });
  await inquiry.getByLabel("Assigned to").selectOption({ label: "Noah Reed" });
  await inquiry.getByLabel("Source").fill(source);
  await inquiry.getByLabel("Inquiry", { exact: true }).fill("We’d like to book a showroom consultation and discuss the next steps.");
  await inquiry.getByRole("button", { name: "Save", exact: true }).click();
  const card = page.locator("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(card.getByText("Noah Reed")).toBeVisible();
  await screenshot(page, "lead-inbox");
  await card.getByRole("button", { name: "Convert to deal" }).click();
  const conversion = page.getByRole("dialog", { name: "Convert to deal" });
  await conversion.getByLabel("Deal name").fill(title);
  await conversion.getByLabel("Value (USD)").fill("1280");
  await conversion.getByRole("button", { name: "Create deal" }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("combobox", { name: "Inquiry status", exact: true }).selectOption("Converted");
  await card.getByRole("link", { name: "Open deal" }).click();
  const deal = page.getByRole("dialog", { name: "Edit deal" });
  await expect(deal.getByLabel("Deal name")).toHaveValue(title);
  await expect(deal.getByLabel("Assigned to").locator("option:checked")).toHaveText("Noah Reed");
  await deal.getByRole("combobox", { name: "Stage", exact: true }).selectOption({ label: "Won" });
  await deal.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Deal updated");

  await navigate(page, "Reports");
  await page.getByRole("combobox", { name: "Owner", exact: true }).selectOption({ label: "Noah Reed" });
  const line = page.getByRole("row").filter({ hasText: source });
  await expect(line.getByRole("cell", { name: "100%", exact: true })).toBeVisible();
  await expect(page.getByText("1 won · 0 lost", { exact: true })).toBeVisible();
  await screenshot(page, "sales-reports");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("campaign operators can simulate a draft, pause one contact, and inspect results", async ({ page }) => {
  test.setTimeout(95_000);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await navigate(page, "Campaigns");
  await page.getByRole("button", { name: "Journeys", exact: true }).click();
  await page.locator("article").filter({ has: page.getByRole("heading", { name: "New inquiry follow-up", exact: true }) })
    .getByRole("button", { name: "Open journey" }).click();
  await page.getByRole("button", { name: "Preview path", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Preview journey path" });
  await preview.getByRole("combobox", { name: "Contact", exact: true }).selectOption({ label: "Jordan Lee · jordan@fieldnote.example" });
  await preview.getByRole("button", { name: "Simulate path" }).click();
  await expect(preview.getByText("Eligible recipient")).toBeVisible();
  await expect(preview.getByText(/Picking this up, Jordan/)).toBeVisible();
  await expect(preview.getByText(/zero enrollments, emails, or tasks/)).toBeVisible();
  await screenshot(page, "journey-preview");
  await preview.getByRole("button", { name: "Close dialog" }).click();

  await page.getByRole("button", { name: "Enrollment history" }).click();
  const history = page.getByRole("dialog", { name: "Enrollment history" });
  await history.getByRole("searchbox").fill("Jordan Lee");
  await history.getByRole("button", { name: "Load enrollments" }).click();
  const jordan = history.getByRole("row").filter({ hasText: "Jordan Lee" });
  await jordan.getByRole("button", { name: "Pause contact" }).click();
  await expect(jordan.getByText("Paused", { exact: false })).toBeVisible();
  await jordan.getByRole("button", { name: "View log" }).click();
  await expect(history.getByRole("heading", { name: "Run log" })).toBeVisible();
  await expect(history.getByText("Staff action", { exact: true })).toBeVisible();
  await screenshot(page, "enrollment-history");
  await jordan.getByRole("button", { name: "Resume contact" }).click();
  await expect(jordan.getByRole("button", { name: "Pause contact" })).toBeVisible();
  await history.getByRole("button", { name: "Close dialog" }).click();

  await page.getByRole("button", { name: "View results" }).click();
  const results = page.getByRole("dialog", { name: "Campaign results" });
  await results.getByRole("button", { name: "Load campaign results" }).click();
  await expect(results.getByText("Provider accepted")).toBeVisible();
  await expect(results.getByText(/Engagement coverage is unavailable/)).toBeVisible();
  await expect(results.getByRole("row").filter({ hasText: "Jordan Lee" }).getByText("Simulated", { exact: true })).toBeVisible();
  await screenshot(page, "campaign-results");
});

test("public inquiry acknowledgement gives consistent guidance on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const guidance = page.getByText("If confirmation is needed, look for a separate email in your inbox.");
  for (const email of ["public-"+randomUUID().slice(0,8)+"@cedar.example", "jordan@fieldnote.example"]) {
    await page.goto("/inquiry");
    await page.getByLabel("Your name").fill("Inquiry visitor");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("How can we help?").fill("Please contact me.");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Send inquiry" }).click();
    await expect(page.getByRole("heading", { name: "Thanks for reaching out" })).toBeVisible();
    await expect(guidance).toBeVisible();
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await screenshot(page, "inquiry-acknowledgement-mobile");
});

test("consent date validation keeps the mobile permission form open", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.goto("/workspace/contacts");
  await page.getByRole("button", { name: "New contact" }).click();
  const contact = page.getByRole("dialog", { name: "New contact" });
  const suffix = randomUUID().slice(0,8);
  const name = "Permission fixture " + suffix;
  await contact.getByLabel("Name", { exact: true }).fill(name);
  await contact.getByLabel("Email", { exact: true }).fill("permission-"+suffix+"@cedar.example");
  await contact.getByRole("button", { name: "Save", exact: true }).click();
  await expect(contact).not.toBeVisible();
  await page.getByRole("button", { name: "Open " + name }).click();
  const openPermission = () => page.getByRole("button", { name: "Record email permission" }).click();
  const dialog = page.getByRole("dialog", { name: "Record email permission" });
  await openPermission();
  const date = await dialog.getByLabel("Date provided").inputValue();
  await dialog.getByRole("combobox", { name: "Permission", exact: true }).selectOption("no");
  await dialog.getByLabel("Source or evidence").fill("Synthetic withdrawal");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await openPermission();
  await dialog.getByRole("combobox", { name: "Permission", exact: true }).selectOption("yes");
  await dialog.getByLabel("Source or evidence").fill("Synthetic date-only evidence");
  await dialog.getByLabel("Date provided").fill(date);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Use permission dated after the latest withdrawal, or ask the contact to confirm again.");
  await expect(dialog.getByLabel("Source or evidence")).toHaveValue("Synthetic date-only evidence");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await screenshot(page, "consent-date-validation-mobile");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByText("Not opted in", { exact: true })).toBeVisible();
});
