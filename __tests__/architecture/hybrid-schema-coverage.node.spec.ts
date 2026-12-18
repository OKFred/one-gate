import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { getTableColumns, is, SQL } from 'drizzle-orm';
import {
  PgDialect,
  PgTable,
  pgTable,
  type PgColumn,
  getTableConfig as pgConfig,
} from 'drizzle-orm/pg-core';
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as postgres from '../../tooling/backend/postgresql/schema';
import { PG_MAX_SAFE_INTEGER } from '@hodor/core/db/postgresql/columns';
import { pgJsonText } from '@hodor/core/db/postgresql/json-column';
import * as sqlite0 from '../../packages/admin/base/webhook_config/model';
import * as sqlite1 from '../../packages/admin/data/schema_form/model';
import * as sqlite2 from '../../packages/admin/data/schema_form_data/model';
import * as sqlite3 from '../../packages/admin/mail/account/model';
import {
  mailReadMessageTable,
  mailReadStateTable,
} from '../../packages/admin/mail/inbox/state/model';
import * as sqlite4 from '../../packages/admin/mail/recipient/model';
import * as sqlite5 from '../../packages/admin/mail/template/model';
import * as sqlite6 from '../../packages/admin/maintenance/api-docs/model';
import * as sqlite7 from '../../packages/admin/maintenance/api-task/model';
import * as sqlite8 from '../../packages/admin/maintenance/cron/model';
import * as sqlite9 from '../../packages/admin/mobile/app/model';
import * as sqlite10 from '../../packages/admin/mobile/app-version/model';
import * as sqlite11 from '../../packages/admin/mobile/async-task/model';
import * as sqlite12 from '../../packages/admin/mobile/async-task/runtime/model';
import * as sqlite13 from '../../packages/admin/mobile/client-deployment/model';
import * as sqlite14 from '../../packages/admin/mobile/device/model';
import * as sqlite15 from '../../packages/admin/mobile/device-app/model';
import * as sqlite16 from '../../packages/admin/mobile/device-ops/model';
import * as sqlite17 from '../../packages/admin/mobile/network-routing/model';
import * as sqlite18 from '../../packages/admin/system/auth/oauth/model';
import * as sqlite19 from '../../packages/admin/system/auth/sso/model';
import * as sqlite20 from '../../packages/admin/system/authorization/model';
import * as sqlite21 from '../../packages/admin/system/user/model';
import * as sqlite22 from '../../packages/admin/voice/model';
import * as sqlite23 from '../../packages/enterprise/executive/workflow/model';
import * as sqlite24 from '../../packages/enterprise/organization/attendance/model';
import * as sqlite25 from '../../packages/personal/family/model';
import * as sqlite26 from '../../packages/personal/financial/model';
import * as sqlite27 from '../../packages/personal/health/model';
import * as sqlite28 from '../../packages/personal/social/model';

const migratedTables = [
  { sqlite: sqlite0.webhookConfigTable, postgres: postgres.webhookConfigTable },
  { sqlite: sqlite1.schemaFormTable, postgres: postgres.schemaFormTable },
  {
    sqlite: sqlite2.schemaFormDataTable,
    postgres: postgres.schemaFormDataTable,
  },
  { sqlite: sqlite3.mailAccountTable, postgres: postgres.mailAccountTable },
  { sqlite: mailReadStateTable, postgres: postgres.mailReadStateTable },
  { sqlite: mailReadMessageTable, postgres: postgres.mailReadMessageTable },
  { sqlite: sqlite4.mailRecipientTable, postgres: postgres.mailRecipientTable },
  { sqlite: sqlite5.mailTemplateTable, postgres: postgres.mailTemplateTable },
  { sqlite: sqlite6.apiDocsTable, postgres: postgres.apiDocsTable },
  { sqlite: sqlite7.apiTaskTable, postgres: postgres.apiTaskTable },
  { sqlite: sqlite8.cronTable, postgres: postgres.cronTable },
  { sqlite: sqlite8.cronLogTable, postgres: postgres.cronLogTable },
  { sqlite: sqlite9.mobileAppTable, postgres: postgres.mobileAppTable },
  {
    sqlite: sqlite10.mobileAppVersionTable,
    postgres: postgres.mobileAppVersionTable,
  },
  {
    sqlite: sqlite11.mobileAsyncTaskTable,
    postgres: postgres.mobileAsyncTaskTable,
  },
  {
    sqlite: sqlite12.mobileTaskRuntimeTable,
    postgres: postgres.mobileTaskRuntimeTable,
  },
  {
    sqlite: sqlite13.mobileClientReleaseTable,
    postgres: postgres.mobileClientReleaseTable,
  },
  {
    sqlite: sqlite13.mobileClientEnvironmentTable,
    postgres: postgres.mobileClientEnvironmentTable,
  },
  {
    sqlite: sqlite13.mobileClientEnvironmentRevisionTable,
    postgres: postgres.mobileClientEnvironmentRevisionTable,
  },
  {
    sqlite: sqlite13.mobileClientDeploymentTable,
    postgres: postgres.mobileClientDeploymentTable,
  },
  { sqlite: sqlite14.mobileDeviceTable, postgres: postgres.mobileDeviceTable },
  {
    sqlite: sqlite14.mobileDeviceEventTable,
    postgres: postgres.mobileDeviceEventTable,
  },
  {
    sqlite: sqlite15.mobileDeviceAppTable,
    postgres: postgres.mobileDeviceAppTable,
  },
  {
    sqlite: sqlite16.mobileDeviceOpsSessionTable,
    postgres: postgres.mobileDeviceOpsSessionTable,
  },
  {
    sqlite: sqlite16.mobileDeviceOpsAuditTable,
    postgres: postgres.mobileDeviceOpsAuditTable,
  },
  {
    sqlite: sqlite17.mobileNetworkRoutingTable,
    postgres: postgres.mobileNetworkRoutingTable,
  },
  { sqlite: sqlite18.oauthStateTable, postgres: postgres.oauthStateTable },
  {
    sqlite: sqlite19.ssoConnectionTable,
    postgres: postgres.ssoConnectionTable,
  },
  {
    sqlite: sqlite19.userSsoIdentityTable,
    postgres: postgres.userSsoIdentityTable,
  },
  {
    sqlite: sqlite19.ssoOidcTransactionTable,
    postgres: postgres.ssoOidcTransactionTable,
  },
  {
    sqlite: sqlite20.authorizationConnectionTable,
    postgres: postgres.authorizationConnectionTable,
  },
  { sqlite: sqlite21.userOauthTable, postgres: postgres.userOauthTable },
  {
    sqlite: sqlite22.voiceSessionLogTable,
    postgres: postgres.voiceSessionLogTable,
  },
  { sqlite: sqlite23.workflowTable, postgres: postgres.workflowTable },
  { sqlite: sqlite23.workflowLogTable, postgres: postgres.workflowLogTable },
  { sqlite: sqlite24.attendanceTable, postgres: postgres.attendanceTable },
  {
    sqlite: sqlite25.familyMembersTable,
    postgres: postgres.familyMembersTable,
  },
  {
    sqlite: sqlite26.incomeRecordsTable,
    postgres: postgres.incomeRecordsTable,
  },
  {
    sqlite: sqlite26.expenseRecordsTable,
    postgres: postgres.expenseRecordsTable,
  },
  {
    sqlite: sqlite26.financialDataSourcesTable,
    postgres: postgres.financialDataSourcesTable,
  },
  {
    sqlite: sqlite27.medicalRecordsTable,
    postgres: postgres.medicalRecordsTable,
  },
  {
    sqlite: sqlite28.socialContactsTable,
    postgres: postgres.socialContactsTable,
  },
  {
    sqlite: sqlite28.socialRelationsTable,
    postgres: postgres.socialRelationsTable,
  },
];
const dialect = new PgDialect();

function indexShape(config: {
  name?: string;
  unique: boolean;
  columns: readonly unknown[];
  where?: SQL;
}) {
  return {
    name: config.name,
    unique: config.unique,
    columns: config.columns.map((column) => {
      if (is(column, SQL)) return dialect.sqlToQuery(column).sql;
      if (!column || typeof column !== 'object' || !('name' in column)) {
        throw new Error('Unexpected schema index column');
      }
      return column.name;
    }),
    where: config.where ? dialect.sqlToQuery(config.where).sql : null,
  };
}

function sqliteTableNames(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === 'node_modules' || entry.name === 'dist' ? [] : sqliteTableNames(file);
    if (entry.name !== 'model.ts') return [];
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const names: string[] = [];
    function visit(node: ts.Node): void {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'sqliteTable' &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      )
        names.push(node.arguments[0].text);
      ts.forEachChild(node, visit);
    }
    visit(source);
    return names;
  });
}

describe('hybrid PostgreSQL schema coverage', () => {
  it('registers every SQLite business table without duplicate table exports', () => {
    const expected = sqliteTableNames(
      fileURLToPath(new URL('../../packages', import.meta.url)),
    ).sort();
    const tables = Object.values<unknown>(postgres).filter((value): value is PgTable =>
      is(value, PgTable),
    );
    const actual = tables.map((table) => pgConfig(table).name);
    expect(new Set(actual).size).toBe(actual.length);
    const infrastructure = [
      'one_gate_write_guard',
      'one_gate_background_lease',
      'one_gate_job_execution',
    ];
    expect(infrastructure.every((name) => actual.includes(name))).toBe(true);
    expect(actual.filter((name) => !infrastructure.includes(name)).sort()).toEqual(expected);
    for (const table of tables) {
      const config = pgConfig(table);
      const names = [
        ...config.checks.map((check) => check.name),
        ...config.indexes.map((index) => index.config.name),
        ...config.foreignKeys.map((foreignKey) => foreignKey.getName()),
        ...config.uniqueConstraints.map((constraint) => constraint.getName()),
      ];
      expect(names.every((name) => Buffer.byteLength(name, 'utf8') <= 63)).toBe(true);
    }
  });

  it.each(migratedTables)(
    'preserves columns, nullability, indexes and number bounds for $sqlite',
    ({ sqlite, postgres: pgTable }) => {
      const source = sqliteConfig(sqlite);
      const target = pgConfig(pgTable);
      expect(target.name).toBe(source.name);
      const sourceColumns = getTableColumns(sqlite);
      const targetColumns: Record<string, PgColumn> = getTableColumns(pgTable);
      expect(Object.keys(targetColumns).sort()).toEqual(Object.keys(sourceColumns).sort());
      for (const [key, column] of Object.entries(sourceColumns)) {
        const migrated = targetColumns[key];
        expect(migrated.name).toBe(column.name);
        expect(migrated.notNull).toBe(column.notNull);
        expect(migrated.primary).toBe(column.primary);
        expect(migrated.isUnique).toBe(column.isUnique);
        if (column.columnType === 'SQLiteBoolean') expect(migrated.getSQLType()).toBe('boolean');
        if (column.columnType === 'SQLiteReal')
          expect(migrated.getSQLType()).toBe('double precision');
        if (column.columnType === 'SQLiteTextJson') expect(migrated.getSQLType()).toBe('text');
        if (column.columnType === 'SQLiteInteger') {
          expect(migrated.columnType).toBe('PgBigInt53');
          expect(
            target.checks.some((constraint) => {
              const sql = dialect.sqlToQuery(constraint.value).sql;
              return sql.includes(
                '"' + column.name + '" BETWEEN -9007199254740991 AND 9007199254740991',
              );
            }),
          ).toBe(true);
        }
      }
      const indexOrder = (left: { name?: string }, right: { name?: string }) =>
        String(left.name).localeCompare(String(right.name));
      expect(target.indexes.map(({ config }) => indexShape(config)).sort(indexOrder)).toEqual(
        source.indexes.map(({ config }) => indexShape(config)).sort(indexOrder),
      );
      for (const constraint of source.checks) {
        const migrated = target.checks.find((check) => check.name === constraint.name);
        expect(migrated).toBeDefined();
        expect(dialect.sqlToQuery(migrated!.value).sql).toBe(
          dialect.sqlToQuery(constraint.value).sql,
        );
      }
      expect(
        target.checks.every((constraint) => Buffer.byteLength(constraint.name, 'utf8') <= 63),
      ).toBe(true);
      const identity = target.columns.find((column) => column.generatedIdentity)?.generatedIdentity;
      if (source.columns.some((column) => column.primary && column.columnType === 'SQLiteInteger'))
        expect(identity?.sequenceOptions).toMatchObject({
          minValue: 1,
          maxValue: PG_MAX_SAFE_INTEGER,
        });
    },
  );

  it('preserves the device-runtime foreign key and cascade', () => {
    const foreignKey = pgConfig(postgres.mobileTaskRuntimeTable).foreignKeys[0];
    const reference = foreignKey.reference();
    expect(pgConfig(reference.foreignTable).name).toBe('admin_mobile_device');
    expect(reference.columns.map((column) => column.name)).toEqual(['client_id']);
    expect(reference.foreignColumns.map((column) => column.name)).toEqual(['client_id']);
    expect(foreignKey.onDelete).toBe('cascade');
  });

  it('round-trips JSON-mode text and rejects invalid driver values', () => {
    const column = pgTable('json_value_fixture', {
      value: pgJsonText('value'),
    }).value;
    for (const value of [
      null,
      false,
      0,
      'text',
      ['read', 'write'],
      { nested: [1, null, '中文'] },
    ]) {
      const stored = column.mapToDriverValue(value);
      expect(typeof stored).toBe('string');
      expect(column.mapFromDriverValue(stored)).toEqual(value);
    }
    expect(() => column.mapFromDriverValue('not json')).toThrow();
    expect(() => column.mapToDriverValue(undefined)).toThrow('JSON value is required');
    expect(postgres.mobileDeviceTable.capabilitiesJson.mapFromDriverValue('{"plain":true}')).toBe(
      '{"plain":true}',
    );
  });

  it('keeps migrated row types compatible with SQLite callers', () => {
    expectTypeOf<typeof postgres.webhookConfigTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite0.webhookConfigTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.schemaFormTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite1.schemaFormTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.schemaFormDataTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite2.schemaFormDataTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mailAccountTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite3.mailAccountTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mailReadStateTable.$inferSelect>().toEqualTypeOf<
      typeof mailReadStateTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mailReadMessageTable.$inferSelect>().toEqualTypeOf<
      typeof mailReadMessageTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mailRecipientTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite4.mailRecipientTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mailTemplateTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite5.mailTemplateTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.apiDocsTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite6.apiDocsTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.apiTaskTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite7.apiTaskTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.cronTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite8.cronTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.cronLogTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite8.cronLogTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileAppTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite9.mobileAppTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileAppVersionTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite10.mobileAppVersionTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileAsyncTaskTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite11.mobileAsyncTaskTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileTaskRuntimeTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite12.mobileTaskRuntimeTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileClientReleaseTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite13.mobileClientReleaseTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileClientEnvironmentTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite13.mobileClientEnvironmentTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileClientEnvironmentRevisionTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite13.mobileClientEnvironmentRevisionTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileClientDeploymentTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite13.mobileClientDeploymentTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileDeviceTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite14.mobileDeviceTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileDeviceEventTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite14.mobileDeviceEventTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileDeviceAppTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite15.mobileDeviceAppTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileDeviceOpsSessionTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite16.mobileDeviceOpsSessionTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileDeviceOpsAuditTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite16.mobileDeviceOpsAuditTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.mobileNetworkRoutingTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite17.mobileNetworkRoutingTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.oauthStateTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite18.oauthStateTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.ssoConnectionTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite19.ssoConnectionTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.userSsoIdentityTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite19.userSsoIdentityTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.ssoOidcTransactionTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite19.ssoOidcTransactionTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.authorizationConnectionTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite20.authorizationConnectionTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.userOauthTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite21.userOauthTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.voiceSessionLogTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite22.voiceSessionLogTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.workflowTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite23.workflowTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.workflowLogTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite23.workflowLogTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.attendanceTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite24.attendanceTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.familyMembersTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite25.familyMembersTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.incomeRecordsTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite26.incomeRecordsTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.expenseRecordsTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite26.expenseRecordsTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.financialDataSourcesTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite26.financialDataSourcesTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.medicalRecordsTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite27.medicalRecordsTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.socialContactsTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite28.socialContactsTable.$inferSelect
    >();
    expectTypeOf<typeof postgres.socialRelationsTable.$inferSelect>().toEqualTypeOf<
      typeof sqlite28.socialRelationsTable.$inferSelect
    >();
  });
});
