import { isPostgresBackend } from "@hodor/core/db/postgresql/runtime.js";
import type { App } from "@hodor/core/types/app.js";

const supportedDomains = new Set([
  "/admin/system/user",
  "/admin/system/role",
  "/admin/system/department",
  "/admin/system/permission",
  "/admin/system/role_permission",
  "/admin/system/api-token",
  "/admin/system/menu",
  "/admin/i18n/language",
  "/admin/i18n/region",
  "/admin/i18n/translation",
  "/admin/base/sys_config",
  "/admin/base/webhook_config",
  "/admin/base/log",
  "/admin/base/log/sys",
  "/admin/base/log/audit",
  "/admin/base/log/biz",
  "/admin/base/log/http",
  "/admin/maintenance/login_log",
  "/admin/maintenance/recycle-bin",
  "/admin/maintenance/cloudflare-usage",
  "/admin/maintenance/cache",
  "/admin/maintenance/compliance",
  "/admin/maintenance/cron",
  "/admin/maintenance/api-task",
  "/admin/maintenance/api-docs",
  "/admin/mail/account",
  "/admin/mail/template",
  "/admin/mail/recipient",
  "/admin/mail/log",
  "/admin/mail/action",
  "/admin/data/schema_form",
  "/admin/data/schema_form_data",
  "/admin/oss/config",
  "/admin/oss/file",
  "/admin/ai/config",
  "/admin/ai/chat",
  "/admin/ai/search",
  "/admin/ai/openai",
  "/admin/ai/openai/chat",
  "/admin/ai/v1",
  "/admin/ai/v1/chat",
  "/admin/swarm/docker",
  "/admin/swarm/nodes",
  "/admin/swarm/docker_config",
  "/admin/rpa/config",
  "/admin/mqtt",
  "/admin/voice",
  "/admin/voice/meeting",
  "/admin/mobile/device",
  "/admin/mobile/device/report",
  "/admin/mobile/device/metadata",
  "/admin/mobile/device/event",
  "/admin/mobile/device/sensitive",
  "/admin/mobile/device/report-token",
  "/admin/mobile/app",
  "/admin/mobile/app-version",
  "/admin/mobile/device-app",
  "/admin/mobile/async-task",
  "/admin/mobile/device-ops",
  "/admin/mobile/device-ops/session",
  "/admin/mobile/device-ops/audit",
  "/admin/mobile/tiktok-task",
  "/admin/mobile/tiktok-task/v2",
  "/admin/mobile/client-release",
  "/admin/mobile/client-release/upload",
  "/admin/mobile/client-environment",
  "/admin/mobile/client-deployment",
  "/admin/mobile/network-routing",
  "/admin/system/authorization/config",
  "/admin/system/authorization/pilot",
  "/admin/system/auth/sso/login",
  "/admin/system/auth/sso/account",
  "/admin/system/auth/sso/binding",
  "/admin/system/auth/sso/config",
  "/enterprise/tenant",
  "/enterprise/asset",
  "/enterprise/asset/mapping",
  "/enterprise/asset/telemetry",
  "/enterprise/organization/attendance",
  "/enterprise/executive/workflow",
  "/enterprise/executive/workflow/log",
  "/enterprise/mail/edm",
  "/personal/base/user_config",
  "/personal/base/preference",
  "/personal/health/medical_record",
  "/personal/finance",
  "/personal/finance/income",
  "/personal/finance/expense",
  "/personal/finance/data_source",
  "/personal/family/member",
  "/personal/social/contact",
]);

const supportedAuthActions = new Set([
  "login",
  "refresh",
  "check",
  "profile",
  "updateProfile",
  "updateLangCode",
  "updatePassword",
  "getButtonPermission",
]);

const supportedCalendarActions = new Set([
  "list",
  "get",
  "add",
  "update",
  "cancel",
  "due",
  "ack",
]);
const supportedCalendarSubscriptionActions = new Set([
  "status",
  "rotate",
  "revoke",
]);

/** An explicit capability boundary; unported modules cannot reach a SQLite database. */
export function supportsPostgresPath(path: string): boolean {
  const split = path.lastIndexOf("/");
  const domain = path.slice(0, split);
  const action = path.slice(split + 1);
  if (domain === "/personal/social") return action === "graph";
  if (domain === "/admin/maintenance/init") return action === "db";
  if (domain === "/admin/base/map") return action === "config";
  if (domain === "/personal/calendar")
    return supportedCalendarActions.has(action);
  if (domain === "/personal/asset")
    return action === "overview" || action === "place";
  if (domain === "/personal/calendar/subscription")
    return supportedCalendarSubscriptionActions.has(action);
  if (domain === "/admin/system/auth") return supportedAuthActions.has(action);
  if (path.startsWith("/admin/system/auth/gate/"))
    return !action.includes("/") && domain === "/admin/system/auth/gate";
  return action.length > 0 && supportedDomains.has(domain);
}

export function registerPostgresCapabilities(
  app: App,
  baseApiPath: string
): void {
  app.use("*", async (context, next) => {
    if (!isPostgresBackend() || context.req.method === "OPTIONS") return next();
    const path = context.req.path;
    if (!path.startsWith(`${baseApiPath}/`)) return next();
    const apiPath = path.slice(baseApiPath.length);
    const machine = /^Bearer\s+hdr_/.test(
      context.req.header("authorization") || ""
    );
    if (
      !supportsPostgresPath(apiPath) ||
      (machine &&
        !apiPath.startsWith("/enterprise/asset/mapping/") &&
        !apiPath.startsWith("/enterprise/asset/telemetry/"))
    ) {
      return context.json(
        {
          ok: false,
          code: "POSTGRESQL_CAPABILITY_UNAVAILABLE",
          message:
            "This operation is not available with the PostgreSQL backend.",
          data: {},
        },
        501
      );
    }
    return next();
  });
}
