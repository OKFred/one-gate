import { permissionChecks } from '@hodor/client/permission/check';
import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react';
import { getButtonPermissionFn } from '@/api/admin/system/auth';
import type { GetButtonPermissionsRes } from '@/api/admin/system/type';
import { useTranslation } from '@/hooks/useTranslation';
import { showSnackbar } from '@/components/Notification';

type PermissionItem = GetButtonPermissionsRes['permissions'][0];
interface PermissionContextType {
  /** 权限列表 */
  permissions: PermissionItem[];
  /** 权限 code 集合，用于快速查找 */
  permissionCodes: Set<string>;
  /** 加载状态 */
  loading: boolean;
  /** 检查是否有多个权限中的任意一个 */
  hasAnyPermission: (codes: string[]) => boolean;
  /** 检查是否同时拥有多个权限 */
  hasAllPermissions: (codes: string[]) => boolean;
  /** 刷新权限 */
  refreshPermissions: () => Promise<void>;
}

const GLOBAL_PERMISSION_CONTEXT_KEY = Symbol.for('__HODOR_GLOBAL_PERMISSION_CONTEXT__');

type GlobalWindow = typeof window & {
  [GLOBAL_PERMISSION_CONTEXT_KEY]?: React.Context<PermissionContextType | undefined>;
};

const PermissionContext = (
  typeof window !== 'undefined'
    ? (window as unknown as GlobalWindow)[GLOBAL_PERMISSION_CONTEXT_KEY] ||
      ((window as unknown as GlobalWindow)[GLOBAL_PERMISSION_CONTEXT_KEY] = createContext<
        PermissionContextType | undefined
      >(undefined))
    : createContext<PermissionContextType | undefined>(undefined)
) as React.Context<PermissionContextType | undefined>;

export const PermissionProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const t = useTranslation();

  const checks = useMemo(() => permissionChecks(permissions), [permissions]);

  // 加载权限数据
  const loadPermissions = useCallback(async () => {
    try {
      setLoading(true);
      const resData = await getButtonPermissionFn({ data: {} });
      const items = resData.data.data.permissions || [];
      if (items.length === 0) {
        showSnackbar({
          message: t('sidebar.menu.system.permission.emptyPrompt'),
          type: 'warning',
        });
      }
      setPermissions(items);
    } catch (error) {
      console.error('Failed to load permissions', error);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  // 初始化加载
  useEffect(() => {
    loadPermissions();
  }, [loadPermissions]);

  const value = useMemo(
    () => ({ permissions, ...checks, loading, refreshPermissions: loadPermissions }),
    [permissions, checks, loading, loadPermissions],
  );

  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
};

export { PermissionContext };
