import { describe, expect, it, vi } from "vitest";
import { getStorage } from "./index";
import { R2Provider } from "./providers/r2";
import { S3Provider } from "./providers/s3";

function bucket() {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    head: vi.fn(async () => null),
    list: vi.fn(async () => ({ objects: [], truncated: false })),
  };
}
const config = {
  provider: "r2",
  bucket: "synthetic-assets",
  accountId: "synthetic-account",
  accessKeyId: "synthetic-access",
  secretAccessKey: "synthetic-secret",
};
describe("shared R2 bucket identity", () => {
  it("uses the default binding only when its physical bucket is declared", async () => {
    const binding = bucket();
    const storage = getStorage(config, {
      BUCKET: binding,
      R2_BUCKET_NAME: config.bucket,
    });
    expect(storage).toBeInstanceOf(R2Provider);
    await storage.delete("synthetic-object");
    expect(binding.delete).toHaveBeenCalledExactlyOnceWith("synthetic-object");
    const signed = new URL(
      await storage.getPresignedPutUrl("synthetic-object")
    );
    expect(signed.hostname).toBe(
      "synthetic-assets.synthetic-account.r2.cloudflarestorage.com"
    );
    expect(signed.pathname).toBe("/synthetic-object");
  });
  it("does not substitute a different or unspecified default bucket", () => {
    const binding = bucket();
    for (const env of [
      { BUCKET: binding },
      { BUCKET: binding, R2_BUCKET_NAME: "another-bucket" },
    ])
      expect(getStorage(config, env)).toBeInstanceOf(S3Provider);
    expect(binding.get).not.toHaveBeenCalled();
    expect(binding.delete).not.toHaveBeenCalled();
  });
  it("uses an explicit named binding while preserving the signing bucket", async () => {
    const wrong = bucket();
    const right = bucket();
    const storage = getStorage(config, {
      BUCKET: wrong,
      R2_BUCKET_NAME: "another-bucket",
      [config.bucket]: right,
    });
    expect(storage).toBeInstanceOf(R2Provider);
    await storage.get("synthetic-object");
    expect(right.get).toHaveBeenCalledExactlyOnceWith("synthetic-object");
    expect(wrong.get).not.toHaveBeenCalled();
    const signed = new URL(
      await storage.getPresignedGetUrl("synthetic-object")
    );
    expect(signed.hostname).toBe(
      "synthetic-assets.synthetic-account.r2.cloudflarestorage.com"
    );
    expect(signed.pathname).toBe("/synthetic-object");
  });
});
