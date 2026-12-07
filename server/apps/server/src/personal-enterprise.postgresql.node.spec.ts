import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../test/postgresql";
import { healthRepository } from "@hodor/personal/health/repository";
import { financialRepository } from "@hodor/personal/financial/repository";
import { familyRepository } from "@hodor/personal/family/repository";
import { socialRepository } from "@hodor/personal/social/repository";
import * as attendance from "@hodor/enterprise/organization/attendance/repository";
import * as workflow from "@hodor/enterprise/executive/workflow/repository";
import { ensureAdminRegistry } from "@hodor/admin/register";

describe.skipIf(!postgresTestsConfigured)(
  "personal and enterprise PostgreSQL parity",
  () => {
    let harness: PostgresTestHarness;
    beforeAll(async () => {
      harness = await createPostgresTestHarness("personal_parity");
      ensureAdminRegistry();
    });
    beforeEach(async () => {
      await harness.reset();
    });
    afterAll(async () => {
      await harness?.close();
    });

    it("keeps medical ownership in reads, updates and deletes", async () => {
      await harness.query(
        sql`INSERT INTO personal_medical_records(id,category,title,visit_date_utc,creator_id)
      VALUES (1,'visit','synthetic visit',1796600000123,11),(2,'test','other owner',1796600000456,12)`,
        true
      );
      await harness.run(async () => {
        expect(
          (await healthRepository.findPage({ creatorId: 11 })).list.map(
            (row) => row.id
          )
        ).toEqual([1]);
        expect(await healthRepository.findById(12, 1)).toBeNull();
        expect(
          await healthRepository.update(12, 1, {
            title: "forbidden",
            updaterId: 12,
            updaterName: null,
          })
        ).toBeNull();
        expect(await healthRepository.delete(12, 1)).toBeNull();
        expect(
          await healthRepository.update(11, 1, {
            title: "updated",
            updaterId: 11,
            updaterName: null,
          })
        ).toBe(1);
        expect(await healthRepository.findById(11, 1)).toMatchObject({
          title: "updated",
          visitDateUtc: 1796600000123,
          creatorId: 11,
        });
        expect(await healthRepository.delete(11, 1)).toBe(1);
      });
      expect(
        (
          await harness.query(
            sql`SELECT count(*)::int AS count FROM personal_medical_records`
          )
        )[0].count
      ).toBe(1);
    });

    it("preserves family booleans, filtering and UTC millisecond writes", async () => {
      await harness.query(
        sql`INSERT INTO personal_family_members(id,is_self,relation_type,real_name,is_emergency_contact,creator_id)
      VALUES (1,TRUE,'self','synthetic family',FALSE,11),(2,FALSE,'parent','other family',TRUE,12)`,
        true
      );
      await harness.run(async () => {
        const page = await familyRepository.findPage({ creatorId: 11 });
        expect(page.total).toBe(1);
        expect(page.list[0]).toMatchObject({
          id: 1,
          isSelf: true,
          isEmergencyContact: false,
        });
        await familyRepository.update(11, 1, { isEmergencyContact: true });
        const changed = (await familyRepository.findPage({ creatorId: 11 }))
          .list[0];
        expect(changed.isEmergencyContact).toBe(true);
        expect(Number.isSafeInteger(changed.updateTimeUtc)).toBe(true);
        await familyRepository.delete(11, 1);
        expect((await familyRepository.findPage({ creatorId: 11 })).total).toBe(
          0
        );
      });
    });

    it("aggregates monetary values only for the requested owner", async () => {
      await harness.query(
        sql`INSERT INTO personal_income_records(source_category,amount,income_date_utc,creator_id)
      VALUES ('salary',125.5,1796600000000,11),('salary',24.5,1796600000001,11),('salary',9000,1796600000000,12)`,
        true
      );
      await harness.query(
        sql`INSERT INTO personal_expense_records(expense_category,amount,expense_date_utc,creator_id)
      VALUES ('food',37.5,1796600000000,11)`,
        true
      );
      await harness.run(async () => {
        expect(await financialRepository.getDashboardStats(11)).toEqual({
          totalIncome: 150,
          totalExpense: 37.5,
          netBalance: 112.5,
          savingsRate: 75,
          incomeBreakdown: [{ category: "salary", amount: 150 }],
          expenseBreakdown: [{ category: "food", amount: 37.5 }],
        });
        expect(
          (
            await financialRepository.findIncomePage({
              creatorId: 11,
              pageNo: 2,
              pageSize: 1,
            })
          ).list
        ).toHaveLength(1);
        await financialRepository.updateExpense(11, 1, { amount: 50 });
        expect(
          (await financialRepository.getDashboardStats(11)).totalExpense
        ).toBe(50);
        await financialRepository.deleteExpense(11, 1);
        expect(
          (await financialRepository.getDashboardStats(11)).totalExpense
        ).toBe(0);
      });
    });

    it("deletes social edges with their contact in one transaction", async () => {
      await harness.query(
        sql`INSERT INTO personal_social_contacts(id,real_name,relation_circle,creator_id)
      VALUES (1,'synthetic A','friend',11),(2,'synthetic B','friend',11),(3,'synthetic C','friend',12)`,
        true
      );
      await harness.query(
        sql`INSERT INTO personal_social_relations(source_contact_id,target_contact_id,relation_type,relation_label,creator_id)
      VALUES (1,2,'friend','synthetic edge',11)`,
        true
      );
      await harness.run(async () => {
        const graph = await socialRepository.getGraphData(11);
        expect(graph.contacts.map((row) => row.id)).toEqual([1, 2]);
        expect(graph.relations).toHaveLength(1);
        await socialRepository.deleteContact(11, 1);
        expect(await socialRepository.getGraphData(11)).toMatchObject({
          contacts: [{ id: 2 }],
          relations: [],
        });
        expect((await socialRepository.getGraphData(12)).contacts).toHaveLength(
          1
        );
      });
    });

    it("resolves attendance labels through the PostgreSQL Registry", async () => {
      await harness.seedEnterpriseIdentities();
      await harness.run(async () => {
        const id = await attendance.onInsert({
          employeeId: 11,
          date: "2026-12-07",
          status: 0,
          creatorId: 11,
          createTimeUtc: 1796600000000,
        });
        const page = await attendance.findPage({
          pageNo: 1,
          pageSize: 10,
          status: 0,
        });
        expect(page.total).toBe(1);
        expect(page.list[0].employeeObj).toEqual({
          value: 11,
          label: "synthetic-pg-user-11",
        });
        await attendance.onUpdate(id!, { status: 2 });
        expect((await attendance.findById(id!))?.status).toBe(2);
        expect(await attendance.findPageAll({ status: 0 })).toHaveLength(0);
        await attendance.onDelete(id!);
        expect(await attendance.findById(id!)).toBeNull();
      });
    });

    it("preserves workflow JSON text, boolean filters and execution logs", async () => {
      await harness.run(async () => {
        const flowData = '{"nodes":[], "edges":[]}';
        const id = await workflow.onWorkflowInsert({
          name: "synthetic workflow",
          flowData,
          isEnabled: false,
          creatorId: 11,
          createTimeUtc: 1796600000000,
        });
        expect((await workflow.findWorkflowById(id!))?.flowData).toBe(flowData);
        expect(
          (
            await workflow.findWorkflowPage({
              pageNo: 1,
              pageSize: 10,
              isEnabled: true,
            })
          ).total
        ).toBe(0);
        await workflow.onWorkflowUpdate(id!, { isEnabled: true });
        expect(
          await workflow.findWorkflowPageAll({ isEnabled: true })
        ).toHaveLength(1);
        const logId = await workflow.onLogInsert({
          workflowId: id!,
          status: "running",
          triggerType: "manual",
          startTimeUtc: 1796600000123,
          creatorId: 11,
        });
        await workflow.onLogUpdate(logId!, {
          status: "success",
          endTimeUtc: 1796600000456,
        });
        expect(await workflow.findLogById(logId!)).toMatchObject({
          status: "success",
          startTimeUtc: 1796600000123,
          endTimeUtc: 1796600000456,
        });
        await workflow.onWorkflowDelete(id!);
        expect(await workflow.findWorkflowById(id!)).toBeNull();
      });
    });
  }
);
