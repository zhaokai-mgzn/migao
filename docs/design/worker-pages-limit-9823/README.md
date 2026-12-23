# 工人端菜单上限（issue #9823）改前 / 改后视觉证据

## 场景（两张图同场景、同视口、同主题、同数据）

| 项 | 值 |
|---|---|
| 页面 | 商家后台「组织管理 → 员工管理 → 工人档案」 |
| 动作 | 点「新建工人档案」→ 填工号 `W-2001` / 姓名 `质检员甲` / PIN `246810` → **勾「质检」+「返工记录」** |
| 视口 | 1440 × 1400（`locale=zh-CN`、`timezone=Asia/Shanghai`、浅色） |
| 页面目录（固定数据） | `default_pages` = 9 项（报工…补打入库标签）、`optional_pages` = 质检 / 返工记录、`max_pages_per_worker` = 3 |
| 改前 | `origin/main` @ `3dffeec8a`（#9824，含「工序可多选」） |
| 改后 | 本 PR head（`frontend/admin-web` 的 dev server 渲染当前源码） |

> ⚠️ **API 是 mock 的**：截图里的后端响应由 Playwright `page.route` 固定（列表 / 页面目录 / 建号 / 改菜单），
> 不连生产库、不建真实工人。页面本身是真实应用（`next dev`）的渲染，不是示意图。
> 每条截图旁边的「请求体」是从页面真实发出的 `POST /api/admin/workers` 读出来的。
> 本组截图在 #9824（工序多选）合并后重拍：两边工序一节都已是「工序（可多选）」，与最终代码一致。

## 改前（`before-*`）

1. `before-create-default.png` —— 打开弹窗，默认 9 页全勾（未收窄）。
2. `before-create-after-capability.png` —— 勾「质检」+「返工记录」后：**11 个勾选框全勾**，
   没有已选计数、没有提示。这就是线上那 4 次提交的形态。
3. `before-create-submit.png` —— 点「创建」：只有一句概括 toast「工人端菜单有 1 处不合法」，
   看不出该删哪几项。
   - 真实请求体：`workerPages = [report, piecework, order, cut_calc, shipment, to_ship, stock, inbound, reprint, inspect, rework]`（**11 项**）
   - 后端上限 3 ⇒ 422。

## 改后（`after-*`）

1. `after-create-default.png` —— 默认态与改前一致（9 页全勾 = 未收窄，存量零变化）。
2. `after-create-after-capability.png` —— 勾「质检」+「返工记录」后：勾选框**当场收敛**为 3 项
   （报工 + 质检 + 返工记录），并显示「已选 3 项（上限 3 项）」与
   「已按上限 3 项收窄：基础菜单只留 报工，取消 计件工资报表」。
3. `after-create-submit.png` —— 点「创建」：成功（「工人档案已创建，请把工号与 PIN 告知本人」）。
   - 真实请求体：`workerPages = [report, inspect, rework]`（**3 项**）
4. `after-pages-details.png` —— 改菜单弹窗，对一位**上限落地前建的 4 项工人**原样保存：
   已选计数标红「已选 4 项（上限 3 项）：超过 1 项，保存会被拒绝，请先取消」；
   服务端 422 的逐条理由**常驻弹窗**并已把页面键翻成人话：
   「工人端菜单最多 3 项…你填了 4 项：[报工, 计件工资报表, 订单, 裁高计算器]。…」
   （改前这里同样只有概括 toast。）

## 读到的请求体（原文）

```json
// 改前  before-captured.json → create
{"workerNo":"W-2001","name":"质检员甲","pin":"246810","workerPages":["report","piecework","order","cut_calc","shipment","to_ship","stock","inbound","reprint","inspect","rework"],"workerOperations":[],"workerPosition":null}

// 改后  after-captured.json → create
{"workerNo":"W-2001","name":"质检员甲","pin":"246810","workerPages":["report","inspect","rework"],"workerOperations":[],"workerPosition":null}
```
