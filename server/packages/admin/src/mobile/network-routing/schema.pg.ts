import type { InferSelectModel } from "drizzle-orm";
import { pgTable, text, index, uniqueIndex } from "drizzle-orm/pg-core";
import {
  pgAuditColumns,
  pgIdentity,
  pgInteger,
  pgIntegerBounds,
} from "@hodor/core/db/postgresql/columns";
import type { mobileNetworkRoutingTable as SqliteMobileNetworkRoutingTable } from "./model";

export const mobileNetworkRoutingTable = pgTable(
  "admin_mobile_network_routing",
  {
    id: pgIdentity(),
    clientId: text("client_id").notNull(),
    activeTaskClientId: text("active_task_client_id"),
    policyRevision: pgInteger("policy_revision").notNull(),
    generation: pgInteger("generation").notNull(),
    lanCidrsJson: text("lan_cidrs_json").notNull(),
    lanProbeUrlsJson: text("lan_probe_urls_json").notNull(),
    internetProbeUrl: text("internet_probe_url").notNull(),
    probeTimeoutMs: pgInteger("probe_timeout_ms").notNull(),
    desiredTarget:
      text("desired_target").$type<
        InferSelectModel<
          typeof SqliteMobileNetworkRoutingTable
        >["desiredTarget"]
      >(),
    actualTarget:
      text("actual_target").$type<
        InferSelectModel<typeof SqliteMobileNetworkRoutingTable>["actualTarget"]
      >(),
    state: text("state")
      .$type<
        InferSelectModel<typeof SqliteMobileNetworkRoutingTable>["state"]
      >()
      .notNull(),
    lastTaskId: text("last_task_id"),
    lastErrorCode: text("last_error_code"),
    lastResultJson: text("last_result_json"),
    lastVerifiedTimeUtc: pgInteger("last_verified_time_utc"),
    ...pgAuditColumns(),
  },
  (table) => [
    uniqueIndex("admin_mobile_network_routing_client_unique").on(
      table.clientId
    ),
    uniqueIndex("admin_mobile_network_routing_active_task_unique").on(
      table.activeTaskClientId
    ),
    index("admin_mobile_network_routing_state_idx").on(table.state),
    ...pgIntegerBounds("admin_mobile_network_routing", table),
  ]
);
