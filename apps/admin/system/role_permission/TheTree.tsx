import { useMemo, useState } from 'react';
import { Box, Typography, Checkbox, Chip, Collapse, IconButton } from '@mui/material';
import { ExpandMore, ChevronRight, FolderOpen, Folder } from '@mui/icons-material';
import { useTranslation } from '@/hooks/useTranslation';
import type { ListAllPermissionRes } from '@/api/admin/system/type';
import { groupPermissions, toggle, type PermissionGroup } from './selection';

interface Props {
  permissions: ListAllPermissionRes;
  initial: Set<number>;
  selected: Set<number>;
  onToggle: (ids: number[]) => void;
}

export default function TheTree({ permissions, initial, selected, onToggle }: Props) {
  const t = useTranslation();
  const { roots, keys } = useMemo(() => groupPermissions(permissions), [permissions]);
  const [expanded, setExpanded] = useState(() => {
    const paths = new Set<string>();
    for (const { id, business } of permissions) {
      if (!initial.has(id) || !business) continue;
      let path = '';
      for (const part of business.split('.')) {
        path = path ? `${path}.${part}` : part;
        paths.add(path);
      }
    }
    return paths;
  });

  function permissionRow({ id, name, code }: ListAllPermissionRes[number]) {
    const checked = selected.has(id);
    const mark = checked === initial.has(id) ? null : checked ? 'success' : 'error';
    return (
      <Box
        key={id}
        component="label"
        sx={{
          display: 'flex',
          alignItems: 'center',
          py: 0.25,
          px: 1,
          borderRadius: 1,
          cursor: 'pointer',
          '&:hover': { bgcolor: mark ? `${mark}.dark` : 'action.hover' },
          ...(mark && { bgcolor: `${mark}.main`, color: `${mark}.contrastText` }),
        }}
      >
        <Checkbox
          size="small"
          checked={checked}
          onChange={() => onToggle([id])}
          sx={{ p: 0.5, ...(mark && { color: 'inherit', '&.Mui-checked': { color: 'inherit' } }) }}
        />
        <Typography variant="body2" sx={{ mr: 1 }}>
          {name}
        </Typography>
        <Typography variant="caption" sx={{ fontFamily: 'monospace', opacity: 0.7 }}>
          {code}
        </Typography>
        {mark && (
          <Chip
            label={checked ? '+' : '-'}
            size="small"
            sx={{
              ml: 'auto',
              height: 18,
              fontSize: '0.65rem',
              bgcolor: 'transparent',
              color: 'inherit',
              border: '1px solid currentColor',
            }}
          />
        )}
      </Box>
    );
  }

  function renderNode(
    { key, ids, permissions, children }: PermissionGroup<ListAllPermissionRes[number]>,
    depth: number,
  ) {
    const open = expanded.has(key);
    const count = ids.filter((id) => selected.has(id)).length;
    const all = count === ids.length;
    const partial = count > 0 && !all;
    const label = t('businessType.' + key);
    const Arrow = open ? ExpandMore : ChevronRight;
    const Icon = open ? FolderOpen : Folder;
    return (
      <Box key={key}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            pl: depth * 3 + 1,
            pr: 1,
            py: 0.5,
            cursor: 'pointer',
            '&:hover': { bgcolor: 'action.hover' },
            borderBottom: 1,
            borderColor: 'divider',
          }}
          onClick={() => setExpanded((prev) => toggle(prev, [key]))}
        >
          <IconButton
            size="small"
            aria-expanded={open}
            aria-label={label}
            sx={{ mr: 0.5, p: 0.25 }}
          >
            <Arrow fontSize="small" />
          </IconButton>
          <Checkbox
            size="small"
            checked={all}
            indeterminate={partial}
            slotProps={{ input: { 'aria-label': label } }}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggle(ids)}
            sx={{ p: 0.5 }}
          />
          <Icon fontSize="small" color={open ? 'primary' : 'action'} sx={{ mx: 0.5 }} />
          <Typography variant="body2" sx={{ fontWeight: 600, mr: 1 }}>
            {label}
          </Typography>
          <Chip
            label={`${count}/${ids.length}`}
            size="small"
            color={all ? 'success' : partial ? 'warning' : 'default'}
            sx={{ height: 20, fontSize: '0.7rem' }}
          />
        </Box>
        <Collapse in={open}>
          <Box sx={{ pl: depth * 3 + 5, pr: 2, py: 0.5 }}>{permissions.map(permissionRow)}</Box>
          {children.map((child) => renderNode(child, depth + 1))}
        </Collapse>
      </Box>
    );
  }

  return (
    <Box sx={{ flexGrow: 1, overflow: 'auto' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 2,
          py: 1,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Typography variant="body2" color="text.secondary" sx={{ mr: 'auto' }}>
          {`${selected.size} / ${permissions.length}`}
        </Typography>
        <Chip
          label={t('common.expandAll')}
          size="small"
          variant="outlined"
          onClick={() => setExpanded(new Set(keys))}
        />
        <Chip
          label={t('common.collapseAll')}
          size="small"
          variant="outlined"
          onClick={() => setExpanded(new Set())}
        />
      </Box>
      {roots.map((node) => renderNode(node, 0))}
    </Box>
  );
}
