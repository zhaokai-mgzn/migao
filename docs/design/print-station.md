# 生意管家打印站（Print Station）设计（issue #9871）

> 状态：设计定稿（2026-12-15）；切片 1（后端配对/设备 token/上报/列表/SSE 通道）已落地。
> **2026-12-15 用户裁定**：不新增第二个下载程序 —— 打印站客户端能力并入已有的「生意管家终端」Windows exe
> （终端仓 `zhaokai-mgzn/migao-terminal#66`）；历史独立仓 `migao-print-station` 已于 2026-12-15 归档只读（不再维护/不再发布）。
> 浏览器页方案经评估**不做**：浏览器不能枚举/指定本机打印机、不能按任务设置纸型；无对话框静默打印只能在
> Chrome/Edge `--kiosk-printing` 启动参数下打系统默认打印机，不能满足本设计的目标 1/2/3。

## 1. 背景

- 浏览器 `window.print()` **只能看到本机 Windows 已安装的打印机**，不能预选、不能按纸型路由、不能跨电脑。
- 现场（亿家纺织）：HP LaserJet Pro MFP M126a 是 **USB-only** 机型，线插在另一台电脑上；MIGAO 在别的电脑上打开的 Chrome 打印对话框里永远没有它。
- 竞品壁达的做法（已拆解，**不抄**）：ERP 客户端自带远程打印 —— 下拉里 `|远程|客服5 / 客服1 / yjfz06` 是 **ERP 登录账号**不是打印机；任务是往数据库表 `RERomtePrintRecord` 插一行、目标工位的 ERP 客户端**轮询消费**、在本机**重新套模板**出纸。缺陷：账号一换任务找不到人、离线无感知、模板/字体漂移、无任务状态。

## 2. 目标 / 非目标

**目标**

1. 打印站 = 装在带打印机的 Windows 电脑上的常驻小程序，注册为**一台设备**（不是账号）。
2. 任意一台打开 MIGAO 的电脑，都能把单据打印到**任意一台已注册打印站上的任意一台打印机**；**静默出纸**（不弹浏览器打印对话框）。
3. 按 `print-media.json` 的纸型出纸（A4 / 241×140 连续纸 / 标签纸），**版面与现有打印预览一致**。
4. 任务有状态（排队 / 已下发 / 打印中 / 成功 / 失败），失败有原因、可重试。
5. **未安装打印站的商户零变化**：照旧走 `window.print()` 系统对话框（兜底）。

**非目标**

- 不做账号级远程打印（壁达式）；不做数据库表轮询；不在目标机重套模板。
- 第一版只做 Windows 打印站；macOS/Linux 后续评估。
- 不改现有 `window.print()` 默认链路。

## 3. 组件

```
┌────────────────────── MIGAO（admin-api / admin-web） ──────────────────────┐
│ 打印站管理：配对码 → 设备 token；打印机清单；在线态；撤销                    │
│ 打印任务：建任务 → SSE 推给打印站 → 收状态回报（任务表 · 下一片）           │
│ 打印页：/print/<一次性 token> 只渲染这一张单据（复用现有 *Doc 组件与 CSS）   │
└───────────────▲───────────────────────────────────────┬──────────────────┘
                │ REST（X-Print-Station-Token）          │ SSE（只出站长连接）
┌───────────────┴───────────────────────────────────────▼──────────────────┐
│ 打印站客户端 = 生意管家终端（terminal#66，内置，不另装程序；顶栏「打印站」配对）│
│ （历史独立仓 migao-print-station 已归档只读，不再维护）                      │
│ 配对 · 上报本机打印机 · SSE 收任务 · 隐藏 WebView2 加载打印页              │
│ · CoreWebView2.PrintAsync(PrinterName + PageWidth/PageHeight) 静默出纸    │
│ · 回报结果                                                                 │
└────────────────────────────────────────────────────────────────────────────┘
```

技术选型依据：

- **打印站客户端**：C# WinForms + WebView2（.NET Framework 4.8，`csc.exe` 构建、安装器 + `latest.json` 更新）——
  与 `migao-terminal` 仓同一套工具链，不引入 Electron（该仓已评估并否掉：100MB+ 过重）。
- **静默打印**：WebView2 的 `CoreWebView2.PrintAsync(CoreWebView2PrintSettings)` 支持
  `PrinterName` / `PageWidth` / `PageHeight` / 边距 / 份数，能按打印机名与纸张尺寸**无对话框**出纸。
- **推送**：SSE（服务器 → 打印站，单向足够；打印站 → 服务器走 REST）。不是数据库轮询 —— 服务器有任务时直接写这条连接。
  `deploy/swas/nginx.conf` 的 `/api/` 与 api 域已 `proxy_buffering off`、`proxy_read_timeout 300s`；打印站通道每 25s 发 `ping` 心跳保活。
- **设备身份**：配对码 → 设备 token（32 字节随机，Base64URL）；**库里只存 SHA-256**，明文只在配对成功时返回一次。

## 4. 流程

**配对（一次）**

1. 商家在 MIGAO（已登录）生成配对码：`POST /api/admin/print-stations/pair-codes` → 6 位、10 分钟、一次性、绑本租户。
2. 打印站输入配对码：`POST /api/print-stations/pair {code,name,platform,version}` → 返回 `{stationId, token}`。
   租户**只从码行读**（请求体不带租户）；货币码 `UPDATE … SET used_at=NOW() WHERE code=? AND used_at IS NULL AND expires_at>NOW()`
   受影响行数 = 1 才算兑换成功（并发只有一方赢）。
3. 打印站保存 token（DPAPI），开 SSE：`GET /api/print-stations/agent/stream`（头 `X-Print-Station-Token`），
   上报本机打印机：`PUT /api/print-stations/agent/printers`。

**下发与打印（下一片）**

### 打印页 URL 的来源（不新增环境变量）

`print.station.page-base-url` 缺省值 = `https://merchant.${migao.public-domain}/print`，
域名复用既有 `migao.public-domain`（部署期由 `MIGAO_PUBLIC_DOMAIN` 注入：测试 `migaozn.com` /
生产 `cytda.com`）⇒ 同一份镜像在两条环境上各自拼出正确的公网地址，**不需要新增部署配置**，
也不需要改 `deploy/swas/**`（那是 sensitive-path 守卫面）。本机调试需要指向 localhost 时，
用环境变量 `PRINT_STATION_PAGE_BASE_URL` 覆盖即可。

### 跨实例投递（多副本环境必须）

2026-12-15 联调实测：测试环境同时跑 2 个 admin-api 副本 —— SSE 长连接落在 A，而「建任务 / 列表」
落到 B ⇒ B 的内存里查不到连接，一律误判「打印站离线」（3/3 失败），而 A 的心跳还在正常推 ping。

修法（保留推送语义，不退回轮询）：
- 在线键 `printstation:online:<id>`（TTL 60s，连接建立/每次心跳刷新）⇒ **任何副本**的 `isOnline` 都读得到；
- 频道 `printstation:dispatch`：本机没有连接时把 `{stationId,event,payload}` 发到频道，
  **持有连接的那个副本**收到后写进自己的 SSE；
- 没有 Redis 时（单实例/单测）自动降级为纯内存语义。
- 判据：`PrintStationChannelTest`（含跨实例三条）+ 用例 ST-024。

1. 用户在打印预览选打印机 → `POST /api/admin/print-station-jobs`（或打印预览的下发接口）。
2. 服务器建任务（状态 `pending`），沿 SSE 推 `job` 事件（带一次性打印页 URL + 打印机名 + 纸型 mm）。
3. 打印站：隐藏 WebView2 打开打印页 → 等页面就绪 → `PrintAsync`（PrinterName + PageWidth/Height）→ `POST` 回报结果。
4. 服务器记 `succeeded / failed`（含错误原因）；UI 可重试。

**离线 / 失败**

- 打印站不在线（无 SSE 连接）：任务直接失败并明示「打印站离线」，不排队等人；
- 打印机不存在 / 不可用：`PrintAsync` 返回 `PrinterUnavailable` 等状态 → 任务失败并给出原因；
- 无打印站的门店：继续走 `window.print()`。

## 5. 数据模型

**`print_stations`（V239，已落地）**：id、tenant_id、name、token_hash（唯一）、platform、agent_version、
printers（JSONB：`[{name, isDefault}]`）、last_seen_at、created_by、created_at、updated_at、revoked_at、deleted。
**`print_defaults`（V274，issue #10665）**：JSONB `[{docTarget, mediaId, printerName}]`，站点级默认出纸映射
（单据类型 × 纸型 → 本打印站打印机；最多 64 条，按 `docTarget + mediaId` 去重，后写覆盖）。

**`print_station_pair_codes`（V239，已落地）**：id、tenant_id、code（唯一）、expires_at、used_at、created_by、created_at。

**`print_station_jobs`（V240，已落地）**：id、tenant_id、station_id、printer_name、doc_target、order_id、media_id、
print_token_hash（只存 SHA-256）、print_token_expires_at / print_token_used_at（10 分钟 + 一次性）、
status（pending/dispatched/printing/succeeded/failed）、error_message、created_by、created_at、dispatched_at、printing_at、finished_at。
纸型 mm **不落库**（真值只在 `print-media.json`，打印页把纸型尺寸交给打印站）。

## 6. 接口（切片 1）

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| POST | `/api/admin/print-stations/pair-codes` | 商家 JWT + `system:manage` | 生成配对码 `{code, expiresAt}` |
| GET | `/api/admin/print-stations` | 商家 JWT + `system:manage` | 本租户打印站列表（含 printers、online、lastSeenAt） |
| DELETE | `/api/admin/print-stations/{id}` | 商家 JWT + `system:manage` | 撤销（软删 + 断 SSE） |
| POST | `/api/print-stations/pair` | 配对码 | 换设备 token（明文只回一次） |
| PUT | `/api/print-stations/agent/printers` | 设备 token | 上报本机打印机（按名去重、≤50 台、空名 422） |
| GET | `/api/print-stations/agent/stream` | 设备 token | SSE 长连接（`connected` / `ping` / `job`） |
| POST | `/api/admin/print-stations/jobs` | 商家 JWT + `system:manage` | 发起打印（打印站离线 / 打印机不在清单 ⇒ 409，不排队） |
| GET | `/api/admin/print-stations/jobs` | 商家 JWT + `system:manage` | 本租户打印任务列表（新→旧，≤100） |
| POST | `/api/print-stations/agent/jobs/{jobId}/result` | 设备 token | 回报任务进度（printing / succeeded / failed；终态重复幂等、互改 409） |
| GET | `/api/print/pages/{token}` | 一次性打印页 token | 换这张单据的描述（单据位 / 订单 / 纸型 / 目标打印机）；404/410 |
| GET/PUT | `/api/print-stations/agent/defaults` | 设备 token | 读/整份保存本站点默认出纸映射（issue #10665；PUT 超 64 条 / 非法单据类型 / 空打印机名 ⇒ 422） |
| GET | `/api/admin/print-stations/team` | 商户员工（不要求 `system:manage`） | 租户内打印站只读列表（管理面权限不变；只读、租户隔离） |
| GET | `/api/admin/print-stations/team/{id}/defaults` | 商户员工（不要求 `system:manage`） | 某打印站默认出纸映射只读（admin-web 打印预览 / 终端另一端查看） |

错误码：`PRINT_STATION_PAIR_CODE_REQUIRED / _INVALID / _USED / _EXPIRED`、`PRINT_STATION_UNAUTHORIZED`（401）、
`PRINT_STATION_NOT_FOUND`（404）、`PRINT_STATION_PRINTER_INVALID / PRINT_STATION_TOO_MANY_PRINTERS`（422）、
`PRINT_STATION_DEFAULT_INVALID / PRINT_STATION_DEFAULT_TOO_MANY`（422，默认出纸映射）。

## 7. 版面单源

- 打印页（下一片）**复用现有单据组件**（`QuotationDoc` / `SalesDoc` / `ProcessingDoc` / `TaskCardPrint`）与
  `print-media.json` —— 不写第二份模板；纸型/字号/边距/局部的真相仍只在介质矩阵与各单据组件。
- 打印站不做排版：它只把页面交给 WebView2，按 `print-media.json` 的 `pageBoxMm`（mm → inch）设置
  `PageWidth/PageHeight`，`PrinterName` 原样用上报的系统打印机名。
- 打印页 URL 一次性、短时效、只渲染该单据（无 UI 壳、无导航）。

## 8. 安全

- 设备 token：32 字节随机 → Base64URL（43 字符）；服务端只存 SHA-256；走 `X-Print-Station-Token` 头（不放 URL，避免进访问日志）；
  撤销后立即拒绝并断 SSE。
- 配对码：6 位、字母表去易混字符（无 0/O/1/I）、10 分钟、一次消费（原子 UPDATE）；租户只从码行读。
- 打印站**只出站**（SSE + REST），不开任何入站端口、不装驱动、不创建虚拟打印机、不改系统默认打印机。
- 打印页 token（已落地）：一次性、10 分钟、只存哈希；**换到的数据靠一张 300 秒短时效会话**（给发起打印的那个人签发，含其角色/权限）——
  打印页用它读订单详情 / 发货 / 工序 / 加工单四张既有读面，不新造数据口径；会话过期即不能再用。
- 租户隔离：管理面只用 `TenantContext`；打印站面没有租户上下文，租户从码行/设备行读出后再 `withTenant` 读写并恢复。
- 工作台只读面（issue #10665）：`GET /api/admin/print-stations/team` 与 `/team/{id}/defaults` 有意不加 `system:manage`
  （普通商户员工需在终端查看本租户打印站、打印预览需读站点默认），但仍在 `/api/admin/**` 身份闸内、只读且严格按
  `TenantContext` 隔离，不返回 token / 配对码 / 任务；写面（配对码、撤销、任务下发、默认出纸保存）仍分别走
  `system:manage` 或设备 token。默认出纸只做「单据类型 × 纸型 → 本站打印机名」，不搬打印字段 / 模板。

## 9. 分期

| 切片 | 内容 | 状态 |
|---|---|---|
| 1 | admin-api：V239 表 + 配对码 / 设备 token / 打印机上报 / 列表 / 撤销 / SSE 通道 + 单测 + 用例 ST-015~018 | 本 PR（已合入分支） |
| 2 | admin-api：`print_station_jobs` 表 + 建任务 / SSE 下发 / 结果回报 + 打印页一次性 token 端点（V240 / 单测 / 用例 ST-019~020） | 本 PR（同一分支） |
| 3 | admin-web：打印页 `/print/<token>`（已落地：复用 *Doc 组件 + print-media.json）；设置 → 打印站页；打印预览打印机选择 | 部分（打印页已落地） |
| 4 | 客户端：打印站能力并入生意管家终端 exe（`migao-terminal#66`）—— 顶栏配对 / 上报打印机 / SSE / 隐藏 WebView2 / `PrintAsync` / 结果回报；历史独立仓 `migao-print-station` 已归档 | 已并入终端（真机 `PrintAsync` 待现场验证）；独立仓归档只读 |
| 5 | 站点级默认出纸映射（每站，按单据类型 × 纸型 → 打印机；终端编辑 + admin-web 无浏览器记忆时读取；issue #10665 / terminal#178） | 已实现（PR 待合入） |

## 10. 验收

- 单测：`PrintStationServiceTest` / `PrintStationChannelTest` / `PrintStationControllerTest` / `PrintStationAgentControllerTest`（切片 1）。
- 行为用例：`.github/cases/settings.yml` 的 ST-015（配对）/ ST-016（上报/列表/撤销）/ ST-017（SSE 通道）/ ST-018（权限）/ ST-027（打印站工作台：本机管理 / 租户只读 / 站点默认出纸 / 多屏幕适配）。
- 真机（切片 4 之后）：Windows 10/11 装好「生意管家终端」→ 终端顶栏「打印站」配对 → 另一台电脑的 MIGAO 向其 USB 打印机（HP M126a）静默出纸；A4 / 241×140 / 标签纸按 `print-media.json` 生效。
- 客户端判据（终端仓）：`scripts/check-print-station.py`（端点 / 静默打印 / SSE 看门狗 / DPAPI / 构建锚点）+ `tests/test_print_station_client.py`；本仓页面说明判据 `settings-print-stations.test.tsx`。
