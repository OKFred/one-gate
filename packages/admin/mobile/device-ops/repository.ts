import { isPostgresBackend } from '@hodor/core/db/postgresql/runtime';
import * as postgresRepository from './repository.pg';
import { and, count, desc, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import { deviceScopeFilter } from '../common/device-scope-filter.js';

import db from '@hodor/core/db';
import {
  mobileDeviceOpsAuditTable,
  mobileDeviceOpsSessionTable,
  type DeviceOpsSessionStatus,
  type MobileDeviceOpsAudit,
  type MobileDeviceOpsSession,
} from './model.js';

/** D1 persistence for short-lived operations sessions and encrypted audits. */
export class DeviceOpsRepository {
  /** Expire active sessions whose deadlines have elapsed. */
  async expireSessions(now: number): Promise<void> {
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.expireSessions(now);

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
  }

  /** Create a session after clearing expired active rows. */
  async createSession(input: {
    sessionId: string;
    clientId: string;
    actorId: number;
    actorName: string;
    expiresAtUtc: number;
  }): Promise<MobileDeviceOpsSession> {
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.createSession(input);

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
  }

  /** Get a session by public identifier. */
  async getSession(sessionId: string): Promise<MobileDeviceOpsSession | undefined> {
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.getSession(sessionId);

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
  }

  /** List sessions for one device or all devices. */
  async listSessions(input: {
    clientId?: string;
    pageNo: number;
    pageSize: number;
  }): Promise<{ list: MobileDeviceOpsSession[]; total: number }> {
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.listSessions(input);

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
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.updateSession(sessionId, input);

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
  }

  /** List non-sensitive audit indexes. */
  async listAudits(input: {
    clientId?: string;
    sessionId?: string;
    pageNo: number;
    pageSize: number;
  }): Promise<{ list: MobileDeviceOpsAudit[]; total: number }> {
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.listAudits(input);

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
  }

  /** Get an encrypted audit row. */
  async getAudit(id: number): Promise<MobileDeviceOpsAudit | undefined> {
    if (isPostgresBackend()) return postgresRepository.postgresDeviceOpsRepository.getAudit(id);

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
  }

  /** Delete encrypted operations audits after the retention period. */
  async cleanupAudits(before: number): Promise<void> {
    if (isPostgresBackend())
      return postgresRepository.postgresDeviceOpsRepository.cleanupAudits(before);

    await db
      .delete(mobileDeviceOpsAuditTable)
      .where(
        and(
          lte(mobileDeviceOpsAuditTable.createTimeUtc, before),
          deviceScopeFilter(mobileDeviceOpsAuditTable.clientId),
        ),
      );
  }
}

export const deviceOpsRepository = new DeviceOpsRepository();
