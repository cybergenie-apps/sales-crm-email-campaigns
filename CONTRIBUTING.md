# Contribute to Sales CRM

Bug reports, feature requests, and pull requests are welcome. Search [existing issues](https://github.com/cybergenie-apps/sales-crm-email-campaigns/issues) before opening a new one. Use the issue templates to describe how to reproduce the behavior or which workflow you would like supported.

1. Set up the [local demo](docs/setup.md) and reproduce the idea with synthetic records.
2. Open an issue for a change that affects the database schema, permissions, or campaign delivery. Explain the scenario and the outcome you need.
3. Branch from `main` and open a focused PR. Include functional tests for changed behavior and screenshots for visible changes. Run `npm run check`, `npm run test:db`, and `npm run test:e2e`.
4. Keep secrets, real contact data, and mail payloads out of issues, screenshots, commits, and test fixtures. Contributions are distributed under [Elastic License 2.0](LICENSE).
