# Workflows in Sales CRM

Sales CRM serves one small-business workspace with an owner, managers, and staff. Take an inquiry through a deal and keep follow-up in the same workspace.

## Contents

- [Feature overview](#feature-overview)
- [Work the daily queue](#work-the-daily-queue)
- [Qualify an inquiry and open a deal](#qualify-an-inquiry-and-open-a-deal)
- [Customize records and move data](#customize-records-and-move-data)
- [Review sales performance](#review-sales-performance)
- [Build and preview a drip journey](#build-and-preview-a-drip-journey)
- [Diagnose an enrollment and handle a reply](#diagnose-an-enrollment-and-handle-a-reply)
- [Approve a broadcast and measure outcomes](#approve-a-broadcast-and-measure-outcomes)
- [Supported features](#supported-features)

## Feature overview

- **Capture and qualify leads**. Accept website inquiries, track owners and sources, and convert a lead to a linked deal.
- **Run a sales pipeline**. Manage people, companies, tasks, custom fields, pipeline stages, and date and owner-filtered forecasts.
- **Follow up by email**. Build and simulate drip journeys, approve segmented broadcasts, handle replies and review delivery and engagement.

## Work the daily queue

**Today** shows due tasks, open deal value, and new contacts. Create or complete a task, categorize it as a call, meeting, email, or to-do, and assign it to a teammate. Link tasks to contacts or deals. Open a contact’s activity timeline to see inquiries, notes, work, and email. Log calls, meetings, or emails that happened outside the CRM.

![Today dashboard](screenshots/today.png)

[View the mobile dashboard](screenshots/today-mobile.png)

## Qualify an inquiry and open a deal

Share the public inquiry form URL on your website. A submission creates or matches a contact by email, saves the inquiry, and creates a follow-up task. Marketing permission is optional and has a separate confirmation.

![Public inquiry form](screenshots/inquiry.png)

Open **Leads**. Sort through inquiries by status or owner, record a call or referral, and assign follow-up. Convert a qualified inquiry into a deal while keeping its contact, source, and follow-up. A converted inquiry stays linked to that deal. Closing an inquiry completes its open follow-up. Reopening it creates a new follow-up and preserves the old one.

![Lead inbox with new and working inquiries](screenshots/lead-inbox.png)

In **Pipeline**, drag a card between stages or use its Stage selector. The list view shows owners, expected close dates and values. Under **Edit stages**, managers can set win probabilities and arrange stages. Record why a deal was lost when updating it.

![Deal board with opportunities at different stages](screenshots/pipeline.png)

## Customize records and move data

Create a contact with an email address or a phone number. Assign an owner and record the source. Workspace owners can add text, number, date, yes/no, or single-choice fields for contacts, companies and deals in **Settings → Custom fields**. Managers can assign contacts or apply tags in bulk. When merging duplicates, select the identity to keep. Prior activity stays available and permission remains tied to each original address.

![Phone-only contact with a custom service interest](screenshots/contact-fields.png)

Under **Contacts → Import CSV**, map a name and an email address or phone number. Include sources, tags, an existing company name and custom values where applicable. A header such as **custom.service_interest** maps directly to its field. Preview the rows first. Matching emails and phone-only duplicates are skipped. Semicolons or pipes separate tags in a CSV cell. Imported contacts enter without marketing permission. Record verified permission and its source separately.

![CSV mapping preview with one ready contact and a duplicate](screenshots/csv-import.png)

Owners and managers can export CSV from Contacts, Companies, Leads, Pipeline or Tasks. Use **Save segment** to filter contacts by status, required tags, excluded tags, owner, source or a custom-field value. An active journey uses the filter pinned at publication. Changing a saved segment affects future published versions.

## Review sales performance

In **Reports**, filter by owner and dates to see the current pipeline, recorded wins and losses, conversion by inquiry source, and a forecast weighted by stage probability. Older closed deals with no recorded close date are identified separately. Conversion groups inquiries by the date they came in and uses their current outcome.

![Sales report showing source conversion, outcomes, and expected value](screenshots/sales-reports.png)

## Build and preview a drip journey

1. In **Campaigns → Templates**, compose an email with headings, lists, links and merge fields. Use **custom.field_key** inside double braces to insert a contact’s custom value. Preview with a contact or queue a test to an approved address.
2. In **Journeys**, connect email, task, delay, Yes/No, event wait and End steps. Use manual entry or enroll on a new segment match, confirmed opt-in, tag addition or change in deal stage. A wait checks for a CRM event or a tracked click from that enrollment and branches when the event arrives or the wait times out. Delays use whole local calendar days. A goal can stop a run when a contact has a tag or a deal reaches a stage.
3. Select **Preview path** to see what the draft would do for a contact. Choose either path for event waits. The preview estimates timing at the current sending window and does not create enrollments, tasks or mail.
4. Save the draft and publish it with owner or manager access. Publishing a change affects future runs. Existing runs keep their pinned graph and templates. Copy useful journeys, templates or broadcasts as drafts.

![Visual journey editor with delay and two emails](screenshots/journey.png)

![Draft simulation with example subjects and timing](screenshots/journey-preview.png)

## Diagnose an enrollment and handle a reply

In a published journey, open **Enrollment history**. Search by contact, view the current step and pinned version, and inspect the run log. Managers can pause, resume or stop a contact. Version history before execution logging was added stays available by enrollment and version. Step-by-step logs begin when events are recorded by this release.

![Enrollment history with a paused contact and run log](screenshots/enrollment-history.png)

In the demo, enroll an opted-in contact into **New inquiry follow-up**, run the simulator and choose **Simulate reply** on the email in **Delivery**. A matched human reply stops follow-up for that enrollment. Recognized automated replies leave it active. Ambiguous replies land in **Reply inbox** for review and can hold the sequence. Staff can send a plain-text response in the same thread for a verified current address.

![Reply inbox after a simulated response](screenshots/reply-inbox.png)

## Approve a broadcast and measure outcomes

Under **Campaigns → Broadcasts**, choose a segment and template. Open **Review audience** to preview eligible and excluded contacts and select a sending time in the business’s time zone. Approval freezes the list and template. The worker rechecks the recipient, consent and suppression before sending. Journeys and broadcasts share the sending window and allow one campaign email per address each local day. Resend plan limits and queue processing affect actual send times.

![Broadcast audience preview with an excluded contact](screenshots/broadcast.png)

Open **View results** for a journey or broadcast. See provider acceptance, confirmed delivery, bounces, attributed opt-outs, replies, and the latest 100 messages. The report shows how many confirmed deliveries were tracked when sent. Opens and clicks reflect observed provider events. Simulated messages have their own status. Older tracking coverage is shown as unknown.

![Campaign results with simulated sends and no claimed provider delivery](screenshots/campaign-results.png)

See the [comparison with other tools](comparison.md), [self-hosting setup](setup.md) and [release verification](release-readiness.md).

## Supported features

- **Leads and pipeline**. Public inquiry form with duplicate-safe capture and separate opt-in, lead inbox with manual intake and assignment, close and reopen leads, linked deal conversion, one configurable board and list, stage probabilities, expected close dates and win or loss reasons.
- **Records and team work**. Contact and company associations, phone-only contacts, contact ownership and sources, activity timelines, notes and manual communication logs, linked tasks by type and assignee, daily queue, typed custom fields, batch tags and assignment, duplicate merges with address-level consent history.
- **Data and reports**. Mapped contact CSV preview and duplicate skip, owner/manager CSV exports for contacts, companies, inquiries, deals and tasks, reusable segments with tags, status, owner, source and custom fields, sales conversion by source, losses, win rates and weighted forecast.
- **Templates and automation**. Rich-text and merge fields, contact preview and controlled template tests, visual journeys with emails, tasks, calendar-day delays, branching, CRM event or tracked click waits and exit goals, manual and event-based triggers, draft copies, pinned published journeys and templates, per-contact history, pause, resume and stop.
- **Broadcasts and replies**. Audience preview and exclusions, scheduled approval and frozen audience, shared business-local sending window and one campaign email per address per day, consent and unsubscribe checks, suppression, matched same-thread replies and review inbox, human-reply stops and automated-reply detection.
- **Delivery and administration**. Resend outbound and inbound webhooks, retry-safe queue and delivery review, accepted versus delivered status, bounces and complaints, opt-outs, observed opens and clicks when configured, historical coverage labels, owner/manager/staff permissions, Supabase login and optional Google sign-in.
- **Testing and portability**. Seeded local demo with simulated delivery, inbound replies and engagement events, workspace data exports and database backup and restore guidance.
