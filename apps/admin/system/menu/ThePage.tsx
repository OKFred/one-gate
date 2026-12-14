import * as MenuAPI from '@/api/admin/system/menu';
import type { ListAllMenuRes } from '@/api/admin/system/type';
import Icon from '@/components/Icon';
import { showSnackbar } from '@/components/Notification';
import { permissions } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import TheTree from '../tree/TheTree';
import type { TreeQuery } from '../tree/tree';
import TheForm from './TheForm';

const detail = (item: ListAllMenuRes[number]) => item.path;

async function load(data: TreeQuery) {
  return (await MenuAPI.listAllFn({ data })).data.data ?? [];
}

export default function ThePage() {
  const t = useTranslation();
  return (
    <TheTree
      title={t('menu.title')}
      placeholder={t('filter.keywordLabel')}
      addChild={t('menu.dialog.addSubMenu')}
      confirmDelete={t('table.deleteConfirm')}
      permissions={permissions.admin.system.menu}
      load={load}
      detail={detail}
      icon={(item) => item.icon && <Icon name={item.icon} size={20} />}
      label={(item) => t(item.name ?? '')}
      disabledText={t('status.disabled')}
      Form={TheForm}
      remove={async ({ id }, refresh) => {
        await MenuAPI.deleteFn({ data: { id } });
        refresh();
        showSnackbar({ message: t('dialog.operationSuccess'), type: 'success' });
      }}
    />
  );
}
