import { useState } from 'react';
import { TextField } from '@mui/material';
import * as MenuAPI from '@/api/admin/system/menu';
import type { ListAllMenuRes } from '@/api/admin/system/type';
import { useTranslation } from '@/hooks/useTranslation';
import TreeForm, { type EditorProps } from '../tree/TheForm';

const defaultIcon = 'material-symbols:folder';

async function loadParents() {
  return (await MenuAPI.listAllFn({ data: {} })).data.data ?? [];
}

export default function TheForm(props: EditorProps<ListAllMenuRes[number]>) {
  const t = useTranslation();
  const { item } = props;
  const [icon, setIcon] = useState(item?.icon ?? defaultIcon);
  const [path, setPath] = useState(item?.path ?? '');
  const [sort, setSort] = useState(item?.sort ?? 0);
  return (
    <TreeForm
      {...props}
      nameLabel={t('menu.table.menuName')}
      missingName={t('menu.table.menuNameRequired')}
      parentLabel={t('menu.table.parentMenu')}
      rootLabel={t('menu.table.topLevelMenu')}
      parentName={(name, depth) => '— '.repeat(depth) + t(name)}
      loadParents={loadParents}
      beforeParent={
        <>
          <TextField
            fullWidth
            label={t('menu.table.customIcon')}
            value={icon}
            onChange={({ target }) => setIcon(target.value)}
            helperText={t('menu.table.iconHelper')}
          />
          <TextField
            fullWidth
            label={t('menu.table.routePath')}
            value={path}
            onChange={({ target }) => setPath(target.value)}
            helperText={t('menu.table.pathHelper')}
          />
        </>
      }
      afterParent={
        <TextField
          fullWidth
          label={t('menu.table.sort')}
          type="number"
          value={sort}
          onChange={({ target }) => setSort(parseInt(target.value, 10) || 0)}
          helperText={t('menu.table.sortHelper')}
        />
      }
      save={async (values) => {
        const data = {
          ...values,
          icon: icon || defaultIcon,
          path: path || null,
          sort,
          business: item?.business || null,
        };
        if (item) await MenuAPI.updateFn({ data: { ...data, id: item.id } });
        else await MenuAPI.addFn({ data });
      }}
    />
  );
}
