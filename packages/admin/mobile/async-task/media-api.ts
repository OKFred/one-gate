import type { FromSchema } from 'json-schema-to-ts';
import type { Context, UserObj } from '@hodor/core/types/app';
import { bodyUserContextAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { API } from '@hodor/core/middleware/encapsulation';
import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import { mediaRequest, replayRequest, watchResponse, replayResponse } from './media-model.js';
import { taskMediaAccess } from './media.js';

function privateResponse(context: Context) {
  context.header('Cache-Control', 'private, no-store');
  context.header('Pragma', 'no-cache');
}

export const mediaApis = {
  watch: {
    req: mediaRequest,
    res: watchResponse,
    pathInfo: { path: '/watch', method: 'post', summary: '申请单次任务观看权限' },
    adapter: bodyUserContextAdapter,
    permission: { action: 'watch' },
    async service({ taskId }: FromSchema<typeof mediaRequest>, user: UserObj, context: Context) {
      privateResponse(context);
      const { task, controller } = await taskMediaAccess(taskId, user);
      return controller.watch(task, user);
    },
  },
  replay: {
    req: replayRequest,
    res: replayResponse,
    pathInfo: { path: '/replay', method: 'post', summary: '查看任务时间轴或读取指定关键帧' },
    adapter: bodyUserContextAdapter,
    permission: { action: 'replay' },
    async service(
      { taskId, seq }: FromSchema<typeof replayRequest>,
      user: UserObj,
      context: Context,
    ) {
      privateResponse(context);
      const { task, controller } = await taskMediaAccess(taskId, user);
      return controller.replay(task, seq);
    },
  },
  erase: {
    req: mediaRequest,
    res: { type: 'boolean' },
    pathInfo: { path: '/erase', method: 'post', summary: '删除已结束任务的回放' },
    adapter: bodyUserContextAdapter,
    permission: { action: 'erase' },
    async service({ taskId }: FromSchema<typeof mediaRequest>, user: UserObj, context: Context) {
      privateResponse(context);
      const { task, controller } = await taskMediaAccess(taskId, user);
      if (!task.finishedAtUtc) throw new BusinessError('MEDIA_ACTIVE');
      return controller.erase(task);
    },
  },
} as const satisfies Record<string, API>;
