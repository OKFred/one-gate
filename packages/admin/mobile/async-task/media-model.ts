import type { JSONSchema } from 'json-schema-to-ts';

const taskId = { type: 'string', pattern: '^[a-zA-Z0-9_-]{8,100}$' } as const;
const seq = { type: 'integer', minimum: 1, maximum: 1_000_000 } as const;
export const mediaRequest = {
  type: 'object',
  properties: { taskId },
  required: ['taskId'],
  additionalProperties: false,
} as const satisfies JSONSchema;
export const replayRequest = {
  ...mediaRequest,
  properties: { taskId, seq },
} as const satisfies JSONSchema;
export const watchResponse = {
  type: 'object',
  properties: { ticket: { type: 'string' }, url: { type: 'string' } },
  required: ['ticket', 'url'],
  additionalProperties: false,
} as const satisfies JSONSchema;
export const replayResponse = {
  type: 'object',
  properties: {
    expired: { type: 'boolean' },
    expiresAt: { type: ['integer', 'null'], nullable: true },
    image: { type: 'string' },
    events: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['seq', 'elapsedMs', 'type', 'step'],
        properties: {
          seq,
          elapsedMs: { type: 'integer' },
          step: { type: 'string' },
          type: { type: 'string', enum: ['step', 'frame', 'exception', 'missed'] },
        },
      },
    },
  },
  required: ['events', 'expired', 'expiresAt'],
  additionalProperties: false,
} as const satisfies JSONSchema;
