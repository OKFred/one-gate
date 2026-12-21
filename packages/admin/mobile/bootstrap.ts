import {
  registerDeviceTaskResultHandler,
  type DeviceTaskResultHandler,
  type TrustedScriptId,
} from './async-task/facade.js';
import { handleDeviceAppTaskResult } from './device-app/service.js';
import { handleNetworkRoutingTaskResult } from './network-routing/service.js';

/** Mobile 领域跨切片结果处理器声明项。 */
export interface MobileTaskResultHandlerBinding {
  readonly scriptId: TrustedScriptId;
  readonly handler: DeviceTaskResultHandler;
}

/** Mobile 组合根统一维护的跨子域任务结果处理器表（单一事实源）。 */
export const MOBILE_TASK_RESULT_HANDLER_BINDINGS: readonly MobileTaskResultHandlerBinding[] = [
  { scriptId: 'device.apps.list', handler: handleDeviceAppTaskResult },
  { scriptId: 'device.network.routing.apply', handler: handleNetworkRoutingTaskResult },
  { scriptId: 'device.network.routing.disable', handler: handleNetworkRoutingTaskResult },
];

/** 幂等装配 Mobile 领域间的设备任务结果处理器（支持测试按需注入注册端口）。 */
export function initializeMobileTaskResultHandlers(
  register: (
    scriptId: TrustedScriptId,
    handler: DeviceTaskResultHandler,
  ) => void = registerDeviceTaskResultHandler,
): void {
  for (const binding of MOBILE_TASK_RESULT_HANDLER_BINDINGS) {
    register(binding.scriptId, binding.handler);
  }
}
