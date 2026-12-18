import { bodyUserContextAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { Context, UserObj } from '@hodor/core/types/app';
import {
  readRequest,
  backfillRequest,
  backfillResult,
  listRequest,
  verified,
  syncResult,
  previews,
  type ReadRequest,
} from './model';
import { verifyMailbox, syncMailbox, listPreviews, backfillMailbox } from './application';

function endpoint<R extends ReadRequest, T>(
  path: string,
  summary: string,
  req: typeof readRequest | typeof backfillRequest | typeof listRequest,
  res: typeof verified | typeof syncResult | typeof previews | typeof backfillResult,
  handler: (request: R, user: UserObj) => Promise<T>,
) {
  return {
    req,
    res,
    pathInfo: { path, method: 'post' as const, summary },
    permission: { action: 'read' },
    adapter: bodyUserContextAdapter,
    service: (request: R, user: UserObj, context: Context) => {
      context.header('Cache-Control', 'private, no-store');
      return handler(request, user);
    },
  };
}

export default {
  verify: endpoint(
    '/verify',
    '验证 IMAP 只读访问，不取信或修改游标',
    readRequest,
    verified,
    verifyMailbox,
  ),
  sync: endpoint('/sync', '建立起点或同步一批新邮件', readRequest, syncResult, syncMailbox),
  backfill: endpoint(
    '/backfill',
    '按邮箱存入时间手动补拉一批邮件',
    backfillRequest,
    backfillResult,
    backfillMailbox,
  ),
  list: endpoint('/list', '按 UID 倒序分页读取邮件预览', listRequest, previews, listPreviews),
};
