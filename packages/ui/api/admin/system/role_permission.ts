import { post } from '../../post';

export const listAllFn = post('/api/v1/admin/system/role_permission/listAll');
export const listFn = post('/api/v1/admin/system/role_permission/list');
export const addFn = post('/api/v1/admin/system/role_permission/add');
export const batchAddFn = post('/api/v1/admin/system/role_permission/batchAdd');
export const updateFn = post('/api/v1/admin/system/role_permission/update');
export const deleteFn = post('/api/v1/admin/system/role_permission/delete');
export const batchDeleteFn = post('/api/v1/admin/system/role_permission/batchDelete');
export const getFn = post('/api/v1/admin/system/role_permission/get');
export const getPermissionsByRoleFn = post(
  '/api/v1/admin/system/role_permission/getPermissionsByRole',
);
