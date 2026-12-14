import { post } from '../../post';

export const listAllFn = post('/api/v1/admin/system/role/listAll');
export const listFn = post('/api/v1/admin/system/role/list');
export const getFn = post('/api/v1/admin/system/role/get');
export const addFn = post('/api/v1/admin/system/role/add');
export const updateFn = post('/api/v1/admin/system/role/update');
export const deleteFn = post('/api/v1/admin/system/role/delete');
export const deleteWithUndoFn = post('/api/v1/admin/system/role/deleteWithUndo');
