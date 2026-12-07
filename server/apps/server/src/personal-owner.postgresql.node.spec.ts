import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  createPostgresTestHarness,
  postgresTestsConfigured,
  type PostgresTestHarness,
} from "../test/postgresql";
import { personalOwnerCases } from "../../../packages/personal/src/__test/personal-owner.cases";
import { socialRepository } from "@hodor/personal/social/repository";

describe.skipIf(!postgresTestsConfigured)(
  "personal owner boundaries in PostgreSQL",
  () => {
    let harness: PostgresTestHarness;
    beforeAll(async () => {
      harness = await createPostgresTestHarness("personal_owner");
    });
    beforeEach(async () => {
      await harness.reset();
    });
    afterAll(async () => {
      await harness?.close();
    });
    for (const [name, scenario] of Object.entries(personalOwnerCases))
      it(name, () => harness.run(scenario));
    it("hides legacy cross-owner graph edges and preserves other owners' edges during delete", async () => {
      await harness.query(
        sql`INSERT INTO personal_social_contacts(id,real_name,relation_circle,creator_id) VALUES (1,'A','other',11),(2,'B','other',11),(3,'Other','other',12)`,
        true
      );
      await harness.query(
        sql`INSERT INTO personal_social_relations(id,source_contact_id,target_contact_id,relation_type,relation_label,creator_id) VALUES (1,1,2,'friend','own',11),(2,1,3,'friend','legacy cross-owner',11),(3,1,3,'friend','other owner',12)`,
        true
      );
      await harness.run(async () => {
        expect(
          (await socialRepository.getGraphData(11)).relations.map(
            (row) => row.id
          )
        ).toEqual([1]);
        expect(await socialRepository.deleteContact(11, 3)).toBe(false);
        expect(
          await harness.query(sql`SELECT id FROM personal_social_relations`)
        ).toHaveLength(3);
        expect(await socialRepository.deleteContact(11, 1)).toBe(true);
        expect(
          (
            await harness.query(
              sql`SELECT id::int AS id FROM personal_social_relations`
            )
          ).map((row) => row.id)
        ).toEqual([3]);
      });
    });
  }
);
