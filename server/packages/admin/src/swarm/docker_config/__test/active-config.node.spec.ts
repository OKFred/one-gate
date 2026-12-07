import { beforeEach, describe, expect, it, vi } from "vitest";
import { getActiveDockerConfig } from "../active-config";

interface FixtureRow {
  isPrimary: boolean;
  isEnabled: boolean;
  configValue: Record<string, unknown>;
}
interface FixtureListRequest {
  namespace: string;
  pageNo: number;
  pageSize: number;
}
const fixture = vi.hoisted(() => ({
  rows: {} as Record<string, FixtureRow[]>,
  list: vi.fn<
    (
      request: FixtureListRequest
    ) => Promise<{ total: number; pageSize: number; list: FixtureRow[] }>
  >(),
  merge: vi.fn(),
}));
vi.mock("../../../common/registry", () => ({
  registry: {
    base: { sysConfig: { list: fixture.list, getMergedConfig: fixture.merge } },
  },
}));

function primary(configValue: Record<string, unknown>): FixtureRow {
  return { isPrimary: true, isEnabled: true, configValue };
}

describe("active Docker configuration", () => {
  beforeEach(() => {
    fixture.rows = {};
    fixture.list.mockReset();
    fixture.list.mockImplementation(async ({ namespace, pageNo, pageSize }) => {
      const rows = fixture.rows[namespace] ?? [];
      return {
        total: rows.length,
        pageSize,
        list: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize),
      };
    });
    fixture.merge.mockReset();
  });

  it("uses canonical CRUD configuration with provider defaults and TLS fields", async () => {
    fixture.rows.swarm = [
      primary({
        host: "https://docker.example.com:2376",
        apiVersion: "v1.47",
        caCert: "fixture-ca",
        clientCert: "fixture-cert",
        clientKey: "fixture-key",
        cfMtlsBinding: "FIXTURE_MTLS",
      }),
    ];
    fixture.rows.swarm_docker = [
      primary({ host: "https://legacy.example.com:2376" }),
    ];
    expect(await getActiveDockerConfig()).toEqual({
      host: "https://docker.example.com:2376",
      apiVersion: "v1.47",
      tlsVerify: false,
      caCert: "fixture-ca",
      clientCert: "fixture-cert",
      clientKey: "fixture-key",
      cfMtlsBinding: "FIXTURE_MTLS",
    });
    expect(fixture.merge).not.toHaveBeenCalled();
  });

  it("retains legacy merger compatibility when the canonical primary is disabled", async () => {
    fixture.rows.swarm = [
      {
        ...primary({ host: "https://disabled.example.com" }),
        isEnabled: false,
      },
    ];
    fixture.rows.swarm_docker = [
      primary({ host: "https://legacy.example.com:2376" }),
    ];
    fixture.merge.mockResolvedValue({
      host: "https://legacy.example.com:2376",
      tlsVerify: true,
      clientKey: null,
    });
    expect(await getActiveDockerConfig()).toMatchObject({
      host: "https://legacy.example.com:2376",
      apiVersion: "",
      tlsVerify: true,
      clientKey: undefined,
    });
    expect(fixture.merge).toHaveBeenCalledWith("swarm_docker");
  });

  it.each(["swarm", "swarm_docker"])(
    "rejects conflicting enabled primaries in %s",
    async (namespace) => {
      fixture.rows[namespace] = [
        primary({ host: "https://first.example.com" }),
        primary({ host: "https://second.example.com" }),
      ];
      await expect(getActiveDockerConfig()).rejects.toThrow(
        "Multiple primary Docker configurations"
      );
      expect(fixture.merge).not.toHaveBeenCalled();
    }
  );

  it("rejects a legacy disabled-primary ambiguity before the legacy merger selects it", async () => {
    fixture.rows.swarm_docker = [
      {
        ...primary({ host: "https://disabled.example.com" }),
        isEnabled: false,
      },
      primary({ host: "https://active.example.com" }),
    ];
    await expect(getActiveDockerConfig()).rejects.toThrow(
      "Multiple primary Docker configurations"
    );
  });

  it("checks later pages before selecting a primary", async () => {
    fixture.rows.swarm = [
      primary({ host: "https://first.example.com" }),
      ...Array.from({ length: 999 }, () => ({
        ...primary({}),
        isPrimary: false,
      })),
      primary({ host: "https://second.example.com" }),
    ];
    await expect(getActiveDockerConfig()).rejects.toThrow(
      "Multiple primary Docker configurations"
    );
    expect(fixture.list).toHaveBeenCalledTimes(2);
  });

  it("fails without a configured target instead of using the localhost default", async () => {
    await expect(getActiveDockerConfig()).rejects.toThrow(
      "No active primary Docker configuration"
    );
    fixture.rows.swarm = [primary({})];
    await expect(getActiveDockerConfig()).rejects.toThrow(
      "Docker host must be explicitly configured"
    );
    expect(fixture.merge).not.toHaveBeenCalled();
  });

  it("rejects a legacy target removed between selection and merging", async () => {
    fixture.rows.swarm_docker = [
      primary({ host: "https://legacy.example.com" }),
    ];
    fixture.merge.mockResolvedValue({
      host: "http://127.0.0.1:2375",
      tlsVerify: false,
    });
    await expect(getActiveDockerConfig()).rejects.toThrow(
      "Docker configuration changed while loading"
    );
  });

  it("rejects invalid canonical fields instead of silently using legacy credentials", async () => {
    fixture.rows.swarm = [
      primary({ host: "https://docker.example.com", tlsVerify: "false" }),
    ];
    await expect(getActiveDockerConfig()).rejects.toThrow("tlsVerify");
    fixture.rows.swarm = [
      primary({ host: "https://docker.example.com", clientKey: 3 }),
    ];
    await expect(getActiveDockerConfig()).rejects.toThrow("clientKey");
  });
});
