import type { JSONSchema, FromSchema } from 'json-schema-to-ts';

export const readRequest = {
  type: 'object',
  properties: {
    accountId: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    folder: { type: 'string', enum: ['inbox', 'sent'] },
  },
  required: ['accountId', 'folder'],
  additionalProperties: false,
} as const satisfies JSONSchema;

export type ReadRequest = FromSchema<typeof readRequest>;
export type Folder = ReadRequest['folder'];

const instant = {
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?(?:Z|[+-]\\d{2}:\\d{2})$',
  maxLength: 29,
} as const;

const cursor = {
  type: 'string',
  pattern: '^[1-9][0-9]{0,9}\\.[a-f0-9]{64}$',
  maxLength: 75,
} as const;

export const backfillRequest = {
  ...readRequest,
  properties: { ...readRequest.properties, from: instant, to: instant, cursor },
  required: [...readRequest.required, 'from', 'to'],
} as const satisfies JSONSchema;

export type BackfillRequest = FromSchema<typeof backfillRequest>;

export const listRequest = {
  ...readRequest,
  properties: {
    ...readRequest.properties,
    beforeUid: { type: 'integer', minimum: 1, maximum: 0xffffffff },
  },
} as const satisfies JSONSchema;

export type ListRequest = FromSchema<typeof listRequest>;

export const verified = { type: 'boolean' } as const satisfies JSONSchema;

export const syncResult = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['initialized', 'reset', 'synced'] },
    scanned: { type: 'integer' },
    added: { type: 'integer' },
    hasMore: { type: 'boolean' },
  },
  required: ['status', 'scanned', 'added', 'hasMore'],
  additionalProperties: false,
} as const satisfies JSONSchema;

export type SyncResult = FromSchema<typeof syncResult>;

const preview = {
  type: 'object',
  properties: {
    uid: { type: 'integer' },
    peer: { type: 'string' },
    subject: { type: 'string' },
    snippet: { type: 'string' },
    date: { type: ['string', 'null'] },
  },
  required: ['uid', 'peer', 'subject', 'snippet', 'date'],
  additionalProperties: false,
} as const satisfies JSONSchema;

export type Preview = FromSchema<typeof preview>;

export const previews = {
  type: 'array',
  items: preview,
  maxItems: 20,
} as const satisfies JSONSchema;

export const backfillResult = {
  type: 'object',
  properties: {
    scanned: { type: 'integer' },
    added: { type: 'integer' },
    hasMore: { type: 'boolean' },
    nextCursor: { ...cursor, type: ['string', 'null'] },
    items: { ...previews, maxItems: 5 },
  },
  required: ['scanned', 'added', 'hasMore', 'nextCursor', 'items'],
  additionalProperties: false,
} as const satisfies JSONSchema;

export type BackfillResult = FromSchema<typeof backfillResult>;
