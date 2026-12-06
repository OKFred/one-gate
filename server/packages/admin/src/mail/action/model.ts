import type { JSONSchema } from "json-schema-to-ts";

export const sendReq = {
  type: "object",
  properties: {
    accountId: {
      type: "number",
      description: "邮箱账号ID（可选，未指定时按作用域自动匹配或使用系统默认）",
      examples: [1],
    },
    templateId: {
      type: "number",
      description: "邮件模板ID（可选）",
      examples: [1],
    },
    templateName: {
      type: "string",
      description: "邮件模板名称标识（可选，如 SYS_REMOTE_LOGIN_WARN）",
      examples: ["SYS_REMOTE_LOGIN_WARN"],
    },
    scope: {
      type: "string",
      enum: ["sys", "biz", "user"],
      description: "作用域（可选：sys/biz/user）",
    },
    tenantId: {
      type: "number",
      description: "租户ID（企业级可选）",
    },
    userId: {
      type: "number",
      description: "用户ID（个人级可选）",
    },
    receiverArr: {
      type: "array",
      description: "收件人列表",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "收件人名称" },
          address: {
            type: "string",
            format: "email",
            description: "收件人邮箱地址",
          },
        },
        required: ["name", "address"] as const,
        additionalProperties: false,
      },
      minItems: 1,
    },
    subject: {
      type: "string",
      description: "邮件主题（如果使用模板则可选）",
      examples: ["Welcome to our service!"],
    },
    html: {
      type: "string",
      description: "邮件HTML内容（如果使用模板则可选）",
    },
    templateParams: {
      type: "object",
      description: "模板参数（JSON对象，用于替换模板中的变量）",
      additionalProperties: true,
    },
  },
  required: ["receiverArr"] as const,
  additionalProperties: false,
} as const satisfies JSONSchema;

export const sendRes = {
  type: "object",
  properties: {
    accepted: {
      type: "array",
      description: "已接收的邮箱地址列表",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          address: { type: "string" },
        },
        required: ["name", "address"],
        additionalProperties: false,
      },
    },
    rejected: {
      type: "array",
      description: "拒绝接收的邮箱地址列表",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          address: { type: "string" },
        },
        required: ["name", "address"],
        additionalProperties: false,
      },
    },
    logId: {
      type: "number",
      description: "邮件日志ID",
    },
  },
  required: ["accepted", "rejected", "logId"],
  additionalProperties: false,
} as const satisfies JSONSchema;

export const verifyReq = {
  type: "object",
  properties: {
    accountId: {
      type: "number",
      description: "邮箱账号ID",
      examples: [1],
    },
  },
  required: ["accountId"] as const,
  additionalProperties: false,
} as const satisfies JSONSchema;

export const verifyRes = {
  type: "boolean",
  description: "验证结果，true 表示验证成功",
} as const satisfies JSONSchema;
