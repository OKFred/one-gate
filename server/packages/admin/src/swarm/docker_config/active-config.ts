import { registry } from "../../common/registry";
import { SwarmDockerConfigProvider } from "./provider";

export interface ActiveDockerConfig {
  host: string;
  apiVersion: string;
  tlsVerify: boolean;
  caCert?: string;
  clientCert?: string;
  clientKey?: string;
  cfMtlsBinding?: string;
}

type ConfigRow = Awaited<
  ReturnType<typeof registry.base.sysConfig.list>
>["list"][number];

async function findPrimary(namespace: string) {
  const primaryRows: ConfigRow[] = [];
  let pageNo = 1;
  let remaining: number;
  do {
    const page = await registry.base.sysConfig.list({
      namespace,
      pageNo,
      pageSize: 1000,
      orderBy: "id",
      descend: false,
    });
    primaryRows.push(...page.list.filter((row) => row.isPrimary));
    remaining = page.total - pageNo * page.pageSize;
    pageNo++;
  } while (remaining > 0);

  const activeRows = primaryRows.filter((row) => row.isEnabled);
  if (
    activeRows.length > 1 ||
    (namespace === "swarm_docker" &&
      activeRows.length === 1 &&
      primaryRows.length > 1)
  ) {
    // The legacy merger does not filter disabled primaries, so ambiguity must fail closed.
    throw new Error(`Multiple primary Docker configurations in ${namespace}`);
  }
  return activeRows[0];
}

function configObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid Docker configuration");
  return value as Record<string, unknown>;
}

function optionalString(config: Record<string, unknown>, key: string) {
  const value = config[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string")
    throw new Error(`Invalid Docker configuration field: ${key}`);
  return value;
}

function connectionConfig(value: unknown): ActiveDockerConfig {
  const config = configObject(value);
  if (typeof config.host !== "string" || !config.host.trim())
    throw new Error("Docker host must be explicitly configured");
  if (typeof config.tlsVerify !== "boolean")
    throw new Error("Invalid Docker configuration field: tlsVerify");
  return {
    host: config.host.trim(),
    apiVersion: optionalString(config, "apiVersion") ?? "",
    tlsVerify: config.tlsVerify,
    caCert: optionalString(config, "caCert"),
    clientCert: optionalString(config, "clientCert"),
    clientKey: optionalString(config, "clientKey"),
    cfMtlsBinding: optionalString(config, "cfMtlsBinding"),
  };
}

/** Read each operation's active configuration without retaining credentials across requests. */
export async function getActiveDockerConfig(): Promise<ActiveDockerConfig> {
  const canonical = await findPrimary("swarm");
  const selected = canonical ?? (await findPrimary("swarm_docker"));
  if (!selected) throw new Error("No active primary Docker configuration");

  const stored = configObject(selected.configValue);
  if (typeof stored.host !== "string" || !stored.host.trim())
    throw new Error("Docker host must be explicitly configured");

  const merged = canonical
    ? { ...new SwarmDockerConfigProvider().getDefaultValues(), ...stored }
    : await registry.base.sysConfig.getMergedConfig("swarm_docker");
  const config = connectionConfig(merged);
  if (!canonical && config.host !== stored.host.trim())
    throw new Error("Docker configuration changed while loading");
  return config;
}
