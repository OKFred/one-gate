# D1 / SQLite to PostgreSQL import rehearsal

This tool imports a sealed private snapshot into a new or genuinely empty
`one_gate_*` schema. It never merges or overwrites existing business rows and
does not acquire a production writer freeze. Freeze every source writer and
record that release decision separately before taking the final snapshot.

Run the Node.js LTS release in the root .nvmrc. Keep the source, environment file and every output
directory outside the checkout; symbolic links and junctions are refused.
`DATABASE_URL` and optional `PG_SSL_CA_FILE` come from the private environment.
Remote PostgreSQL connections always verify TLS.

From the repository root, preflight a private Wrangler SQL export:

```sh
pnpm exec tsx --env-file=C:/private/import.env tooling/backend/postgresql/import-d1.ts --source-sql=C:/private/export.sql --archive=C:/private/rehearsal-check --schema=one_gate_rehearsal
```

Alternatively, use `--source=C:/private/snapshot.sqlite` for a closed SQLite
backup without WAL/journal sidecars. A live application database is not a sealed
backup. The SQL input is materialized only into isolated SQLite with extensions,
ATTACH, external file functions and unsafe PRAGMAs disabled. Source SQL is never
sent to PostgreSQL.

Preflight creates the private archive and reads PostgreSQL without changing it.
It validates all registered business tables/columns and values, and examines
existing destination contents. It cannot prove target constraints will accept
every row until the transactional apply. Each invocation requires a new archive
directory. Apply explicitly after reviewing the private preflight report:

```sh
pnpm exec tsx --env-file=C:/private/import.env tooling/backend/postgresql/import-d1.ts --source-sql=C:/private/export.sql --archive=C:/private/rehearsal-apply --schema=one_gate_rehearsal --apply
```

The package alias `pnpm run db:import:d1` uses the same flags when the private
environment is already loaded. An administrator may precreate the empty target
schema and grant the application role `USAGE, CREATE`; database-wide schema
creation permission is then unnecessary. The tool requires ownership of existing
target objects and the complete, genuine migration ledger. New/empty namespaces
receive the committed migrations inside the import transaction; only metadata
seed rows created in that same transaction are cleared before copying the
snapshot. Existing destination rows are never cleared.

Table and column identifiers come from the committed PG registry. Missing or
additional business columns/tables stop the import. Known SQLite/D1 platform
tables are archived rather than copied into business tables. A reviewed retired
or platform table can be classified explicitly with repeated
`--archive-table=retired_table_name` flags. This is not permission to omit an
active business table. Source views/triggers require separate review and are
refused. Runtime lease/job-execution tables and the PG write guard are never
imported from D1.

The archive contains the original SQL when applicable, `snapshot.sqlite`, full
schema metadata, private normalized business row files, platform row archives,
and count/hash manifests. Nothing containing row values, ciphertext, credentials
or provider identifiers is printed. Keep the archive private and encrypted under
the release's backup policy.

Apply locks the destination, copies parameterized batches, preserves IDs/nulls/
ciphertext/UTC values, and validates all table counts and canonical row hashes.
Booleans accept only 0/1; unsafe integers, invalid JSON, non-finite floats, NULs
and invalid UTF-8 are refused. JSONB values are compared semantically with sorted
object keys; JSON-mode TEXT and ordinary TEXT retain their original strings.
SQLite sequence high-water marks include deleted IDs. PG sequence restarts are
transactional, so failures roll back both copied rows and sequence changes.

An identical business snapshot plus identical sequence state returns
`already_imported`. Changed destination rows or sequence state are refused;
the tool does not retry writes, repair rows or insert an import completion row
into the migration ledger.

`verification.json` records verification before COMMIT. A successful stdout
receipt reports the actual completed transaction. Filesystem receipt finalization
cannot be atomic with a database COMMIT: `committed: true` and
`receiptFinalized: false` after success mean the database committed but the final
private receipt could not be saved. Do not assume rollback; rerun verification
using a new archive directory. A connection loss during COMMIT also requires
inspection through a fresh preflight, not automatic replay of writes.

## Reviewed legacy global mail snapshot

One historical source shape has none of `scope`, `tenant_id`, or `user_id` in
either `mail_account` or `mail_template`. The importer deliberately refuses this
shape. For an explicitly approved private rehearsal copy, the verified legacy
global-mail meaning is `scope = 'sys'`, `tenant_id = NULL`, `user_id = NULL`.

Before this one-off conversion, require exactly those six missing columns, no
other column differences, and no partially upgraded table. Preserve the original
SQL and materialized SQLite file. Save the fixed six `ALTER TABLE` statements,
original/copy file hashes, table counts, and unchanged hashes of every row's
existing fields in private evidence outside the checkout. Add only these columns
to a new SQLite copy, verify integrity, close it, then pass that sealed copy with
`--source` through the unchanged strict preflight and apply checks. The importer
does not perform this conversion or infer any other missing field.

A successful local copy and its subsequent cleanup establish rehearsal evidence.
They do not establish a production writer freeze, production import, or runtime
cutover.
