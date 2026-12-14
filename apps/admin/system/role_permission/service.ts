import type { components } from '@hodor/client/types/openapi';
import type { changes } from './selection';

type ChangeSet = ReturnType<typeof changes>;
type Schemas = components['schemas'];
type Batch = (
  request: Schemas['admin.system.role_permission.batchadd.req'],
) => Promise<Pick<Schemas['admin.system.role_permission.batchadd.res'], 'ok' | 'data'>>;

export async function savePermissions(
  roleId: number,
  { added, removed }: ChangeSet,
  { add, remove }: { add: Batch; remove: Batch },
) {
  async function submit(action: Batch, permissionIds: number[]) {
    if (!permissionIds.length) return true;
    const result = await action({ roleId, permissionIds });
    return result.ok === true && result.data === permissionIds.length;
  }
  // 增删是两次独立写入。即使一侧提前失败，核对前也要等另一侧结束。
  const [grant, revoke] = await Promise.allSettled([submit(add, added), submit(remove, removed)]);
  // 已确认的一侧可能已被另一管理员再次修改，回读时不能重放它。
  const pending = {
    added: grant.status === 'fulfilled' && grant.value ? [] : added,
    removed: revoke.status === 'fulfilled' && revoke.value ? [] : removed,
  };
  return pending.added.length || pending.removed.length ? pending : undefined;
}

export async function loadSelection(
  catalog: Promise<Schemas['admin.system.permission.listall.res']>,
  assignments: Promise<Schemas['admin.system.role_permission.getpermissionsbyrole.res']>,
  pending?: ChangeSet,
) {
  const [all, assigned] = await Promise.all([catalog, assignments]);
  if (
    all.ok !== true ||
    assigned.ok !== true ||
    !Array.isArray(all.data) ||
    !Array.isArray(assigned.data)
  ) {
    throw new Error('Invalid role permission snapshot');
  }
  const initial = new Set(assigned.data.map(({ id }) => id));
  const selected = new Set(initial);
  if (pending) {
    // 只叠加本次改动，避免用旧快照覆盖其他管理员并发调整的权限。
    // 后端只返回仍启用的授权，不能据此推断停用项尚未写入。
    const visible = new Set(
      all.data.filter((item) => item.isEnabled !== false).map(({ id }) => id),
    );
    for (const id of pending.added) if (visible.has(id)) selected.add(id);
    for (const id of pending.removed) if (visible.has(id)) selected.delete(id);
  }
  return { permissions: all.data, initial, selected };
}

export type Selection = Awaited<ReturnType<typeof loadSelection>>;
