import { type AppDatabase } from "@hodor/core/db/index";

export interface JobContext {
  params: Record<string, unknown>;
  db: AppDatabase;
}

export type JobHandler = (ctx: JobContext) => Promise<void>;

/**
 * 统一的任务执行函数映射表
 */
export const jobsRegistry: Record<string, JobHandler> = {};
