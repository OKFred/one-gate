import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const manifestUrl = new URL("../package.json", import.meta.url);
const runtime = JSON.parse(readFileSync(manifestUrl, "utf8"));
const admin = JSON.parse(
  readFileSync(
    new URL("../../../packages/admin/package.json", import.meta.url),
    "utf8"
  )
);
const resolveFromRuntime = createRequire(manifestUrl);

describe("compiled Node runtime packaging", () => {
  it.each(["jose", "mqtt"])(
    "keeps %s visible above relocated dist packages with the existing constraint",
    (dependency) => {
      expect(admin.dependencies[dependency]).toBeTypeOf("string");
      expect(runtime.dependencies[dependency]).toBe(
        admin.dependencies[dependency]
      );
      expect(resolveFromRuntime.resolve(dependency)).toBeTruthy();
    }
  );
});
