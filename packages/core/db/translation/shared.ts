import type { TranslationInputItem } from '@hodor/core/db/initTranslation';
import type { BusinessKey } from '@hodor/core/types/business';
import { CLOUDFLARE_LIMIT_PRESENTATIONS } from '../../middleware/errorHandler/cloudflare-limit';

export const sharedTranslations = {
  'business.type': [
    {
      application: 'backend',
      tKey: 'businessType.personal.asset',
      langCodes: { 'zh-CN': '个人资产空间', 'en-US': 'Personal asset spaces' },
    },
  ],
  components: [],
  common: [],
  'business.exception': [
    {
      application: 'backend',
      tKey: 'errorHandler.personal.asset.invalidPlacement',
      langCodes: {
        'zh-CN': '请选择有效的区域和楼层',
        'en-US': 'Select a valid site and floor',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.asset.stateConflict',
      langCodes: {
        'zh-CN': '展示位置已变更，请刷新后重试',
        'en-US': 'The placement changed. Refresh before trying again.',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.asset.tooManyAssets',
      langCodes: {
        'zh-CN': '当前企业超过 1000 项资产，无法完整展示；未返回部分清单',
        'en-US': 'This enterprise has more than 1,000 assets. No partial list was returned.',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.subscription.unavailable',
      langCodes: {
        'zh-CN': '日历订阅暂不可用，请稍后重试或联系管理员',
        'en-US': 'Calendar subscriptions are unavailable; retry later or contact an administrator',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.subscription.stateConflict',
      langCodes: {
        'zh-CN': '订阅设置已变化，请刷新后重试',
        'en-US': 'The subscription settings have changed; refresh and try again',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.subscription.tooLarge',
      langCodes: {
        'zh-CN': '日程超过完整订阅容量，未返回不完整内容',
        'en-US': 'The calendar exceeds the complete-feed capacity; no partial feed was returned',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.subscription.invalidData',
      langCodes: {
        'zh-CN': '日程暂时无法转换为订阅格式，请检查日程时间',
        'en-US': 'The events cannot be exported; check the event dates',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.invalidInput',
      langCodes: {
        'zh-CN': '日程信息或时间无效，请检查输入',
        'en-US': 'The event details or times are invalid; check your input',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.notFound',
      langCodes: {
        'zh-CN': '日程不存在或无权访问',
        'en-US': 'The event does not exist or is not accessible',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.stateConflict',
      langCodes: {
        'zh-CN': '日程或提醒已变更，请刷新后重试',
        'en-US': 'The event or reminder has changed; refresh and try again',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.personal.calendar.requestConflict',
      langCodes: {
        'zh-CN': '这次创建请求已被使用，请刷新查看原日程',
        'en-US': 'This creation request has already been used; refresh to view the original event',
      },
    },
    ...Object.values(CLOUDFLARE_LIMIT_PRESENTATIONS).map((presentation) => ({
      application: 'backend' as const,
      tKey: presentation.i18nKey,
      langCodes: presentation.messages,
    })),
    {
      application: 'backend',
      tKey: 'errorHandler.databaseBusy',
      langCodes: {
        'zh-CN': '数据库繁忙或锁定',
        'en-US': 'Database busy or locked',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.databaseError',
      langCodes: {
        'zh-CN': '数据库操作错误',
        'en-US': 'Database operation error',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.dockerApiError',
      langCodes: {
        'zh-CN': 'Docker API 调用失败',
        'en-US': 'Docker API call failed',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.totpGateRequired',
      langCodes: {
        'zh-CN': '请先完成动态验证码验证',
        'en-US': 'Authenticator verification is required',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.totpCodeInvalid',
      langCodes: {
        'zh-CN': '动态验证码错误、已过期或已使用',
        'en-US': 'Authenticator code is invalid, expired, or already used',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.totpGateRateLimited',
      langCodes: {
        'zh-CN': '验证尝试过于频繁，请稍后再试',
        'en-US': 'Too many verification attempts; try again later',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.totpGateUnavailable',
      langCodes: {
        'zh-CN': '动态验证码门禁暂不可用',
        'en-US': 'Authenticator gate is temporarily unavailable',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.notFound',
      langCodes: {
        'zh-CN': '未找到请求的资源',
        'en-US': 'Resource not found',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.targetNotExist',
      langCodes: {
        'zh-CN': '目标不存在',
        'en-US': 'Target does not exist',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.forbidden',
      langCodes: {
        'zh-CN': '禁止访问',
        'en-US': 'Access forbidden',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.permissionDenied',
      langCodes: {
        'zh-CN': '权限不足',
        'en-US': 'Permission denied',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.validationFailed',
      langCodes: {
        'zh-CN': '请求校验失败',
        'en-US': 'Request validation failed',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.serverError',
      langCodes: {
        'zh-CN': '服务器异常',
        'en-US': 'Server error',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.unknownError',
      langCodes: {
        'zh-CN': '未知异常',
        'en-US': 'Unknown error',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.undefinedError',
      langCodes: {
        'zh-CN': '未定义的错误类型',
        'en-US': 'Undefined error type',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.duplicatedData',
      langCodes: {
        'zh-CN': '数据重复',
        'en-US': 'Duplicated data',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.invalidParams',
      langCodes: {
        'zh-CN': '无效的参数',
        'en-US': 'Invalid parameters',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.hasChildren',
      langCodes: {
        'zh-CN': '存在子节点，请检查后重试',
        'en-US': 'Child nodes exist, please check and try again',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.notAuthenticated',
      langCodes: {
        'zh-CN': '用户未认证或token无效',
        'en-US': 'User not authenticated or token is invalid',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.notExistOrDisabled',
      langCodes: {
        'zh-CN': '数据不存在或已被禁用',
        'en-US': 'Data does not exist or has been disabled',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.notYetImplemented',
      langCodes: {
        'zh-CN': '功能暂未实现',
        'en-US': 'Feature not yet implemented',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.validation.required',
      langCodes: {
        'zh-CN': '字段 {field} 不能为空',
        'en-US': 'Field {field} is required',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.validation.type',
      langCodes: {
        'zh-CN': '字段 {field} 类型不符',
        'en-US': 'Field {field} type mismatch',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.validation.minLength',
      langCodes: {
        'zh-CN': '字段 {field} 长度不够',
        'en-US': 'Field {field} length is too short',
      },
    },
    {
      application: 'backend',
      tKey: 'errorHandler.validation.invalid',
      langCodes: {
        'zh-CN': '字段 {field} 格式不正确',
        'en-US': 'Field {field} is invalid',
      },
    },
  ],
} satisfies Record<
  Extract<BusinessKey, 'business.type' | 'components' | 'common' | 'business.exception'>,
  TranslationInputItem[]
>;

export const actionTranslations = {
  read: {
    'zh-CN': '查看',
    'en-US': 'View',
  },
  list: {
    'zh-CN': '列表',
    'en-US': 'List',
  },
  add: {
    'zh-CN': '新增',
    'en-US': 'Add',
  },
  edit: {
    'zh-CN': '编辑',
    'en-US': 'Edit',
  },
  update: {
    'zh-CN': '更新',
    'en-US': 'Update',
  },
  delete: {
    'zh-CN': '删除',
    'en-US': 'Delete',
  },
  export: {
    'zh-CN': '导出',
    'en-US': 'Export',
  },
  view: {
    'zh-CN': '浏览',
    'en-US': 'View',
  },
  'batch-delete': {
    'zh-CN': '批量删除',
    'en-US': 'Batch Delete',
  },
  dispatch: {
    'zh-CN': '下发',
    'en-US': 'Dispatch',
  },
  watch: { 'zh-CN': '观看直播', 'en-US': 'Watch live' },
  replay: { 'zh-CN': '查看回放', 'en-US': 'View replay' },
  erase: { 'zh-CN': '删除回放', 'en-US': 'Delete replay' },
  restore: {
    'zh-CN': '恢复',
    'en-US': 'Restore',
  },
  purge: {
    'zh-CN': '彻底删除',
    'en-US': 'Permanently delete',
  },
  unknown: {
    'zh-CN': '未知动作',
    'en-US': 'Unknown Action',
  },
} as const;
