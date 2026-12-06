import {
  bodyUserAdapter,
  bodyAdapter,
} from "@hodor/core/middleware/encapsulation/adapter";
import { sendReq, sendRes, verifyReq, verifyRes } from "./model";
import { onSend, onVerify } from "./application";

const sendApi = {
  req: sendReq,
  res: sendRes,
  pathInfo: {
    path: "/send",
    method: "post",
    summary: "发送邮件",
  } as const,
  adapter: bodyUserAdapter,
  service: onSend,
  permission: { action: "add" },
};

const verifyApi = {
  req: verifyReq,
  res: verifyRes,
  pathInfo: {
    path: "/verify",
    method: "post",
    summary: "验证邮件账户",
  } as const,
  adapter: bodyAdapter,
  service: onVerify,
  permission: { action: "read" },
};

export default {
  send: sendApi,
  verify: verifyApi,
};
