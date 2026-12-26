import { inArray, sql, type Column } from 'drizzle-orm';
import { allowedDeviceIds, deviceProfile } from '../../mobile/common/device-scope.js';

/** Old MQTT entries can contain task bodies. Require explicit provenance for all read paths. */
export function mqttLogFilters(table: { namespace: Column; logValue: Column }) {
  const profile = deviceProfile();
  if (!profile) return [];
  const device = sql<string>`(${table.logValue} ->> 'clientId')`;
  const owned = inArray(device, [...(allowedDeviceIds() || [])]);
  return [
    sql`(${table.namespace} <> 'mqtt' OR (
      (${table.logValue} ->> 'deviceProfile') = ${profile}
      AND (${device} IS NULL OR ${owned})
    ))`,
  ];
}
