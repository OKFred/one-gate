import { post } from '../../post';

export const listAllFn = post('/api/v1/admin/system/department/listAll');
export const listFn = post('/api/v1/admin/system/department/list');
export const getFn = post('/api/v1/admin/system/department/get');
export const addFn = post('/api/v1/admin/system/department/add');
export const updateFn = post('/api/v1/admin/system/department/update');
export const deleteFn = post('/api/v1/admin/system/department/delete');
export const treeFn = post('/api/v1/admin/system/department/tree');
export const deleteWithUndoFn = post('/api/v1/admin/system/department/deleteWithUndo');

export type DeleteUndoReceipt = NonNullable<
  Awaited<ReturnType<typeof deleteWithUndoFn>>['data']['data']
>;
