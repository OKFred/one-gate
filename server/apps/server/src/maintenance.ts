import { runPendingJobs } from "@hodor/admin/maintenance/cron/scheduler.js";
import { runCloudflareUsageMaintenance } from "@hodor/admin/maintenance/cloudflare-usage/index.js";
import { timeoutExpiredDeviceTasks } from "@hodor/admin/mobile/async-task/facade.js";
import { timeoutExpiredClientDeployments } from "@hodor/admin/mobile/client-deployment/facade.js";
import {
  cleanupExpiredDeviceEvents,
  markTimedOutDevicesOffline,
} from "@hodor/admin/mobile/device/facade.js";
import {
  cleanupDeviceOpsAudits,
  expireDeviceOpsSessions,
} from "@hodor/admin/mobile/device-ops/facade.js";
import {
  runRetentionMaintenance,
  runScheduledMaintenance,
} from "./soft-delete-cleanup.js";

/** Both runtimes execute the same bounded tasks inside their ownership lease. */
export async function runMaintenance(): Promise<void> {
  await runScheduledMaintenance([
    { name: "cron_jobs", run: runPendingJobs },
    { name: "device_task_timeouts", run: timeoutExpiredDeviceTasks },
    {
      name: "client_deployment_timeouts",
      run: timeoutExpiredClientDeployments,
    },
    { name: "device_offline", run: markTimedOutDevicesOffline },
    { name: "device_event_cleanup", run: cleanupExpiredDeviceEvents },
    { name: "device_ops_sessions", run: expireDeviceOpsSessions },
    { name: "device_ops_audits", run: cleanupDeviceOpsAudits },
    { name: "retention", run: runRetentionMaintenance },
    { name: "cloudflare_usage", run: runCloudflareUsageMaintenance },
  ]);
}
