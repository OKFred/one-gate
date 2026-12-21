# One Gate backend

[中文](README_zh_CN.md) · [Project setup](../../README.md) · [Deployment](../deployment.md)

This pnpm workspace contains the Hono host in `apps/api/` and the shared
`core`, `admin`, `enterprise` and `personal` packages under `packages/`.
Node.js supports SQLite and Workers support D1. Both runtimes also support
PostgreSQL. Use Node.js 26.15.1 and pnpm 12.29.0 from the repository root.

Follow the root README to create private local configuration and initialize a
new database. Load `apps/api/.dev.vars` when initializing a fresh local SQLite database.

```sh
pnpm run db:init node --env=.dev.vars
pnpm dev:api
```

## Root commands

- `pnpm build:api`: build the Node host.
- `pnpm worker:dev`: run Wrangler development; review bindings before enabling remote access.
- `pnpm worker:types`: regenerate types from `apps/api/wrangler.jsonc`.
- `pnpm db:migrate:worker:local`: apply versioned migrations to local D1.
- `pnpm db:check:worker:local`: verify the local D1 schema contract.

Run `pnpm test:node`, `pnpm test:workers` and `pnpm test:postgresql` with isolated test environments. Public CI documents the complete reproducible test configuration.
Do not use a production database or real credentials for unit tests.

Existing databases require their migration procedure, not fresh initialization.
See [database migration commands](../database-migrations.md); the untracked
`db:init node migration` replay is retired. PostgreSQL has a separate migration path.
Production deployment is managed separately from public CI.
