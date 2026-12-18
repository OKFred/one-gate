# Hybrid Node / Worker deployment

This work adds network-based routing to the same application: trusted LANs use
Docker, public clients use Workers, and both use one PostgreSQL schema. A separate
coordination Worker owns realtime and secondary-authentication state. This is
application redundancy; PostgreSQL and shared providers remain dependencies.

## Design decision

- Responsibilities and changes: preserve business contracts while isolating SQL,
  runtime transports, public URLs, and background ownership.
- Reuse: existing PostgreSQL repositories, Registry capabilities, SMTP adapters,
  Durable Objects, and numbered migration tools.
- Pattern tradeoff: narrow ports and explicit adapters, selected at composition;
  no runtime SQL translation or replacement inheritance framework.
- Chosen approach: one database, equivalent Node/Worker APIs, network-based DNS,
  and manual use of a cloud-only recovery address.
- Failure boundary: enforce shared authorization and conditional writes; never
  replay an operation whose external side effect is unknown.

## Baseline and compatibility inventory

The starting source inventory contains 71 SQLite business tables. Existing
PostgreSQL schemas cover 30 of them, plus an infrastructure write guard; 41
business tables need explicit adapters. Fresh-initialization SQL contains only
69 tables: the two mobile-operations tables are in numbered migrations. The live
read-only schema, models, initialization SQL, and retained migrations must be
reconciled before a production export is accepted.

Completion requires more than table coverage: review routes, Registry callers,
raw SQL, authentication state, storage, AI, realtime protocols, schedulers, and
consumers. Unverified capabilities stay closed; PostgreSQL must never fall back
to another SQLite or D1 data set.

## Deployment contract

Public examples use `https://app.example.com`. Actual domains, resource IDs,
network addresses, connection strings, credentials, and acceptance data belong
in private configuration outside the checkout. Images must not include those
files. Source and image revisions are recorded separately from deployment data.

- Both LANs resolve the exact application hostname to their existing controlled
  proxy path. Public DNS resolves it to the Cloudflare frontend/API deployment.
- Keep a separate cloud-only recovery address, connected to the same PostgreSQL
  schema and application version. DNS routing does not provide automatic health
  failover. An operator can use the recovery address and authenticate again.
- The LAN proxy permits only the approved networks and tunnel entry. Application
  authentication, tenant predicates, permissions, and TOTP remain mandatory.
  Public Access protection stays in place; LAN access uses application login.
- Serve the combined frontend at `/`, `/enterprise/`, and `/personal/`; API calls
  use the current origin. Host-only authentication cookies are not broadened.
  `pnpm run build:combined` produces the same artifact for Docker
  and Worker Static Assets. The PostgreSQL Worker runs API and health routes
  before assets, so API failures cannot become an HTML success response.
- Node uses a bounded TLS-verified connection pool. Workers use Hyperdrive with
  query caching disabled. Both target the same private production schema.
- Set `R2_BUCKET_NAME` to the actual bucket connected to the default `BUCKET`
  binding. Other R2 configurations use an explicit named binding or the S3 API;
  they must never silently read or delete objects from the default bucket.
- Shared realtime endpoints have an independent public origin. Internal control
  operations require server authentication; device tokens and one-time browser
  tickets retain their existing protocol checks.
- Node embedding inference uses a dedicated Workers AI inference token and its
  account ID through the existing `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID` variables in the private runtime environment. Grant
  the account-scoped Workers AI inference permissions described in the
  [official REST guide](https://developers.cloudflare.com/workers-ai/get-started/rest-api/).
  Do not reuse deployment OAuth credentials or a usage-only read token.
  Each embedding request chooses the native AI binding or that official REST
  endpoint once, using the same model; failures never produce substitute vectors
  or trigger another provider call. Requests time out after 30 seconds, and REST
  response JSON is bounded to 16 MiB. Credentials and input text are not logged.

## Data and state cutover

1. Inspect capacity, connections, backups, namespaces, resource owners, and
   current deployment versions without exposing values in public evidence.
2. Build equivalent adapters and run synthetic migration and cross-runtime
   tests. Provision an isolated production schema without overwriting existing
   application or validation data.
3. Separate the existing coordination namespaces without resetting their IDs,
   storage, tickets, replay counters, metadata, alarms, or history. A namespace
   transfer is not a delete/recreate operation; test connection recovery.
4. Pause every writer, including API, scheduled work, consumers, realtime
   callbacks, and outstanding uploads. Drain or record in-flight operations.
   Set `ONE_GATE_MAINTENANCE=1` on both API runtimes and the current owner of
   each coordination namespace, including the original owner before transfer.
   The flag rejects business requests and new realtime messages, pauses minute
   work and the MQTT consumer, and defers alarms without discarding their state.
   Confirm in-flight tasks and uploads have settled before exporting; the flag
   does not cancel an external operation already submitted.
5. Export the authoritative D1 data, preserve the export privately, and import
   through the checked migration manifest. Verify IDs, constraints, ciphertext,
   timestamps, counts, normalized hashes, and sequence high-water marks.
6. Point both API runtimes, the coordinator, and background executors to that
   PostgreSQL schema before enabling either new ingress path. Keep existing
   subscription URLs and registered callbacks valid.
7. Resume writes only after validation. Retain D1 sealed as an archive. Once
   PostgreSQL accepts new writes, an application rollback must continue using
   PostgreSQL; switching to the old D1 snapshot would discard new data.

## Acceptance and evidence

Record these categories independently; passing code tests is not production
acceptance:

| Category            | Required evidence                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Code                | Node, Worker and real PostgreSQL tests; type baseline comparison; lint; builds; generated artifacts; whitespace and secret checks                |
| Migration rehearsal | Fresh and existing schemas, rollback, repeated execution, malformed input, complete table coverage, counts/hashes and sequence preservation      |
| Runtime consistency | Writes and permission revocation in both directions, TOTP replay/rate limits, unique task ownership, conflict checks, realtime reconnect/history |
| Network             | Both LANs reach Docker; public traffic reaches Worker; TLS, A/AAAA/CNAME, frontend assets, same-origin APIs and cloud-only recovery work         |
| Failure             | Local API stop, tunnel interruption, simulated API Worker failure, unknown write outcomes, explicit recovery and coordinator availability        |

Do not publish private exports, request bodies, connection strings, key material,
device identifiers, or unsanitized screenshots/logs as acceptance artifacts.
No production migration or namespace transfer is implied by this document.

## Delivery stages

1. Container and combined-frontend foundation. This stage does not activate a
   hybrid deployment: its readiness target requires the later PostgreSQL and
   coordination stages. Synthetic Nginx routing, cache rules, forwarded-header
   handling, combined builds and unauthenticated browser navigation are checked
   separately from an actual Docker image build or production acceptance.
2. Full PostgreSQL schemas, explicit repositories and the private import tool.
3. Shared coordination, runtime readiness, execution ownership and controlled
   deployment. Production data, network and failure acceptance remains a separate
   record and must not be inferred from synthetic tests.

## Implementation and verification record

The implemented PostgreSQL registry covers 73 business tables and three
infrastructure tables. Migration `0009_mail_read_state` adds per-folder
cursors and message previews and preserves the earlier eight migration checksums.
Explicit adapters keep SQLite/D1 behavior separate from PostgreSQL.
Unknown route domains remain closed and PostgreSQL cannot fall back to SQLite.
Personal family, finance and social operations now enforce the authenticated
owner in their final queries on both database families.

Readiness probes check actual database access, the write guard, the latest
migration contract and required shared authentication configuration. Configuration
or connection failures return a metadata-only 503. Node shutdown stops new
consumption, drains active work and closes its pool; Compose allows six minutes.
Minute tasks use generation-checked database leases, and external cron results
left uncertain are recorded as unknown instead of being automatically resent.
MQTT acknowledges inbound QoS1 results only after their database transaction
completes; lease/database failures retire the connection without acknowledging.
Malformed messages are rejected without an endless redelivery loop.

The coordination adapter preserves the existing realtime and TOTP protocols.
Its public control surface authenticates before parsing bounded request bodies;
browser tickets remain one-time and device credentials retain their checks.
Worker assets and the Docker proxy preserve the exact calendar-subscription
protocol, cache/referrer protection and SSO callback query. AI model identity and
explicit selections remain stable across Node and Worker transports; failed
requests do not switch providers.
Proxy access logs omit query strings, credentials and referrers. Runtime Nginx
error logs are restricted to emergency diagnostics because their fixed format
can include capability URLs; sanitized access statuses retain request outcomes.

Code verification includes Node, Worker/D1 and real loopback PostgreSQL tests,
type checks, generated DDL checks, builds and secret scanning. CI builds both
Docker images from public sources. Synthetic HTTP checks exercise Nginx and
Worker Static Assets separately from a real host deployment.

A read-only D1 export was rehearsed in an isolated local PostgreSQL schema.
Business-table counts, normalized hashes, ciphertext and sequence high-water
marks matched; a second read-only verification recognized the completed import.
The rehearsal schema was removed afterward. The source D1 and original export
were unchanged. A reviewed legacy global-mail copy conversion and the platform
export boundary are recorded in the import procedure and private evidence.
This was not a write-frozen production cutover snapshot.

Production acceptance still requires the private database connection and CA,
original shared signing/encryption keys, host access, resource/capacity checks,
namespace transfer, controlled write freeze, network routing and browser/failure
acceptance. These operations must have their own private deployment record.
