import { getPostgresDb, withPostgresTransaction } from '@hodor/core/db/postgresql/runtime';
import { and, count, desc, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { userTable } from '../../system/user/schema.pg.js';
import { mobileDeviceTable } from '../device/schema.pg.js';
import { deviceScopeFilter } from '../common/device-scope-filter.js';

import { mobileDeviceOpsAuditTable, mobileDeviceOpsSessionTable } from './schema.pg.js';
import {
  type DeviceOpsSessionStatus,
  type MobileDeviceOpsAudit,
  type MobileDeviceOpsSession,
} from './model.js';

/** PostgreSQL persistence for short-lived operations sessions and encrypted audits. */
export class DeviceOpsRepository {
  /** Pin a local session to the current credential and recheck both creator and reconnecting user. */
  async liveSessionTokenHash(
    session: { sessionId: string; clientId: string; actorId: number },
    operatorId: number,
  ): Promise<string | null> {
    return withPostgresTransaction(async (db) => {
      const operator = alias(userTable, 'ops_operator');
      const [row] = await db
        .select({ hash: mobileDeviceTable.reportTokenHash })
        .from(mobileDeviceOpsSessionTable)
        .innerJoin(
          mobileDeviceTable,
          eq(mobileDeviceTable.clientId, mobileDeviceOpsSessionTable.clientId),
        )
        .innerJoin(userTable, eq(userTable.id, mobileDeviceOpsSessionTable.actorId))
        .innerJoin(operator, eq(operator.id, operatorId))
        .where(
          and(
            deviceScopeFilter(mobileDeviceOpsSessionTable.clientId),
            eq(mobileDeviceOpsSessionTable.sessionId, session.sessionId),
            eq(mobileDeviceOpsSessionTable.clientId, session.clientId),
            eq(mobileDeviceOpsSessionTable.activeClientId, session.clientId),
            eq(mobileDeviceOpsSessionTable.actorId, session.actorId),
            isNull(mobileDeviceOpsSessionTable.closedAtUtc),
            gt(mobileDeviceOpsSessionTable.expiresAtUtc, Date.now()),
            eq(mobileDeviceTable.isEnabled, true),
            eq(userTable.isEnabled, true),
            eq(operator.isEnabled, true),
          ),
        );
      return row?.hash || null;
    });
  }

  /** A restarted personal host has no surviving sockets or single-use operator tickets. */
  async closeOrphanedSessions(): Promise<void> {
    await withPostgresTransaction(
      async (db) => {
        const now = Date.now();
        await db
          .update(mobileDeviceOpsSessionTable)
          .set({
            status: 'CLOSED',
            activeClientId: null,
            closedAtUtc: now,
            updateTimeUtc: now,
            closeCode: 'OPS_HOST_RESTARTED',
            closeMessage: 'Operations host restarted',
          })
          .where(
            and(
              isNotNull(mobileDeviceOpsSessionTable.activeClientId),
              deviceScopeFilter(mobileDeviceOpsSessionTable.clientId),
            ),
          );
      },
      { write: true },
    );
  }
  /** Expire active sessions whose deadlines have elapsed. */
  async expireSessions(now: number): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .update(mobileDeviceOpsSessionTable)
          .set({
            activeClientId: null,
            status: 'EXPIRED',
            closedAtUtc: now,
            closeCode: 'OPS_SESSION_EXPIRED',
            closeMessage: 'Operations session expired',
            updateTimeUtc: now,
          })
          .where(
            and(
              lte(mobileDeviceOpsSessionTable.expiresAtUtc, now),
              isNotNull(mobileDeviceOpsSessionTable.activeClientId),
              deviceScopeFilter(mobileDeviceOpsSessionTable.clientId),
            ),
          );
      },
      { write: true },
    );
  }

  /** Create a session after clearing expired active rows. */
  async createSession(input: {
    sessionId: string;
    clientId: string;
    actorId: number;
    actorName: string;
    expiresAtUtc: number;
  }): Promise<MobileDeviceOpsSession> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await this.expireSessions(Date.now());
        const [row] = await db
          .insert(mobileDeviceOpsSessionTable)
          .values({
            ...input,
            activeClientId: input.clientId,
            status: 'PENDING_DEVICE',
          })
          .returning();
        return row;
      },
      { write: true },
    );
  }

  /** Get a session by public identifier. */
  async getSession(sessionId: string): Promise<MobileDeviceOpsSession | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [row] = await db
        .select()
        .from(mobileDeviceOpsSessionTable)
        .where(
          and(
            eq(mobileDeviceOpsSessionTable.sessionId, sessionId),
            deviceScopeFilter(mobileDeviceOpsSessionTable.clientId),
          ),
        );
      return row;
    }, {});
  }

  /** List sessions for one device or all devices. */
  async listSessions(input: {
    clientId?: string;
    pageNo: number;
    pageSize: number;
  }): Promise<{ list: MobileDeviceOpsSession[]; total: number }> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const where = and(
        deviceScopeFilter(mobileDeviceOpsSessionTable.clientId),
        input.clientId ? eq(mobileDeviceOpsSessionTable.clientId, input.clientId) : undefined,
      );
      const [totalRow] = await db
        .select({ value: count() })
        .from(mobileDeviceOpsSessionTable)
        .where(where);
      const list = await db
        .select()
        .from(mobileDeviceOpsSessionTable)
        .where(where)
        .orderBy(desc(mobileDeviceOpsSessionTable.createTimeUtc))
        .limit(input.pageSize)
        .offset((input.pageNo - 1) * input.pageSize);
      return { list, total: totalRow?.value || 0 };
    }, {});
  }

  /** Update session state from the Durable Object or MQTT lifecycle event. */
  async updateSession(
    sessionId: string,
    input: {
      status: DeviceOpsSessionStatus;
      code?: string | null;
      message?: string | null;
      connectedAtUtc?: number | null;
      lastActiveAtUtc?: number | null;
      terminal?: boolean;
    },
  ): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        const now = Date.now();
        await db
          .update(mobileDeviceOpsSessionTable)
          .set({
            status: input.status,
            activeClientId: input.terminal ? null : undefined,
            connectedAtUtc: input.connectedAtUtc,
            lastActiveAtUtc: input.lastActiveAtUtc,
            closedAtUtc: input.terminal ? now : undefined,
            closeCode: input.code,
            closeMessage: input.message,
            updateTimeUtc: now,
          })
          .where(
            and(
              eq(mobileDeviceOpsSessionTable.sessionId, sessionId),
              isNotNull(mobileDeviceOpsSessionTable.activeClientId),
              isNull(mobileDeviceOpsSessionTable.closedAtUtc),
              input.terminal ? undefined : gt(mobileDeviceOpsSessionTable.expiresAtUtc, now),
              input.status === 'PENDING_DEVICE'
                ? eq(mobileDeviceOpsSessionTable.status, 'PENDING_DEVICE')
                : undefined,
              deviceScopeFilter(mobileDeviceOpsSessionTable.clientId),
            ),
          );
      },
      { write: true },
    );
  }

  /** List non-sensitive audit indexes. */
  async listAudits(input: {
    clientId?: string;
    sessionId?: string;
    pageNo: number;
    pageSize: number;
  }): Promise<{ list: MobileDeviceOpsAudit[]; total: number }> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const where = and(
        deviceScopeFilter(mobileDeviceOpsAuditTable.clientId),
        input.sessionId ? eq(mobileDeviceOpsAuditTable.sessionId, input.sessionId) : undefined,
        input.clientId ? eq(mobileDeviceOpsAuditTable.clientId, input.clientId) : undefined,
      );
      const [totalRow] = await db
        .select({ value: count() })
        .from(mobileDeviceOpsAuditTable)
        .where(where);
      const list = await db
        .select()
        .from(mobileDeviceOpsAuditTable)
        .where(where)
        .orderBy(desc(mobileDeviceOpsAuditTable.createTimeUtc))
        .limit(input.pageSize)
        .offset((input.pageNo - 1) * input.pageSize);
      return { list, total: totalRow?.value || 0 };
    }, {});
  }

  /** Get an encrypted audit row. */
  async getAudit(id: number): Promise<MobileDeviceOpsAudit | undefined> {
    return withPostgresTransaction(async () => {
      const db = getPostgresDb();

      const [row] = await db
        .select()
        .from(mobileDeviceOpsAuditTable)
        .where(
          and(
            eq(mobileDeviceOpsAuditTable.id, id),
            deviceScopeFilter(mobileDeviceOpsAuditTable.clientId),
          ),
        );
      return row;
    }, {});
  }

  /** Delete encrypted operations audits after the retention period. */
  async cleanupAudits(before: number): Promise<void> {
    return withPostgresTransaction(
      async () => {
        const db = getPostgresDb();

        await db
          .delete(mobileDeviceOpsAuditTable)
          .where(
            and(
              lte(mobileDeviceOpsAuditTable.createTimeUtc, before),
              deviceScopeFilter(mobileDeviceOpsAuditTable.clientId),
            ),
          );
      },
      { write: true },
    );
  }
}

export const deviceOpsRepository = new DeviceOpsRepository();

export const postgresDeviceOpsRepository = new DeviceOpsRepository();
