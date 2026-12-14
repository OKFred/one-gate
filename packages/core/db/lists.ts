import { asc, desc, count, type Column, type SQL } from 'drizzle-orm';
import type { SQLiteTable, SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { PgTable, PgColumn } from 'drizzle-orm/pg-core';
import db from './index';
import { withPostgresTransaction } from './postgresql/runtime';
import { postgresSafeInteger } from './postgresql/sql';

type Columns<C extends Column> = Record<string, C> & { id: C };
type ListOptions<Filter, Sort> = Filter & { orderBy?: keyof Sort; descend?: boolean };
type Page = { pageNo: number; pageSize: number };

function sortBy<T extends Columns<Column>>(columns: T, options: ListOptions<unknown, T>) {
  const { orderBy = 'id', descend = true } = options;
  const field = Object.hasOwn(columns, orderBy) ? columns[orderBy] : columns.id;
  return descend ? desc(field) : asc(field);
}

/** Keep projections explicit. In particular, token hashes must never enter list results. */
export function sqliteLists<
  Filter,
  Sort extends Columns<SQLiteColumn>,
  Full extends Columns<SQLiteColumn>,
  Brief extends Columns<SQLiteColumn>,
>(
  table: SQLiteTable,
  where: (filter: Filter) => SQL | undefined,
  sort: Sort,
  full: Full,
  brief: Brief,
) {
  type Query = ListOptions<Filter, Sort>;
  return {
    async findPage(params: Query & Page) {
      const filter = where(params);
      const [{ total = 0 } = {}] = await db.select({ total: count() }).from(table).where(filter);
      if (!total) return { total, list: [] as never[] };
      const query = db.select(full).from(table);
      query.where(filter);
      query.orderBy(sortBy(sort, params));
      query.limit(params.pageSize);
      query.offset((params.pageNo - 1) * params.pageSize);
      const list = await query;
      return { total, list };
    },
    async findAll(params: Query) {
      const query = db.select(brief).from(table);
      query.where(where(params));
      query.orderBy(sortBy(sort, params));
      query.limit(10000);
      return query;
    },
  };
}

/** All PostgreSQL reads stay in the caller's scope. The count and page share one transaction. */
export function postgresLists<
  Filter,
  Sort extends Columns<PgColumn>,
  Full extends Columns<PgColumn>,
  Brief extends Columns<PgColumn>,
>(
  table: PgTable,
  where: (filter: Filter) => SQL | undefined,
  sort: Sort,
  full: Full,
  brief: Brief,
) {
  type Query = ListOptions<Filter, Sort>;
  return {
    findPage(params: Query & Page) {
      return withPostgresTransaction(async (db) => {
        const filter = where(params);
        const [row] = await db
          .select({ total: count().mapWith(postgresSafeInteger) })
          .from(table)
          .where(filter);
        const total = row?.total ?? 0;
        if (!total) return { total, list: [] as never[] };
        const query = db.select(full).from(table);
        query.where(filter);
        query.orderBy(sortBy(sort, params));
        query.limit(params.pageSize);
        query.offset((params.pageNo - 1) * params.pageSize);
        const list = await query;
        return { total, list };
      });
    },
    findAll(params: Query) {
      return withPostgresTransaction(async (db) => {
        const query = db.select(brief).from(table);
        query.where(where(params));
        query.orderBy(sortBy(sort, params));
        query.limit(10000);
        return query;
      });
    },
  };
}
