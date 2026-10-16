# Live harness run — 2026-10-16T15:07:50.787Z

## Compaction + title
- summary:

**Goal**
- Choose and set up the database, backups, and non-repeating GST invoice numbers for a billing app.

**Facts & numbers**
- One shop; about 200 invoices/day; already using Cloudflare Workers.
- Proposed invoice format: `INV/2026-27/0001`.

**Decisions**
- Use Cloudflare D1; owner agreed. At this volume, D1 is sufficient.

**Open threads**
- Backup approach suggested: nightly `wrangler d1 export` via Cron Trigger to R2, retaining 30 days; implementation not confirmed.
- Invoice numbering approach suggested: update a per-financial-year counter row in the same transaction; implementation not confirmed.
- title: Supabase vs Cloudflare D1 for Billing

## Calls and spend
- compaction: 1 calls, avg 5065 ms, $0.00018
- title: 1 calls, avg 1822 ms, $0.00005
- total: $0.0002
