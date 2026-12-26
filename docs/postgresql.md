# PostgreSQL deployment

PostgreSQL is an optional backend. D1 and SQLite remain supported. Select one
backend for a deployment; PostgreSQL never falls back to a SQLite database.

The adapter depends on PostgreSQL and Drizzle/pg, with no Supabase-specific
business logic. Hosted Supabase is this iteration's validation environment.
Self-hosted Supabase, another PostgreSQL provider, or private network/Tunnel
connectivity can be considered later through deployment configuration. This
iteration does not implement Zero Trust, Tunnel ingress or Worker-specific
network access policies.

The [PostgreSQL route registry](../apps/api/src/postgresql-capabilities.ts)
lists supported domains and actions. Requests outside that scope receive HTTP
501 with `POSTGRESQL_CAPABILITY_UNAVAILABLE`. Machine tokens are restricted to
asset mapping and telemetry. Normal permission and tenant checks still apply.
For coordinated Node and Worker updates, follow the
[controlled release procedure](controlled-release.md).

## Database initialization

Use PostgreSQL 17 or later. Prepare a dedicated application schema and account
with schema `USAGE, CREATE`, object ownership for migrations and ordinary DML
permissions. No database-wide `CREATE`, role administration, superuser or
`BYPASSRLS` privilege is needed. Keep the schema outside Supabase's exposed
Data API schemas; access control is enforced by One Gate's backend, with
explicit tenant predicates in database writes.

An administrator can bootstrap a fresh namespace with:

```sql
CREATE SCHEMA one_gate_validation;
REVOKE ALL ON SCHEMA one_gate_validation FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA one_gate_validation TO one_gate_validation;
```

Create the matching login separately. Keep credentials in a private file
outside the checkout, for example:

```dotenv
DATABASE_URL=postgresql://APPLICATION_USER:PERCENT_ENCODED_PASSWORD@DATABASE_HOST:5432/postgres
PG_SCHEMA=one_gate_validation
PG_SSL_CA_FILE=C:/private/postgresql-ca.crt
```

Remote Node connections and schema tools always verify TLS. Supply the provider's
root CA when needed; do not disable certificate verification. A Supabase
**Session pooler** connection supports an IPv4-only development machine. The
Supabase account name through this pooler includes the project reference.

From the repository root, inspect the migration and seed status before applying changes:

```sh
pnpm run db:generate:postgresql
pnpm exec tsx --tsconfig tsconfig.backend.json --env-file=C:/private/postgresql.env tooling/backend/postgresql/migrate.ts
pnpm exec tsx --tsconfig tsconfig.backend.json --env-file=C:/private/postgresql.env tooling/backend/postgresql/migrate.ts --apply
pnpm exec tsx --tsconfig tsconfig.backend.json --env-file=C:/private/postgresql.env tooling/backend/postgresql/seed.ts
pnpm exec tsx --tsconfig tsconfig.backend.json --env-file=C:/private/postgresql.env tooling/backend/postgresql/seed.ts --apply
```

The migration requires an explicit schema, applies DDL and its marker in one
transaction, rejects unmarked existing tables, and checks migration and schema
fingerprints on repeated execution. `db:generate:postgresql --write` updates
fresh-database DDL only; existing databases require a new numbered migration.

The seed inserts missing metadata without deleting custom rows or overwriting
existing accounts, passwords, disabled states or translations. To bootstrap
the first administrator, add `PG_SEED_ADMIN_USERNAME` and
`PG_SEED_ADMIN_PASSWORD` to the private file and run seed with both `--apply`
and `--create-admin`. Use a nonblank single-line username up to 100 characters
and a nonblank password of 12–75 printable ASCII characters. The browser
uses `btoa` and the API accepts up to 100 Base64 characters. Remove both
bootstrap values after use. Administrator creation is never implicit.
Do not run the SQLite `db:init` command against
an existing PostgreSQL database.

## Personal Node instance

Use a separate local database and account. Set `ONE_GATE_PROFILE=personal`
and `PG_SCHEMA=one_gate_personal` in both the private seed environment and
the Node runtime environment. Use independent JWT, encryption and TOTP
secrets. Run the migration and seed previews above before applying each
step. The first administrator still requires the explicit `--create-admin`
option and private bootstrap credentials.

The personal seed includes Swarm, object storage, mobile devices, RPA and
MQTT menus and permissions. It creates the versioned TOTP state table in
`one_gate_personal_auth` in the same transaction as the seed. If the
migration account lacks database-wide schema creation rights, have the
database administrator prepare both schemas in the new database first.
For an application role named `one_gate_personal`, use the following SQL.

```sql
CREATE SCHEMA one_gate_personal AUTHORIZATION one_gate_personal;
CREATE SCHEMA one_gate_personal_auth AUTHORIZATION one_gate_personal;
REVOKE ALL ON SCHEMA one_gate_personal, one_gate_personal_auth FROM PUBLIC;
```

Back up and restore the two schemas together. A separate runtime role needs
schema usage and SELECT, INSERT, UPDATE and DELETE on the TOTP state table.
Readiness fails if the table or these privileges are missing. After a
restore keep access closed until the previous login window has expired,
then verify a new password and TOTP login from a fresh browser with WAN
access blocked. Confirm that reusing the same code is rejected after
restarting Node. The public profile keeps its existing coordination service.

## Node.js

Add `DATABASE_BACKEND=postgresql` to the private runtime environment alongside
the connection settings and existing JWT/TOTP/master keys. Start the ordinary
Node entry point. It uses a bounded `pg.Pool`. In a hybrid deployment the Worker owns
background execution by default. See the [ownership and handover rules](hybrid-ha.md).
Requests use independent transaction scopes and a transaction-local schema search path.

The first release serializes critical writes with one application-owned guard
row. Permissions and business references are rechecked after obtaining that
lock. This deliberately favors consistency over maximum write throughput.
Configuration primary-flag changes and their following writes share one
transaction. Logs and the application's existing permission-cache invalidation
remain in use.

## Cloudflare Workers

Use `apps/api/wrangler.postgresql.jsonc` with Hyperdrive, KV, R2, AI and the
existing coordination Worker and Durable Object bindings. The template has no D1
binding. Replace placeholder IDs and configure the listed secrets in your deployment
environment.

Create a Hyperdrive configuration with **query caching disabled** and a
Supabase **direct database endpoint** as its origin. Avoid chaining Hyperdrive
with the Supabase transaction pooler. Keep application and deployment
credentials out of the committed configuration.

```sh
# From the repository root, supply the local connection through your private shell.
# CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=<private local database URL>
pnpm run worker:dev:postgresql
pnpm run worker:types:postgresql
pnpm --dir apps/api exec wrangler deploy --config wrangler.postgresql.jsonc --dry-run
```

Each fetch or scheduled event creates and closes its own `pg.Client`; clients
are never shared between Worker requests. Started transactions and registered
request background tasks finish before the connection closes. The same client
serializes transaction boundaries. Every repository uses the same PostgreSQL
database for identity, tenant membership and assets.

Local Hyperdrive bindings connect directly to the configured database and do
not exercise Cloudflare's remote pooling or query cache. Local workerd success,
Supabase database success and remote Hyperdrive acceptance are separate checks.

## Verification

The PostgreSQL test harness only resets freshly created schemas on a loopback
database. It refuses remote URLs, including Supabase. Set a private
`ONE_GATE_TEST_POSTGRES_URL` and run from the repository root:

```sh
pnpm test:postgresql
```

This configuration requires the URL, uses one test worker and allows longer
database integration timeouts. Public CI provisions its own disposable
PostgreSQL 17 service and never connects to a deployment database.

Provider references: [Cloudflare Drizzle/pg integration](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm/),
[Hyperdrive local development](https://developers.cloudflare.com/hyperdrive/configuration/local-development/),
[Supabase connection methods](https://supabase.com/docs/guides/database/connecting-to-postgres),
[Supabase roles and permissions](https://supabase.com/docs/guides/database/postgres/roles).
