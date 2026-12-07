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
  mobileDeviceTable as SqliteMobileDeviceTable,
  mobileDeviceEventTable as SqliteMobileDeviceEventTable,
} from "./model";

export const mobileDeviceTable = pgTable(
  "admin_mobile_device",
  {
    id: pgIdentity(),
    clientId: text("client_id").notNull().unique(),
    deviceName: text("device_name"),
    isEnabled: boolean("is_enabled").notNull(),
    remark: text("remark"),
    reportedStatus:
      text("reported_status").$type<
        InferSelectModel<typeof SqliteMobileDeviceTable>["reportedStatus"]
      >(),
    lastHeartbeatTimeUtc: pgInteger("last_heartbeat_time_utc"),
    lastOnlineTimeUtc: pgInteger("last_online_time_utc"),
    lastOfflineTimeUtc: pgInteger("last_offline_time_utc"),
    manufacturer: text("manufacturer"),
    brand: text("brand"),
    model: text("model"),
    androidVersion: text("android_version"),
    androidSdk: pgInteger("android_sdk"),
    autojs6Version: text("autojs6_version"),
    clientVersion: text("client_version"),
    protocolVersion: pgInteger("protocol_version"),
    batteryLevel: pgInteger("battery_level"),
    isCharging: boolean("is_charging"),
    networkConnected: boolean("network_connected"),
    networkType: text("network_type"),
    imeiStatus: text("imei_status"),
    imeiMaskedJson: text("imei_masked_json"),
    imeiCiphertext: text("imei_ciphertext"),
    serialStatus: text("serial_status"),
    serialMasked: text("serial_masked"),
    serialCiphertext: text("serial_ciphertext"),
    capabilitiesJson: text("capabilities_json"),
    reportedExtraJson: text("reported_extra_json"),
    customMetadataJson: text("custom_metadata_json"),
    customSensitiveMetadataCiphertext: text(
      "custom_sensitive_metadata_ciphertext"
    ),
    reportTokenHash: text("report_token_hash"),
    ...pgAuditColumns(),
  },
  (table) => [
    index("admin_mobile_device_last_heartbeat_idx").on(
      table.lastHeartbeatTimeUtc
    ),
    index("admin_mobile_device_status_idx").on(table.reportedStatus),
    ...pgIntegerBounds("admin_mobile_device", table),
  ]
);

export const mobileDeviceEventTable = pgTable(
  "admin_mobile_device_event",
  {
    id: pgIdentity(),
    eventId: text("event_id").notNull(),
    clientId: text("client_id").notNull(),
    eventType: text("event_type")
      .$type<
        InferSelectModel<typeof SqliteMobileDeviceEventTable>["eventType"]
      >()
      .notNull(),
    eventTimeUtc: pgInteger("event_time_utc").notNull(),
    summaryJson: text("summary_json"),
    payloadCiphertext: text("payload_ciphertext"),
    createTimeUtc: pgInteger("create_time_utc")
      .notNull()
      .default(pgTimestampUtcSql()),
  },
  (table) => [
    uniqueIndex("admin_mobile_device_event_client_event_unique").on(
      table.clientId,
      table.eventId
    ),
    index("admin_mobile_device_event_client_time_idx").on(
      table.clientId,
      table.eventTimeUtc
    ),
    index("admin_mobile_device_event_type_idx").on(table.eventType),
    ...pgIntegerBounds("admin_mobile_device_event", table),
  ]
);

export default mobileDeviceTable;
