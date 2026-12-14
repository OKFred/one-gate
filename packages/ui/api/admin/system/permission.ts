import { post } from '../../post';

export const listAllFn = post('/api/v1/admin/system/permission/listAll');
export const listFn = post('/api/v1/admin/system/permission/list');
export const getFn = post('/api/v1/admin/system/permission/get');
export const addFn = post('/api/v1/admin/system/permission/add');
export const updateFn = post('/api/v1/admin/system/permission/update');
export const deleteFn = post('/api/v1/admin/system/permission/delete');
