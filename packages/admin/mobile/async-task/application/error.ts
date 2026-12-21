/** 设备任务用例可被接口层转换的业务异常。 */
export class DeviceTaskApplicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceTaskApplicationError';
  }
}

/** 映射为 HTTP 422 VALIDATION_FAILED 的设备任务校验异常。 */
export class DeviceTaskValidationError extends DeviceTaskApplicationError {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceTaskValidationError';
  }
}
