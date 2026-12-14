import { post } from '../../post';

export const listAllFn = post('/api/v1/admin/system/user/listAll');
export const listFn = post('/api/v1/admin/system/user/list');
export const getFn = post('/api/v1/admin/system/user/get');
export const addFn = post('/api/v1/admin/system/user/add');
export const updateFn = post('/api/v1/admin/system/user/update');
export const deleteFn = post('/api/v1/admin/system/user/delete');
