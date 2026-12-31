import type { AxiosConfig } from '../../config';
import { axiosPlus } from '../../config';

export const dispatchFn = (
  axiosConfig: Omit<
    AxiosConfig<'/api/v1/admin/mobile/async-task/dispatch', 'post'>,
    'url' | 'method'
  >,
) =>
  axiosPlus({
    url: '/api/v1/admin/mobile/async-task/dispatch',
    method: 'post',
    ...axiosConfig,
  });

export const getFn = (
  axiosConfig: Omit<AxiosConfig<'/api/v1/admin/mobile/async-task/get', 'post'>, 'url' | 'method'>,
) =>
  axiosPlus({
    url: '/api/v1/admin/mobile/async-task/get',
    method: 'post',
    ...axiosConfig,
  });

export const listFn = (
  axiosConfig: Omit<AxiosConfig<'/api/v1/admin/mobile/async-task/list', 'post'>, 'url' | 'method'>,
) =>
  axiosPlus({
    url: '/api/v1/admin/mobile/async-task/list',
    method: 'post',
    ...axiosConfig,
  });

export const stateFn = (
  axiosConfig: Omit<AxiosConfig<'/api/v1/admin/mobile/async-task/state', 'post'>, 'url' | 'method'>,
) =>
  axiosPlus({
    url: '/api/v1/admin/mobile/async-task/state',
    method: 'post',
    ...axiosConfig,
  });

export const cancelFn = (
  axiosConfig: Omit<
    AxiosConfig<'/api/v1/admin/mobile/async-task/cancel', 'post'>,
    'url' | 'method'
  >,
) =>
  axiosPlus({
    url: '/api/v1/admin/mobile/async-task/cancel',
    method: 'post',
    ...axiosConfig,
  });

export type DeviceTaskState = Awaited<ReturnType<typeof stateFn>>['data']['data'];
export type DeviceTaskDetail = Awaited<ReturnType<typeof getFn>>['data']['data'];

export const watchFn = (
  config: Omit<AxiosConfig<'/api/v1/admin/mobile/async-task/watch', 'post'>, 'url' | 'method'>,
) => axiosPlus({ url: '/api/v1/admin/mobile/async-task/watch', method: 'post', ...config });

export const replayFn = (
  config: Omit<AxiosConfig<'/api/v1/admin/mobile/async-task/replay', 'post'>, 'url' | 'method'>,
) => axiosPlus({ url: '/api/v1/admin/mobile/async-task/replay', method: 'post', ...config });

export const eraseFn = (
  config: Omit<AxiosConfig<'/api/v1/admin/mobile/async-task/erase', 'post'>, 'url' | 'method'>,
) => axiosPlus({ url: '/api/v1/admin/mobile/async-task/erase', method: 'post', ...config });

export type TaskTimeline = Awaited<ReturnType<typeof replayFn>>['data']['data'];
export type TaskMediaEvent = TaskTimeline['events'][number];
