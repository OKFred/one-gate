import { classifyApiFailure } from '@hodor/client/api/failure';
import type { components } from '@hodor/client/types/openapi';

type Schemas = components['schemas'];

export const undoPolicy = {
  retryableErrorCodes: [
    'errorHandler.department.nameConflict',
    'errorHandler.department.invalidParent',
  ],
  stateChangedErrorCodes: [
    'errorHandler.department.staleDeletion',
    'errorHandler.department.notDeleted',
    'errorHandler.department.stateConflict',
  ],
} as const;

export async function deleteDepartment(
  {
    id,
    updateTimeUtc,
  }: Pick<Schemas['admin.system.department.listall.res']['data'][number], 'id' | 'updateTimeUtc'>,
  submit: (
    input: Schemas['admin.system.department.deletewithundo.req'],
  ) => Promise<Schemas['admin.system.department.deletewithundo.res']>,
) {
  try {
    const result = await submit({ id, expectedUpdateTimeUtc: updateTimeUtc ?? null });
    return { receipt: result?.ok === true ? result.data : null };
  } catch (error) {
    const failure = classifyApiFailure(error);
    if (failure.kind === 'session') return null;
    if (failure.kind === 'business') return { receipt: null, deletionFailure: failure };
    // 响应丢失只能查证当前状态，不能自动重发删除。
    return { receipt: null };
  }
}
