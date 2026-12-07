import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { sql } from "drizzle-orm";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../../../../apps/server/test/postgresql";
import { adminPostgresReads } from "./postgresql-read-cases";
import * as accounts from "../mail/account/repository";
import * as templates from "../mail/template/repository";
import * as recipients from "../mail/recipient/repository";
import { schemaFormRepository as forms } from "../data/schema_form/repository";
import { schemaFormDataRepository as formData } from "../data/schema_form_data/repository";
import * as cron from "../maintenance/cron/repository";
import webhookService from "../base/webhook_config/service";
import * as webhooks from "../base/webhook_config/repository";
import {
  drizzleSsoRepository as sso,
  drizzleSsoConfigurationRepository as ssoConfig,
} from "../system/auth/sso/infrastructure/repository";
import { drizzleAuthorizationConnectionRepository as authorization } from "../system/authorization/infrastructure/repository";
import { networkRoutingRepository as routing } from "../mobile/network-routing/repository";
import { clientDeploymentRepository as deployments } from "../mobile/client-deployment/repository";
import { deviceOpsRepository as operations } from "../mobile/device-ops/repository";
import { TaskRuntimeRepository } from "../mobile/async-task/runtime/repository";
import type { TaskRuntimeSnapshot } from "../mobile/async-task/runtime/domain";
import { DrizzleDeviceTaskRepository } from "../mobile/async-task/infrastructure/repository";
import * as voice from "../voice/repository";
import type { UserObj } from "@hodor/core/types/app";
import { initAdminRegistry } from "../register";
import { registry } from "../common/registry";
import mailAction from "../mail/action/service";
import type { MailMessage } from "../mail/action/transport";
import { mobileAppRepo as apps } from "../mobile/app/repository";
import { mobileAppVersionRepo as versions } from "../mobile/app-version/repository";
import { mobileDeviceAppRepo as installedApps } from "../mobile/device-app/repository";
import { DrizzleDeviceRepository } from "../mobile/device/infrastructure/repository";
import * as apiDocs from "../maintenance/api-docs/repository";
import * as apiTasks from "../maintenance/api-task/repository";
import * as compliance from "../maintenance/compliance/repository";

vi.mock("../mail/action/transport", () => ({
  createMailTransport: async () => ({
    send: async (message: MailMessage) => ({
      sendStatus: true,
      accepted: message.receiverArr,
      rejected: [],
    }),
    verify: async () => {},
  }),
}));

describe.skipIf(!postgresTestsConfigured)(
  "real PostgreSQL admin module parity",
  () => {
    let harness: PostgresTestHarness;
    const actor = { userId: 1 } as unknown as UserObj;
    beforeAll(async () => {
      initAdminRegistry();
      harness = await createPostgresTestHarness("admin_parity");
    });
    beforeEach(async () => {
      await harness.reset();
    });
    afterAll(async () => {
      await harness?.close();
    });

    it.each(adminPostgresReads)(
      "executes %s reads against its real PG table",
      async (_name, table, read) => {
        const result = await harness.run(read);
        if (table === "compliance_archives")
          expect(result).toEqual({ total: 0, list: [] });
        else expect(result ?? null).toBeNull();
      }
    );

    it("round trips mail credentials, templates and tenant-scoped false recipient flags", async () => {
      await harness.run(async () => {
        const id = await accounts.onInsert({
          mailAddress: "sender@example.com",
          password: "synthetic-password",
          nickname: "Fixture",
          host: "smtp.example.com",
          port: 465,
          scope: "biz",
          tenantId: 7,
          isEnabled: true,
          creatorId: 1,
        });
        expect(id).toBeGreaterThan(0);
        expect(await accounts.findById(id!)).toMatchObject({
          password: "synthetic-password",
          tenantId: 7,
        });
        const templateId = await templates.onInsert({
          name: "fixture",
          title: "Hello",
          content: "Body",
          langCode: "en-US",
          scope: "biz",
          isEnabled: true,
          creatorId: 1,
        });
        expect((await templates.findById(templateId!))?.content).toBe("Body");
        for (const tenantId of [7, 8])
          await recipients.insertRecipient({
            email: `recipient-${tenantId}@example.com`,
            scope: "biz",
            tenantId,
            remoteLoginWarn: false,
            marketingEdm: false,
            creatorId: 1,
          });
        const page = await recipients.findRecipientPage({
          pageNo: 1,
          pageSize: 10,
          scope: "biz",
          tenantId: 7,
          marketingEdm: false,
        });
        expect(page.total).toBe(1);
        expect(page.list[0]).toMatchObject({
          tenantId: 7,
          marketingEdm: false,
        });
        await accounts.onDelete(id!);
        expect(await accounts.findById(id!)).toBeNull();
      });
    });

    it("preserves form schema selection and business-record data", async () => {
      await harness.run(async () => {
        await forms.upsertSystemSchema({
          code: "fixture.form",
          name: "Fixture",
          schemaData: "{}",
        });
        await forms.upsertSystemSchema({
          code: "fixture.form",
          name: "Fixture",
          schemaData: '{"type":"object"}',
        });
        const schema = await formData.findFormConfig("fixture.form");
        expect(schema?.schemaData).toBe('{"type":"object"}');
        const id = await formData.onInsert({
          formCode: "fixture.form",
          businessId: 7,
          dataContent: '{"value":1}',
          creatorId: 1,
        });
        expect(
          await formData.findByFormCodeAndBusinessId("fixture.form", 7)
        ).toMatchObject({ id, dataContent: '{"value":1}' });
        expect(
          await formData.findByFormCodeAndBusinessId("fixture.form", 8)
        ).toBeNull();
        await forms.deleteStaleSystemSchemas([]);
        expect(await forms.findByCode("fixture.form")).toBeNull();
      });
    });

    it("sends through the existing mail service and records its PG business log with a mocked transport", async () => {
      await harness.run(async () => {
        const accountId = await accounts.onInsert({
          mailAddress: "sender@example.com",
          password: "synthetic-password",
          nickname: "Fixture",
          host: "smtp.example.com",
          port: 465,
          scope: "biz",
          isEnabled: true,
          creatorId: 1,
        });
        const result = await mailAction.send.service(
          {
            accountId: accountId!,
            receiverArr: [
              { name: "Fixture", address: "recipient@example.com" },
            ],
            subject: "Fixture",
            html: "<p>Fixture</p>",
          },
          actor
        );
        expect(result.accepted).toEqual([
          { name: "Fixture", address: "recipient@example.com" },
        ]);
        const log = await registry.base.log.biz.detail(result.logId);
        expect(log).toMatchObject({
          namespace: "mail",
          status: true,
          creatorId: 1,
        });
        expect(log?.logValue).toMatchObject({
          mailFrom: "sender@example.com",
          mailTo: "recipient@example.com",
          sendStatus: true,
        });
      });
    });

    it("keeps concurrent webhook primary updates atomic", async () => {
      const create = (key: string) =>
        harness.run(() =>
          webhookService.add.service(
            {
              source: "fixture",
              url: `https://example.com/${key}`,
              isPrimary: true,
              isEnabled: true,
            },
            actor
          )
        );
      await Promise.all([create("first"), create("second")]);
      const page = await harness.run(() =>
        webhooks.findPage({ pageNo: 1, pageSize: 10, source: "fixture" })
      );
      expect(page.total).toBe(2);
      expect(page.list.filter((row) => row.isPrimary)).toHaveLength(1);
    });

    it("grants one cron schedule claim and removes its logs with the job", async () => {
      const id = await harness.run(() =>
        cron.onInsert({
          jobKey: "fixture",
          name: "Fixture",
          cronExpression: "* * * * *",
          status: true,
          runCount: 0,
          nextRunTimeUtc: 100,
          creatorId: 1,
        })
      );
      const claims = await Promise.all(
        [1, 2].map(() =>
          harness.run(() => cron.optimisticLockUpdateJob(id!, 100, 200, 100))
        )
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      await harness.run(async () => {
        expect((await cron.findById(id!))?.runCount).toBe(1);
        await cron.addCronLog({
          jobId: id!,
          status: true,
          startTimeUtc: 100,
          endTimeUtc: 101,
          durationMs: 1,
        });
        await cron.onDelete(id!);
        expect(
          await cron.findLogsPage({ jobId: id!, pageNo: 1, pageSize: 10 })
        ).toEqual({ total: 0, list: [] });
      });
    });

    it("consumes SSO state once with exact user, intent and expiry conditions", async () => {
      await harness.run(() =>
        sso.createTransaction({
          id: "fixture-transaction",
          stateDigest: "fixture-state",
          intent: "bind",
          expectedUserId: 1,
          issuer: "https://identity.example.com",
          clientId: "fixture-client",
          tenantId: "fixture-tenant",
          redirectUri: "https://example.com/callback",
          encryptedCodeVerifier: "fixture-ciphertext",
          nonceDigest: "fixture-nonce",
          expiresAtUtc: 1000,
          consumedAtUtc: null,
          createTimeUtc: 100,
        })
      );
      const consume = (expectedUserId: number) =>
        harness.run(() =>
          sso.consumeTransaction({
            stateDigest: "fixture-state",
            expectedIntent: "bind",
            expectedUserId,
            consumedAtUtc: 200,
          })
        );
      expect(await consume(2)).toBeNull();
      const results = await Promise.all([consume(1), consume(1)]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it("resolves SSO binding conflicts without an aborted transaction", async () => {
      await harness.query(
        sql`INSERT INTO "system_user"(id,username,password,lang_code,role_id_arr,is_enabled,creator_id) VALUES (1,'fixture-user','synthetic-hash','en-US','[]'::jsonb,true,1)`,
        true
      );
      const binding = {
        userId: 1,
        issuer: "https://identity.example.com",
        subject: "fixture-subject",
        principalUserId: "fixture-principal",
        tenantId: "fixture-tenant",
        membershipId: "fixture-membership",
        clientId: "fixture-client",
        amr: ["pwd"],
        scope: ["openid"],
        createTimeUtc: 100,
        updateTimeUtc: null,
      };
      await harness.run(async () => {
        expect((await sso.createBinding(binding)).outcome).toBe("created");
        expect((await sso.createBinding(binding)).outcome).toBe(
          "subject_conflict"
        );
        expect(
          (await sso.findBindingBySubject(binding.issuer, binding.subject))?.amr
        ).toEqual(["pwd"]);
      });
    });

    it("retains configuration version CAS and JSON redirect URI serialization", async () => {
      await harness.run(async () => {
        const values = {
          issuer: "https://identity.example.com",
          clientId: "fixture-client",
          audience: "fixture-audience",
          allowedTenantId: "fixture-tenant",
          redirectUris: ["https://example.com/callback"],
        };
        expect(
          (
            await ssoConfig.saveDraft({
              values,
              expectedVersion: 0,
              updatedByUserId: 1,
              nowUtc: 100,
            })
          )?.configVersion
        ).toBe(1);
        expect(
          await ssoConfig.saveDraft({
            values,
            expectedVersion: 0,
            updatedByUserId: 1,
            nowUtc: 101,
          })
        ).toBeNull();
        expect((await ssoConfig.findConnection())?.redirectUris).toEqual(
          values.redirectUris
        );
        const authorizationValues = {
          issuer: values.issuer,
          authorizationBaseUrl: "https://identity.example.com",
          audience: values.audience,
          clientId: values.clientId,
          cloudflareAccessClientId: "fixture-access-client",
        };
        const input = {
          values: authorizationValues,
          encryptedClientSecret: "fixture-ciphertext",
          encryptedCloudflareAccessClientSecret: "fixture-access-ciphertext",
          expectedVersion: 0,
          updatedByUserId: 1,
          nowUtc: 100,
        };
        expect((await authorization.saveDraft(input))?.configVersion).toBe(1);
        expect(await authorization.saveDraft(input)).toBeNull();
      });
    });

    it("honors routing mutation rowCount and monotonically allocated environment revisions", async () => {
      await harness.run(async () => {
        await routing.getOrCreate("fixture-device", 1);
        expect(
          (await routing.beginAction("fixture-device", "wifi", 1))?.generation
        ).toBe(1);
        expect(
          await routing.beginAction("fixture-device", "carrier", 1)
        ).toBeUndefined();
        const input = {
          name: "development" as const,
          configJson: '{"apiUrl":"https://example.com"}',
          requiredSecretKeysJson: "[]",
          creatorId: 1,
        };
        expect(
          (await deployments.addEnvironmentRevision(input)).revision.revision
        ).toBe(2);
        expect(
          (await deployments.addEnvironmentRevision(input)).revision.revision
        ).toBe(3);
      });
    });

    it("enforces active operations-session uniqueness until terminal state", async () => {
      await harness.run(async () => {
        const input = {
          sessionId: "fixture-session-1",
          clientId: "fixture-device",
          actorId: 1,
          actorName: "Fixture",
          expiresAtUtc: Date.now() + 60000,
        };
        await operations.createSession(input);
        await expect(
          operations.createSession({ ...input, sessionId: "fixture-session-2" })
        ).rejects.toThrow();
        await operations.updateSession(input.sessionId, {
          status: "CLOSED",
          terminal: true,
        });
        expect(
          (
            await operations.createSession({
              ...input,
              sessionId: "fixture-session-2",
            })
          ).sessionId
        ).toBe("fixture-session-2");
      });
    });

    it("preserves device runtime credential, revision, task identity and freshness guards", async () => {
      await harness.query(
        sql`INSERT INTO admin_mobile_device(client_id,is_enabled,creator_id,report_token_hash) VALUES ('fixture-device',true,1,'fixture-hash')`,
        true
      );
      await harness.query(
        sql`INSERT INTO admin_mobile_async_task(task_id,client_id,cat,script,script_id,protocol_version,priority,preempt_running,status,expires_at_utc,creator_id) VALUES ('fixture-task','fixture-device','fixture','fixture-script','fixture-script',2,'NORMAL',false,'RUNNING',10000,1)`,
        true
      );
      const snapshot: TaskRuntimeSnapshot = {
        protocolVersion: 2,
        deviceId: "fixture-device",
        timestamp: 200,
        sessionId: "fixture-session",
        sessionStartedAt: 100,
        revision: 1,
        running: {
          taskId: "fixture-task",
          scriptId: "fixture-script",
          priority: "NORMAL",
          createdAt: 110,
          startedAt: 120,
          position: null,
          phase: "RUNNING",
          cancellable: true,
        },
        queued: [],
      };
      await harness.run(async () => {
        const runtime = new TaskRuntimeRepository();
        expect(await runtime.store(snapshot, 210, "incorrect-hash")).toBe(
          false
        );
        expect(await runtime.store(snapshot, 210, "fixture-hash")).toBe(true);
        expect(await runtime.store(snapshot, 220, "fixture-hash")).toBe(false);
        expect((await runtime.get("fixture-device"))?.receivedTimeUtc).toBe(
          210
        );
        expect(await runtime.cancellableTaskIds(snapshot, 220)).toEqual([
          "fixture-task",
        ]);
        expect(
          await runtime.cancellableTaskIds({ ...snapshot, revision: 2 }, 220)
        ).toEqual([]);
        expect(await runtime.cancellableTaskIds(snapshot, 70000)).toEqual([]);
        const tasks = new DrizzleDeviceTaskRepository();
        expect(
          await tasks.completeByTaskId("fixture-task", "other-device", {
            status: "SUCCESS",
            resultCode: "FIXTURE_SUCCESS",
            resultMessage: null,
            resultDataJson: null,
            preemptedByTaskId: null,
            startedAtUtc: 120,
            finishedAtUtc: 230,
            updaterId: 1,
          })
        ).toBe(false);
        const device = new DrizzleDeviceRepository();
        await device.update({
          id: 1,
          clientId: "fixture-device",
          deviceName: "Fixture",
          remark: null,
          updaterId: 1,
        });
        expect((await device.getById(1))?.updateTimeUtc).toBeGreaterThan(0);
      });
    });

    it("round trips app versions and installed-app upserts with server timestamps", async () => {
      await harness.run(async () => {
        const appId = await apps.add({
          packageName: "com.example.fixture",
          name: "Fixture",
          iconUrl: null,
          description: null,
          isEnabled: true,
          remark: null,
          creatorId: 1,
        });
        await apps.update({ id: appId, name: "Updated fixture", updaterId: 1 });
        const versionId = await versions.add({
          appId,
          versionName: "1.0",
          versionCode: 1,
          apkUrl: "https://example.com/fixture.apk",
          releaseNotes: null,
          isForced: false,
          isEnabled: true,
          remark: null,
          creatorId: 1,
        });
        await versions.update({
          id: versionId,
          versionName: "1.1",
          updaterId: 1,
        });
        const install = {
          clientId: "fixture-device",
          appId,
          installedVersionCode: 1,
          installedVersionName: "1.0",
          installStatus: "INSTALLED" as const,
          lastSyncTimeUtc: 100,
          remark: null,
          creatorId: 1,
          updaterId: 1,
        };
        await installedApps.upsert(install);
        await installedApps.upsert({ ...install, installedVersionCode: 2 });
        expect(
          (await installedApps.getByClientIdAndAppId(install.clientId, appId))
            ?.installedVersionCode
        ).toBe(2);
        expect((await apps.getById(appId))?.updateTimeUtc).toBeGreaterThan(0);
        expect(
          (await versions.getById(versionId))?.updateTimeUtc
        ).toBeGreaterThan(0);
      });
    });

    it("preserves maintenance document/task data and false archive filters", async () => {
      await harness.run(async () => {
        const documentId = await apiDocs.onInsert({
          name: "Fixture",
          docType: "openapi3.1",
          content: "{}",
          creatorId: 1,
        });
        expect((await apiDocs.findById(documentId!))?.content).toBe("{}");
        const taskId = await apiTasks.onInsert({
          taskKey: "fixture-task",
          name: "Fixture",
          baseUrl: "https://example.com",
          path: "/fixture",
          method: "POST",
          timeoutMs: 1000,
          isEnabled: false,
          headers: '{"accept":"application/json"}',
          creatorId: 1,
        });
        expect(await apiTasks.findEnabledByKey("fixture-task")).toBeNull();
        await apiTasks.onUpdate(taskId!, { isEnabled: true });
        expect((await apiTasks.findEnabledByKey("fixture-task"))?.headers).toBe(
          '{"accept":"application/json"}'
        );
        await compliance.onInsert({
          sourceSystem: "fixture",
          sourceDatabase: "fixture",
          sourceTable: "fixture_records",
          sourcePrimaryKey: "1",
          restorable: false,
          recordSnapshot: "{}",
          creatorId: 1,
        });
        expect(
          (
            await compliance.findPage({
              pageNo: 1,
              pageSize: 10,
              restorable: false,
            })
          ).total
        ).toBe(1);
        expect(
          (
            await compliance.findPage({
              pageNo: 1,
              pageSize: 10,
              restorable: true,
            })
          ).total
        ).toBe(0);
      });
    });

    it("round trips voice session logs with numeric count mapping", async () => {
      await harness.run(async () => {
        const id = await voice.insertSessionLog({
          meetingId: "fixture-meeting",
          taskId: "fixture-task",
          meetingTitle: "Fixture",
          status: "ACTIVE",
          creatorId: 1,
        });
        expect(id).toBeGreaterThan(0);
        expect(
          (await voice.findSessionPage({ page: 1, pageSize: 10, creatorId: 1 }))
            .total
        ).toBe(1);
      });
    });
  }
);
