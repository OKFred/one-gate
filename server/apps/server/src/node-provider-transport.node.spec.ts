import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { Duplex } from "node:stream";
import { Agent } from "undici";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DockerClient } from "@hodor/admin/swarm/docker/client";
import type { ActiveDockerConfig } from "@hodor/admin/swarm/docker_config/active-config";
import { CDPClient } from "@hodor/enterprise/executive/workflow/engine/cdp-client";
import type { CdpSocketLike } from "@hodor/enterprise/executive/workflow/engine/types";

const fixture = vi.hoisted(() => ({
  runtime: "node",
  activeConfig: vi.fn<() => Promise<ActiveDockerConfig>>(),
  env: {} as Record<string, unknown>,
}));
vi.mock("hono/adapter", () => ({ getRuntimeKey: () => fixture.runtime }));
vi.mock("@hodor/core/utils/env", () => ({ getAllEnv: () => fixture.env }));
vi.mock("@hodor/admin/swarm/docker_config/active-config", () => ({
  getActiveDockerConfig: fixture.activeConfig,
}));

// Public, synthetic localhost credentials only; the CA signing key is not retained.
const pem = (name: string) =>
  readFileSync(
    new URL(`../test/fixtures/node-transport/${name}.pem`, import.meta.url),
    "utf8"
  );
const tls = {
  ca: pem("ca"),
  cert: pem("server"),
  key: pem("server-key"),
  requestCert: true,
  rejectUnauthorized: true,
};
const cleanup: Array<() => Promise<void>> = [];

async function dockerServer(label: string, redirectTo?: string) {
  const requests: string[] = [];
  const server = createHttpsServer(tls, (request, response) => {
    requests.push(request.url ?? "");
    if (redirectTo) {
      response.writeHead(302, { Location: redirectTo }).end();
      return;
    }
    if (request.url?.endsWith("/_ping")) response.end("OK");
    else {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify([{ ID: label }]));
    }
  });
  server.on("tlsClientError", () => undefined);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture address");
  cleanup.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    requests,
    config: {
      host: `https://127.0.0.1:${address.port}`,
      apiVersion: "v1.47",
      tlsVerify: true,
      caCert: pem("ca"),
      clientCert: pem("client"),
      clientKey: pem("client-key"),
    } satisfies ActiveDockerConfig,
  };
}

async function cdpServer(rejectUpgrade = false) {
  const upgrades: Array<{ url?: string; authorization?: string }> = [];
  const sockets = new Set<Duplex>();
  const server = createHttpServer();
  server.on("upgrade", (request, socket) => {
    upgrades.push({
      url: request.url,
      authorization: request.headers.authorization,
    });
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    if (rejectUpgrade) {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const accept = createHash("sha1")
      .update(
        `${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`
      )
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    let buffered = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      while (buffered.length >= 6) {
        const length = buffered[1] & 0x7f;
        if (length >= 126) throw new Error("Fixture expects a short frame");
        if (buffered.length < 6 + length) return;
        const opcode = buffered[0] & 0x0f;
        const mask = buffered.subarray(2, 6);
        const body = Buffer.from(buffered.subarray(6, 6 + length));
        buffered = buffered.subarray(6 + length);
        for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
        if (opcode === 8) {
          socket.end(Buffer.from([0x88, 0]));
          return;
        }
        const message = JSON.parse(body.toString()) as {
          id: number;
          method: string;
        };
        const reply = Buffer.from(
          JSON.stringify({ id: message.id, result: { method: message.method } })
        );
        socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture address");
  cleanup.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    url: `ws://127.0.0.1:${address.port}/devtools/browser/fixture`,
    upgrades,
  };
}

describe("Node provider transports", () => {
  it("pins the public synthetic keys covered by the narrow secret-scan exception", () => {
    for (const [name, expected] of Object.entries({
      "server-key":
        "2a04ce2cecb98c053f32d76e31511b352ae6662d5794021baf5e942000e9e719",
      "client-key":
        "24514610b6605d218c86368372f7c8a975db77f37a0b90f861dcb48c831b3998",
    })) {
      expect(createHash("sha256").update(pem(name)).digest("hex")).toBe(
        expected
      );
    }
  });
  beforeEach(() => {
    fixture.runtime = "node";
    fixture.env = {};
    fixture.activeConfig.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    await Promise.all(cleanup.splice(0).map((close) => close()));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses real Node mTLS and closes each operation's agent while reloading configuration", async () => {
    const first = await dockerServer("first");
    const second = await dockerServer("second");
    const close = vi.spyOn(Agent.prototype, "close");
    fixture.activeConfig
      .mockResolvedValueOnce(first.config)
      .mockResolvedValueOnce(second.config);
    const client = new DockerClient();
    expect(await client.listServices()).toEqual([{ ID: "first" }]);
    expect(await client.listServices()).toEqual([{ ID: "second" }]);
    expect(fixture.activeConfig).toHaveBeenCalledTimes(2);
    expect(first.requests).toEqual(["/v1.47/services"]);
    expect(second.requests).toEqual(["/v1.47/services"]);
    const agents = [...new Set(close.mock.contexts)];
    expect(agents).toHaveLength(2);
    expect(agents.every((agent) => agent.closed)).toBe(true);
  });

  it("fails closed on an untrusted server, absent client identity or plaintext TLS target", async () => {
    const target = await dockerServer("forbidden");
    const client = new DockerClient();
    const close = vi.spyOn(Agent.prototype, "close");
    const failures = [
      { ...target.config, caCert: pem("client") },
      { ...target.config, clientCert: undefined, clientKey: undefined },
      { ...target.config, host: target.config.host.replace("https:", "http:") },
    ];
    for (const config of failures) {
      await expect(client.testRawConnection(config)).rejects.toMatchObject({
        meta: { detail: "Docker connection is unavailable" },
      });
    }
    expect(target.requests).toEqual([]);
    const agents = [...new Set(close.mock.contexts)];
    expect(agents).toHaveLength(2);
    expect(agents.every((agent) => agent.closed)).toBe(true);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      target.config.host
    );
  });

  it("keeps Workers mTLS on its configured binding", async () => {
    fixture.runtime = "workerd";
    const fetch = vi.fn(async () => new Response("OK"));
    fixture.env.FIXTURE_MTLS = { fetch };
    const client = new DockerClient();
    expect(
      await client.testRawConnection({
        host: "https://docker.example.com",
        apiVersion: "",
        tlsVerify: true,
        cfMtlsBinding: "FIXTURE_MTLS",
      })
    ).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      "https://docker.example.com/_ping",
      expect.objectContaining({ method: "GET" })
    );
    await expect(
      client.testRawConnection({
        host: "https://docker.example.com",
        apiVersion: "",
        tlsVerify: true,
      })
    ).rejects.toThrow();
  });

  it("does not downgrade a TLS request through a redirect", async () => {
    const requests = vi.fn();
    const plain = createHttpServer((_, response) => {
      requests();
      response.end("OK");
    });
    plain.listen(0, "127.0.0.1");
    await once(plain, "listening");
    const address = plain.address();
    if (!address || typeof address === "string")
      throw new Error("Fixture address");
    cleanup.push(async () => {
      plain.closeAllConnections();
      await new Promise<void>((resolve) => plain.close(() => resolve()));
    });
    const target = await dockerServer(
      "redirect",
      `http://127.0.0.1:${address.port}/_ping`
    );
    expect(await new DockerClient().testRawConnection(target.config)).toBe(
      false
    );
    expect(target.requests).toEqual(["/v1.47/_ping"]);
    expect(requests).not.toHaveBeenCalled();
  });

  it("connects a Node WebSocket with Authorization and exchanges CDP messages", async () => {
    const target = await cdpServer();
    const token = "synthetic-cdp-bearer-for-local-test";
    const client = new CDPClient(target.url, token);
    await client.connect();
    expect(await client.send("Browser.getVersion")).toEqual({
      method: "Browser.getVersion",
    });
    client.close();
    expect(target.upgrades).toEqual([
      { url: "/devtools/browser/fixture", authorization: `Bearer ${token}` },
    ]);
    const logs = JSON.stringify([
      vi.mocked(console.log).mock.calls,
      vi.mocked(console.warn).mock.calls,
      vi.mocked(console.error).mock.calls,
    ]);
    expect(logs).not.toContain(token);
    expect(logs).not.toContain(target.url);
  });

  it("returns a generic error for a rejected Node WebSocket upgrade", async () => {
    const target = await cdpServer(true);
    const token = "synthetic-rejected-token";
    await expect(new CDPClient(target.url, token).connect()).rejects.toThrow(
      "CDP_WEBSOCKET_UNAVAILABLE"
    );
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      token
    );
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      target.url
    );
  });

  it("preserves the Workers authenticated fetch upgrade transport", async () => {
    fixture.runtime = "workerd";
    const socket: CdpSocketLike = {
      onopen: null,
      onerror: null,
      onclose: null,
      onmessage: null,
      send: vi.fn(),
      close: vi.fn(),
      accept: vi.fn(),
    };
    const fetch = vi.fn(async () => ({ webSocket: socket }));
    vi.stubGlobal("fetch", fetch);
    const client = new CDPClient(
      "wss://browser.example.com/devtools/browser/fixture",
      "synthetic-worker-token"
    );
    await client.connect();
    expect(fetch).toHaveBeenCalledWith(
      "https://browser.example.com/devtools/browser/fixture",
      expect.objectContaining({
        headers: {
          Upgrade: "websocket",
          Connection: "Upgrade",
          Authorization: "Bearer synthetic-worker-token",
        },
      })
    );
    expect(socket.accept).toHaveBeenCalledOnce();
    client.close();
  });
});
