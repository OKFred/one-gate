import { it } from 'vitest';
import { sql } from 'drizzle-orm';
import db from '@hodor/core/db/index';
import account from '@hodor/core/db/sql/admin/mail_account.sql?raw';
import state from '@hodor/core/db/sql/admin/mail_read_state.sql?raw';
import messages from '@hodor/core/db/sql/admin/mail_read_message.sql?raw';
import { checkReadState } from './repository.shared';

it('isolates folders and rejects concurrent or revoked SQLite/D1 snapshot writers', async () => {
  for (const statement of (account + state + messages).split(';').filter((part) => part.trim()))
    await db.run(sql.raw(statement));
  await checkReadState();
});
