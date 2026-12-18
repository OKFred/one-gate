import { it } from 'vitest';
import { createPostgresTestHarness } from '../../../../../__tests__/support/postgresql';
import { checkReadState } from './repository.shared';

it.skipIf(!process.env.ONE_GATE_TEST_POSTGRES_URL)(
  'isolates folders and rejects concurrent or revoked PostgreSQL snapshot writers',
  async () => {
    const fixture = await createPostgresTestHarness('mail_read_state');
    try {
      await fixture.run(checkReadState);
    } finally {
      await fixture.close();
    }
  },
);
