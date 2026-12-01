# Work on Sales CRM

Use Node 24 and npm. Read [Setup](docs/setup.md) before running the app. For development and screenshots, use npm run demo:setup, the local Supabase stack and synthetic contacts. Run npm run check, npm run test:db, and npm run test:e2e before suggesting a release.

Use a separate Supabase project, Vercel deployment and Resend sender per business. Never print secrets or put production records in fixtures. Keep email disabled outside an explicitly approved provider test. Activation, enrollment and sending are distinct actions. Demo mode only runs on loopback and uses simulated provider calls.

Keep the workspace API role checks and separate migration and runtime identities. Preserve queue idempotency, permission and suppression checks, published versions and delivery provenance. New reports should identify unknown historical coverage. See [Release verification](docs/release-readiness.md) for the full check.
