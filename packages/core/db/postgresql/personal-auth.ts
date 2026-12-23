import { validatePostgresSchema } from './runtime';

/** Personal authentication state is separate from the shared business schema and its migration ledger. */
export function personalAuthSchema(schema: string): string {
  if (!/^one_gate_personal(?:_[a-z0-9_]+)?$/.test(schema) || schema.endsWith('_auth'))
    throw new Error('Personal authentication requires a dedicated one_gate_personal schema');
  return validatePostgresSchema(`${schema}_auth`);
}
