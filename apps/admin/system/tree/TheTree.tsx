import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Typography,
} from '@mui/material';
import { Add, ChevronRight, Delete, Edit, ExpandMore } from '@mui/icons-material';
import { SimpleTreeView, TreeItem } from '@mui/x-tree-view';
import { PageLayout, ResponsiveButton, ResponsiveIconButton } from '@/components/Responsive/index';
import { useTranslation } from '@/hooks/useTranslation';
import { subscribeResourceChanges } from '@/utils/delete-undo';
import TheFilter from './TheFilter';
import type { EditorProps } from './TheForm';
import { filterTree, type Branch, type TreeQuery, type TreeRecord } from './tree';

interface Props<T extends TreeRecord> {
  title: string;
  placeholder: string;
  addChild: string;
  confirmDelete: string;
  permissions: { add: string; edit: string; delete: string };
  load: (query: TreeQuery) => Promise<T[]>;
  detail: (record: T) => string | null | undefined;
  icon: (record: T) => ReactNode;
  label: (record: T) => string;
  disabledText: string;
  Form: ComponentType<EditorProps<T>>;
  remove: (record: T, refresh: () => void) => Promise<void>;
  leafOnly?: boolean;
  undoResource?: { type: string; reloadLabel: string };
}

type EditTarget<T> = { item?: T; parentId: number | null };

export default function TheTree<T extends TreeRecord>({
  title,
  placeholder,
  addChild,
  confirmDelete,
  permissions,
  load,
  detail,
  icon,
  label,
  disabledText,
  Form,
  remove,
  leafOnly,
  undoResource,
}: Props<T>) {
  const t = useTranslation();
  const resourceType = undoResource?.type;
  const [editing, setEditing] = useState<EditTarget<T>>();
  const [deleting, setDeleting] = useState<T>();
  const [nodes, setNodes] = useState<Branch<T>[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed' | 'quiet'>('loading');
  const filters = useRef<TreeQuery>({ descend: false });
  const version = useRef(0);
  const mounted = useRef(false);
  const deletingNow = useRef(false);

  const refresh = useCallback(
    async (query = filters.current, quiet = false) => {
      if (!mounted.current) return true;
      const request = ++version.current;
      filters.current = query;
      setStatus('loading');
      setDeleting(undefined);
      try {
        const rows = await load(query);
        if (!mounted.current || request !== version.current) return true;
        const { visible, expanded } = filterTree(rows, query, detail);
        setNodes(visible);
        setExpanded(expanded);
        setStatus('ready');
        return true;
      } catch {
        if (!mounted.current || request !== version.current) return true;
        // 普通请求沿用全局提示和已有数据，撤销刷新交给原浮窗或页面提示。
        setStatus(resourceType ? (quiet ? 'quiet' : 'failed') : 'ready');
        return false;
      }
    },
    [load, detail, resourceType],
  );

  useEffect(() => {
    mounted.current = true;
    const unsubscribe =
      resourceType &&
      subscribeResourceChanges(resourceType, (source) =>
        refresh(filters.current, source === 'local'),
      );
    void refresh();
    return () => {
      mounted.current = false;
      if (unsubscribe) unsubscribe();
    };
  }, [refresh, resourceType]);

  async function confirmDeletion() {
    if (!deleting || deletingNow.current) return;
    deletingNow.current = true;
    setDeleting(undefined);
    try {
      await remove(deleting, () => void refresh());
    } catch {
      // 由请求层或撤销浮窗展示错误。
    } finally {
      deletingNow.current = false;
    }
  }

  function renderNode({ item, children }: Branch<T>): ReactNode {
    const description = detail(item);
    return (
      <TreeItem
        key={item.id}
        itemId={String(item.id)}
        label={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5 }}>
            {icon(item)}
            <Box sx={{ flexGrow: 1 }}>
              {label(item)}
              {description && (
                <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                  ({description})
                </Typography>
              )}
              {!item.isEnabled && (
                <Typography component="span" variant="body2" color="error" sx={{ ml: 1 }}>
                  {disabledText}
                </Typography>
              )}
            </Box>
            <Box sx={{ display: 'flex', gap: 0.5 }} onClick={(e) => e.stopPropagation()}>
              <ResponsiveIconButton
                size="small"
                title={addChild}
                permissionCodes={[permissions.add]}
                onClick={() => setEditing({ parentId: item.id })}
              >
                <Add fontSize="small" />
              </ResponsiveIconButton>
              <ResponsiveIconButton
                size="small"
                title={t('dialog.edit')}
                permissionCodes={[permissions.edit]}
                onClick={() => setEditing({ item, parentId: item.parentId ?? null })}
              >
                <Edit fontSize="small" />
              </ResponsiveIconButton>
              <ResponsiveIconButton
                size="small"
                title={t('dialog.delete')}
                permissionCodes={[permissions.delete]}
                disabled={leafOnly && children.length > 0}
                onClick={() => setDeleting(item)}
              >
                <Delete fontSize="small" />
              </ResponsiveIconButton>
            </Box>
          </Box>
        }
      >
        {children.length > 0 && children.map(renderNode)}
      </TreeItem>
    );
  }

  const add = (
    <ResponsiveButton
      variant="contained"
      startIcon={<Add />}
      permissionCodes={[permissions.add]}
      onClick={() => setEditing({ parentId: null })}
    >
      {t('dialog.add')}
    </ResponsiveButton>
  );

  return (
    <PageLayout title={title} actions={add}>
      <TheFilter placeholder={placeholder} onFilter={refresh} />
      {editing && (
        <Form {...editing} onClose={() => setEditing(undefined)} onSaved={() => void refresh()} />
      )}
      <Box sx={{ mt: 2, p: 2, bgcolor: 'background.paper', borderRadius: 1 }}>
        {status === 'loading' ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress />
          </Box>
        ) : status === 'quiet' ? (
          <Button onClick={() => void refresh()}>{undoResource?.reloadLabel}</Button>
        ) : status === 'failed' ? (
          <Alert
            severity="warning"
            action={
              <Button color="inherit" onClick={() => void refresh()}>
                {t('common.refresh')}
              </Button>
            }
          >
            {t('deleteUndo.listFailed')}
          </Alert>
        ) : nodes.length ? (
          <SimpleTreeView
            slots={{ collapseIcon: ExpandMore, expandIcon: ChevronRight }}
            expandedItems={expanded}
            onExpandedItemsChange={(_, ids) => setExpanded(ids)}
          >
            {nodes.map(renderNode)}
          </SimpleTreeView>
        ) : (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            {t('column.noData')}
          </Typography>
        )}
      </Box>
      <Dialog open={Boolean(deleting)} onClose={() => setDeleting(undefined)}>
        <DialogTitle>{t('dialog.deleteConfirmTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{confirmDelete}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(undefined)} variant={leafOnly ? 'outlined' : 'text'}>
            {t('dialog.cancel')}
          </Button>
          <Button onClick={confirmDeletion} color="error" autoFocus>
            {t('dialog.delete')}
          </Button>
        </DialogActions>
      </Dialog>
    </PageLayout>
  );
}
