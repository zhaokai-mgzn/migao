# 依赖漏洞例外台账

> 对象：GitHub Dependabot open alerts。每次改依赖或做季度复核时更新本文件；未登记的 runtime critical/high 不允许长期存在。
> 最近更新：2026-12-05（issue #9600 分诊；EX-002 已解决）。

## EX-001：development 区告警（113 条）按类接受

| 字段 | 内容 |
|---|---|
| 范围 | `frontend/bmini-app` 90 条 · `frontend/admin-web` 23 条（Dependabot `dependency.scope=development`） |
| 严重度 | 14 critical / 30 high / 55 medium / 14 low |
| 理由 | 只在构建 / 开发 / 测试链运行，不进入生产产物；`npm audit --omit=dev` 与 Dependabot scope 双向核对过（Taro 的 dependency 链会造成 `--omit=dev` 过报，见分诊文档 §1） |
| 证据 | `python3 -c` 读 `/tmp/dependabot.json`，按 `scope=development` 过滤；全量清单可由 §6 命令重放 |
| 复核 | **2027-03-05**（季度；Dependabot 自动 PR 正常滚动） |
| 退出 | 下一次季度复核逐条重算；critical/high 若进入 runtime 链，升级为阻断项 |

## EX-002：`swiper` runtime critical（已解决，2026-12-05）

| 字段 | 内容 |
|---|---|
| 包 / manifest | `swiper` @ `frontend/bmini-app/package-lock.json` |
| 现行 / 修复 | 11.1.15（Taro 4.2.1 固定）→ **12.1.2** |
| 漏洞 | 原型污染（GHSA-hmx5-qpq5-p643，`>=6.5.1 <12.1.2`） |
| 分诊时的顾虑 | `@tarojs/components` 4.2.1 直接依赖 `swiper@11.1.15`；12.x 是跨大版本。仓库同时有 `build:weapp` 与 `build:h5`，Taro 的 H5 Swiper 组件走该库；无兼容验证就 override 有组件运行时风险 |
| 处置 | ✅ `overrides.swiper = 12.1.2`（`frontend/bmini-app/package.json`）；`npm ls swiper` = 12.1.2 overridden |
| 验证 | ✅ `npm ci` + `npm test`（1421 passed）+ `build:h5` + `build:weapp` 全绿；`npm audit --omit=dev` 不再含 `swiper` |
| 边界 | h5 产物仍含 Taro 的 Swiper 组件代码（12.1.2），但 bmini `src` 无 `<Swiper>` 使用；若未来引入 `<Swiper>`，需补 Taro × swiper 12 的兼容验收 |
| 复核 | 已解决，无需复核；保留为历史记录 |
| 退出 | 已完成（2026-12-05） |

## EX-003：runtime medium / low（5 条）

| 包 | 严重度 | 现行 → 修复 | 处置 |
|---|---|---|---|
| `esbuild` | medium | `^0.21.5` → 0.25.0 | bmini 的 `devDependencies`；Dependabot 标 runtime 属保守分类；升级需 Taro 构建验证，排入下次前端依赖批次 |
| `glob` | medium | 构建链传递 → 14.0.6 | 同上；不影响产物 |
| `langgraph` | medium | 1.2.3 → 1.2.14 | 后端 `requirements.txt`；下次后端依赖批次升级并跑 ai-agent 单测 |
| `pytest` | medium | `<9.0.3` → 9.0.3 | 测试依赖；下次后端依赖批次升级 |
| `vue` | low | 传递依赖 → 3.0.0-alpha.0 | 低危；随上游滚动 |

复核：**2026-12-19**。退出：升级并跑对应测试，或该告警被上游修复。

## 复核纪律

- 本台账只登记**已分诊**的例外；新告警先按 `docs/security/dependency-triage-2026-12-05.md` 的 §1 口径分类，再决定是否入册。
- runtime critical/high 的例外必须有**补偿控制 + 退出日期 + 退出判据**；没有这三项不得入册。
- 复核时重新跑分诊文档 §6 的命令；读数与台账不一致时，以现取读数为准并更新本文件。
