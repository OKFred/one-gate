import type * as TenantAPI from '@/api/enterprise/tenant';
import type { TenantRow } from '../sharedHooks';

export type Member = Awaited<
  ReturnType<typeof TenantAPI.memberListFn>
>['data']['data']['list'][number];

export type Grant = Awaited<
  ReturnType<typeof TenantAPI.tokenGrantListFn>
>['data']['data']['list'][number];

export type TenantAction = { kind: 'create' } | { kind: 'update' | 'recover'; row: TenantRow };

export interface TenantFormState {
  key: string;
  name: string;
  userId: string;
  isEnabled: boolean;
  reason: string;
}

export type MemberDialogMode = 'member' | 'grant' | 'transfer';

export interface MemberFormState {
  userId: string;
  role: Member['role'];
  isEnabled: boolean;
  tokenId: string;
  toUserId: string;
}

export const roles = ['owner', 'admin', 'editor', 'viewer'] as const;
