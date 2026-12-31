import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { startGateway } from '../../apps/api/src/server.ts';
import { adminCredentials, testDatabaseUrl, upstream } from './pg-gateway.ts';

export async function freshDatabase() {
  const base = testDatabaseUrl(process.env.ONE_GATE_TEST_POSTGRES_URL);
  if (!base) throw new Error('Browser tests require the isolated test database');
  const url = new URL(base);
  const name = 'fixture_' + randomBytes(10).toString('hex');
  const client = new Client({ connectionString: base });
  await client.connect();
  try {
    await client.query('CREATE DATABASE ' + name);
  } catch (e) {
    await client.end();
    throw e;
  }
  url.pathname = '/' + name;
  return {
    databaseUrl: url.href,
    async close() {
      try {
        await client.query('DROP DATABASE ' + name);
      } finally {
        await client.end();
      }
    },
  };
}

export async function consoleFixture(project = 'demo') {
  const database = await freshDatabase();
  const auth = adminCredentials();
  const source = await upstream();
  try {
    const gateway = await startGateway(
      {
        databaseUrl: database.databaseUrl,
        project,
        adminKey: auth.adminKey,
        totpSecret: auth.totpSecret,
        routes: [
          { id: 'orders.list', name: '订单列表', method: 'GET', url: source.url + '/list' },
          { id: 'inventory.create', name: '新增库存', method: 'POST', url: source.url + '/create' },
        ],
      },
      { host: '127.0.0.1', port: '0' },
    );
    return {
      origin: gateway.url,
      key: auth.adminKey,
      code: auth.code,
      async close() {
        await gateway.close();
        await source.close();
        await database.close();
      },
    };
  } catch (e) {
    await source.close();
    await database.close();
    throw e;
  }
}
