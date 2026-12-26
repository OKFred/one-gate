import type { UserObj } from '@hodor/core/types/app';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import { assertDeviceOwned, deviceProfile } from '../common/device-scope.js';
import { getDeviceTask } from './facade.js';
import type { DeviceTaskRecord } from './application/ports.js';

export interface MediaEvent {
  seq: number;
  elapsedMs: number;
  step: string;
  type: 'step' | 'frame' | 'exception' | 'missed';
}
export interface MediaTimeline {
  events: MediaEvent[];
  expiresAt: number | null;
  expired: boolean;
  image?: string;
}

/** The controller is installed only by the personal, single-process Node host. */
export interface TaskMediaHost {
  watch(task: DeviceTaskRecord, user: UserObj): Promise<{ ticket: string; url: string }>;
  replay(task: DeviceTaskRecord, seq?: number): Promise<MediaTimeline>;
  erase(task: DeviceTaskRecord): Promise<boolean>;
}
let host: TaskMediaHost | undefined;

export function bindTaskMedia(hosted: TaskMediaHost) {
  if (host || deviceProfile() !== 'personal') throw new Error('MEDIA_HOST_INVALID');
  host = hosted;
  return () => {
    if (host === hosted) host = undefined;
  };
}

export async function taskMediaAccess(taskId: string, user: UserObj) {
  const current = host;
  if (!current || user.principal.kind !== 'user' || deviceProfile() !== 'personal')
    throw new BusinessError('MEDIA_UNAVAILABLE');
  const task = await getDeviceTask(taskId);
  if (!task || task.protocolVersion !== 2 || !task.traceId || !task.scriptId)
    throw new BusinessError('MEDIA_UNAVAILABLE');
  assertDeviceOwned(task.clientId);
  return { task, controller: current };
}
