import type { UserObj } from "@hodor/core/types/app";
import { invalidateAuthCache } from "@hodor/core/middleware/auth/cache-invalidation";
import { can } from "@hodor/core/middleware/auth/permission";
import {
  SOFT_DELETE_RETENTION_MS,
  SOFT_DELETE_UNDO_WINDOW_MS,
} from "@hodor/core/db/soft-delete";
import { RecycleBinUndoError } from "@hodor/core/db/recycle-bin";
import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError/index";
import { DepartmentDeletionError } from "./errors";
import { departmentRepository } from "./repository";

export async function listDeletedDepartments(params: {
  keyword?: string;
  pageNo: number;
  pageSize: number;
  now?: number;
}) {
  return departmentRepository.listDeleted({
    ...params,
    pageNo: Math.max(1, params.pageNo),
    pageSize: Math.min(100, Math.max(1, params.pageSize)),
  });
}

async function requireDeletedVersion(
  id: number,
  expectedDeletedTimeUtc: number
) {
  const row = await departmentRepository.findDeletedById(id);
  if (!row) throw new BusinessError(DepartmentDeletionError.NOT_DELETED);
  if (row.deletedTimeUtc !== expectedDeletedTimeUtc) {
    throw new BusinessError(DepartmentDeletionError.STALE_DELETION);
  }
  return row;
}

export async function restoreDeletedDepartment(
  id: number,
  expectedDeletedTimeUtc: number,
  actorId: number,
  now?: number
): Promise<number> {
  if (!Number.isSafeInteger(actorId) || actorId <= 0)
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  const initialTimeUtc = now ?? Date.now();
  const row = await requireDeletedVersion(id, expectedDeletedTimeUtc);
  const expiresTimeUtc = expectedDeletedTimeUtc + SOFT_DELETE_RETENTION_MS;
  if (expiresTimeUtc <= initialTimeUtc)
    throw new BusinessError(DepartmentDeletionError.EXPIRED);
  if (
    row.parentId !== null &&
    !(await departmentRepository.findById(row.parentId))
  )
    throw new BusinessError(DepartmentDeletionError.INVALID_PARENT);
  const restoreTimeUtc = now ?? Date.now();
  if (expiresTimeUtc <= restoreTimeUtc)
    throw new BusinessError(DepartmentDeletionError.EXPIRED);
  const restoredId = await departmentRepository.restore(
    id,
    expectedDeletedTimeUtc,
    actorId,
    restoreTimeUtc
  );
  if (restoredId === null) {
    await requireDeletedVersion(id, expectedDeletedTimeUtc);
    throw new BusinessError(DepartmentDeletionError.STATE_CONFLICT);
  }
  await invalidateAuthCache();
  return restoredId;
}

export async function undoDeletedDepartment(
  id: number,
  expectedDeletedTimeUtc: number,
  user: UserObj
): Promise<number> {
  if (!user || !Number.isSafeInteger(user.userId) || user.userId <= 0)
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  if (!(await can(user, "delete", "admin.system.department")))
    throw new BusinessError(RecycleBinUndoError.FORBIDDEN);

  async function checkCurrentState() {
    const row = await departmentRepository.findUndoState(id);
    if (!row || !row.isDeleted || row.deletedTimeUtc === null)
      throw new BusinessError(DepartmentDeletionError.NOT_DELETED);
    if (row.deletedTimeUtc !== expectedDeletedTimeUtc)
      throw new BusinessError(DepartmentDeletionError.STALE_DELETION);
    if (row.deleterId !== user.userId)
      throw new BusinessError(RecycleBinUndoError.FORBIDDEN);
    const age = row.serverTimeUtc - row.deletedTimeUtc;
    if (age < 0 || age >= SOFT_DELETE_UNDO_WINDOW_MS)
      throw new BusinessError(RecycleBinUndoError.EXPIRED);
    if (
      row.parentId !== null &&
      !(await departmentRepository.findById(row.parentId))
    )
      throw new BusinessError(DepartmentDeletionError.INVALID_PARENT);
  }

  await checkCurrentState();
  const restoredId = await departmentRepository.undoDelete(
    id,
    expectedDeletedTimeUtc,
    user.userId
  );
  if (restoredId === null) {
    await checkCurrentState();
    throw new BusinessError(DepartmentDeletionError.STATE_CONFLICT);
  }
  await invalidateAuthCache();
  return restoredId;
}

/** Authorization is checked by the recycle-bin API before entering this domain operation. */
export async function purgeDeletedDepartment(
  id: number,
  expectedDeletedTimeUtc: number,
  actorId: number,
  now = Date.now()
): Promise<number> {
  if (!Number.isSafeInteger(actorId) || actorId <= 0)
    throw new BusinessError(BusinessErrorCode.NOT_AUTHENTICATED);
  await requireDeletedVersion(id, expectedDeletedTimeUtc);
  const purgedId = await departmentRepository.purge(
    id,
    expectedDeletedTimeUtc,
    actorId
  );
  if (purgedId === null) {
    await requireDeletedVersion(id, expectedDeletedTimeUtc);
    throw new BusinessError(DepartmentDeletionError.HAS_REFERENCES);
  }
  await invalidateAuthCache();
  console.log(
    JSON.stringify({ event: "department.purged", id, actorId, time: now })
  );
  return purgedId;
}
