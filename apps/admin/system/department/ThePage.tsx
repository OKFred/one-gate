import { useRef } from 'react';
import { Apartment } from '@mui/icons-material';
import * as DepartmentAPI from '@/api/admin/system/department';
import type { ListAllDepartmentRes } from '@/api/admin/system/type';
import { usePermission, permissions } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { captureAuthSession, isCurrentAuthSession } from '@/utils/auth';
import { captureUndoRequestTime, publishResourceChange, showDeleteUndo } from '@/utils/delete-undo';
import TheTree from '../tree/TheTree';
import type { TreeQuery } from '../tree/tree';
import TheForm from './TheForm';
import { deleteDepartment, undoPolicy } from './deletion';

type Department = ListAllDepartmentRes[number];
const departmentPermissions = permissions.admin.system.department;
const detail = (item: Department) => item.remark;

async function load(data: TreeQuery) {
  return (await DepartmentAPI.listAllFn({ data, errorPresentation: 'local' })).data.data ?? [];
}

export default function ThePage() {
  const t = useTranslation();
  const permissionState = usePermission();
  const permissionRef = useRef(permissionState);
  permissionRef.current = permissionState;

  async function remove({ id, name, updateTimeUtc }: Department) {
    const session = captureAuthSession();
    const requestStartedAt = captureUndoRequestTime();
    const notice = {
      resourceType: 'department',
      id,
      name: name ?? t('deleteUndo.record', { id }),
      session,
      requestStartedAt,
      canOpenRecycleBin: () =>
        permissionRef.current.hasAllPermissions([
          permissions.admin.maintenance.recycle_bin.read,
          permissions.admin.maintenance.recycle_bin.restore,
          departmentPermissions.read,
          departmentPermissions.edit,
        ]),
      verifyCurrent: async (): Promise<true | null> => {
        if (
          !isCurrentAuthSession(session) ||
          !permissionRef.current.hasAllPermissions([departmentPermissions.read])
        )
          return null;
        try {
          const { data } = await DepartmentAPI.getFn({ data: { id }, errorPresentation: 'local' });
          return data?.ok === true && data.data?.id === id ? true : null;
        } catch {
          return null;
        }
      },
    };

    const outcome = await deleteDepartment(
      { id, updateTimeUtc },
      async (data) =>
        (await DepartmentAPI.deleteWithUndoFn({ data, errorPresentation: 'local' })).data,
    );
    if (!outcome || !isCurrentAuthSession(session)) return;
    showDeleteUndo({ ...notice, ...undoPolicy, ...outcome });
    if (!outcome.deletionFailure) await publishResourceChange('department', 'page');
  }

  return (
    <TheTree
      title={t('department.title')}
      placeholder={t('form.pleaseEnter')}
      addChild={t('department.dialog.addChild')}
      confirmDelete={t('department.dialog.softDeleteConfirm')}
      permissions={departmentPermissions}
      load={load}
      detail={detail}
      icon={() => <Apartment sx={{ fontSize: 20, color: 'text.secondary' }} />}
      label={(item) => item.name ?? ''}
      disabledText={`[${t('status.disabled')}]`}
      Form={TheForm}
      remove={remove}
      leafOnly
      undoResource={{ type: 'department', reloadLabel: t('deleteUndo.reloadDepartmentList') }}
    />
  );
}
