# One Gate

[中文](README_zh_CN.md) · [MIT license](LICENSE)

One Gate is a Hono and React administration workspace for authentication,
permissions and business applications. The backend runs on Node.js with SQLite
or Cloudflare Workers with D1. The frontend includes admin, enterprise and
personal applications with a shared UI package. Both runtimes support PostgreSQL
and can [share one database](docs/hybrid-ha.md).

Features include users, roles and departments, SSO and a TOTP security gate,
task scheduling, and a shared recycle bin with a 30-day recovery window.
Departments also support undoing your own deletion within 15 seconds while you
still have delete permission.

Enterprise assets use independent registers for each enterprise, with explicit
membership and machine-token grants. Asset identity survives renaming, host
moves and retirement; installation and measurement history use UTC intervals.

## Local development

Use Node.js 26.15.0 from [.nvmrc](.nvmrc) and pnpm 12.29.0. The applications and
shared packages use one pnpm workspace and one lockfile. Run all commands from
the repository root.

```sh
git clone https://github.com/OKFred/one-gate.git
cd one-gate
pnpm install --frozen-lockfile
pnpm run contracts:build
pnpm run hooks:install
cp apps/api/.env.example apps/api/.dev.vars
```

Edit `apps/api/.dev.vars` before initialization:

- Set `DB_FILE_NAME=file:./local.db`, a unique `SUPER_ADMIN_PASSWORD` and
  `JWT_SECRET`.
- Generate independent 32-byte Base64 values for `HODOR_AUTH_MASTER_KEY` and
  `MOBILE_SENSITIVE_DATA_KEY`, for example with
  `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
- Set `MOBILE_RELEASE_PUBLISH_TOKEN` to a random token if using mobile publishing.
- Keep local origins in `HODOR_ALLOWED_WEB_ORIGINS`; add ports 5174 and 5175 when
  using the other frontend applications.

Generate the local TOTP enrollment and initialize a **new local** SQLite database.
Load the API environment before importing the initialization code.

```sh
pnpm run totp:enroll --environment=local --sync-dev-vars
pnpm run db:init node --env=.dev.vars
pnpm run dev:api
```

Open the generated `.secrets/totp-gate.local.html` locally to enroll an
authenticator. This file contains your local TOTP secret and must stay private.
The backend listens on `http://localhost:8787`. Database initialization creates
the configured administrator; it is not an upgrade procedure for an existing database.

Start the admin app in a second terminal at the repository root.

```sh
pnpm run dev:admin
```

Open `http://localhost:5173`. The development API URL is configured in
`.env.development`. Override it in `.env.development.local` if needed.
Use `dev:enterprise`, `dev:personal` or `dev:all` for the other applications.

Run `pnpm locate /admin/system/department` to find the page, backend module
and any shared contract. See the [frontend](docs/frontend/README.md) and
[backend](docs/backend/readme.md) guides for builds and tests.

The workspace Prettier settings apply on save in VS Code with the Prettier
extension. The local Git hooks format staged files and check translations.
External AI review is opt-in. Run `pnpm cr:review` manually or enable the
post-commit review in a trusted shell with `ONE_GATE_AUTO_REVIEW=1` and
private review credentials.

## Asset DDL maintenance

Check the asset models against the committed DDL from the repository root.

```sh
pnpm run db:generate:assets
```

After intentionally changing the models, use `pnpm run db:generate:assets --write`
to update the seven fresh-database DDL files and the asset schema contracts.
The tool uses the installed Drizzle Kit and never connects to a database or
rewrites numbered migrations. Existing databases still need a new versioned
migration; generating fresh DDL is not an upgrade procedure. The asset-specific
command remains separate from the full generator. Both preserve migration history.
See [database migration commands](docs/database-migrations.md) for SQLite, D1 and
PostgreSQL upgrades; the old untracked Node migration replay has been retired.

## Verification and deployment

Run `pnpm verify:fast` and `git diff --check` before review. [CI](.github/workflows/test.yml)
selects checks for documentation, frontend or backend PRs. Mixed changes,
unknown changes and pushes to `main` run the full suite with test-only settings.
Production releases require successful checks for the same `main` commit.
If Actions is unavailable, obtain explicit approval before substituting local
evidence. Real email delivery tests are skipped without explicit mail credentials.

CI does not deploy production services. For your own deployment, provision your
resources, replace the placeholders in
[`apps/api/wrangler.jsonc`](apps/api/wrangler.jsonc), configure
the required secrets separately and apply the versioned D1 migrations before
deploying. See [deployment notes](docs/deployment.md). No existing production
credentials or resources are provided by this repository.

## Repository history and license

`main` is the development branch. This is an independent repository with a
sanitized history boundary; clone it freshly instead of merging old repository
history. See [migration notes](docs/public-migration.md).

Project code is available under the [MIT license](LICENSE). Bundled third-party
code and dependencies retain their respective licenses and notices.
