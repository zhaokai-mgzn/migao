# 依赖漏洞分诊（issue #9600）

> **时点**：2026-12-05 16:55 +08（UTC 08:55）。
> **对象**：GitHub Dependabot open alerts（129 条）+ `npm audit`（runtime / all 两个视图）。
> **结论**：运行时可利用面 **critical/high 9 → 1**（`swiper` 待 Taro 兼容升级）；113 条 development 告警按类接受；admin-web / Java 后端运行时 0。

## 1. 口径（先分清三个数）

| 视图 | 回答的问题 | 本仓 2026-12-05 读数 |
|---|---|---|
| Dependabot `dependency.scope` | **是否进入运行时产物**（`dependencies` 链） | 129 = **113 development + 16 runtime** |
| `npm audit --omit=dev` | lockfile 里去掉顶层 devDependencies 后**仍可见**的告警 | bmini **41**（7 critical / 14 high）；admin-web **0** |
| `npm audit`（all） | 全依赖树（含构建链） | bmini **116**（17 critical / 39 high）；admin-web **19**（3 / 3） |

**为什么以 Dependabot scope 为主**：Taro 把一部分构建/开发服务器包放在 `dependencies` 链里，`npm audit --omit=dev` 会把它们算进「运行时」——例如 `webpack-dev-server`、`sockjs`、`body-parser`。这些包只在构建/开发时运行，不进入小程序产物。Dependabot 的 `dependency.scope` 是 npm 的 dependency 分区，更接近「会不会随产物发布」。两个视图都保留，差异逐条解释。

## 2. 129 条告警的分布

| manifest | development | runtime |
|---|---|---|
| `frontend/bmini-app/package-lock.json` | 90（11 critical / 26 high / 42 medium / 11 low） | **14**（2 critical / 7 high / 4 medium / 1 low） |
| `frontend/admin-web/package-lock.json` | 23（3 critical / 4 high / 13 medium / 3 low） | **0** |
| `backend/ai-agent-service/requirements.txt` | 0 | **2**（2 medium） |
| `backend/admin-api`（Maven） | 0 | 0 |

## 3. 运行时 critical/high：9 条的逐条处置

| 包 | 严重度 | 受影响版本 | 已修复版本 | 处置 |
|---|---|---|---|---|
| `cross-spawn` | critical | `>=7.0.0 <7.1.0` | 7.1.0 | ✅ override **7.1.1** |
| `cross-spawn` | high | `>=7.0.4 <7.1.0` | 7.1.0 | ✅ override **7.1.1** |
| `cross-spawn` | high | `>=7.0.0 <7.1.1` | 7.1.1 | ✅ override **7.1.1** |
| `brace-expansion` | high | `<1.1.20` | 1.1.20 | ✅ override **1.1.21** |
| `brace-expansion` | high | `<1.1.19` | 1.1.19 | ✅ override **1.1.21** |
| `joi` | high | `>=17.1.1 <17.13.9` | 17.13.9 | ✅ override **17.13.9** |
| `joi` | high | `>=17.2.0 <17.13.7` | 17.13.7 | ✅ override **17.13.9** |
| `source-map-js` | high | `>=1.0.0 <1.2.2` | 1.2.2 | ✅ override **1.2.2** |
| `swiper` | **critical** | `>=6.5.1 <12.1.2` | 12.1.2 | ⏳ **EX-002**（Taro 4.2.1 固定 11.1.15，跨大版本需兼容验证） |

**结果：9 条里 8 条已修，剩 1 条 runtime critical（`swiper`）。** 修复方式见 `frontend/bmini-app/package.json` 的 `overrides` 与 `package-lock.json`；`npm audit --omit=dev` 复跑从 41 降到 37（高 14→11、critical 7→6）——剩余数字里的非 `swiper` 项都是 Dependabot `development` 区的构建链包（见 §1、§5）。

## 4. 运行时 medium / low（不阻塞本单）

| 包 | 严重度 | 已修复版本 | 处置 |
|---|---|---|---|
| `brace-expansion` | medium | 1.1.21 | ✅ override 1.1.21 |
| `joi` | medium | 17.13.8 | ✅ override 17.13.9 |
| `esbuild` | medium | 0.25.0 | ⏳ bmini 的 `devDependencies` 当前 `^0.21.5`；Dependabot 标 runtime（分类偏保守），升级需 Taro 构建验证，登记 **EX-003** |
| `glob` | medium | 14.0.6 | ⏳ 构建链传递依赖，登记 **EX-003** |
| `langgraph` | medium | 1.2.14 | ⏳ 后端 requirements，登记 **EX-003** |
| `pytest` | medium | 9.0.3 | ⏳ 后端 requirements，登记 **EX-003** |
| `vue` | low | 3.0.0-alpha.0 | ⏳ 传递依赖，低危，登记 **EX-003** |

## 5. development 区（113 条）为什么不逐条修

- 这 113 条只在构建 / 开发 / 测试链运行，**不进入小程序或 admin-web 的生产产物**；Dependabot 的 `scope=development` 是这一判断的机械依据。
- 其中 44 条 critical/high（bmini 11+26，admin-web 3+4）集中在 Taro 构建链、webpack、vite/vitest、eslint 等；升级它们通常要跟 Taro/vite 大版本联动，属于「季度滚动」而不是「本周阻断」。
- 接受理由、复核日期与退出条件统一登记在 `docs/security/dependency-exceptions.md` 的 **EX-001**；不是永久豁免。

## 6. 复算命令

```bash
# Dependabot（129 条，按 scope/severity 分组）
gh api 'repos/zhaokai-mgzn/migao/dependabot/alerts?state=open&per_page=100' --paginate \
  > /tmp/dependabot.json
python3 - <<'PY'
import json
from collections import Counter
d = json.load(open('/tmp/dependabot.json'))
print(len(d), Counter(a['dependency'].get('scope') for a in d))
print(Counter(a['security_advisory']['severity'] for a in d if a['dependency'].get('scope') == 'runtime'))
PY

# npm 两个视图（admin-web 的 registry 覆盖见 issue #9600）
cd frontend/bmini-app
npm audit --omit=dev --json --registry=https://registry.npmjs.org > /tmp/bmini-runtime.json
npm audit --json --registry=https://registry.npmjs.org > /tmp/bmini-all.json
```

## 7. 后续

- `swiper` / Taro 兼容升级：**EX-002**，复核 2026-12-19；在 Taro 支持 swiper ≥12.1.2 前不强行 override（跨大版本会破坏 H5 组件）。
- `esbuild` / `glob` / 2 条 Python medium：**EX-003**，复核 2026-12-19。
- 本单不关闭 issue #9600：运行时 critical/high 仍剩 1 条（`swiper`），清零判据是 Dependabot 的 runtime critical/high = 0。
