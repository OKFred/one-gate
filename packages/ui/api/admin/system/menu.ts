import { post } from '../../post';

export const treeFn = post('/api/v1/admin/system/menu/tree');
export const listAllFn = post('/api/v1/admin/system/menu/listAll');
export const listFn = post('/api/v1/admin/system/menu/list');
export const getFn = post('/api/v1/admin/system/menu/get');
export const addFn = post('/api/v1/admin/system/menu/add');
export const updateFn = post('/api/v1/admin/system/menu/update');
export const deleteFn = post('/api/v1/admin/system/menu/delete');
