# One Gate frontend

[Project setup](../../README.md) · [中文说明](../../README_zh_CN.md)

The root pnpm workspace contains React applications in `apps/admin`,
`apps/enterprise` and `apps/personal`, plus shared components and API clients in
`packages/ui`. Run the commands below from the repository root with Node.js 26.15.0 and pnpm 12.29.0.

```sh
pnpm install --frozen-lockfile
pnpm contracts:build
pnpm dev:admin
```

The admin app runs on port 5173; enterprise and personal use 5174 and 5175.
Use `dev:enterprise`, `dev:personal` or `dev:all` as needed.
`VITE_SERVER_URL` defaults to `http://localhost:8787` in `.env.development`.
Override it in `.env.development.local`; Vite variables are public browser
configuration and must not contain secrets.

`pnpm build:all` checks application types and builds all three apps.
`pnpm typecheck:e2e` checks browser-test types. Public CI runs mocked auth,
recycle-bin and undo tests against the local preview. Use isolated test credentials for authenticated development tests. Keep production sessions and credentials outside the repository.

Use `pnpm locate /admin/system/department` to find `apps/admin/system/department/ThePage.tsx`. The same path under `packages/admin` contains the backend module. `pnpm build:combined` builds the same-origin artifact in `dist/web`.
