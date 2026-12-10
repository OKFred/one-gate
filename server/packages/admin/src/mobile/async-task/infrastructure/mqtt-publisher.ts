import mqttService, {
  publishDeviceManagementCommand,
} from "../../../mqtt/service.js";
import type { DeviceTaskDispatchMessage } from "../domain/task.js";
import {
  IPHONE_PREFLIGHT_SCRIPT,
  isIPhoneTask,
} from "../domain/iphone-task.js";
import type {
  DeviceTaskActor,
  DeviceTaskPublisher,
} from "../application/ports.js";

/** 使用现有 MQTT Service 发布设备任务消息。 */
export class MqttDeviceTaskPublisher implements DeviceTaskPublisher {
  /** 发布到单台设备的隔离任务 Topic。 */
  async publish(
    message: DeviceTaskDispatchMessage,
    actor: DeviceTaskActor
  ): Promise<void> {
    const topic = `autojs6/v2/devices/${message.deviceId}/tasks`;
    if (isIPhoneTask(message.scriptId)) {
      await publishDeviceManagementCommand({
        topic,
        payload: { ...message },
        actor,
        sessionId: message.taskId,
        clientId: message.deviceId,
        commandType:
          message.scriptId === IPHONE_PREFLIGHT_SCRIPT
            ? "IPH_PREFLIGHT"
            : "IPH_PREVIEW",
        requireTls: true,
      });
      return;
    }
    await mqttService.publish.service(
      {
        topic,
        payload: JSON.stringify(message),
        qos: 1,
        retain: false,
        remark: `AutoJS6 v2 ${message.scriptId}`,
      },
      actor
    );
  }
}
