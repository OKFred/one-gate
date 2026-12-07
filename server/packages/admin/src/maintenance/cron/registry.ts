import { type AppDatabase } from "@hodor/core/db/index";
import type { PostgresDatabase } from "@hodor/core/db/postgresql/runtime";

export interface JobContext {
  params: Record<string, unknown>;
  db: AppDatabase | PostgresDatabase;
}

/** Trusted handlers may explicitly declare retry safety; external effects keep the default. */
export type JobHandler = ((ctx: JobContext) => Promise<void>) & {
  readonly retrySafe?: boolean;
};

/**
 * 统一的任务执行函数映射表
 */
export const jobsRegistry: Record<string, JobHandler> = {};
