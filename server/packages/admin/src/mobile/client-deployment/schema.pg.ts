import type { InferSelectModel } from "drizzle-orm";
import {
  pgTable,
  text,
  boolean,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
  pgTimestampUtcSql,
} from "@hodor/core/db/postgresql/columns";
import type {
  mobileClientReleaseTable as SqliteMobileClientReleaseTable,
  mobileClientEnvironmentTable as SqliteMobileClientEnvironmentTable,
  mobileClientDeploymentTable as SqliteMobileClientDeploymentTable,
} from "./model";

export const mobileClientReleaseTable = pgTable(
  "admin_mobile_client_release",
  {
    id: pgIdentity(),
    releaseVersion: text("release_version").notNull(),
    artifactKey: text("artifact_key").notNull(),
    artifactSha256: text("artifact_sha256").notNull(),
    artifactSize: pgInteger("artifact_size").notNull(),
    manifestJson: text("manifest_json").notNull(),
    status: text("status")
      .$type<
        InferSelectModel<typeof SqliteMobileClientReleaseTable>["status"]
      >()
      .notNull(),
    releaseNotes: text("release_notes"),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex("admin_mobile_client_release_version_unique").on(
      table.releaseVersion
    ),
    uniqueIndex("admin_mobile_client_release_digest_unique").on(
      table.artifactSha256
    ),
    index("admin_mobile_client_release_status_idx").on(table.status),
    ...pgIntegerBounds("admin_mobile_client_release", table),
  ]
);

export const mobileClientEnvironmentTable = pgTable(
  "admin_mobile_client_environment",
  {
    id: pgIdentity(),
    name: text("name")
      .$type<
        InferSelectModel<typeof SqliteMobileClientEnvironmentTable>["name"]
      >()
      .notNull(),
    activeRevisionId: pgInteger("active_revision_id"),
    isEnabled: boolean("is_enabled").notNull(),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex("admin_mobile_client_environment_name_unique").on(table.name),
    ...pgIntegerBounds("admin_mobile_client_environment", table),
  ]
);

export const mobileClientEnvironmentRevisionTable = pgTable(
  "admin_mobile_client_environment_revision",
  {
    id: pgIdentity(),
    environmentId: pgInteger("environment_id").notNull(),
    revision: pgInteger("revision").notNull(),
    configJson: text("config_json").notNull(),
    requiredSecretKeysJson: text("required_secret_keys_json").notNull(),
    creatorId: pgInteger("creator_id").notNull(),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
  },
  (table) => [
    uniqueIndex("admin_mobile_client_env_revision_unique").on(
      table.environmentId,
      table.revision
    ),
    ...pgIntegerBounds("admin_mobile_client_environment_revision", table),
  ]
);

export const mobileClientDeploymentTable = pgTable(
  "admin_mobile_client_deployment",
  {
    id: pgIdentity(),
    deploymentId: text("deployment_id").notNull(),
    clientId: text("client_id").notNull(),
    activeClientId: text("active_client_id"),
    releaseId: pgInteger("release_id").notNull(),
    releaseVersion: text("release_version").notNull(),
    releaseDigest: text("release_digest").notNull(),
    environmentRevisionId: pgInteger("environment_revision_id").notNull(),
    environment: text("environment")
      .$type<
        InferSelectModel<
          typeof SqliteMobileClientDeploymentTable
        >["environment"]
      >()
      .notNull(),
    environmentRevision: pgInteger("environment_revision").notNull(),
    activationMode: text("activation_mode")
      .$type<
        InferSelectModel<
          typeof SqliteMobileClientDeploymentTable
        >["activationMode"]
      >()
      .notNull(),
    drainTimeoutMs: pgInteger("drain_timeout_ms").notNull(),
    phase: text("phase")
      .$type<
        InferSelectModel<typeof SqliteMobileClientDeploymentTable>["phase"]
      >()
      .notNull(),
    previousReleaseVersion: text("previous_release_version"),
    previousReleaseDigest: text("previous_release_digest"),
    previousEnvironment: text("previous_environment").$type<
      InferSelectModel<
        typeof SqliteMobileClientDeploymentTable
      >["previousEnvironment"]
    >(),
    previousEnvironmentRevision: pgInteger("previous_environment_revision"),
    resultCode: text("result_code"),
    resultMessage: text("result_message"),
    expiresAtUtc: pgInteger("expires_at_utc").notNull(),
    startedAtUtc: pgInteger("started_at_utc"),
    finishedAtUtc: pgInteger("finished_at_utc"),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex("admin_mobile_client_deployment_id_unique").on(
      table.deploymentId
    ),
    uniqueIndex("admin_mobile_client_deployment_active_device_unique").on(
      table.activeClientId
    ),
    index("admin_mobile_client_deployment_device_time_idx").on(
      table.clientId,
      table.createTimeUtc
    ),
    index("admin_mobile_client_deployment_phase_idx").on(table.phase),
    ...pgIntegerBounds("mobile_client_deployment", table),
  ]
);
