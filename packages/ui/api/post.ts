import type { paths } from '@/types/openapi';
import { axiosPlus, type AxiosConfig } from './config';

type PostPath = { [P in keyof paths]: paths[P] extends { post: object } ? P : never }[keyof paths];

/** 固定操作，保留每个 OpenAPI 路径的请求、响应及会话处理。 */
export function post<P extends PostPath>(url: P) {
  return (config: Omit<AxiosConfig<P, 'post'>, 'url' | 'method'>) =>
    axiosPlus<P, 'post'>({ ...config, url, method: 'post' });
}
