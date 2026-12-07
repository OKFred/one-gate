import { expect } from "vitest";
import type { UserObj } from "@hodor/core/types/app";
import family from "../family/service";
import financial from "../financial/service";
import social from "../social/service";
import { familyRepository } from "../family/repository";
import { financialRepository } from "../financial/repository";
import { socialRepository } from "../social/repository";

const actor = (id: number) =>
  ({
    principal: { kind: "user", userId: id },
    id,
    userId: id,
    username: `synthetic-${id}`,
  }) as UserObj;
const alice = actor(11);
const bob = actor(12);

export const personalOwnerCases = {
  async "keeps family reads and final writes within the authenticated owner"() {
    const own = await family.add.service(
      { relationType: "self", realName: "Alice" },
      alice
    );
    const other = await family.add.service(
      { relationType: "self", realName: "Bob" },
      bob
    );
    expect(
      (await family.list.service({ pageNo: 1, pageSize: 100 }, alice)).list.map(
        (row) => row.id
      )
    ).toEqual([own.id]);
    const missing = { id: 999999 };
    expect(
      await family.update.service(
        { id: other.id, realName: "forbidden" },
        alice
      )
    ).toEqual(
      await family.update.service({ ...missing, realName: "forbidden" }, alice)
    );
    expect(await family.delete.service({ id: other.id }, alice)).toEqual(
      await family.delete.service(missing, alice)
    );
    expect(
      (await family.list.service({ pageNo: 1, pageSize: 100 }, bob)).list[0]
        .realName
    ).toBe("Bob");
    await family.update.service({ id: own.id, realName: "updated" }, alice);
    expect(
      (await family.list.service({ pageNo: 1, pageSize: 100 }, alice)).list[0]
        .realName
    ).toBe("updated");
    await family.delete.service({ id: own.id }, alice);
    expect(
      (await family.list.service({ pageNo: 1, pageSize: 100 }, alice)).total
    ).toBe(0);
  },
  async "keeps income and expense mutations, lists and aggregates within one owner"() {
    const ownIncome = await financial.incomeAdd.service(
      { sourceCategory: "salary", amount: 100, incomeDateUtc: 123 },
      alice
    );
    const otherIncome = await financial.incomeAdd.service(
      { sourceCategory: "salary", amount: 900, incomeDateUtc: 124 },
      bob
    );
    const ownExpense = await financial.expenseAdd.service(
      { expenseCategory: "daily", amount: 10, expenseDateUtc: 123 },
      alice
    );
    const otherExpense = await financial.expenseAdd.service(
      { expenseCategory: "daily", amount: 90, expenseDateUtc: 124 },
      bob
    );
    await financial.incomeUpdate.service(
      { id: otherIncome.id, amount: 1 },
      alice
    );
    await financial.incomeDelete.service({ id: otherIncome.id }, alice);
    await financial.expenseUpdate.service(
      { id: otherExpense.id, amount: 1 },
      alice
    );
    await financial.expenseDelete.service({ id: otherExpense.id }, alice);
    expect(
      (
        await financial.incomeList.service({ pageNo: 1, pageSize: 100 }, alice)
      ).list.map((row) => row.id)
    ).toEqual([ownIncome.id]);
    expect(
      (
        await financial.expenseList.service({ pageNo: 1, pageSize: 100 }, alice)
      ).list.map((row) => row.id)
    ).toEqual([ownExpense.id]);
    expect(await financial.dashboard.service({}, bob)).toMatchObject({
      totalIncome: 900,
      totalExpense: 90,
    });
    await financial.incomeUpdate.service(
      { id: ownIncome.id, amount: 120 },
      alice
    );
    await financial.expenseUpdate.service(
      { id: ownExpense.id, amount: 20 },
      alice
    );
    expect(await financial.dashboard.service({}, alice)).toMatchObject({
      totalIncome: 120,
      totalExpense: 20,
    });
    expect(await financialRepository.deleteIncome(12, ownIncome.id)).toBe(
      false
    );
    expect(await financialRepository.deleteExpense(12, ownExpense.id)).toBe(
      false
    );
    await financial.incomeDelete.service({ id: ownIncome.id }, alice);
    await financial.expenseDelete.service({ id: ownExpense.id }, alice);
    expect(await financial.dashboard.service({}, alice)).toMatchObject({
      totalIncome: 0,
      totalExpense: 0,
    });
  },
  async "does not read, mutate or sync another owner's financial source"() {
    const own = await financial.dataSourceAdd.service(
      { sourceName: "own", sourceType: "api_task", fieldMappingJson: "{}" },
      alice
    );
    const other = await financial.dataSourceAdd.service(
      {
        sourceName: "private-other",
        sourceType: "api_task",
        fieldMappingJson: "{}",
      },
      bob
    );
    expect(
      await financialRepository.findDataSourceById(11, other.id)
    ).toBeNull();
    await financial.dataSourceUpdate.service(
      { id: other.id, sourceName: "forbidden" },
      alice
    );
    await financial.dataSourceDelete.service({ id: other.id }, alice);
    expect(
      await financial.dataSourceSync.service({ id: other.id }, alice)
    ).toEqual(await financial.dataSourceSync.service({ id: 999999 }, alice));
    expect(
      await financialRepository.findDataSourceById(12, other.id)
    ).toMatchObject({ sourceName: "private-other", lastSyncTimeUtc: null });
    expect(
      (
        await financial.dataSourceList.service(
          { pageNo: 1, pageSize: 100 },
          alice
        )
      ).list.map((row) => row.id)
    ).toEqual([own.id]);
    expect(
      await financial.dataSourceSync.service({ id: own.id }, alice)
    ).toMatchObject({ success: true, importedCount: 1 });
    expect(
      (await financialRepository.findDataSourceById(11, own.id))
        ?.lastSyncTimeUtc
    ).toBeGreaterThan(0);
    await financial.dataSourceDelete.service({ id: own.id }, alice);
    expect(await financialRepository.findDataSourceById(11, own.id)).toBeNull();
  },
  async "checks both contact endpoints in the relation insert and scopes contact deletion"() {
    const a = await social.contactAdd.service(
      { realName: "A", relationCircle: "other" },
      alice
    );
    const b = await social.contactAdd.service(
      { realName: "B", relationCircle: "other" },
      alice
    );
    const other = await social.contactAdd.service(
      { realName: "Other", relationCircle: "other" },
      bob
    );
    await social.contactUpdate.service(
      { id: other.id, realName: "forbidden" },
      alice
    );
    await social.contactDelete.service({ id: other.id }, alice);
    expect((await social.graph.service({}, bob)).contacts[0].realName).toBe(
      "Other"
    );
    const relation = (sourceContactId: number, targetContactId: number) => ({
      sourceContactId,
      targetContactId,
      relationType: "friend",
      relationLabel: "synthetic",
      intimacyScore: null,
      creatorId: 11,
      creatorName: null,
      updaterId: null,
      updaterName: null,
    });
    for (const [source, target] of [
      [a.id, other.id],
      [other.id, a.id],
      [other.id, other.id],
      [a.id, 999999],
    ])
      expect(
        await socialRepository.insertRelation(relation(source, target))
      ).toBeNull();
    expect(
      await socialRepository.insertRelation(relation(a.id, b.id))
    ).toMatchObject({ id: expect.any(Number) });
    expect((await social.graph.service({}, alice)).relations).toHaveLength(1);
    expect(await socialRepository.deleteContact(12, a.id)).toBe(false);
    expect((await social.graph.service({}, alice)).relations).toHaveLength(1);
    await social.contactUpdate.service(
      { id: a.id, realName: "updated" },
      alice
    );
    await social.contactDelete.service({ id: a.id }, alice);
    expect(await social.graph.service({}, alice)).toMatchObject({
      contacts: [{ id: b.id }],
      relations: [],
    });
  },
  async "rejects absent owners and uses the immutable user principal rather than display identity"() {
    const token = {
      ...alice,
      principal: { kind: "api_token", tokenId: 1 },
    } as UserObj;
    for (const service of [
      family.list,
      financial.incomeList,
      financial.expenseList,
      financial.dataSourceList,
      financial.dashboard,
      social.contactList,
      social.graph,
    ])
      await expect(
        service.service({ pageNo: 1, pageSize: 100 }, token)
      ).rejects.toThrow();
    await expect(familyRepository.findPage({ creatorId: 0 })).rejects.toThrow();
    await expect(
      financialRepository.findIncomePage({ creatorId: 0 })
    ).rejects.toThrow();
    await expect(
      financialRepository.findExpensePage({ creatorId: 0 })
    ).rejects.toThrow();
    await expect(
      financialRepository.findDataSourcePage({ creatorId: 0 })
    ).rejects.toThrow();
    await expect(
      socialRepository.findContactPage({ creatorId: 0 })
    ).rejects.toThrow();
    const spoofed = { ...alice, id: 12, userId: 12 } as UserObj;
    await family.add.service(
      { relationType: "self", realName: "principal-owned" },
      spoofed
    );
    expect(
      (await family.list.service({ pageNo: 1, pageSize: 100 }, alice)).total
    ).toBe(1);
    expect(
      (await family.list.service({ pageNo: 1, pageSize: 100 }, bob)).total
    ).toBe(0);
  },
};
