import type { FromSchema, JSONSchema } from 'json-schema-to-ts';
import type { UserObj } from '@hodor/core/types/app';
import { bodyUserAdapter } from '@hodor/core/middleware/encapsulation/adapter';
import type { API } from '@hodor/core/middleware/encapsulation';
import { financialRepository } from '../repository.js';
import { getActor } from './shared.js';

const dashboardReq = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const satisfies JSONSchema;

const dashboardRes = {
  type: 'object',
  properties: {
    totalIncome: { type: 'number' },
    totalExpense: { type: 'number' },
    netBalance: { type: 'number' },
    savingsRate: { type: 'number' },
    incomeBreakdown: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          amount: { type: 'number' },
        },
        required: ['category', 'amount'],
        additionalProperties: false,
      },
    },
    expenseBreakdown: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          amount: { type: 'number' },
        },
        required: ['category', 'amount'],
        additionalProperties: false,
      },
    },
  },
  required: [
    'totalIncome',
    'totalExpense',
    'netBalance',
    'savingsRate',
    'incomeBreakdown',
    'expenseBreakdown',
  ],
  additionalProperties: false,
} as const satisfies JSONSchema;

async function onDashboard(
  _params: FromSchema<typeof dashboardReq>,
  userObj: UserObj,
): Promise<FromSchema<typeof dashboardRes>> {
  const { userId } = getActor(userObj);
  return await financialRepository.getDashboardStats(userId);
}

export const dashboardApi = {
  req: dashboardReq,
  res: dashboardRes,
  pathInfo: {
    path: '/dashboard',
    method: 'post',
    summary: '财务总览仪表盘数据',
  },
  adapter: bodyUserAdapter,
  service: onDashboard,
  permission: { action: 'read' },
} satisfies API;
