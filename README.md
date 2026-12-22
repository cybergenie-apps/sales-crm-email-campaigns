# Sales CRM: Small Business CRM with Email Campaigns

Sales CRM is for small teams that want one workspace for incoming leads, contacts and companies, deal pipelines, tasks and opt-in email. Capture and qualify inquiries, forecast deals, build branching drip campaigns, approve targeted broadcasts, handle replies and track delivery. It can cover the lead-to-deal workflow teams buy Pipedrive for and the opted-in follow-up workflows they might use HubSpot for.

Each installation serves one business and campaign email requires explicit marketing permission. Try the local demo with fictional records and simulated email. The hosted setup uses Vercel and Supabase, with Resend for live email and threaded replies. Sales CRM is source-available under Elastic License 2.0.

[Sales CRM product and managed setup](https://getcybergenie.com/systems/sales-crm/) · [Features and screenshots](docs/features.md) · [Compare alternatives](docs/comparison.md) · [Setup](docs/setup.md) · [Contribute](CONTRIBUTING.md) · [Elastic License 2.0](LICENSE)

## Set up with a coding agent

Point Codex, Claude Cowork, or another coding agent to [this GitHub repository](https://github.com/cybergenie-apps/sales-crm-email-campaigns), or paste one of the prompts below. Each prompt includes the repo URL.

### Run it locally

> Use the GitHub repo at https://github.com/cybergenie-apps/sales-crm-email-campaigns. Read `AGENTS.md` and follow **Run it locally** in `docs/setup.md`. Check that Node 24 and Docker are ready, start the seeded local demo, and run the local checks. Use fictional data and simulated integrations. Show me the local URL, how to sign in, and one workflow I can try.

The [local demo](docs/setup.md#run-it-locally) runs on your computer and needs no cloud accounts.

<a name="run-it-locally-or-deploy-it"></a>

<a name="deploy-it"></a>

### Deploy it to the cloud

> Use the GitHub repo at https://github.com/cybergenie-apps/sales-crm-email-campaigns. Read `AGENTS.md` and follow **Deploy to the cloud** in `docs/setup.md`. Walk me through setting up Vercel for hosting and Supabase for the database and sign-in. Set up Resend if I want to send campaigns or handle email replies. Add Google sign-in only if I ask for it. Have me enter secrets directly in the provider settings. Verify sign-in and the main workflow with test data. Keep email disabled until I approve a provider test.

Vercel and Supabase run the hosted CRM. Add Resend for campaign email and replies, and Google OAuth if you want Google sign-in. You may need to create cloud accounts and enter credentials yourself. [Cloud setup guide](docs/setup.md#deploy-to-the-cloud)

| Service | When you need it and what the free tier covers |
| --- | --- |
| Supabase | Required for your database and sign-in. Free includes 500 MB of database space, 50,000 monthly active users, 5 GB of uncached egress and up to two active Free projects. Low-activity projects can pause after seven days. [Supabase plans](https://supabase.com/pricing) |
| Vercel | The documented host. Use Pro or Enterprise for the included five-minute cron schedule. An eligible personal, noncommercial evaluation can use Hobby with the [daily schedule](docs/setup.md#daily-scheduling-on-vercel-hobby). Hobby includes 1 million function invocations. [Hobby](https://vercel.com/docs/plans/hobby) · [Cron limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) |
| Resend and a domain | Required for live sends and replies. Configure DNS for a sender you control. Free allows 100 emails/day and 3,000/month. Received replies count toward the quota too. [Resend plans](https://resend.com/pricing?product=transactional) |
| Google OAuth | Optional for Google sign-in. Create an OAuth client in your Google Cloud project. Access follows its consent settings and the app’s user permissions. [Configuration](https://supabase.com/docs/guides/auth/social-login/auth-google) |

## Common questions

### Can I run a CRM with email drip campaigns and a reply inbox?

Yes. Sales CRM supports branching opt-in email journeys, segmented broadcasts, a reply inbox, and delivery reporting. Configure Resend for live sending and replies. [See the workflow and screenshots](docs/features.md#build-and-preview-a-drip-journey).

### Can I try it without cloud accounts?

Yes. Run the seeded demo with Node 24, npm, and Docker. It uses fictional data and simulated integrations. [Local setup](docs/setup.md#run-it-locally)

### What do I need to self-host it?

The hosted setup uses Vercel and Supabase. Resend is needed for live CRM email and replies. The CRM can run with email disabled. You can run and modify the app for your own business with no software license fee under [Elastic License 2.0](LICENSE), subject to its restrictions on providing the software to others as a hosted or managed service. Hosting and provider fees may apply. [Cloud setup and account requirements](docs/setup.md#deploy-to-the-cloud)

## Managed software by Cyber Genie

Visit [Sales CRM by Cyber Genie](https://getcybergenie.com/systems/sales-crm/) for product details and managed setup.
