# 阿里企业邮只读预览

通过管理后台的受控 API 验证连接、同步新邮件和查看纯文本预览。Node 和 Workers 共用同一套规则。没有配置读取账号时不会连接邮箱，也不会影响发信。

## 启用前

1. 在隔离环境按[数据库迁移说明](../../../../docs/database-migrations.md)准备游标表 `mail_read_state` 和预览表 `mail_read_message`。已有 SQLite 或 D1 对应 `0025_mail_read_state`，PostgreSQL 对应 `0009_mail_read_state`。使用已有库时，按该环境的权限种子流程补充 `admin.mail.inbox:read`，仅授予指定的读取人。
2. 使用已启用的 `mail_account`，SMTP 主机必须是 `smtp.qiye.aliyun.com`。收件只连接 `imap.qiye.aliyun.com:993`，从连接开始使用 TLS。确认[阿里邮箱的第三方客户端和 IMAP 权限](https://help.aliyun.com/zh/document_detail/36576.html)，已有账号凭据须可用于 IMAP 登录。禁止把密码写入下方策略、请求或日志。
3. 在服务端为 Node 配置受保护的环境变量，或为 Workers 配置同名私密变量 `MAIL_READ_ACCOUNTS`。以下示例只使用虚构数据，值为 JSON 数组。两个运行时启用时保持策略一致。

```json
[
  {
    "accountId": 3,
    "mailAddress": "reader@fiction.test",
    "tenantId": 7,
    "userId": 4,
    "allow": ["@fiction.test", "guest@outside.test"],
    "deny": ["excluded@fiction.test"],
    "includeSent": false,
    "scheduled": false
  }
]
```

每个账号只绑定一名读取人，最多 20 个账号。请求须来自该用户的登录会话，API 令牌和其他管理员都不能代读。企业邮箱要求账号的租户与配置相同、租户启用且有有效所有者、读取人仍为有效成员。系统邮箱的 `tenantId` 必须为 `null`。账号若有 `userId` 也必须匹配。后台轮询使用相同的数据库授权条件。

收件箱按发件人筛选，已发送按收件人筛选。两者共用同一组名单，同域和跨域遵循相同规则。示例允许与 `fiction.test` 同域的其他邮箱以及 `guest@outside.test` 往来，排除 `excluded@fiction.test`。

1. 命中黑名单 `deny` 一律跳过，即使白名单列出了更具体的邮箱。
2. 白名单 `allow` 非空时，只接受命中白名单的对方。仅配置黑名单时，其他对方均可通过名单筛选，包括同域邮箱。
3. 每份名单最多 100 项，至少一份非空。无效配置阻止读取。按完整邮箱或域名精确匹配，忽略大小写，域名前的 `@` 可省略。父域和子域独立匹配，需排除时分别列出。

只接受本账号作为唯一收件人或已发送邮件发件人的一对一往来。多人、带抄送或密送、地址不完整、发件人与代发人不一致的邮件都跳过。邮件头来自发信方，筛选结果不能作为身份认证。

## 手动验证和读取

向下列路径发送 `POST`，使用正常登录会话及 `Content-Type: application/json`。基础请求体为 `{"accountId":3,"folder":"inbox"}`。打开 `includeSent` 后可传 `"sent"`，无法唯一识别已发送文件夹时停止本次读取。

| 路径 | 结果 |
| --- | --- |
| `/api/v1/admin/mail/inbox/verify` | 登录并以 `EXAMINE` 只读打开文件夹，成功返回 `data: true`。不建立游标，不读邮件。 |
| `/api/v1/admin/mail/inbox/sync` | 初次返回 `initialized`，只记录当前起点。后续返回 `synced`、本批检查数 `scanned`、新增数 `added` 和 `hasMore`。 |
| `/api/v1/admin/mail/inbox/backfill` | 额外传入 `from` 和 `to`，手动补拉一批历史邮件。续拉时额外传入 `cursor`。 |
| `/api/v1/admin/mail/inbox/list` | 读取当前授权范围的本地预览，按 UID 倒序每页最多 20 条。传入上一页最后一条的 UID 作为 `beforeUid` 读取更早记录。 |

### 按时间范围补拉

例如，补拉北京时间 3 月 1 日至 3 月 7 日的收件箱邮件，向 `/api/v1/admin/mail/inbox/backfill` 提交以下请求。

```json
{
  "accountId": 3,
  "folder": "inbox",
  "from": "2026-03-01T00:00:00+08:00",
  "to": "2026-03-08T00:00:00+08:00"
}
```

补拉已发送邮件时用 `"folder": "sent"`，两个文件夹独立翻页。时间使用带时区的 ISO 8601 时间戳，精确到秒，可选 1 至 3 位小数。起点包含，终点不包含。以邮箱服务器的存入时间 `INTERNALDATE` 为准。预览的 `date` 来自邮件的 Date 头，可能与存入时间不同。服务端先按日期粗筛，再逐封核对时间和名单，仅对通过筛选的邮件取正文前缀。

每次返回 `data.scanned`（检查的候选数）、`added`（本次新增数）、`items`（新增的预览）、`hasMore` 和 `nextCursor`。由新到旧处理。即使本批没有新增，只要 `hasMore` 为真，就保持原请求参数并将 `nextCursor` 作为下一次请求的 `cursor`。完成时 `nextCursor` 为 `null`。重复请求不会重复入库，需重新查看已有邮件时使用 `list`。修改时段、邮箱、文件夹或读取策略后重新开始，不能跨范围复用游标。

补拉不会推进已有的增量游标。首次操作就是补拉时，同步起点设为当时文件夹的最新 UID。后续新邮件由正常增量同步收取。定时任务不会自动发起或继续历史补拉。遇到超时或并发冲突，可使用原请求和本批游标重试。如果文件夹的 UIDVALIDITY 改变，应丢弃旧补拉游标重新开始。

### 读取与存储边界

测试时先建立起点，再使用测试邮箱中起点之后新到达的虚构邮件检查筛选和未读标记。禁止使用含真实内部往来的邮箱验收。不要保存包含凭据、通信地址或邮件内容的调试日志。

每次同步使用一条限时 20 秒的短连接，每次搜索最多 1024 个 UID，最多处理 5 封。阿里邮箱的 IMAP 收取范围可能比网页端短，排查缺信时先核对邮箱设置中的「POP 和 IMAP」。[阿里邮箱的 SEARCH 限制](https://help.aliyun.com/zh/document_detail/2857997.html)影响按主题或发件人搜索，增量同步仅按 UID 范围检索。

所有取信请求使用 `BODY.PEEK`。先取 From、To、Cc、Bcc 四项地址头。阿里邮箱可能在指定字段的响应中省略 Sender，因此只有通过初筛的邮件才继续获取完整邮件头（上限 32 KiB），复核代发人和通信双方。邮件头不完整或不符合策略时跳过正文。通过后才取最多 64 KiB 的原始 MIME 前缀并再次复核地址。较大邮件的前缀可能包含部分附件字节。仅保存主题（最多 180 个字符）和纯文本摘要（最多 300 个字符）等预览字段，不保存原文、HTML 或附件。缺失或不支持的内容可能被跳过或没有摘要。预览保存在业务数据库中，应限制数据库和备份的访问权限。

每个账号和文件夹独立记录 UIDVALIDITY 和增量游标。预览与游标原子提交。补拉与增量同步共用 UID 和「对方邮箱 + Message-ID」两项去重条件，缺少 Message-ID 时使用 UID。已存 UID 跳过内容读取。预览保留到该文件夹重置或账号删除，20 条仅为分页大小。邮箱身份、读取人、租户、过滤策略或 UIDVALIDITY 变化后，下次同步或重新补拉时重建起点并清除旧预览。账号改名和密码轮换保留进度。撤销权限立即阻止读取，删除邮箱账号级联删除已有游标和预览。

`scheduled` 默认关闭。显式启用后沿用宿主每分钟的维护入口，每分钟轮到一个账号的一个文件夹，无需新增 Cron。手动同步可在 `hasMore` 为真时继续下一批。此功能不发送、移动、标记或删除远端邮件。
