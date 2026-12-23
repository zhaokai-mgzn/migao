# 工序去顺序：配置页验收截图（issue #9851）

## 场景

- 应用：本分支 `frontend/admin-web` 本地 `next dev`（`:3011`），Chrome，视口 **1440 × 1100**，浅色主题。
- 环境：**Playwright fixture 模式**（无真实 admin-api）。`/api/auth/me` 与五个生产配置读端点
  （`/routings`、`/operations-catalog`、`/operation-positions`、`/route-rules`、`/route-rule-options`）
  由临时 Playwright 脚本以最小夹具 mock。
- 截图里出现的「网络连接失败」toast 与「配置状态读取失败」红条，来自其余未 mock 的配置端点
  （readiness / craft-calc-config 等）；不属于本单改动面，也不作为验证结论。
- 临时验收脚本未入库（避免留下一份只服务本次截图的 mock 脚本）；截图是本轮真实浏览器的渲染结果。

## 截图

| 文件 | 位置 | 核对点 |
|---|---|---|
| `operation-conditions.png` | 企业基础设置 → 工序与部位单价 → 「韩褶」设置抽屉 | 条件显示「工艺 = 韩褶 时做 / 工艺 = 穿杆 时不做 / 特殊选项 = 拼2次 时做」；无「插入锚点 / 优先级 / 插在哪道工序之后」 |
| `operation-condition-form.png` | 同上 → 点「添加条件」 | 表单只有「什么时候」+「做还是不做」；无「插在哪道工序之后 / 放到最后 / 优先级」 |
| `craft-route.png` | 企业基础设置 → 工艺路线 | 路线卡片为「一组工序 / 工序 3 道」；无道号、无上移 / 下移、无「有序主线」 |

## 核对读数

- 抽屉与添加条件表单内 `/插在哪道工序之后|放到最后|优先级/` 命中数：**0**。
- 路线页 `/上移|下移|有序主线|插在哪道工序之后/` 命中数：**0**。
- 路线页带编号的工序文本（`1.` 等）命中数：**0**。

## 边界

- 本组截图只判**可见形态**；写请求往返、规则顺序无关 / insert 胜 remove、扫码多道待做与
  报工回执 `next_alternatives` 由 `admin-api` Java 单测、`admin-web` Vitest、`worker-h5` Node 测试与
  `bmini-app` Jest 覆盖。
- 真实后端数据上的页面未在本地起栈验证（本机无 admin-api / DB 环境）；CI 的 required 腿为权威。
