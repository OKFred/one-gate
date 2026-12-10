# iPhone 外卖结算预览

在 One Gate 打开「移动端管理 → 设备管理」，选择连接 iPhone 的 Pixel，再打开「设备状态 → 当前任务与队列 → iPhone 结算预览」。进入前先确认 iPhone 已解锁、支付宝从首页开始且目标店铺购物车为空。Pixel 必须在线，并已上报 `iph-order.preview` v1 能力。若尚未确认连接，可先在同一页运行 iPhone 预检。

填写店铺、商品和预算并确认。用能在店铺界面准确定位的名称，每行一件，重复行代表多件。可选口味或规格也必须能在店内定位，普通备注请留空。预览会加购并进入结算页。即使页面显示结算已核对，也请在 iPhone 检查商品、地址和金额，然后自行决定是否下单及支付。

如果等待超时或结果未知，使用原任务编号查询「异步任务」，并在 iPhone 检查购物车。加购可能已经发生。查询可以重复，勿以新的编号直接重发。

## 从 Pixel Termux 发起

在「系统管理 → API 令牌」创建有效期有限的 One Gate API 令牌，选择 `admin.mobile.async_task:read` 和 `admin.mobile.async_task:dispatch`。在 Pixel 连入能访问 One Gate 内网入口的 Wi-Fi 后运行。若域名走公网的 Cloudflare Access，需要先通过已有 Access 策略，或改用已登录的网页。

以下命令使用 Bash、`curl` 和 `jq`，缺少工具时运行 `pkg install curl jq`。把示例值替换为自己的 HTTPS 入口、设备状态页显示的 `clientId` 以及真实商品。`budget_fen` 的单位是分，`4500` 即 ¥45。命令会先列出请求并等待确认。

```bash
(
  set -e
  origin='https://one-gate.example.com'
  client='替换为 Pixel 的 clientId'
  shop='替换为店名'
  items='["替换为商品名"]'
  budget_fen=4500
  preview_id=$(cat /proc/sys/kernel/random/uuid)
  payload=$(jq -n --arg client "$client" --arg id "$preview_id" \
    --arg shop "$shop" --argjson items "$items" --argjson budget "$budget_fen" \
    '{clientId:$client,scriptId:"iph-order.preview",params:{previewId:$id,shop:$shop,items:$items,budgetFen:$budget}}')
  printf '%s\n' "$payload"
  read -r -p '预览会加购。输入 PREVIEW 确认: ' confirm
  [ "$confirm" = PREVIEW ] || exit 0
  read -r -s -p 'One Gate API 令牌: ' token
  printf '\n任务编号 %s\n' "$preview_id"
  [[ "$token" =~ ^hdr_[A-Za-z0-9_-]{43}$ ]] || exit 1
  printf 'Authorization: Bearer %s\n' "$token" | curl --silent --show-error \
    --max-time 30 --header @- --header 'Content-Type: application/json' \
    --data-binary "$payload" "$origin/api/v1/admin/mobile/async-task/dispatch"
)
```

保留打印的任务编号。收到响应时查看 `ok`，`PENDING` 表示任务已受理。超时、断线或收到 `IPH_PREVIEW_ALREADY_REQUESTED` 时，使用原编号查询。将下列占位符换成实际值，检查返回的 `data.status` 和 `data.resultCode`。也可直接在网页的异步任务历史中查询。

```bash
(
  origin='https://one-gate.example.com'
  preview_id='刚才打印的任务编号'
  read -r -s -p 'One Gate API 令牌: ' token
  printf '\n'
  [[ "$token" =~ ^hdr_[A-Za-z0-9_-]{43}$ ]] || exit 1
  printf 'Authorization: Bearer %s\n' "$token" | curl --silent --show-error \
    --max-time 30 --header @- --header 'Content-Type: application/json' \
    --data-binary "$(jq -n --arg id "$preview_id" '{taskId:$id}')" \
    "$origin/api/v1/admin/mobile/async-task/get"
)
```
