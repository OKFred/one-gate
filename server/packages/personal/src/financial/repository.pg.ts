import {
  BusinessError,
  BusinessErrorCode,
} from "@hodor/core/middleware/errorHandler/businessError";
function ownerId(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new BusinessError(BusinessErrorCode.PERMISSION_DENIED);
  return value;
}
import {
  getPostgresDb,
  withPostgresTransaction,
} from "@hodor/core/db/postgresql/runtime";
import {
  incomeRecordsTable,
  expenseRecordsTable,
  financialDataSourcesTable,
} from "./schema.pg.js";
import {
  type IncomeRecordPOLike,
  type ExpenseRecordPOLike,
  type FinancialDataSourcePOLike,
} from "./model.js";
import {
  eq,
  like,
  or,
  and,
  count,
  desc,
  asc,
  sum,
  type SQL,
} from "drizzle-orm";
import { pgTimestampUtcSql as getCurrentTimestampUtcSql } from "@hodor/core/db/postgresql/columns";
export const financialRepository = {
  // Income
  async findIncomePage(params: {
    keyword?: string;
    sourceCategory?: string;
    creatorId: number;
    orderBy?: keyof IncomeRecordPOLike;
    descend?: boolean;
    pageNo?: number;
    pageSize?: number;
  }) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const {
          keyword,
          sourceCategory,
          creatorId,
          orderBy = "incomeDateUtc",
          descend = true,
          pageNo = 1,
          pageSize = 10,
        } = params;
        const conditions: SQL[] = [
          eq(incomeRecordsTable.creatorId, ownerId(creatorId)),
        ];
        if (sourceCategory)
          conditions.push(
            eq(incomeRecordsTable.sourceCategory, sourceCategory)
          );
        if (keyword) {
          const pattern = `%${keyword}%`;
          conditions.push(
            or(
              like(incomeRecordsTable.payer, pattern),
              like(incomeRecordsTable.remark, pattern)
            )!
          );
        }
        const whereClause =
          conditions.length > 0 ? and(...conditions) : undefined;
        const [totalRow] = await db
          .select({ total: count() })
          .from(incomeRecordsTable)
          .where(whereClause);
        const total = totalRow?.total || 0;
        const getIncomeOrder = () => {
          if (orderBy === "id")
            return descend
              ? desc(incomeRecordsTable.id)
              : asc(incomeRecordsTable.id);
          if (orderBy === "amount")
            return descend
              ? desc(incomeRecordsTable.amount)
              : asc(incomeRecordsTable.amount);
          return descend
            ? desc(incomeRecordsTable.incomeDateUtc)
            : asc(incomeRecordsTable.incomeDateUtc);
        };
        const list = await db
          .select()
          .from(incomeRecordsTable)
          .where(whereClause)
          .orderBy(getIncomeOrder())
          .offset((pageNo - 1) * pageSize)
          .limit(pageSize);
        return { total, list };
      },
      { write: false }
    );
  },
  async insertIncome(
    data: Omit<IncomeRecordPOLike, "id" | "createTimeUtc" | "updateTimeUtc">
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        ownerId(data.creatorId);
        const [res] = await db
          .insert(incomeRecordsTable)
          .values({ ...data, createTimeUtc: getCurrentTimestampUtcSql() })
          .returning({ id: incomeRecordsTable.id });
        return res;
      },
      { write: true }
    );
  },
  async updateIncome(
    creatorId: number,
    id: number,
    data: Partial<
      Omit<
        IncomeRecordPOLike,
        "id" | "createTimeUtc" | "updateTimeUtc" | "creatorId" | "creatorName"
      >
    >
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .update(incomeRecordsTable)
          .set({ ...data, updateTimeUtc: getCurrentTimestampUtcSql() })
          .where(
            and(
              eq(incomeRecordsTable.creatorId, ownerId(creatorId)),
              eq(incomeRecordsTable.id, id)
            )
          )
          .returning({ id: incomeRecordsTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  async deleteIncome(creatorId: number, id: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .delete(incomeRecordsTable)
          .where(
            and(
              eq(incomeRecordsTable.creatorId, ownerId(creatorId)),
              eq(incomeRecordsTable.id, id)
            )
          )
          .returning({ id: incomeRecordsTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  // Expense
  async findExpensePage(params: {
    keyword?: string;
    expenseCategory?: string;
    creatorId: number;
    orderBy?: keyof ExpenseRecordPOLike;
    descend?: boolean;
    pageNo?: number;
    pageSize?: number;
  }) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const {
          keyword,
          expenseCategory,
          creatorId,
          orderBy = "expenseDateUtc",
          descend = true,
          pageNo = 1,
          pageSize = 10,
        } = params;
        const conditions: SQL[] = [
          eq(expenseRecordsTable.creatorId, ownerId(creatorId)),
        ];
        if (expenseCategory)
          conditions.push(
            eq(expenseRecordsTable.expenseCategory, expenseCategory)
          );
        if (keyword) {
          const pattern = `%${keyword}%`;
          conditions.push(
            or(
              like(expenseRecordsTable.payee, pattern),
              like(expenseRecordsTable.remark, pattern)
            )!
          );
        }
        const whereClause =
          conditions.length > 0 ? and(...conditions) : undefined;
        const [totalRow] = await db
          .select({ total: count() })
          .from(expenseRecordsTable)
          .where(whereClause);
        const total = totalRow?.total || 0;
        const getExpenseOrder = () => {
          if (orderBy === "id")
            return descend
              ? desc(expenseRecordsTable.id)
              : asc(expenseRecordsTable.id);
          if (orderBy === "amount")
            return descend
              ? desc(expenseRecordsTable.amount)
              : asc(expenseRecordsTable.amount);
          return descend
            ? desc(expenseRecordsTable.expenseDateUtc)
            : asc(expenseRecordsTable.expenseDateUtc);
        };
        const list = await db
          .select()
          .from(expenseRecordsTable)
          .where(whereClause)
          .orderBy(getExpenseOrder())
          .offset((pageNo - 1) * pageSize)
          .limit(pageSize);
        return { total, list };
      },
      { write: false }
    );
  },
  async insertExpense(
    data: Omit<ExpenseRecordPOLike, "id" | "createTimeUtc" | "updateTimeUtc">
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        ownerId(data.creatorId);
        const [res] = await db
          .insert(expenseRecordsTable)
          .values({ ...data, createTimeUtc: getCurrentTimestampUtcSql() })
          .returning({ id: expenseRecordsTable.id });
        return res;
      },
      { write: true }
    );
  },
  async updateExpense(
    creatorId: number,
    id: number,
    data: Partial<
      Omit<
        ExpenseRecordPOLike,
        "id" | "createTimeUtc" | "updateTimeUtc" | "creatorId" | "creatorName"
      >
    >
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .update(expenseRecordsTable)
          .set({ ...data, updateTimeUtc: getCurrentTimestampUtcSql() })
          .where(
            and(
              eq(expenseRecordsTable.creatorId, ownerId(creatorId)),
              eq(expenseRecordsTable.id, id)
            )
          )
          .returning({ id: expenseRecordsTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  async deleteExpense(creatorId: number, id: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .delete(expenseRecordsTable)
          .where(
            and(
              eq(expenseRecordsTable.creatorId, ownerId(creatorId)),
              eq(expenseRecordsTable.id, id)
            )
          )
          .returning({ id: expenseRecordsTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  // Dashboard Aggregation
  async getDashboardStats(creatorId: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const [incomeRes] = await db
          .select({ totalIncome: sum(incomeRecordsTable.amount) })
          .from(incomeRecordsTable)
          .where(eq(incomeRecordsTable.creatorId, ownerId(creatorId)));
        const [expenseRes] = await db
          .select({ totalExpense: sum(expenseRecordsTable.amount) })
          .from(expenseRecordsTable)
          .where(eq(expenseRecordsTable.creatorId, ownerId(creatorId)));
        const totalIncome = Number(incomeRes?.totalIncome || 0);
        const totalExpense = Number(expenseRes?.totalExpense || 0);
        const netBalance = totalIncome - totalExpense;
        const savingsRate =
          totalIncome > 0
            ? ((totalIncome - totalExpense) / totalIncome) * 100
            : 0;
        const incomeCategoryRows = await db
          .select({
            category: incomeRecordsTable.sourceCategory,
            total: sum(incomeRecordsTable.amount),
          })
          .from(incomeRecordsTable)
          .where(eq(incomeRecordsTable.creatorId, ownerId(creatorId)))
          .groupBy(incomeRecordsTable.sourceCategory);
        const expenseCategoryRows = await db
          .select({
            category: expenseRecordsTable.expenseCategory,
            total: sum(expenseRecordsTable.amount),
          })
          .from(expenseRecordsTable)
          .where(eq(expenseRecordsTable.creatorId, ownerId(creatorId)))
          .groupBy(expenseRecordsTable.expenseCategory);
        return {
          totalIncome,
          totalExpense,
          netBalance,
          savingsRate: Math.max(0, Math.round(savingsRate * 100) / 100),
          incomeBreakdown: incomeCategoryRows.map((r) => ({
            category: r.category,
            amount: Number(r.total || 0),
          })),
          expenseBreakdown: expenseCategoryRows.map((r) => ({
            category: r.category,
            amount: Number(r.total || 0),
          })),
        };
      },
      { write: false }
    );
  },
  // Data Sources
  async findDataSourcePage(params: {
    creatorId: number;
    pageNo?: number;
    pageSize?: number;
  }) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const { creatorId, pageNo = 1, pageSize = 10 } = params;
        const whereClause = eq(
          financialDataSourcesTable.creatorId,
          ownerId(creatorId)
        );
        const [totalRow] = await db
          .select({ total: count() })
          .from(financialDataSourcesTable)
          .where(whereClause);
        const total = totalRow?.total || 0;
        const list = await db
          .select()
          .from(financialDataSourcesTable)
          .where(whereClause)
          .orderBy(desc(financialDataSourcesTable.id))
          .offset((pageNo - 1) * pageSize)
          .limit(pageSize);
        return { total, list };
      },
      { write: false }
    );
  },
  async insertDataSource(
    data: Omit<
      FinancialDataSourcePOLike,
      "id" | "createTimeUtc" | "updateTimeUtc"
    >
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        ownerId(data.creatorId);
        const [res] = await db
          .insert(financialDataSourcesTable)
          .values({ ...data, createTimeUtc: getCurrentTimestampUtcSql() })
          .returning({ id: financialDataSourcesTable.id });
        return res;
      },
      { write: true }
    );
  },
  async updateDataSource(
    creatorId: number,
    id: number,
    data: Partial<
      Omit<
        FinancialDataSourcePOLike,
        "id" | "createTimeUtc" | "updateTimeUtc" | "creatorId" | "creatorName"
      >
    >
  ) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .update(financialDataSourcesTable)
          .set({ ...data, updateTimeUtc: getCurrentTimestampUtcSql() })
          .where(
            and(
              eq(financialDataSourcesTable.creatorId, ownerId(creatorId)),
              eq(financialDataSourcesTable.id, id)
            )
          )
          .returning({ id: financialDataSourcesTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  async deleteDataSource(creatorId: number, id: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const rows = await db
          .delete(financialDataSourcesTable)
          .where(
            and(
              eq(financialDataSourcesTable.creatorId, ownerId(creatorId)),
              eq(financialDataSourcesTable.id, id)
            )
          )
          .returning({ id: financialDataSourcesTable.id });
        return rows.length > 0;
      },
      { write: true }
    );
  },
  async findDataSourceById(creatorId: number, id: number) {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();
        const [row] = await db
          .select()
          .from(financialDataSourcesTable)
          .where(
            and(
              eq(financialDataSourcesTable.creatorId, ownerId(creatorId)),
              eq(financialDataSourcesTable.id, id)
            )
          );
        return row || null;
      },
      { write: false }
    );
  },
};
