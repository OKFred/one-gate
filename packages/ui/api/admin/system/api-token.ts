import { post } from '../../post';

export const listFn = post('/api/v1/admin/system/api-token/list');
export const getFn = post('/api/v1/admin/system/api-token/get');
export const addFn = post('/api/v1/admin/system/api-token/add');
export const updateFn = post('/api/v1/admin/system/api-token/update');
export const deleteFn = post('/api/v1/admin/system/api-token/delete');
export const revokeFn = post('/api/v1/admin/system/api-token/revoke');
