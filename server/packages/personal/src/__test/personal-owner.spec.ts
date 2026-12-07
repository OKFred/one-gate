import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import db from "@hodor/core/db";
import { clearTestData, setupTestDb } from "@hodor/core/db/testHelper";
import familyDdl from "@hodor/core/db/sql/personal/personal_family_members.sql?raw";
import incomeDdl from "@hodor/core/db/sql/personal/personal_income_records.sql?raw";
import expenseDdl from "@hodor/core/db/sql/personal/personal_expense_records.sql?raw";
import sourceDdl from "@hodor/core/db/sql/personal/personal_financial_data_sources.sql?raw";
import contactDdl from "@hodor/core/db/sql/personal/personal_social_contacts.sql?raw";
import relationDdl from "@hodor/core/db/sql/personal/personal_social_relations.sql?raw";
import { personalOwnerCases } from "./personal-owner.cases";
import { socialRepository } from "../social/repository";
import { socialContactsTable, socialRelationsTable } from "../social/model";

const tableNames = [
  "personal_family_members",
  "personal_income_records",
  "personal_expense_records",
  "personal_financial_data_sources",
  "personal_social_relations",
  "personal_social_contacts",
];
describe("personal owner boundaries in SQLite/D1", () => {
  beforeAll(async () => {
    await setupTestDb(db, [
      familyDdl,
      incomeDdl,
      expenseDdl,
      sourceDdl,
      contactDdl,
      relationDdl,
    ]);
  });
  beforeEach(async () => {
    await clearTestData(db, tableNames);
  });
  for (const [name, scenario] of Object.entries(personalOwnerCases))
    it(name, scenario);
  it("hides legacy cross-owner graph edges and preserves other owners' edges during delete", async () => {
    await db.insert(socialContactsTable).values([
      { id: 1, realName: "A", relationCircle: "other", creatorId: 11 },
      { id: 2, realName: "B", relationCircle: "other", creatorId: 11 },
      { id: 3, realName: "Other", relationCircle: "other", creatorId: 12 },
    ]);
    await db.insert(socialRelationsTable).values([
      {
        id: 1,
        sourceContactId: 1,
        targetContactId: 2,
        relationType: "friend",
        relationLabel: "own",
        creatorId: 11,
      },
      {
        id: 2,
        sourceContactId: 1,
        targetContactId: 3,
        relationType: "friend",
        relationLabel: "legacy cross-owner",
        creatorId: 11,
      },
      {
        id: 3,
        sourceContactId: 1,
        targetContactId: 3,
        relationType: "friend",
        relationLabel: "other owner",
        creatorId: 12,
      },
    ]);
    expect(
      (await socialRepository.getGraphData(11)).relations.map((row) => row.id)
    ).toEqual([1]);
    expect(await socialRepository.deleteContact(11, 3)).toBe(false);
    expect(await db.select().from(socialRelationsTable)).toHaveLength(3);
    expect(await socialRepository.deleteContact(11, 1)).toBe(true);
    expect(
      (await db.select().from(socialRelationsTable)).map((row) => row.id)
    ).toEqual([3]);
  });
});
