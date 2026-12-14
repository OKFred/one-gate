import * as DepartmentAPI from '@/api/admin/system/department';
import type { ListAllDepartmentRes } from '@/api/admin/system/type';
import { useTranslation } from '@/hooks/useTranslation';
import TreeForm, { type EditorProps } from '../tree/TheForm';

async function loadParents() {
  return (await DepartmentAPI.listAllFn({ data: {} })).data.data ?? [];
}

export default function TheForm(props: EditorProps<ListAllDepartmentRes[number]>) {
  const t = useTranslation();
  const { item } = props;
  return (
    <TreeForm
      {...props}
      autoFocus
      nameLabel={t('department.table.name')}
      parentLabel={t('department.table.parentDepartment')}
      rootLabel={t('department.table.topLevelDepartment')}
      parentName={(name, depth) => '\u00a0\u00a0'.repeat(depth) + name}
      loadParents={loadParents}
      save={async (data) => {
        if (item) await DepartmentAPI.updateFn({ data: { ...data, id: item.id } });
        else await DepartmentAPI.addFn({ data });
      }}
    />
  );
}
