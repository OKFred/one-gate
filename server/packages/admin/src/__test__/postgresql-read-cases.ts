export const adminPostgresReads: Array<
  [string, string, () => Promise<unknown>]
> = [
  [
    "webhook",
    "base_webhook_config",
    async () => (await import("../base/webhook_config/repository")).findById(1),
  ],
  [
    "mail account",
    "mail_account",
    async () => (await import("../mail/account/repository")).findById(1),
  ],
  [
    "mail template",
    "mail_template",
    async () => (await import("../mail/template/repository")).findById(1),
  ],
  [
    "mail recipient",
    "mail_recipient",
    async () =>
      (await import("../mail/recipient/repository")).findRecipientById(1),
  ],
  [
    "form",
    "system_schema_form",
    async () =>
      (
        await import("../data/schema_form/repository")
      ).schemaFormRepository.findByCode("fixture"),
  ],
  [
    "form data",
    "system_schema_form_data",
    async () =>
      (
        await import("../data/schema_form_data/repository")
      ).schemaFormDataRepository.findById(1),
  ],
  [
    "voice",
    "admin_voice_session_log",
    async () =>
      (await import("../voice/repository")).findSessionByMeetingId("fixture"),
  ],
  [
    "API docs",
    "maintenance_api_docs",
    async () =>
      (await import("../maintenance/api-docs/repository")).findById(1),
  ],
  [
    "API tasks",
    "maintenance_api_task",
    async () =>
      (await import("../maintenance/api-task/repository")).findById(1),
  ],
  [
    "compliance",
    "compliance_archives",
    async () =>
      (await import("../maintenance/compliance/repository")).findPage({
        pageNo: 1,
        pageSize: 10,
      }),
  ],
  [
    "cron",
    "system_cron_job",
    async () => (await import("../maintenance/cron/repository")).findById(1),
  ],
  [
    "SSO",
    "system_sso_connection",
    async () =>
      (
        await import("../system/auth/sso/infrastructure/repository")
      ).drizzleSsoConfigurationRepository.findConnection(),
  ],
  [
    "authorization",
    "system_authorization_connection",
    async () =>
      (
        await import("../system/authorization/infrastructure/repository")
      ).drizzleAuthorizationConnectionRepository.findConnection(),
  ],
  [
    "mobile app",
    "admin_mobile_app",
    async () =>
      (await import("../mobile/app/repository")).mobileAppRepo.getById(1),
  ],
  [
    "mobile version",
    "admin_mobile_app_version",
    async () =>
      (
        await import("../mobile/app-version/repository")
      ).mobileAppVersionRepo.getById(1),
  ],
  [
    "device app",
    "admin_mobile_device_app",
    async () =>
      (
        await import("../mobile/device-app/repository")
      ).mobileDeviceAppRepo.getById(1),
  ],
  [
    "operations",
    "admin_mobile_device_ops_session",
    async () =>
      (
        await import("../mobile/device-ops/repository")
      ).deviceOpsRepository.getSession("fixture"),
  ],
  [
    "deployment",
    "admin_mobile_client_deployment",
    async () =>
      (
        await import("../mobile/client-deployment/repository")
      ).clientDeploymentRepository.getDeployment("fixture"),
  ],
  [
    "routing",
    "admin_mobile_network_routing",
    async () =>
      (
        await import("../mobile/network-routing/repository")
      ).networkRoutingRepository.get("fixture"),
  ],
  [
    "device",
    "admin_mobile_device",
    async () =>
      new (
        await import("../mobile/device/infrastructure/repository")
      ).DrizzleDeviceRepository().getById(1),
  ],
  [
    "task",
    "admin_mobile_async_task",
    async () =>
      new (
        await import("../mobile/async-task/infrastructure/repository")
      ).DrizzleDeviceTaskRepository().getByTaskId("fixture"),
  ],
  [
    "runtime",
    "admin_mobile_task_runtime",
    async () =>
      new (
        await import("../mobile/async-task/runtime/repository")
      ).TaskRuntimeRepository().get("fixture"),
  ],
];
