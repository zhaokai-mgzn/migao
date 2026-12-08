# 移动坐席多模态验收（2026-12-08，issue #9759 / #9768）

> 为什么在 `tests/e2e/manual/`：验收产物目录 `acceptance/` 是 **gitignore** 的（只做本地证据），
> 但**工装本身**必须可复原 ⇒ 放在这里。**它不是自动化腿**（不被任何 `testMatch` 收养，
> 不进 CI 门禁）；跑它要有人显式执行。

手机端「坐席 → 会话详情」的**视觉**验收证据链。L1 判据在
`frontend/bmini-app/tests/seat-kf-integration.test.tsx` 与 `session-detail-image-geometry.test.ts`；
这里回答的是**另一件事**：坐席在 390×844 的屏幕上到底看见什么。

## 为什么桩后端（照实登记）

本机云 dev PG 解析不到（`could not translate host name "…pg.rds.aliyuncs.com"`）⇒ admin-api 起不来，
而「真企微推送造 state=2/3」需要真客服账号。⇒ 渲染面用 **main 的真实构建产物 + 真实登录流程**，
数据面用 `stub-api.mjs` 回放**服务端契约字段**（`kfState / budgetUsed / budgetLimit / externalUserid`
+ `contentType=image` 的 `in/<media_id>`）。

**因此**：本轮证据对「版式 / 文案可读性 / 图片盒高 / 输入区有无」有效；
对「真企微状态推送」**无效**（该段仍未验证，不要当成已验收）。

## 复现（一条命令一段）

```bash
# ① 构建 main 的 H5 产物（指向本机桩）
cd frontend/bmini-app && npm ci
TARO_APP_API_URL=http://localhost:8080 npm run build:h5
python3 -m http.server 10087 --directory dist &

# ② 起桩 API（state=2 / state=1+额度 / 额度用尽 三个会话：s-1 / s-2 / s-3）
node tests/e2e/manual/bmini-seat-multimodal/stub-api.mjs &

# ③ 取证（真实登录：管理员手机号 + 验证码页签 → 坐席会话详情 → 截图 + 逐字文本）
node tests/e2e/manual/bmini-seat-multimodal/shoot.mjs http://localhost:10087 s-1 ./ui-acceptance-out
node tests/e2e/manual/bmini-seat-multimodal/shoot.mjs http://localhost:10087 s-2 ./ui-acceptance-out-s2 send-fail
```

产出：`01-full.png` / `02-send-failed.png` / `<testid>.png` / `page-text.txt` / `testids.txt` / `summary.json`。

## 本轮实测读数（Chromium，390×844，deviceScaleFactor=2）

| 态 | 断言 | 读数 |
|---|---|---|
| `kfState=2`（发不出去） | 有红条、**无**输入区 | `blockedCopy=true` / `hasComposer=0` |
| `kfState=1` + 2/5 | 输入区在 | `hasComposer=1` |
| `kfState=1` + 5/5 | 琥珀条「额度已用尽（5/5）」、无输入区 | `hasComposer=0` |
| 发送失败（422） | 服务端原因逐字上屏 | 「会话正由企微侧人工客服接待（state=3），本平台发不出消息」 |
| 顾客图片 | 渲染成图、不露 `in/…` | `hasImage=1` / `mediaKeyVisible=false` |
| 无昵称顾客 | 「微信顾客 · 尾号」 | 「微信顾客 · 1234」 |

### #9768 的盒高读数（同一页面、同一数据）

| 对象 | 改前 | 改后 |
|---|---|---|
| `taro-image-core` | 187.2 × **240** | 187.2 × **117** |
| 内层 `<img>` | 187.2 × 117 | 187.2 × 117 |
| 气泡 `.msg__bubble` | 208 × **286** | 208 × **156.7** |

⇒ 改前图片下方 123px 纯空白（时间戳被推到空白底部）；改后时间戳贴图。

## 已知观察（未修，见 #9760）

失败横幅把企微内部态 `state=3` 原样摆给商家看 —— 属「不摆内部标识」的文案收口，两端口径一致，
随工作台 v2 对齐单一起处理。
