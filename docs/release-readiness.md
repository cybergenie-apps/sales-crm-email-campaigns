# Sales CRM release verification

Sales CRM is distributed under [Elastic License 2.0](../LICENSE). An owner can use and modify the software for their own business. Read the license for the restrictions on offering the software as a hosted service.

## Verify a candidate

| Gate | What to verify |
| --- | --- |
| Build and dependencies | On Node 24, run npm ci, npm run check, and npm audit. CI runs lint, type checks, unit tests and an optimized production build. |
| Database and upgrade | Run npm run demo:setup followed by npm run test:db on a fresh local stack. When upgrading, apply the new SQL to a copy of populated data. Verify consent, inquiry history, deal records, and the data behind delivery counts. Older closed deals have no inferred close date. Older tracking coverage and opt-out attribution remain unknown unless the application recorded them. |
| Browser | Reset the local synthetic fixture. Run npm run test:e2e to exercise sign-in and roles, cold and direct navigations, intake, conversion, contact import and export, pipeline, reports, journey preview and enrollment controls, broadcast, and simulation of reply and stop-on-reply. |
| Data and access | Verify .env.local is ignored, no secret material or real customer data is present in tracked files or artifacts, and the database uses the restricted runtime role. Browser requests use authenticated member access. Public form and provider routes use their own rate limit or signed authentication. |
| Self-hosting | Follow [Setup](setup.md) using a clean checkout. Verify the app starts with email disabled. Secure the exact app origin, session redirect and server credentials. Provision Supabase Auth users and their workspace membership. |
| Live email | With approved test recipients, verify sender domain, scheduled worker and webhook authentication, delivery, inbound and threaded reply, suppression and unsubscribe. Explicitly review sending access, confirmation copy and the mailing address before approving a campaign. |
| Public release | Review the chosen commit, license and reachable Git author/committer metadata. Confirm the visibility decision with the owner. After approval, verify the public repo signed out and only then add a link to the marketing site. |

The local demo and CI use synthetic data and the simulator. A deployment can serve the CRM while provider sending stays disabled. A deployment intended to send real email needs its own approved Resend test. Treat code verification, email activation and public repository release as separate decisions.

## Upgrade and recover

1. Back up the target Supabase database. Verify the destination project and make a restore point before applying migrations.
2. Stop dispatch while deploying a schema or application change by setting EMAIL_MODE=disabled. Review any provider messages already in flight.
3. Apply the migrations and deploy the matching commit. Recheck Auth, crawl the main workspace screens, and run the email smoke test on approved addresses before reenabling dispatch.
4. If you must roll back, keep dispatch disabled. Restore a verified database backup into an isolated project before switching the runtime connection and application revision. Reconcile provider acceptances and replies that took place after the backup before attempting another send.

Report vulnerabilities following the [security instructions](../SECURITY.md).
