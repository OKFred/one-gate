import { useEffect, useState } from 'react';
import { adminSystemPermissionContract } from '@hodor/contracts/resources';
import { ContractCrudPage, type CrudExtensions } from '@/components/Crud/contract';
import * as PermissionAPI from '@/api/admin/system/permission';
import type { ListAllPermissionRes } from '@/api/admin/system/type';
import TheTreeField, { type TreeOption } from '../tree/TheTreeField';

type PermissionRecord = NonNullable<ListAllPermissionRes>[number] & Record<string, unknown>;

function buildBusinessTree(rows: ListAllPermissionRes) {
  const roots: TreeOption<string>[] = [];
  const byPath = new Map<string, TreeOption<string>>();
  for (const { business } of rows) {
    let level = roots;
    let path = '';
    for (const name of (business ?? '').split(':').filter(Boolean)) {
      path = path ? `${path}:${name}` : name;
      let option = byPath.get(path);
      if (!option) {
        option = { id: path, name };
        byPath.set(path, option);
        level.push(option);
      }
      level = option.children ??= [];
    }
  }
  return roots;
}

export default function ThePage() {
  const [tree, setTree] = useState<TreeOption<string>[]>([]);

  useEffect(() => {
    let active = true;
    void PermissionAPI.listAllFn({ data: {} })
      .then(({ data }) => {
        if (active) setTree(buildBusinessTree(data.data ?? []));
      })
      .catch(() => {}); // 请求层已提示
    return () => {
      active = false;
    };
  }, []);

  const extensions: CrudExtensions<PermissionRecord> = {
    customFormFields: {
      business: ({ t, form, disabled, setForm }) => (
        <TheTreeField
          field="business"
          label={t('permission.business')}
          rootLabel="--"
          selected={form.business}
          text={form.business}
          tree={tree}
          disabled={disabled}
          onChange={(next) => setForm((prev) => ({ ...prev, business: next?.id ?? null }))}
        />
      ),
    },
  };

  return <ContractCrudPage contract={adminSystemPermissionContract} extensions={extensions} />;
}
