import {
  BusinessError,
  BusinessErrorCode,
} from '@hodor/core/middleware/errorHandler/businessError';
import { assertDeviceOwned, fixedDeviceCallbackUrl } from '../mobile/common/device-scope.js';

/** Exact subscriptions are also used to reject stale packets before parsing their payload. */
export function deviceTopics(deviceId: string): string[] {
  const devices = `autojs6/v2/devices/${deviceId}`;
  return [
    `${devices}/events`,
    `${devices}/results`,
    `${devices}/presence`,
    `${devices}/info`,
    `autojs6/deploy/v1/devices/${deviceId}/events`,
    `autojs6/ops/v1/devices/${deviceId}/events`,
    `${devices}/network-routing/status`,
  ];
}

/** Scoped command publishers must agree on the device, channel and task callback. */
export function assertCommandTarget(input: {
  topic: string;
  payload: Record<string, unknown>;
  clientId: string;
  commandType: string;
}): void {
  const { clientId, topic, payload, commandType } = input;
  assertDeviceOwned(clientId);
  if (commandType === 'TASK_CANCEL') {
    if (
      topic === `autojs6/v2/devices/${clientId}/task-control` &&
      payload.action === 'CANCEL' &&
      (payload.deviceId === undefined || payload.deviceId === clientId)
    )
      return;
  } else if (payload.deviceId === clientId) {
    if (
      commandType === 'TASK_DISPATCH' &&
      topic === `autojs6/v2/devices/${clientId}/tasks` &&
      payload.callbackUrl === fixedDeviceCallbackUrl()
    )
      return;
    if (
      commandType === 'CLIENT_DEPLOYMENT_APPLY' &&
      topic === `autojs6/deploy/v1/devices/${clientId}/commands`
    )
      return;
    if (commandType === 'OPEN_SESSION' && topic === `autojs6/ops/v1/devices/${clientId}/commands`)
      return;
  }
  throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
}
