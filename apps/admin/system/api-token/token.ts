import type { components } from '@hodor/client/types/openapi';

type Token = components['schemas']['admin.system.api_token.list.res']['data']['list'][number];

export function formatPermissions(permissionsJson: string): { summary: string; full: string } {
  try {
    const codes = JSON.parse(permissionsJson) as unknown;
    if (!Array.isArray(codes) || codes.length === 0) {
      return { summary: '--', full: '--' };
    }
    const list = codes.map((c) => String(c));
    const summary =
      list.length <= 2 ? list.join(', ') : `${list.slice(0, 2).join(', ')} +${list.length - 2}`;
    return { summary, full: list.join('\n') };
  } catch {
    return { summary: permissionsJson, full: permissionsJson };
  }
}

export function effectiveStatus(
  row: Pick<Token, 'status' | 'startTimeUtc' | 'expireTimeUtc'>,
  now: number,
) {
  if (row.status === 'revoked') return 'Revoked';
  if (row.expireTimeUtc && now > row.expireTimeUtc) return 'Expired';
  if (row.startTimeUtc && now < row.startTimeUtc) return 'Pending';
  return 'Active';
}

/** 只有成功的创建响应允许展示一次原始令牌。 */
export function createdToken(response: unknown) {
  const result = (
    response as { data?: components['schemas']['admin.system.api_token.add.res'] } | null
  )?.data;
  return result?.ok === true && typeof result.data?.rawToken === 'string'
    ? result.data.rawToken
    : '';
}
