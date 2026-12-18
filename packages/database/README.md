# Database package

This package owns PostgreSQL migrations, Drizzle schema/types, database connection
creation, repositories, and transaction helpers.

Do not let database row types escape into domain or HTTP contracts. Map rows to domain types at this boundary. The schema implements the entities and invariants in [the domain reference](../../docs/DOMAIN.md), including unique idempotency keys and append-only scan-attempt metadata.

Schema changes normally use forward-only SQL migrations managed by `node-pg-migrate`. Keep
the Drizzle schema synchronized with every migration and never use schema push in
shared environments. See ADR-0003 for the decision and tradeoffs.

From the repository root:

```bash
npm run db:migrate
npm run db:migration:create -- descriptive-name
npm run test:database
```

The commands use `DATABASE_URL` from the process environment, falling back to
the repository's ignored `.env` file for local development. Database integration
tests are intentionally separate from `npm run check`, so CI does not need a
PostgreSQL service for unit and static checks.

Scan submission and outbox insertion are one transaction. The worker calls the
outbox dispatch helper, which locks one available row, invokes the queue adapter,
and records either publication or a bounded exponential retry delay.

Analysis deliveries are append-only audit rows keyed by logical scan attempt and
BullMQ delivery number. Ranked candidates reference the successful delivery. The
status projection maps persistence rows into the public polling contract without
exposing provider response IDs or storage identifiers.

Reviewed confirmation first commits scan-owned audit data and an outbox event.
The core consumer creates/reuses album and release rows, applies library/copy
changes, and records its dedupe receipt and completion event in a separate core
transaction. Scan then projects completion. See
[ADR-0028](../../docs/decisions/0028-async-scan-confirmation.md).

Scan and core use separate schemas and least-privilege runtime roles in one
PostgreSQL deployment. Migration access uses `DATABASE_URL`; runtime repositories
use `SCAN_DATABASE_URL` / `CORE_DATABASE_URL` role-scoped handles. Cross-schema
runtime grants and foreign keys were removed in 021/022 (ADR-0030). Most migrations
are forward-only; the exceptional 021/022 down path requires the
[rollback runbook](../../docs/operations/database-rollback.md).
