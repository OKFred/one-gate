import { sql } from 'drizzle-orm';
import { tenantReadGuard } from '../../common/registry';
import {
  BusinessError,
  BusinessErrorCode,
} from '@hodor/core/middleware/errorHandler/businessError';
import { systemAccess } from '../../system/access-metadata';
import { findById } from '../account/repository';
import type { MailPolicy } from './policy';

export function denied(): never {
  throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
}

// Both on-demand and scheduled reads use live database authority. A token's
// creator, a global admin flag or a caller-supplied tenant cannot stand in for the reader.
export async function authorizeMailbox(policy: MailPolicy) {
  const { accountId, mailAddress, userId, tenantId } = policy;
  const tenant =
    tenantId === null
      ? sql`a.scope = 'sys' AND a.tenant_id IS NULL`
      : sql`a.scope = 'biz' AND a.tenant_id = ${tenantId}
        AND ${tenantReadGuard(tenantId, userId)}`;
  const grant = sql`EXISTS (SELECT 1 FROM mail_account AS a
    WHERE a.id = ${accountId} AND a.is_enabled
      AND lower(a.mail_address) = ${mailAddress}
      AND lower(a.host) = 'smtp.qiye.aliyun.com'
      AND (a.user_id IS NULL OR a.user_id = ${userId})
      AND ${tenant}
      AND ${systemAccess.currentUserPermissionSql(userId, 'admin.mail.inbox:read')})`;
  const account = await findById(accountId, grant);
  if (!account || !account.password) denied();
  const revision = sql`EXISTS (SELECT 1 FROM mail_account AS current_account
    WHERE current_account.id = ${accountId}
      AND current_account.create_time_utc = ${account.createTimeUtc}
      AND ${
        account.updateTimeUtc === null
          ? sql`current_account.update_time_utc IS NULL`
          : sql`current_account.update_time_utc = ${account.updateTimeUtc}`
      })`;
  return { account, guard: sql`${grant} AND ${revision}` };
}
