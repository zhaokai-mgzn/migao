# case_ids: PG-021, MC-019, UI-028
"""菜单**三处来源全树同构**守卫（issue #4440 起源；**#5271 升级为全树**）—— 治「改一处不红」。

## 病根（issue #4357 关闭评论搬出的如实登记 ②，原文零追踪单）

菜单号称「三处同构」，但**三份各自维护**：

| 来源 | 角色 |
|---|---|
| `frontend/admin-web/src/config/menu.ts` | **真实侧边栏**（`Sidebar.tsx` 只读它） |
| `backend/admin-api/src/main/java/com/migao/admin/controller/MenuController.java` 的 `MENU_TREE` | `GET /api/admin/menus` 的读面（**前端员工管理页**消费，渲染权限勾选树） |
| `backend/admin-api/src/main/java/com/migao/admin/service/AuthService.java` 的 `buildMenusByPermissions` | 登录后下发的菜单（侧边栏数据源之一） |

⇒ 任何一份都可以**静默腐烂**：服务端改了前端不跟（前端只读 `menu.ts`），前端改了服务端不跟
（没有东西比对）⇒ **没有任何东西会变红**（`migao-dev-flow` §19 的「不会红的判据」形态）。

## 🔴 #5271 的升级：原守卫**只比对「生产管理」一个组**

旧实现的判据是「**生产管理组**的节点名列表在三处逐值相等」—— 于是**另外六组与组 key 全部无人校验**，
实测已长出两处**没人发现**的漂移（#5271 一并收口）：

| 漂移 | 前端 | 服务端 |
|---|---|---|
| **组 key 不一致** | `production` | `AuthService` = `production-center` |
| **智能客服组项数不一致** | 2 项（在线接待 / 知识库） | `AuthService` **3 项**（多一个 `chat`「生意管家 · 在线对话」/chat，而它在 #3094 已从侧边栏移除） |

本守卫现在比对**全树**，判据见下。

## 判据

1. **组层**（三源逐值相等，含顺序）：`[(组 key, 组名)]` —— 前端 / `MenuController` / `AuthService` 三者一致；
2. **导航节点层**（前端 ↔ `AuthService` 逐值相等，含顺序与组归属）：两处都是**导航**语义，无豁免；
3. **前端 ↔ `MenuController`**：`MenuController` 是**权限目录**（除菜单项外还带**动作码**节点，
   如「新增商品」`product:create`）⇒ 判据取两段：
   - `menu.ts` 的项名必须是该组节点的**前缀子序列**（顺序也一致）；
   - 多出来的节点必须**逐条**命中下方 `ACTION_NODES` 白名单（白名单是**显式枚举**的，
     新增一个动作码节点会被判红 ⇒ 逼人来这里登记理由，而不是静默漂移）。
4. **顶层布局序列**（#5877 新增，**含位置**；#7087 扩展到**三个席位**）：`[(kind, key)]` ——
   前端 / `MenuController` / `AuthService` 三者逐项相等（`MenuController` **有意不含**尾部「通知中心」，
   比对时从前端侧去掉尾部项）。

## 🔴 #5877：第 4 条判据治的是「对**位置**失明」

原实现里，「一级项插在**哪个组之后**」**没有任何判据看得见**（`_parse_auth_top_items` 的口径是
「第一处 `menuGroup(` **之前**的顶层 add」、`_parse_controller_top_items` 按**声明顺序**取非组节点
—— 两者都只回答「一级项**是不是**顶层项」，不回答「它**排在第几个**」）⇒ 把 `AuthService` /
`MenuController` 的一级项从「工作台组之后」挪回「所有分组之前」（或挪到任意两个组之间），
**三源仍然全绿**。现在升级为**顶层布局序列**比对：
前端 = `standaloneHeadItems`（**最前席位**，渲染在**所有分组之前**，#7087）；
再用 `STANDALONE_TOP_AFTER_GROUP_KEY` 把 `standaloneTopItems`（**尾席位**）插到该组之后；
再拼 `standaloneItems`（尾部项）。三个数组的**位置语义各不相同**，见 `menu.ts` 文件头「三个席位」节。
`MenuController` 解析 `buildMenuTree()` **最终 `return List.of(...)`** 的顶层条目顺序；
`AuthService` 按**文档出现顺序**抓顶层 `menus.add(menuItem|menuGroup)`（加进同一个 list ⇒ 顺序即渲染顺序）。
旧的 `_parse_auth_top_items` / `_parse_controller_top_items` 已被它**完全取代**（**删除**而不是留着当摆设）。

## 红证（注入式，见文件末尾 `test_each_isomorphism_assertion_can_go_red`）

对三份源码分别做**单点变异**后重跑判据，断言它**变红**（不是「一起红」）：
改前端组名 / 删服务端一组 / 打乱 `AuthService` 项序 / 让任一源解析为空 / 往 `MenuController` 塞一个未登记动作节点 /
**把 `MenuController` 的一级项挪回最前** / **改前端尾席位常量** / **把 `AuthService` 的一级项挪回最前或挪到组之间** /
（#7087）**把 `MenuController` 的最前席位项改名或从顶层删掉** / **把 `AuthService` 的最前席位项改名** /
**把前端最前席位项挪进尾席位数组**（登录落点随之不再是「经营看板」—— 这条是 #7087 的红线）。

## 第四处菜单源：**已删除，且不得长回来**（issue #5236，见文件末尾 `test_no_fourth_menu_source`）

上面三处之外，`backend/admin-api/src/main/java/com/migao/admin/controller/UserController.java`
还**私自持有第四张菜单表**（私有方法 `generateMenus`：只覆盖
`dashboard` / `products` / `processing` / `knowledge` / `settings` **5 项**，与另三处**都不一致**）
⇒ 本文件的上半段**结构上看不到它**（它不在被判的三处里，「三源同构」四个字本身就把覆盖面写死了）。
实测该表**无任何消费方**（见文件末尾的取证口径）⇒ 判为死代码，连同调用点整段删除；
本文件把裁决落成**「服务端不得再长出第四处独立菜单表」**的机械判据。
"""

from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

MENU_TS = REPO_ROOT / "frontend/admin-web/src/config/menu.ts"
MENU_CONTROLLER = REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin/controller/MenuController.java"
AUTH_SERVICE = REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin/service/AuthService.java"

#: `MenuController` 里**合法不参与导航**的动作码节点（按组 key 归集）。
#: 每一条都要能说清「它为什么不是菜单项」—— 否则它就该出现在侧边栏里，或该被删掉。
ACTION_NODES: dict[str, set[str]] = {
    # 订单详情是**行内下钻**，不占侧边栏位（列表页点行进详情）
    "orders-products": {"订单详情"},
    # 新增员工是员工管理页的按钮动作；
    # 🔴 2026-10-09（issue #6580）新登记「企业基础设置（经营域）」—— **它为什么不是菜单项**
    # （本台账的判据就是这条理由；缺理由 ⇒ 要么补进 `menu.ts`，要么删掉该节点）：
    #   · 菜单项「企业基础设置」（`/settings`）已改挂**顶层尾部独立项**（`standaloneTopItems`）、
    #     节点码 = `production:view`（合并加工项管理 / 工艺配置后，它是生产配置面**唯一入口**；
    #     真实配置者 operator / product_manager 持该读码、不持 `system:manage`）；
    #   · 而本页**经营域**（企业信息 / AI 客服 / 工人端页面 / 通知设置）的读端点挂
    #     `system:manage` ⇒ 若不留这个节点，该码会从**权限勾选树**里彻底消失
    #     （页内经营域永远无法授予，只能靠 DB 手改）；
    #   · ⇒ 它**只为让那个码可授予**：无 `path`、不在 `menu.ts` 里、不参与渲染
    #     （前端侧比对按**前缀子序列**取 head ⇒ 它落在 `extra` 段，由本台账放行）。
    #   ⚠️ **只许登记、不许放宽判据**：把理由换成「放宽 extra 检查」= 让同类静默漂移。
    "org-center": {"新增员工", "企业基础设置（经营域）"},
    # 🔴 2026-10-12（issue #6759）新登记两条 —— **手机端写码**进权限勾选树（用户当日裁定
    # 「手机端两个写动作码要补进员工管理的个人权限勾选树」）。**它们为什么不是菜单项**：
    #   · 「加工单操作」（`processing:update`）是**写动作** —— 手机端「批量派单」页按它决定
    #     「能不能派单」（`frontend/bmini-app/src/utils/adminPermission.ts`）；PC 侧它把守
    #     `ProductionPoolController` 的成批派单与 `ProcessingOrderController` 的生成 / 状态更新
    #     端点。没有独立页面、不进侧边栏 ⇒ 它是**权限目录上的勾选项**，不是导航项；
    #   · 「入库单操作」（`inbound:create`）同款：手机端「入库过账」的写码，PC 侧把守
    #     `InboundOrderController` 的建单 / 过账 / 作废 / 期初导入。
    #   · ⇒ 挂在**各自业务域的组尾**（导航项必须保持为它们之前的连续前缀子序列，判据的 `head`
    #     分支就是这条），中文名逐字取 `rbac/manifest.json` 的 `codes.names`。
    #   ⚠️ 只登记节点归属：两条码的**授权口径一字未动**（只在员工个人权限树上**多两个可勾项**）。
    "production-center": {"加工单操作"},
    "inventory-center": {"入库单操作"},
}
# ⚠️ 本轮（2026-09-29）**删除**了 `product-center` 那一行登记：该组已撤销（加工项管理移入
# 生产管理组、商品列表升为**顶层一级项**）⇒ 原登记的两个动作码节点（新增商品 / 商品分类管理）
# **不再挂在任何组下** ⇒ 登记随之删除（判据的 `missing` 分支会拦「登记了但树里没有」）。
# 🔴 删登记 ≠ 删授权：`product:create` / `product:category` 两个动**作码**仍在权限目录里，
# 只是不再由「岗位权限」页的菜单勾选树承载（它们从来就不是菜单项）。


def _read(path: Path) -> str:
    assert path.is_file(), f"被判据引用的文件不存在：{path}（路径漂移 ⇒ 红，不得静默跳过）"
    return path.read_text(encoding="utf8")


# ══════════════════════════ 三源解析（失配一律 fail-closed） ══════════════════════════


def _parse_frontend(src: str) -> list[tuple[str, str, list[str]]]:
    """`menu.ts` → `[(组 key, 组名, [菜单项名…])]`（保持出现顺序）。

    解析策略（**不依赖缩进/换行形态**，只依赖两件事）：
      · 每个分组以 `children: [` 为锚 —— 组 key / 组名取该锚**之前**最后一次出现的 `key:` / `name:`；
      · 组内项 = `{ key: '…', name: '…', icon: '…', path: '…' }` 形态的单条对象。
    另加**自证**：解析出的项数必须等于该组 body 里 `path:` 的出现次数（否则说明格式漂移把项漏掉了 ⇒ 红）。
    """
    marks = [m.start() for m in re.finditer(r"children:\s*\[", src)]
    assert marks, "`menu.ts` 里找不到任何 `children: [`（解析失配 ⇒ 红，不得静默空跑）"
    # 末组 body 必须止于**第一个独立项数组**（否则独立项会被算进最后一个组）。
    # 🔴 有**三个**独立项数组，位置语义各不相同（见 `menu.ts` 文件头「三个席位」节）：
    # `standaloneHeadItems` = **最前席位**（#7087 新增，渲染在**所有分组之前**）；
    # `standaloneTopItems` = **尾席位**（#5877 起渲染在 `STANDALONE_TOP_AFTER_GROUP_KEY` 那个组**之后**）；
    # `standaloneItems` = **尾部项**（渲染在最后）⇒ 末组 body 的终点必须取**三者中出现更早的那个**：
    # 只取后两者会让末组（org-center）把「商品管理」读成组内项（假红，实测已踩）；
    # 🔴 **漏掉 `HeadItems` 则末组 body 会一路吃到文件尾**（含 `standaloneHeadItems` 的「经营看板」）
    # ⇒ 组内项数对不上 `path:` 计数 ⇒ 「解析失配」假红（#7087 实测）。
    tail_marks = [
        m.start()
        for m in re.finditer(r"^export const standalone(?:Head|Top)?Items\b", src, re.M)
    ]
    # `HeadItems` 数组在 `menuGroups` **之前** ⇒ 只有它**位于首组锚点之后**时才算末组终点。
    group_head = marks[0]
    hard_end = next((m for m in tail_marks if m > group_head), len(src))

    groups: list[tuple[str, str, list[str]]] = []
    for i, start in enumerate(marks):
        end = marks[i + 1] if i + 1 < len(marks) else hard_end
        head = src[:start]
        keys = re.findall(r"key:\s*'([^']+)'", head)
        names = re.findall(r"name:\s*'([^']+)'", head)
        assert keys and names, "`menu.ts` 分组锚点前取不到 `key:` / `name:`（解析失配 ⇒ 红）"
        body = src[start:end]
        items = re.findall(
            r"\{\s*key:\s*'([^']+)',\s*name:\s*'([^']+)',\s*icon:\s*'([^']+)',\s*path:\s*'([^']+)'",
            body,
        )
        n_paths = len(re.findall(r"\bpath:\s*'", body))
        assert len(items) == n_paths, (
            f"`menu.ts` 第 {i + 1} 组解析出 {len(items)} 项，但该组 body 里有 {n_paths} 个 `path:` "
            f"⇒ 解析失配（格式漂移会把项静默漏掉）⇒ 红，请同步本解析器")
        groups.append((keys[-1], names[-1], [name for _, name, _, _ in items]))

    assert groups, "`menu.ts` 解析出 0 个分组 ⇒ 判据会空跑（fail-closed）"
    if tail_marks:
        standalone = re.findall(
            r"\{\s*key:\s*'([^']+)',\s*name:\s*'([^']+)',\s*icon:\s*'[^']+',\s*path:\s*'[^']+'",
            src[hard_end:],
        )
        assert standalone, "`standaloneItems` 解析出 0 项（解析失配 ⇒ 红，独立项也是导航的一部分）"
    return groups


#: `menu.ts` 一条菜单项对象的**统一取值形态**（`{ key: '…', name: '…', icon: '…', path: '…' }`）。
#:
#: 🔴 **三个独立项数组（`standaloneHeadItems` / `standaloneTopItems` / `standaloneItems`）共用它** ——
#: 不再各写一份同形正则：判据面的元守卫（`test_guard_parsing_is_comment_aware.py`）按「按引号扫原文
#: 取值的调用」计数，本文件在 `guard_parsing_allowlist.json` 登记 **3** 条且**只许缩短**（#7087 新增
#: 最前席位时实测的硬约束）⇒ 可复用的取值形态一律**收口到这一处**。
_ITEM_OBJECT_RE = r"\{\s*key:\s*'[^']+',\s*name:\s*'([^']+)',\s*icon:\s*'[^']+',\s*path:\s*'[^']+'"


def _items_named(src: str, start: int = 0) -> list[str]:
    """从 `src[start:]` 起取**菜单项名**（复用 `_ITEM_OBJECT_RE`，见其注释的解析债务口径）。

    三个独立项数组的解析都走它 —— 同一取值形态**只有一处**（不为新增席位复制正则）。
    """
    return re.findall(_ITEM_OBJECT_RE, src[start:])


def _parse_standalone(src: str) -> list[str]:
    """`menu.ts` → **一级独立菜单项**名（无子级、直接跳转的那几项，如「通知中心」）。

    为什么单开一个函数（issue #5454）：`Sidebar.tsx` 渲染的是 `menuGroups` **∪ 两个独立项数组**
    （三处都 import），而 `_parse_frontend` 的返回值**只含组** —— 于是独立项在**页面词汇表**里缺席
    ⇒ 任何指向它的**正确**话术都会被判「菜单项不存在」（假红）。**真值源必须完整**：
    本函数与 `_parse_frontend` 同源同文件（**不另立第二套解析**），两者一起构成侧边栏真值。

    ⚠️ 有**两个**独立项数组：`standaloneTopItems`（**一级项**，#5877 起渲染在
    `STANDALONE_TOP_AFTER_GROUP_KEY` 那个组之后）与 `standaloneItems`（**尾部项**，渲染在所有分组之后）。
    本函数只取后者（尾部项），一级项由 `_parse_standalone_top` 取 —— **两个数组不得混算**
    （前者是「一级项」，后者是「尾部独立项」，在服务端各自有不同表达：
    一级项 = `MenuController` 的顶层节点 + `AuthService` 的顶层 `menuItem`）。
    """
    # 🔴 锚行首 + 词尾边界（见 `_parse_frontend` 的 `tail_marks` 注释）：不锚 + 不加 `\b`
    # 会同时命中 `standaloneTopItems` / `standaloneHeadItems`（三个数组不得混算）。
    assert re.search(r"^export const standaloneItems\b", src, re.M), (
        "`menu.ts` 里找不到 `export const standaloneItems`（解析失配 ⇒ 红，不得静默返回空表）")
    names = _items_named(src,  # 🔴 复用统一取值形态：**不新增**带引号的取值调用（解析债务只许缩短）
                         re.search(r"^export const standaloneItems\b", src, re.M).start())
    assert names, "`standaloneItems` 解析出 0 项（解析失配 ⇒ 红，独立项也是导航的一部分）"
    return names


def _parse_standalone_head(src: str) -> list[str]:
    """`menu.ts` → **最前席位**一级项名（`standaloneHeadItems`，issue #7087 新增）。

    席位语义：渲染在**所有分组之前** —— 用户 2026-10-17 裁定「经营看板直接作为一级菜单……
    一进来就很直观的看到经营看板」（登录落点 = **第一个可见菜单项**，issue #6758）。
    三源同批表达同一位置：本数组第 1 项 ⇄ `MenuController` 顶层**首个**节点 ⇄
    `AuthService` **首个**顶层 `menuItem`（位置由 `_parse_frontend_layout` 的槽位承担）。

    ⚠️ 本函数只回答「**有哪些**最前席位项」，**不回答它们排在第几**（同 `_parse_standalone_top`）。
    """
    m = re.search(r"^export const standaloneHeadItems\b", src, re.M)
    assert m, (
        "`menu.ts` 里找不到 `export const standaloneHeadItems`（解析失配 ⇒ 红）—— "
        "最前席位（#7087：经营看板）靠它表达；若有意取消该席位，请同批改本判据（不许静默空跑）")
    # 🔴 必须截到**本数组末尾**（下一个 `export const`）——照 `_parse_standalone_top` 的既定口径：
    # 尾部 `standaloneItems` 也以 `export const ` 开头 ⇒ 切得到，不会误吃（#7087 实测）。
    body = src[m.start():]
    nxt = re.search(r"\nexport const ", body)
    if nxt:
        body = body[: nxt.start()]
    names = _items_named(body, 0)
    assert names, "`standaloneHeadItems` 解析出 0 项（解析失配 ⇒ 红，最前席位项也是导航的一部分）"
    return names


def _parse_standalone_top(src: str) -> list[str]:
    """`menu.ts` → **一级菜单项**名（`standaloneTopItems`）。

    为什么单开一处解析（而不是并进 `_parse_standalone`）：两者的**服务端表达不同** ——
    一级项在 `MenuController` 里是**顶层 `MenuNode`**、在 `AuthService` 里是顶层 `menuItem`
    （都不属于任何组）；尾部「通知中心」不进服务端权限树、只在 `AuthService` 末尾追加。
    混算会让「把商品管理降回组里」这类改动**静默通过**。

    ⚠️ 本函数只回答「**有哪些**一级项」，**不回答它们排在第几** —— 位置由
    `_parse_frontend_layout` + 判据 4 承担（#5877）。
    """
    starts = [m.start() for m in re.finditer(r"^export const standaloneTopItems", src, re.M)]
    assert starts, (
        "`menu.ts` 里找不到 `export const standaloneTopItems`（解析失配 ⇒ 红）—— "
        "本轮起顶部一级项靠它表达；若有意取消该形态，请同批改本判据（不许静默空跑）")
    # 🔴 **必须**截到本数组末尾（下一个 `export const`）：不截会把紧随其后的
    # `standaloneItems`（尾部独立项，如「通知中心」）一并读成一级项 ⇒ 一级项层假红。
    body = src[starts[0]:]
    nxt = re.search(r"\nexport const ", body)
    if nxt:
        body = body[: nxt.start()]
    names = _items_named(body, 0)  # 🔴 与另两个独立项数组**共用**取值形态（见 `_ITEM_OBJECT_RE`）
    assert names, "`standaloneTopItems` 解析出 0 项（解析失配 ⇒ 红，一级项也是导航的一部分）"
    return names


#: **唯一**一条解析 `new MenuNode(...)` 的正则 → `(变量名?, key, label, 子节点参数?)`。
#:
#: ⚠️ **为什么只留一条**：`_parse_controller`（组层）与 `_parse_controller_layout`（顶层布局序列）
#: 锚的是**同一形态**（后者只是少了可选的 `, List.of(...)` 那段）—— 各写一条 = 同一笔债务记两次。
#: 判据面的元守卫（`tests/unit_ci_workflows/test_guard_parsing_is_comment_aware.py`）按「按引号扫原文的
#: 取值调用」计数，而台账（`tests/unit_ci_workflows/guard_parsing_allowlist.json`）对本文件登记 **3** 条
#: 且**只许缩短** ⇒ 多一条当场判红（实测被 `./verify-all.sh gate` 抓到：台账记 3、现取 4）。
#: 收口方向按守卫的要求走「**一条解析、两处派生**」，**不是**往台账加条目。
_MENU_NODE_RE = r'(?:(\w+)\s*=\s*)?new MenuNode\("([^"]+)",\s*"([^"]+)"(?:\s*,\s*List\.of\(([^)]*)\))?\)'


def _scan_menu_nodes(src: str) -> list[tuple[int, str | None, str, str, str | None]]:
    """扫出源码里所有 `new MenuNode(...)` → `[(偏移, 变量名, key, label, 子节点参数原文)]`。

    **唯一**的 `new MenuNode` 解析点：组层（`_parse_controller`）与顶层布局序列
    （`_parse_controller_layout`）都从**这一次扫描**派生（同一形态不写第二条正则，见 `_MENU_NODE_RE`）。

    扫的是**原文**（含注释，沿用 `_parse_controller` 的既有口径）；注释里的构造器字面量由调用方
    按需过滤 —— `_parse_controller_layout` 只认「**保长空白化**后该偏移仍是 `new MenuNode(`」的那些。
    """
    return [
        (m.start(), m.group(1), m.group(2), m.group(3), m.group(4))
        for m in re.finditer(_MENU_NODE_RE, src)
    ]


def _parse_controller(src: str) -> list[tuple[str, str, list[str]]]:
    """`MenuController.MENU_TREE` → `[(组 key, 组名, [节点 label…])]`（按组内 `List.of(...)` 的变量顺序）。

    与 `_parse_controller_layout` **同源**：两者都从 `_scan_menu_nodes`（唯一一次 `new MenuNode` 扫描）
    派生 —— 同一形态**不写第二条正则**（理由见 `_MENU_NODE_RE`）。
    """
    nodes = _scan_menu_nodes(src)
    decls = {var: label for _, var, _, label, children in nodes if var and children is None}
    assert decls, "`MenuController` 解析出 0 个 MenuNode 声明（解析失配 ⇒ 红，不得静默空跑）"
    groups: list[tuple[str, str, list[str]]] = []
    for _, _, gkey, gname, children in nodes:
        if children is None:      # 2 参 = 叶子节点（一级项 / 组内动作码节点），不是组
            continue
        names: list[str] = []
        for var in [v.strip() for v in children.split(",") if v.strip()]:
            assert var in decls, f"组 `{gkey}` 内的变量 `{var}` 找不到对应 MenuNode 声明（解析失配 ⇒ 红）"
            names.append(decls[var])
        assert names, f"`{gname}` 组解析出 0 个节点 ⇒ 判据会空跑（fail-closed）"
        groups.append((gkey, gname, names))
    assert groups, "`MenuController` 解析出 0 个分组 ⇒ 判据会空跑（fail-closed）"
    return groups

def _parse_auth(src: str) -> list[tuple[str, str, list[str]]]:
    """`AuthService.buildMenusByPermissions` → `[(组 key, 组名, [菜单项名…])]`。

    组锚 = `menuGroup("<key>", "<name>", <childrenVar>)`（**出现顺序即下发顺序**）；
    组内项 = 该 `childrenVar` 上按出现顺序的 `menuItem("<key>", "<name>", "<path>")`。
    """
    group_refs = re.findall(r'menuGroup\("([^"]+)",\s*"([^"]+)",\s*(\w+)\)', src)
    assert group_refs, "`AuthService` 里找不到任何 `menuGroup(...)`（解析失配 ⇒ 红，不得静默空跑）"
    groups: list[tuple[str, str, list[str]]] = []
    for gkey, gname, var in group_refs:
        names = re.findall(rf'{re.escape(var)}\.add\(menuItem\("[^"]+",\s*"([^"]+)",\s*"[^"]+"\)\)', src)
        assert names, (
            f"`AuthService` 的组 `{gkey}`（children 变量 `{var}`）解析出 0 项 ⇒ 判据会空跑（fail-closed）")
        groups.append((gkey, gname, names))
    return groups


def _parse_frontend_top_slot(src: str) -> str:
    """`menu.ts` → 一级项的**插入位**组 key（`STANDALONE_TOP_AFTER_GROUP_KEY`，用户 2026-10-01 裁定）。

    为什么把席位做成**被解析的真值**：它现在是三源共有的**位置**语义（前端渲染位 /
    `MenuController` 顶层节点位 / `AuthService` 顶层 add 位）。若判据不读它，改常量就成了
    「无人看得见」的漂移 —— 判据把自己的覆盖面写死在字面量上，与 issue #5236 同族的坑。
    """
    m = re.search(r"^export const STANDALONE_TOP_AFTER_GROUP_KEY\s*=\s*'([^']+)'", src, re.M)
    assert m, (
        "`menu.ts` 里找不到 `export const STANDALONE_TOP_AFTER_GROUP_KEY = '<组 key>'`（解析失配 ⇒ 红）"
        "—— 一级项的位置由它表达；若有意取消该形态，请同批改本判据（不许静默空跑）")
    return m.group(1)


def _parse_frontend_layout(src: str) -> list[tuple[str, str, str]]:
    """`menu.ts` → 顶层**渲染布局序列** `[(kind, key, label)]`（**含席位项的位次**，#5877 / #7087）。

    · `group` —— 组（key = 组 key，label = 组名）；
    · `standalone-head` —— `standaloneHeadItems`（**最前席位**，#7087：经营看板，渲染在**所有分组之前**）；
    · `standalone-top` —— `standaloneTopItems`（**尾席位**）；`standalone-bottom` —— `standaloneItems`（尾部项）。

    ⚠️ 独立项的 `key` 用**渲染序序号**占位（0,1,2…，按 head → top → bottom 的拼装顺序）：
    同一件事在两处服务端有**不同的 key 表达**（`MenuController` 用 `product:list`、`AuthService` 用
    `products`）⇒ 位置比对按序号，身份（名字）比对由 `label` 承担。比较时先用 `_norm_layout`
    把两侧的 kind 归一到 `group` / `item`，序号即可逐项对上。

    🔴 **回落口径必须与实现同源**（`frontend/admin-web/src/lib/menu-nav.ts` 的
    `splitGroupsAtTopItemSlot`）：席位组不在可见分组里（权限过滤掉 / 常量指错）⇒
    尾席位项回到**所有分组之后**、**绝不跟着消失**。
    """
    groups = _parse_frontend(src)
    slot = _parse_frontend_top_slot(src)
    head_names = _parse_standalone_head(src)
    top_names = _parse_standalone_top(src)
    bottom_names = _parse_standalone(src)
    cut = next((i for i, (k, _, _) in enumerate(groups) if k == slot), -1)
    head, tail = (groups[: cut + 1], groups[cut + 1:]) if cut >= 0 else ([], groups)
    # 🔴 #7087：最前席位在**所有分组之前** —— 拼装顺序 = head → 全部组 → 尾席位 → 尾部项
    #（与 `Sidebar.tsx` / `flattenMenu` 的同一份拼装口径逐字对齐）。
    # ⚠️ 序号必须**跨三个数组连续**（head 在前、top 居中、bottom 在末）：两侧的 `_norm_layout`
    # 只归并 kind、**保留 key 字面量** ⇒ 各自从 0 重新数会让「位置逐项相等」错位（#7087 实测）。
    layout: list[tuple[str, str, str]] = [
        ("standalone-head", str(i), name) for i, name in enumerate(head_names)
    ]
    layout += [("group", k, n) for k, n, _ in head]
    layout += [
        ("standalone-top", str(len(head_names) + i), name) for i, name in enumerate(top_names)
    ]
    layout += [("group", k, n) for k, n, _ in tail]
    layout += [
        ("standalone-bottom", str(len(head_names) + len(top_names) + i), name)
        for i, name in enumerate(bottom_names)
    ]
    return layout


def _parse_controller_layout(src: str) -> list[tuple[str, str, str]]:
    """`MenuController.buildMenuTree()` → 顶层**布局序列** `[(kind, key, label)]`（#5877）。

    锚 = `return List.of(`（**最终返回的那个**顶层 List）—— 组内部也有 `List.of(...)`，
    按括号深度切**顶层条目**才不会把组内节点读成顶层项。

    实现三步（**不新写正则**）：
      ① 先把 Java 注释**保长空白化**（`_blank_java_comments`）—— 注释里的逗号 / 括号会让括号深度
         切分错位，而**保长**才能让切出来的偏移与源码偏移**逐字对齐**；
      ② 按括号深度切出顶层条目的**偏移区间**；
      ③ 每条用 `_scan_menu_nodes`（与组层**共用的那一次** `new MenuNode` 扫描）判形态 ——
         同一条正则两处派生，避免同一形态记两笔解析债务（见 `_MENU_NODE_RE`）。

    kind ∈ {`group`, `item`}；`item`（顶层叶子 = 一级项）的 key = **出现序号**（与前端同一占位口径）。
    """
    blanked = _blank_java_comments(src)
    anchors = [m.end() for m in re.finditer(r"return\s+List\.of\(", blanked)]
    assert anchors, "`MenuController` 里找不到 `return List.of(`（解析失配 ⇒ 红，不得静默空跑）"
    spans: list[tuple[int, int]] = []
    start = anchors[-1]
    depth = 1
    i = start
    for i in range(start, len(blanked)):
        ch = blanked[i]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                break
        if depth == 1 and ch == ",":
            spans.append((start, i))
            start = i + 1
    spans.append((start, i))
    entries = [(s0, e0) for s0, e0 in spans if blanked[s0:e0].strip()]
    assert entries, "`MenuController` 顶层 List.of 解析出 0 条 ⇒ 判据会空跑（fail-closed）"

    nodes = _scan_menu_nodes(src)
    layout: list[tuple[str, str, str]] = []
    item_i = 0
    for s0, e0 in entries:
        found = [
            n for n in nodes
            if s0 <= n[0] < e0 and blanked[n[0]: n[0] + len("new MenuNode(")] == "new MenuNode("
        ]
        assert len(found) == 1, (
            f"`MenuController` 顶层条目解析失配（偏移 {s0}~{e0}）：命中 {len(found)} 个 `new MenuNode(...)`，"
            f"原文 = {src[s0:e0]!r}（同步本解析器 ⇒ 红，不得静默跳过）")
        _, _, key, label, children = found[0]
        if children is None:
            layout.append(("item", str(item_i), label))
            item_i += 1
        else:
            layout.append(("group", key, label))
    assert layout, "`MenuController` 顶层布局解析出 0 项 ⇒ 判据会空跑（fail-closed）"
    return layout


def _parse_auth_layout(src: str) -> list[tuple[str, str, str]]:
    """`AuthService.buildMenusByPermissions` → 顶层**布局序列**（#5877）。

    顶层 `menus.add(menuItem(...))` / `menus.add(menuGroup(...))` 加进**同一个 list**
    ⇒ **文档出现顺序就是渲染顺序**（这正是「位置」在服务端的唯一表达）。
    kind ∈ {`group`, `item`}；`item` 的 key = 出现序号（与前端同一占位口径）。

    ⚠️ **不按「在第几个组之前/之后」分类**：席位项自 #5877 起先后插在「工作台」组之后／所有分组
    之后，**#7087 起又多出**一个「所有分组**之前**」的最前席位（经营看板）⇒「组之前 / 组之后」
    这个判据已经**判不出**它是哪一种 —— 位置一律交给布局序列逐项比对
    （分类一旦写错，就会把「位置漂移」误读成「换了一种独立项」而放过）。
    """
    layout: list[tuple[str, str, str]] = []
    item_i = 0
    for m in re.finditer(r'menus\.add\(\s*(menuItem|menuGroup)\("([^"]+)",\s*"([^"]+)"', src):
        kind, key, label = m.group(1), m.group(2), m.group(3)
        if kind == "menuGroup":
            layout.append(("group", key, label))
        else:
            layout.append(("item", str(item_i), label))
            item_i += 1
    assert layout, (
        "`AuthService` 顶层布局解析出 0 项 ⇒ 判据会空跑（fail-closed）；"
        "若写法变了（例如改用 `menus.addAll(...)`），请同批改本解析器")
    return layout


def _norm_layout(layout: list[tuple[str, str, str]]) -> list[tuple[str, str]]:
    """布局序列归一到 `[(kind, key)]`（`kind` ∈ {`group`, `item`}）—— **位置比对**用这一份。"""
    return [("group" if k == "group" else "item", key) for k, key, _ in layout]


# ══════════════════════════ 判据本体（纯函数 ⇒ 可对文本注入验证判别力） ══════════════════════════


def _isomorphism_problems(front_src: str, ctrl_src: str, auth_src: str) -> list[str]:
    """三源全树同构判据。返回问题清单（空 = 通过）。**纯函数**，便于注入式红证。"""
    problems: list[str] = []
    try:
        front = _parse_frontend(front_src)
        ctrl = _parse_controller(ctrl_src)
        auth = _parse_auth(auth_src)
        # 🔴 #5877（#7087 扩展）：顶层**布局序列**（含三个席位的位次）—— 取代旧的 `_parse_*_top_items`。
        # 前端三个独立项数组（`standaloneHeadItems` / `standaloneTopItems` / `standaloneItems`）
        # 都由它内部解析（各自的 fail-closed 自证也在那边）⇒ 这里不再单独调用，
        # 免得出现「解析了但没人用」的死代码。
        front_layout_full = _parse_frontend_layout(front_src)
        ctrl_layout_full = _parse_controller_layout(ctrl_src)
        auth_layout_full = _parse_auth_layout(auth_src)
        front_layout = _norm_layout(front_layout_full)
        ctrl_layout = _norm_layout(ctrl_layout_full)
        auth_layout = _norm_layout(auth_layout_full)
        # 身份（名字）层：席位项（前端 `standaloneHeadItems` + `standaloneTopItems`）↔
        # 服务端两处的**顶层叶子节点**（#7087：三源顶层叶子 = 最前席位 + 尾席位，位置由布局序列承担）。
        front_top = [lab for k, _, lab in front_layout_full if k != "group"]
        ctrl_top = [lab for k, _, lab in ctrl_layout_full if k == "item"]
        auth_items = [lab for k, _, lab in auth_layout_full if k == "item"]
        # 🔴 尾部项**不进** `MenuController`（该树每个节点都要有权限码；「通知中心」无码）
        # ⇒ 从前端侧按**数量**截掉尾部项再与服务端顶层叶子比（#5877 的既有口径，原样保留）。
        n_bottom = sum(1 for k, _, _ in front_layout_full if k == "standalone-bottom")
        front_srv_items = front_top[: len(front_top) - n_bottom] if n_bottom else front_top
    except AssertionError as exc:
        return [f"解析失配（判据无法空跑通过）：{exc}"]

    front_layer = [(k, n) for k, n, _ in front]
    ctrl_layer = [(k, n) for k, n, _ in ctrl]
    auth_layer = [(k, n) for k, n, _ in auth]

    if front_layer != ctrl_layer:
        problems.append(
            f"**组层**不一致：前端 `menu.ts` 与 `MenuController.MENU_TREE`（`GET /api/admin/menus`，"
            f"员工管理页渲染权限树）的「组 key + 组名 + 顺序」必须逐值相等\n"
            f"  前端 = {front_layer}\n  服务端 = {ctrl_layer}")
    if front_layer != auth_layer:
        problems.append(
            f"**组层**不一致：前端 `menu.ts` 与 `AuthService.buildMenusByPermissions`（登录下发）"
            f"的「组 key + 组名 + 顺序」必须逐值相等\n"
            f"  前端 = {front_layer}\n  服务端 = {auth_layer}")

    # ── 席位项**标签**层：前端（最前席位 + 尾席位）↔ 服务端两处的顶层节点（身份，不含位置）──
    if front_srv_items != ctrl_top:
        problems.append(
            f"**席位项层**不一致：`menu.ts` 的 `standaloneHeadItems`（最前席位，渲染在**所有分组之前**，"
            f"#7087）与 `standaloneTopItems`（尾席位，渲染在 `STANDALONE_TOP_AFTER_GROUP_KEY` 那个组之后）"
            f"必须与 `MenuController` 的**顶层节点**（不属于任何组的 `MenuNode`）逐值相等（含顺序）\n"
            f"  前端（最前 + 尾席位）= {front_srv_items}\n  服务端顶层节点 = {ctrl_top}\n"
            f"⇒ 漏跟会让「岗位权限页勾得动、侧边栏看不到」（或反过来）")
    # 🔴 独立项**序列**（最前席位 + 尾席位 + 尾部项，按渲染/文档顺序）—— 取代旧的正则版 `auth_standalone_seq`
    #（旧判据只比「有哪些 / 什么顺序」，看不见位置；新判据 = 本层 + 下面的布局序列，严格更强）。
    if front_top != auth_items:
        problems.append(
            f"**独立项层**不一致：`menu.ts` 的 `standaloneHeadItems`（最前席位）+ `standaloneTopItems`"
            f"（尾席位）+ `standaloneItems`（尾部项）必须与 `AuthService.buildMenusByPermissions` 的"
            f"**顶层 `menuItem`** 逐值相等（含顺序）\n"
            f"  前端（最前席位 + 尾席位 + 尾部项）= {front_top}\n  服务端顶层项 = {auth_items}")

    # ── 顶层布局序列（#5877 新增）：**位置**也要三源一致 ──
    # 前端 = 组（按 `menuGroups` 顺序）+ 一级项（插在 `STANDALONE_TOP_AFTER_GROUP_KEY` 之后）+ 尾部项；
    # ── 顶层布局序列（#5877 新增 / #7087 扩展）：**位置**也要三源一致 ──
    # 前端 = 最前席位（`standaloneHeadItems`）+ 组（按 `menuGroups` 顺序）+ 尾席位（插在
    # `STANDALONE_TOP_AFTER_GROUP_KEY` 之后）+ 尾部项；
    # `MenuController` **有意不含**尾部「通知中心」⇒ 从前端侧去掉尾部项的**条目数**再比。
    # ⚠️ 这里按**数量**截尾（不是按 kind 过滤）：若 ctrl 侧多出/少了一项，长度立刻不等 ⇒ 判红。
    front_head = front_layout[: len(front_layout) - n_bottom] if n_bottom else front_layout
    if front_head != ctrl_layout:
        problems.append(
            f"**顶层布局序列**不一致：`menu.ts` 的渲染顺序（**最前席位** + 组 + **尾席位插在哪个组之后**）"
            f"必须与 `MenuController.MENU_TREE` 的顶层节点顺序逐项相等"
            f"（`MenuController` **有意不含**尾部「通知中心」—— 它无权限码、不进权限勾选树）\n"
            f"  前端（不含尾部项）= {front_head}\n  服务端顶层 = {ctrl_layout}\n"
            f"⇒ 位置是用户裁定：最前席位 = 2026-10-17（#7087「经营看板」置顶）、"
            f"尾席位 = 2026-10-01（`STANDALONE_TOP_AFTER_GROUP_KEY`）；"
            f"挪位必须**三源同批**改（只改一处 = 「岗位权限页勾得动、侧边栏看不到」的同族坑）")
    if front_layout != auth_layout:
        problems.append(
            f"**顶层布局序列**不一致：`menu.ts` 与 `AuthService.buildMenusByPermissions`"
            f"（登录下发，**文档顺序 = 渲染顺序**）必须逐项相等（含最前席位 / 尾席位的位次与尾部项）\n"
            f"  前端 = {front_layout}\n  服务端 = {auth_layout}\n"
            f"⇒ 登录下发的菜单顺序与真实侧边栏对不上（含「席位项排在哪个组之前/之后」）")
    # 🔴 负控：席位项**不得**同时出现在某个组里（「升为一级项」= 从原组**移出**；
    # 两边都挂会让用户在同一屏看到两个同名入口，面包屑与高亮也随之歧义）。
    for (fk, fn, fitems) in front:
        for top_name in front_top:
            if top_name in fitems:
                problems.append(
                    f"席位项「{top_name}」同时出现在组「{fn}」(`{fk}`) 的成员里 ⇒ "
                    f"升为一级项必须**从原组移出**（否则同一入口渲染两次）")

    # ── 导航节点层：前端 ↔ AuthService（两处都是导航语义，无豁免）──
    if front_layer == auth_layer:
        for (fk, fn, fitems), (_, _, aitems) in zip(front, auth):
            if fitems != aitems:
                problems.append(
                    f"组「{fn}」(`{fk}`) 的**菜单项**在前端与 `AuthService` 不一致（含顺序）：\n"
                    f"  前端 = {fitems}\n  服务端 = {aitems}\n"
                    f"⇒ 登录下发的菜单与真实侧边栏对不上")

    # ── 尾部独立项层：前端 `standaloneItems` ↔ `AuthService` 的末尾追加 ──
    # 🔴 服务端是**登录下发面**、前端是**渲染面** ⇒ 这一层必须可比：漏一处就是「前端有、登录后看不到」。
    # `MenuController`（权限目录树）**有意不含**该项（「通知中心」无权限码、不进权限勾选树）——
    # 这不是漂移，是本树的设计（判据因此**只比前两个源**）。
    # ── 前端 ↔ MenuController：导航项是前缀子序列，多出的必须是已登记动作节点 ──
    if front_layer == ctrl_layer:
        for (fk, fn, fitems), (_, _, citems) in zip(front, ctrl):
            allowed = ACTION_NODES.get(fk, set())
            head = citems[: len(fitems)]
            if head != fitems:
                problems.append(
                    f"组「{fn}」(`{fk}`) 的**导航节点**在 `MenuController` 里不是前端菜单项的前缀子序列"
                    f"（顺序也必须一致）：\n  前端 = {fitems}\n  服务端前 {len(fitems)} 项 = {head}")
            extra = [x for x in citems[len(fitems):] if x not in allowed]
            if extra:
                problems.append(
                    f"组「{fn}」(`{fk}`) 的 `MenuController` 多出**未登记**的动作码节点 {extra} —— "
                    f"要么它其实是菜单项（那就补进 `menu.ts`），要么来本文件 `ACTION_NODES` 登记"
                    f"「它为什么不是菜单项」（当前已登记 = {sorted(allowed)}）")
            missing = [x for x in allowed if x not in citems]
            if missing:
                problems.append(
                    f"组「{fn}」(`{fk}`) 的 `ACTION_NODES` 登记了 {missing}，但 `MenuController` 里"
                    f"没有这些节点 ⇒ 白名单过期（要么补节点、要么删登记，不许挂着）")
    return problems


def test_menu_is_isomorphic_across_three_sources() -> None:
    """三源（前端 / `MenuController` / `AuthService`）**全树**同构。"""
    problems = _isomorphism_problems(_read(MENU_TS), _read(MENU_CONTROLLER), _read(AUTH_SERVICE))
    assert problems == [], "菜单三源不同构（改一处不红 = 允许静默腐烂）：\n  - " + "\n  - ".join(problems)


#: 注入点 —— 每个对应上面一条判据的一种破坏形态（各有一条能**单独**变红的红证）
def _inject_controller_head_renamed(src: str) -> str:
    """把 `MenuController` 的**最前席位**项（经营看板）改个名 ⇒ 席位项层漂移（`menu.ts` 未跟）。

    ⚠️ 锚点与另两条「一级项」注入**同为**「限定在 `return List.of(...)` 之内」的形态：
    文件上方另有 `MenuNode d1 = new MenuNode("dashboard:view", "经营报表");` 的**声明**
    （供 `test_agent_permission_parity.py` 的解析器用），只按内容替换会打在声明上 ⇒
    **树文本一字未改** ⇒ 这条红证**静默失效**（#5877 / 2026-10-06 两次实测踩到的形态）。
    """
    anchor = "        return List.of(\n"
    assert anchor in src, "注入锚点失配：`MenuController` 找不到 `return List.of(` 行"
    head, tail = src.split(anchor, 1)
    inner = 'new MenuNode("dashboard:view", "经营报表")'
    assert inner in tail, (
        "注入锚点失配：`MenuController` 顶层 List.of 里找不到**最前席位**「经营报表」条目"
        "（#7087：它必须是顶层首个节点；缺了它 ⇒ 判据当场红 —— 那正是本注入要证明的判别力）")
    tail = re.sub(re.escape(inner) + r",?", 'new MenuNode("dashboard:view", "经营报表X"),', tail, count=1)
    return head + anchor + tail


def _inject_controller_head_demoted_into_group(src: str) -> str:
    """把 `MenuController` 的**最前席位**项从顶层 `List.of` 删掉（模拟「降回组内 / 漏跟」）⇒ 席位项层 + 布局序列双红。

    这是 #7087 最可能真实发生的漂移形态：前端把「经营看板」升成最前席位一级项，而服务端漏跟
    （节点仍挂在 `workspace` 组里、或干脆没升顶层）⇒ 旧判据（只看「有哪些顶层项」）可能放过，
    新判据（席位项层含**位置**）当场红。
    """
    anchor = "        return List.of(\n"
    assert anchor in src, "注入锚点失配：`MenuController` 找不到 `return List.of(` 行"
    head, tail = src.split(anchor, 1)
    inner = 'new MenuNode("dashboard:view", "经营报表")'
    assert inner in tail, (
        "注入锚点失配：`MenuController` 顶层 List.of 里找不到**最前席位**「经营报表」条目")
    tail = re.sub(r"[ \t]*" + re.escape(inner) + r",?\n", "", tail, count=1)
    return head + anchor + tail


def _inject_auth_head_renamed(src: str) -> str:
    """把 `AuthService` 的**最前席位** `add`（经营看板）改个名 ⇒ 席位项层漂移（登录下发面）。

    ⚠️ 锚点必须落在**顶层 add 语句**上（`menus.add(menuItem("dashboard", "经营报表", "/dashboard"));`）——
    只按「经营看板」四字替换会打在**上方注释**里（#7087 起该注释也逐字写着「经营看板」）⇒
    判据读的代码一字未改 ⇒ 红证**静默失效**。
    """
    old = 'menus.add(menuItem("dashboard", "经营报表", "/dashboard"));'
    assert old in src, (
        "注入锚点失配：`AuthService` 里找不到**最前席位**的顶层 add（经营看板）—— "
        "#7087：它必须是首个 `menus.add`")
    return src.replace(old, 'menus.add(menuItem("dashboard", "经营报表X", "/dashboard"));', 1)


def _inject_front_head_demoted_below_top(src: str) -> str:
    """把前端**最前席位**数组（`standaloneHeadItems`）整段挪到**尾席位数组之后** ⇒ 布局序位漂移。

    这是 #7087 的红线形态（登录落点 = **第一个可见菜单项**）：最前席位一旦不再排在最前，
    落点就从「经营看板」变成首个可见项 ⇒ 用户逐字要的形态当场失效。
    ⚠️ 只**换两个数组的声明先后**（两项都留着）：若改成「把整条删掉」，新判据会先在**解析自证**上
    红（`_parse_standalone_head` 的「解析出 0 项」）⇒ 红得没有信息量、且验不到**位置**这一维。
    """
    head_arr = "export const standaloneHeadItems: MenuItem[] = [\n"
    assert head_arr in src, "注入锚点失配：`menu.ts` 里找不到 `standaloneHeadItems` 数组声明"
    h0 = src.index(head_arr)
    h1 = src.index("\n]", h0) + len("\n]")
    block = src[h0:h1]
    m = re.search(r"^[ \t]*\{ key: 'dashboard',.*\n", block, re.M)
    assert m, (
        "注入锚点失配：`standaloneHeadItems` 里找不到「经营看板」条目（#7087 的最前席位项）")
    entry = m.group(0)
    shrunk = block[: m.start()] + block[m.end():]
    rest = src[:h0] + shrunk + src[h1:]
    slot = "export const standaloneTopItems: MenuItem[] = [\n"
    assert slot in rest, "注入锚点失配：`menu.ts` 里找不到 `standaloneTopItems` 数组声明"
    t0 = rest.index(slot)
    return rest[:t0] + slot + entry + rest[t0 + len(slot):]


def _inject_front_group_rename(src: str) -> str:
    # 锚点取一个**真实存在**的组名（2026-11-06 用户裁定后的 IA：质量管理），
    # 改名为一个逐字不同的名字 ⇒ 只动前端组名一处（服务端两处不动）。
    return src.replace("name: '质量管理',", "name: '质量管理中心',", 1)


def _inject_controller_drop_group(src: str) -> str:
    """删掉 `inventory-center` 那一个顶层组的**挂载**（声明保留 ⇒ 只动组层）。"""
    m = re.search(r'\n\s*new MenuNode\("inventory-center".*?\)\)\,', src, re.S)
    assert m, "注入锚点失配：`MenuController` 里找不到 inventory-center 组挂载"
    return src[: m.start()] + src[m.end():]


def _inject_auth_swap_items(src: str) -> str:
    """打乱 `AuthService` 客户服务组的项序（客户列表 ↔ 知识库 的 add 顺序）。

    ⚠️ 本轮（2026-09-29）改锚点：原锚点是交易组的「订单列表 ↔ 售后工单」——
    售后工单已移入客户服务组，那两个 add 不再同组（交换它们只会变成组层/归属漂移，
    验不到「**组内顺序**」这一条）。锚点随之改为客户服务组内相邻的两项。
    """
    # 🔴 2026-10-29（issue #8086）：客户列表已移入「基础资料」组 ⇒ 锚点改为客户服务组内相邻的
    # 「知识库 ↔ 售后工单」（仍是同组内两项，验的还是「组内顺序」这一条）。
    a = 'customerServiceChildren.add(menuItem("after-sales", "售后工单", "/after-sales"));'
    b = 'customerServiceChildren.add(menuItem("knowledge", "知识库", "/knowledge"));'
    assert a in src and b in src, "注入锚点失配：`AuthService` 客户服务组的两个 add 语句找不到"
    return src.replace(a, "@@TMP@@", 1).replace(b, a, 1).replace("@@TMP@@", b, 1)


def _inject_controller_top_item_renamed(src: str) -> str:
    """把 `MenuController` 的**一级项**（商品管理）改个名 ⇒ 一级项层漂移（`menu.ts` 未跟）。

    ⚠️ 锚点**必须**落在 `return List.of(...)` 里那个**条目**上（`... "商品管理"),`）——
    树里的一级项是**内联构造**的，与文件上方那条 `MenuNode p1 = new MenuNode("product:list", "商品管理");`
    **声明不是同一处**。锚点打在声明上 ⇒ 判据读的树文本**一字未变** ⇒ 这条红证**静默失效**
    （#5877 改用「最终 return 的 List.of」解析后实测踩到：注入「生效」了但判据照旧全绿）。

    ⚠️⚠️ **锚点不得带缩进、不得假定尾随逗号、且必须限定在 `return List.of(...)` 之内**
    （2026-10-06 实测踩到）：一级项随编排从「工作台组之后」沉到「所有分组之后」⇒ ① 它**成了
    `List.of(...)` 的最后一条**，尾随逗号（Java 允许但**最后一条通常不写**）随之消失；② 文件上方还有一条
    **同名声明** `MenuNode p1 = new MenuNode("product:list", "商品管理");`，只按内容替换会**打在声明上**
    —— 注入「生效了」（文本确实变了）但**树文本一字未改** ⇒ 判据照旧全绿，红证**静默失效**
    （这正是本函数 docstring 第一条警告的形态，2026-10-06 二次踩中）⇒ 锚点必须先**限定到顶层 List**。
    """
    anchor = "        return List.of(\n"
    assert anchor in src, "注入锚点失配：`MenuController` 找不到 `return List.of(` 行"
    head, tail = src.split(anchor, 1)
    # 🔴 2026-10-29（issue #8086）：商品管理已进「基础资料」组（不再是顶层内联条目）
    # ⇒ 锚点改为仍在尾席位的「企业基础设置」。
    inner = 'new MenuNode("production:view", "企业基础设置")'
    assert inner in tail, "注入锚点失配：`MenuController` 顶层 List.of 里找不到「企业基础设置」条目"
    tail = re.sub(re.escape(inner) + r",?", 'new MenuNode("production:view", "企业基础设置X"),', tail, count=1)
    return head + anchor + tail


def _inject_controller_extra_node(src: str) -> str:
    """往 `MenuController` 生产管理组塞一个**未登记**的动作节点。"""
    m = re.search(r'new MenuNode\("production-center", "生产管理", List\.of\(([^)]*)\)\)', src)
    assert m, "注入锚点失配：`MenuController` 里找不到 production-center 组"
    return src.replace(
        m.group(0),
        'new MenuNode("production-center", "生产管理", List.of(pr1, pr1, ' + m.group(1) + "))",
        1,
    )


def _inject_controller_top_item_moved_to_front(src: str) -> str:
    """把 `MenuController` 顶层 `List.of` 里的一级项条目**挪回最前**（= 旧位置）⇒ 布局序列漂移。

    ⚠️ 这是「位置」判据（#5877 新增）的**专属**注入：组层、一级项标签层、导航节点层**都不变**
    ⇒ 旧实现（`_parse_controller_top_items` 口径）会**全绿**通过，只有布局序列判据抓得住。

    ⚠️ 2026-10-06：一级项现位于**所有分组之后**（`List.of(...)` 的最后一条，**尾随逗号已消失**）
    ⇒ 只锚**内容**、逗号可选、且**限定在 `return List.of(...)` 之内**（否则会打在文件上方的同名声明上）；
    注入后按 `return List.of(` 行的缩进 + 4 空格重排（与前几个条目同级）。
    """
    anchor = "        return List.of(\n"
    assert anchor in src, "注入锚点失配：`MenuController` 找不到 `return List.of(` 行"
    head, tail = src.split(anchor, 1)
    # 🔴 2026-10-29（issue #8086）：商品管理已进组 ⇒ 用仍在尾席位的「企业基础设置」当锚点。
    entry = 'new MenuNode("production:view", "企业基础设置")'
    assert entry in tail, "注入锚点失配：`MenuController` 顶层 List.of 里找不到「企业基础设置」条目"
    tail = re.sub(re.escape(entry) + r",?\n", "", tail, count=1)
    return head + anchor + '            ' + entry + ",\n" + tail


def _inject_front_slot_constant(src: str) -> str:
    """把**尾席位**的插入位常量改到另一个组（`org-center` → `customer-service`）⇒ 前端布局与两处服务端都不一致。

    位置是**三源共有的语义**：只改前端常量（服务端不动）就是真实会发生的漂移形态。
    ⚠️ 锚点用**纯内容**（不含值），值会随用户裁定变化（2026-10-01 取 `workspace`、2026-10-06 改取
    `org-center`；2026-10-17 #7087 撤销 `workspace` 组 ⇒ 再拿它当注入值会写出一个**已不存在**的组 key、
    注入就不再是「真实会发生的漂移」）⇒ 把值写进 assert 会让每条「换个落位」的改动先撞一次
    **注入失配**（红得没有信息量）。这里取一个**真实存在但与现值不同**的组 key。
    """
    prefix = "export const STANDALONE_TOP_AFTER_GROUP_KEY = '"
    assert prefix in src, "注入锚点失配：`menu.ts` 里找不到 STANDALONE_TOP_AFTER_GROUP_KEY 声明"
    m = re.search(re.escape(prefix) + r"[^']+'", src)
    assert m, "注入锚点失配：STANDALONE_TOP_AFTER_GROUP_KEY 的取值形态不是 `<前缀>'<值>'`"
    return src[: m.start()] + prefix + "customer-service'" + src[m.end():]


#: `AuthService` 里一级项的那一段（`if` + `add`）—— 三个位置注入共用同一段原文
_AUTH_TOP_BLOCK = (
    '        if (isAll || permissions.contains("production:view")) {\n'
    '            menus.add(menuItem("settings", "企业基础设置", "/settings"));\n'
    '        }\n'
)


def _inject_auth_top_item_moved_to_front(src: str) -> str:
    """把 `AuthService` 的一级项 block 挪回**方法最前面**（= 旧位置）⇒ 布局序列漂移。"""
    assert _AUTH_TOP_BLOCK in src, "注入锚点失配：`AuthService` 里找不到一级项 block"
    src2 = src.replace(_AUTH_TOP_BLOCK, "", 1)
    anchor = "        List<UserInfoResponse.MenuItem> menus = new java.util.ArrayList<>();\n"
    assert anchor in src2, "注入锚点失配：`AuthService` 找不到 `menus` 初始化行"
    return src2.replace(anchor, anchor + "\n" + _AUTH_TOP_BLOCK, 1)


def _inject_auth_top_item_moved_between_groups(src: str) -> str:
    """把一级项挪到**两个组之间**（客户服务组之后）⇒ 证明判据抓的是「任意位置错」而非只抓「最前/最后」。"""
    assert _AUTH_TOP_BLOCK in src, "注入锚点失配：`AuthService` 里找不到一级项 block"
    src2 = src.replace(_AUTH_TOP_BLOCK, "", 1)
    anchor = 'menus.add(menuGroup("customer-service", "客户服务", customerServiceChildren));\n'
    assert anchor in src2, "注入锚点失配：`AuthService` 找不到客户服务组的 add 行"
    return src2.replace(anchor, anchor + "\n" + _AUTH_TOP_BLOCK, 1)


def _inject_empty_source(src: str) -> str:
    return "// 什么都不剩\n"


_INJECTIONS: dict[str, tuple[str, object]] = {
    "① 前端改一个组名（组层漂移）": ("front", _inject_front_group_rename),
    "② MenuController 少一个组（组层漂移）": ("ctrl", _inject_controller_drop_group),
    "③ AuthService 打乱组内项序（导航节点层漂移）": ("auth", _inject_auth_swap_items),
    "④ MenuController 多一个未登记动作节点": ("ctrl", _inject_controller_extra_node),
    "⑤ 任一源解析为空（判据空跑）": ("front", _inject_empty_source),
    "⑥ MenuController 少一个一级项（一级项层漂移）": ("ctrl", _inject_controller_top_item_renamed),
    # ── #5877 新增：**位置**判据的红证（三条，分别打前端席位 / MenuController 位置 / AuthService 位置）──
    "⑦ MenuController 把一级项挪回**最前**（顶层布局序列漂移）": (
        "ctrl", _inject_controller_top_item_moved_to_front),
    "⑧ menu.ts 改尾席位的**插入位常量**（org-center → customer-service）": (
        "front", _inject_front_slot_constant),
    "⑨ AuthService 把一级项挪回**最前**（顶层布局序列漂移）": (
        "auth", _inject_auth_top_item_moved_to_front),
    "⑩ AuthService 把一级项挪到**两个组之间**（客户服务之后）": (
        "auth", _inject_auth_top_item_moved_between_groups),
    # ── #7087 新增：**最前席位**（`standaloneHeadItems`）的红证 —— 四条，三源 + 前端位置各一条 ──
    "⑪ MenuController 把**最前席位**项改个名（席位项层漂移）": (
        "ctrl", _inject_controller_head_renamed),
    "⑫ MenuController 漏跟**最前席位**（顶层 List 里删掉经营看板）": (
        "ctrl", _inject_controller_head_demoted_into_group),
    "⑬ AuthService 把**最前席位**项改个名（登录下发面漂移）": (
        "auth", _inject_auth_head_renamed),
    "⑭ menu.ts 把**最前席位**整段挪到尾席位之后（位次漂移 ⇒ 登录落点不再是经营看板）": (
        "front", _inject_front_head_demoted_below_top),
}


def test_each_isomorphism_assertion_can_go_red() -> None:
    """注入式红证：**每一条**判据都要有能**单独**变红的负向夹具（否则它只是空断言）。"""
    base = {
        "front": _read(MENU_TS),
        "ctrl": _read(MENU_CONTROLLER),
        "auth": _read(AUTH_SERVICE),
    }
    assert _isomorphism_problems(*base.values()) == [], "对照组：未注入时判据必须全绿（否则红证无从归因）"
    for label, (which, mutate) in _INJECTIONS.items():
        parts = dict(base)
        parts[which] = mutate(parts[which])  # type: ignore[operator]
        assert parts[which] != base[which], f"{label}：注入没生效（锚点失配）—— 同步本判据"
        assert _isomorphism_problems(*parts.values()), f"{label}：判据没有变红 ⇒ 它是空断言"


# ══════════════ 图标维度：**不参与同构**（issue #5217 裁决 = 方案 2「图标是前端专属」） ══════════════
#
# 裁决依据（**实测**，复算命令见 PR body；不是推断）：
#   · `MenuNode.java`（`GET /api/admin/menus` 的节点 DTO）只有 `code/label/children`
#     —— 服务端权限树**结构上就没有**图标这一维 ⇒ 方案 1「三源图标逐字一致」需先**新增**该字段；
#   · 前端对「登录下发菜单」的读取点**只有** `frontend/admin-web/src/types/index.ts` 的
#     `User.menus` 类型声明与 `frontend/admin-web/src/store/auth.ts` 的透传赋值
#     —— **没有任何生产读取点**读 `menus[].icon`（真实侧边栏
#     `frontend/admin-web/src/components/layout/Sidebar.tsx` 的图标取自 `@/config/menu` +
#     `@/config/menu-icons`，见 #5271 的注册表抽离）；
#   · 实证漂移：`production-piecework` 前端 `Calculator` / 服务端 `Coins`（无人消费 ⇒ 无人发现）。
# ⇒ 服务端那份 `icon` 是**无人消费、只会与前端漂移**的雷 ⇒ 删掉它（方案 2），
#   而**不是**把它抄成前端值（那只是把漂移盖住、判据仍然不比这一维）。

MENU_NODE = REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin/dto/MenuNode.java"
USER_INFO_RESPONSE = (
    REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin/dto/UserInfoResponse.java")
WIRE_TYPES = REPO_ROOT / "frontend/admin-web/src/types/index.ts"
SIDEBAR = REPO_ROOT / "frontend/admin-web/src/components/layout/Sidebar.tsx"


def _menu_item_fields(src: str) -> list[str]:
    """`UserInfoResponse.MenuItem` 的字段名（按声明顺序）—— 服务端菜单下发面的结构真相。"""
    m = re.search(r"public static class MenuItem \{(.*?)\n    \}", src, re.S)
    assert m, "`UserInfoResponse` 里找不到 `MenuItem` 内部类（解析失配 ⇒ 红，不得静默空跑）"
    fields = re.findall(r"private\s+[\w<>,.\s]+?\s(\w+);", m.group(1))
    assert fields, "`MenuItem` 解析出 0 个字段 ⇒ 判据会空跑（fail-closed）"
    return fields


def _wire_menu_item_fields(src: str) -> list[str]:
    """前端 wire 类型 `types/index.ts` 的 `MenuItem` 字段名。"""
    m = re.search(r"// 菜单项类型\nexport interface MenuItem \{(.*?)\n\}", src, re.S)
    assert m, "`types/index.ts` 里找不到菜单项类型 `MenuItem`（解析失配 ⇒ 红）"
    fields = re.findall(r"^\s*(\w+)\??:", m.group(1), re.M)
    assert fields, "前端 `MenuItem` 解析出 0 个字段 ⇒ 判据会空跑（fail-closed）"
    return fields


def _icon_ruling_problems(server_src: str, wire_src: str, node_src: str, sidebar_src: str) -> list[str]:
    """图标裁决判据（**纯函数** ⇒ 可对文本注入验证判别力，见 `test_*_is_caught`）。

    锁的是「**服务端不再持有该字段**」+「前端不留读取点」，而不是「服务端图标 == 前端图标」。
    """
    problems: list[str] = []
    try:
        server = _menu_item_fields(server_src)
    except AssertionError as exc:
        return [f"服务端 `UserInfoResponse.MenuItem` 解析失配：{exc}"]
    if "icon" in server:
        problems.append(
            f"`UserInfoResponse.MenuItem` 仍持有 `icon`（服务端图标字段）—— issue #5217 已裁决"
            f"「图标是前端专属、服务端不下发」（实测无任何生产读取点）。实得字段 = {server}")
    try:
        wire = _wire_menu_item_fields(wire_src)
    except AssertionError as exc:
        return problems + [f"前端 wire `MenuItem` 解析失配：{exc}"]
    if "icon" in wire:
        problems.append(f"前端 wire 类型 `MenuItem` 仍声明 `icon`（服务端已不下发）—— 实得 = {wire}")
    if "icon" in node_src:
        problems.append("`MenuNode`（`GET /api/admin/menus` 的节点）不得有图标字段 —— 权限树本就没有这一维")
    if "from '@/config/menu'" not in sidebar_src:
        problems.append("`Sidebar.tsx` 不再从前端 `@/config/menu` 取菜单（图标真值源）—— 结构变了就同步本判据")
    if ".menus" in sidebar_src:
        problems.append(
            "`Sidebar.tsx` 出现了对「登录下发菜单」的读取点（`.menus`）⇒ 图标维度**不再是**前端专属，"
            "必须改回方案 1（把图标纳入同构判据）")
    return problems


def test_icon_is_frontend_only() -> None:
    """图标**是前端专属**：服务端（DTO / 权限树）不再持有图标字段，前端也不留读取点。"""
    problems = _icon_ruling_problems(
        _read(USER_INFO_RESPONSE), _read(WIRE_TYPES), _read(MENU_NODE), _read(SIDEBAR))
    assert problems == [], "issue #5217 的图标裁决被破坏：\n  - " + "\n  - ".join(problems)


def _inject_wire_icon(src: str) -> str:
    """②：往 `types/index.ts` 的**菜单项类型**里长回 `icon`（锚点必须落在 `MenuItem` 内 ——
    本文件里有别的 `name: string`，按裸 `name: string` 替换会打在别处、注入不生效）。"""
    m = re.search(r"(// 菜单项类型\nexport interface MenuItem \{\n  key: string\n  name: string\n)", src)
    assert m, "`types/index.ts` 的 `MenuItem` 锚点失配 ⇒ 注入无从进行（同步本判据）"
    return src[: m.end()] + "  icon: string\n" + src[m.end():]


#: 五个注入点 —— 每个对应上面一条判据的一种破坏形态（各有一条能单独变红的红证）。
_ICON_INJECTIONS = {
    "① 服务端 DTO 长回 icon 字段": (
        "server", lambda s: s.replace("        private String name;",
                                      "        private String name;\n\n"
                                      "        /** 图标 */\n        private String icon;", 1)),
    "② 前端 wire 类型长回 icon 字段": ("wire", _inject_wire_icon),
    "③ 权限树节点长回 icon 字段": (
        "node", lambda s: s.replace("    private String label;",
                                    "    private String label;\n    private String icon;", 1)),
    "④ 真实侧边栏改从登录下发菜单读（图标不再前端专属）": (
        # ⚠️ 锚点随 `Sidebar.tsx` 的 import 形态更新（#5877 起 config import 是多行：
        # `menuGroups, standaloneTopItems, standaloneItems, STANDALONE_TOP_AFTER_GROUP_KEY, …`）
        # —— 注入点取**收尾那一行** `} from '@/config/menu'`，而不是任何具体的成员列表
        #（成员列表每加一个常量就会失配 ⇒ 这条红证会**静默失效**，实测已踩过一次）。
        "sidebar", lambda s: s.replace(
            "} from '@/config/menu'",
            "} from '@/config/menu-legacy'\n"
            "import { useAuthStore } from '@/store/auth'\n"
            "const menus = useAuthStore(s => s.user?.menus)",
            1)),
    "⑤ 侧边栏不再从前端 config 取菜单": (
        "sidebar", lambda s: s.replace("from '@/config/menu'", "from '@/config/menu-legacy'", 1)),
}


def test_each_icon_ruling_assertion_can_go_red() -> None:
    """注入式红证：**每一条**判据都要有能**单独**变红的负向夹具（否则它只是空断言）。"""
    base = {
        "server": _read(USER_INFO_RESPONSE),
        "wire": _read(WIRE_TYPES),
        "node": _read(MENU_NODE),
        "sidebar": _read(SIDEBAR),
    }
    assert _icon_ruling_problems(*base.values()) == [], (
        "对照组：未注入时裁决判据必须全绿（否则红证无从归因）")
    for label, (which, mutate) in _ICON_INJECTIONS.items():
        parts = dict(base)
        parts[which] = mutate(parts[which])
        assert parts[which] != base[which], f"{label}：注入没生效（锚点失配）—— 同步本判据"
        assert _icon_ruling_problems(*parts.values()), f"{label}：判据没有变红 ⇒ 它是空断言"
# ══════════════ 第四处菜单源：**不得重新长出来**（issue #5236） ══════════════
#
# ## 病根
#
# `UserController` 私有持有第四张菜单表（`generateMenus`，5 项硬编码：dashboard / products /
# processing / knowledge / settings），而上面那条同构判据只比**三处**（前端 `config/menu.ts` /
# `MenuController.MENU_TREE` / `AuthService.buildMenusByPermissions`）⇒ **第四处天然在覆盖面之外**，
# 它怎么腐烂都不会红 —— 这正是「三源同构」这个说法本身埋的雷（判据的覆盖面被口号写死了）。
#
# ## 取证（**实测**，非推断；只读核查一律走 `origin/main` 的 git 对象，命令逐条记录在本单 commit message）
#
# · `git grep -n "generateMenus" origin/main` ⇒ 除**定义**（`UserController`）与**唯一调用点**
#   （同文件 `getUserInfo`）外，**零调用方**（其余命中全是文档 / 用例里的文字引用）；
# · 端点全路径 = 类 `@RequestMapping("/api/admin/user")` + `@GetMapping("/info")`
#   = `GET /api/admin/user/info`（issue 正文写的复数 `users/info` 全库 **0 命中**）；
# · 🔴 **该端点可达 —— 但没有任何消费方读它的 `menus`**：
#   - 前端唯一用户信息调用面 `frontend/admin-web/src/lib/api.ts` 只调 `/api/auth/me`
#     （`AuthService.getCurrentUser` 自己下发菜单）⇒ `/api/admin/user/info` **前端零调用**；
#   - `docs/wiki/CONTRACT-LEDGER.md` 无该端点条目；
#   - 后端测试只断言该端点的**状态码**（`backend/admin-api/src/test/java/com/migao/admin/security/SecurityConfigTest.java`
#     的 worker 403 与「零权限员工仍可达」反向护栏），**字面量 0 处断言其 `menus` 内容**；
#     `backend/admin-api/src/test/java/com/migao/admin/service/AuthServiceTest.java` 确实断言了
#     `info.getMenus()` 非空 —— 但那是 **`AuthService.getCurrentUser()`**（另一条端点），不是本表。
# ⇒ 结论 = **确无消费者 ⇒ 可以删**（端点本体保留：它被反向护栏钉着，删端点属另一件事）。
#
# ## 为什么这不是放宽门槛
#
# 对象（第四处菜单表）删除后，「让它与另三处同构」这类断言**无从施加** —— 若就此把断言删掉，
# 那才是**丢覆盖**。本判据把它改挂到**同一件事的持续约束**上：
# **服务端不得再出现第四处独立菜单表**（`UserController` 不得有 `generateMenus`、不得构造 `MenuItem`）。
# 判据强度**双向**（见下），不比原来弱。
#
# ⚠️ **`UserInfoResponse.menus` 字段有意保留**（不随本单删）：它的消费方在**另一条端点**
# `/api/auth/me` —— `frontend/admin-web/src/store/auth.ts` 的 `menus: payload?.menus` 是**生产读取点**、
# `frontend/admin-web/src/types/index.ts` 的 `User.menus` 是 wire 声明。按「wire 类型声明 + 有生产读取点
# ⇒ 保留字段、只删生成逻辑」⇒ 本判据第 ③④⑤ 条把这个决策也钉住：
# 若有人把「删第四处源」错做成「删字段 / 删读取点」，判据变红。

USER_CONTROLLER = (
    REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin/controller/UserController.java")
AUTH_STORE = REPO_ROOT / "frontend/admin-web/src/store/auth.ts"

#: 判据的唯一实现（纯函数）—— 生产判据与五条注入式红证**共用**，避免「红证测的是另一份逻辑」。
_DTO_MENUS_FIELD = re.compile(r"private\s+List<MenuItem>\s+menus\s*;")
_WIRE_MENUS_FIELD = re.compile(r"^\s*menus\??\s*:", re.M)
_STORE_MENUS_READ = "payload?.menus"

_JAVA_BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.S)
_JAVA_LINE_COMMENT = re.compile(r"//[^\n]*")


def _strip_java_comments(src: str) -> str:
    """剥掉 Java 注释 —— **判据只读可编译的代码**。

    🔴 **本函数是被自己的文案喂红之后加的（实测，见下）**：
    删除落码时，`UserController` 的**决策记录 javadoc** 必然要点名被删掉的符号
    （「原来的私有菜单表 `generateMenus` 是第四处菜单源」）⇒ 若判据直接扫原文，
    **判据会被自己的说明文字永久喂红**（修完了还是红，且红得「有理由」）。
    这与 `migao-dev-flow` §17.3「判据被自己的文案喂红 / 喂绿」同形
    （实证：弱断言门禁被 `is None` 误报、`danger_scan` 把注释里的 `secrets.*` 当引用）。
    ⇒ 规避口径 = 读**结构化证据**（这里 = 剥注释后的代码文本），而不是读原文。
    代价（**如实登记**）：把菜单表**注释掉**不会被判红 —— 但注释掉的代码不参与编译，
    结构上就不再是菜单源，故这是有意的取舍。
    """
    return _JAVA_LINE_COMMENT.sub("", _JAVA_BLOCK_COMMENT.sub("", src))


def _blank_java_comments(src: str) -> str:
    """把 Java 注释**原地空白化**（**长度不变** ⇒ 偏移与原文逐字对齐；换行原样保留）。

    与 `_strip_java_comments`（**删**注释 ⇒ 偏移会变）的分工：
      · 只问「代码面有没有某个符号」⇒ 用 `_strip_java_comments`（第四处菜单源判据）；
      · 要**同时**要「注释不可见」与「偏移可比」⇒ 用本函数（`_parse_controller_layout` 的顶层条目切分：
        注释里的逗号 / 括号会让括号深度错位，而切出的偏移又要与 `_scan_menu_nodes` 的偏移对齐）。
    两个正则与处理**顺序**（先块注释、再行注释）都取自 `_strip_java_comments` —— 不另立第二套。
    """
    def blank(m: "re.Match[str]") -> str:
        return "".join("\n" if c == "\n" else " " for c in m.group(0))

    return _JAVA_LINE_COMMENT.sub(blank, _JAVA_BLOCK_COMMENT.sub(blank, src))


def _fourth_menu_source_problems(
    controller_src: str, dto_src: str, wire_src: str, store_src: str
) -> list[str]:
    """第四处菜单源裁决判据（**纯函数** ⇒ 可对文本注入验证判别力）。"""
    problems: list[str] = []
    code = _strip_java_comments(controller_src)  # 只认代码，不认说明文字（见 `_strip_java_comments`）

    # ① 原名长回（还原调用点 / 还原方法）
    if re.search(r"\bgenerateMenus\b", code):
        problems.append(
            "`UserController` 重新长出了 `generateMenus` —— issue #5236 已裁决它是**第四处菜单源**"
            "（5 项硬编码，与三源都不同构）且**无任何消费方**，整段已删除 ⇒ **不得还原**。"
            "要按权限下发菜单请走 `AuthService`（`/api/auth/me`，菜单的服务端唯一下发面）")

    # ② 换名长回（改名规避 —— 不认名字认结构：控制器本就不该构造菜单项）
    if "MenuItem" in code:
        problems.append(
            "`UserController` 里出现了 `MenuItem` ⇒ 它又在**自己构造菜单项**（无论叫什么名字）"
            "= 第四处菜单源长回来了。控制器的职责是读用户/租户，**不下发菜单**")

    # ③ 把「删第四处源」错做成「删字段」：DTO 的 menus 字段是 `/api/auth/me` 的下发面，必须还在
    if not _DTO_MENUS_FIELD.search(dto_src):
        problems.append(
            "`UserInfoResponse.menus` 字段消失了 —— 但它的消费方在**另一条端点** `/api/auth/me`"
            "（`AuthService` 下发、前端 `store/auth.ts` 有生产读取点）⇒ 删字段砍的是真实消费面。"
            "issue #5236 的范围是**只删生成逻辑**（第四处菜单源），不含删字段")

    # ④ 前端 wire 声明
    if not _WIRE_MENUS_FIELD.search(wire_src):
        problems.append(
            "前端 wire 类型 `User.menus`（`frontend/admin-web/src/types/index.ts`）不再声明 —— "
            "「保留字段」的裁决依据（有 wire 声明 + 有生产读取点）消失，须**重新裁决**后再动本判据")

    # ⑤ 前端生产读取点
    if _STORE_MENUS_READ not in store_src:
        problems.append(
            f"前端生产读取点 `{_STORE_MENUS_READ}`（`frontend/admin-web/src/store/auth.ts`）消失 ⇒ "
            "同上：先复核消费面，再动本判据")

    return problems


def test_no_fourth_menu_source() -> None:
    """第四处菜单源**不得长回来**，且「保留字段」的裁决不得被错做成「删字段」。"""
    problems = _fourth_menu_source_problems(
        _read(USER_CONTROLLER), _read(USER_INFO_RESPONSE), _read(WIRE_TYPES), _read(AUTH_STORE))
    assert problems == [], "issue #5236 的第四处菜单源裁决被破坏：\n  - " + "\n  - ".join(problems)


#: 五个注入点 —— ① ② 打「第四处源不得长回」（原名 / 改名两条路径），
#: ③ ④ ⑤ 打「保留字段」的反向误删。每条都要能**单独**变红（否则它只是空断言）。
_FOURTH_SOURCE_INJECTIONS = {
    "① 第四处菜单源以原名长回（还原调用点，未引入 `MenuItem` 字面量 ⇒ 只触发第 ① 条）": (
        "controller",
        lambda s: s.replace(
            "        // 查询租户名称",
            "        // 根据权限生成菜单\n"
            "        var menus = generateMenus(permissions, roles);\n\n"
            "        // 查询租户名称",
            1)),
    "② 第四处菜单源换名长回（改名规避 ⇒ 只触发第 ② 条）": (
        "controller",
        lambda s: s.replace(
            "    private String extractUserId(Authentication authentication) {",
            "    private List<UserInfoResponse.MenuItem> buildMenuTable() {\n"
            "        return List.of(UserInfoResponse.MenuItem.builder().key(\"dashboard\").build());\n"
            "    }\n\n"
            "    private String extractUserId(Authentication authentication) {",
            1)),
    "③ 把「删第四处源」错做成「删字段」：DTO 的 `menus` 被删": (
        "dto", lambda s: s.replace("    private List<MenuItem> menus;\n", "", 1)),
    "④ 前端 wire 声明被删（`User.menus`）": (
        "wire", lambda s: s.replace("  menus?: MenuItem[]\n", "", 1)),
    "⑤ 前端生产读取点被删（`menus: payload?.menus`）": (
        "store", lambda s: s.replace("          menus: payload?.menus,\n", "", 1)),
}

#: **负控**（反向断言）：只在**注释**里提到被删符号 ⇒ 判据**必须保持绿**。
#: 这是 `_strip_java_comments` 的判别力证明 —— 反过来说，没有它，判据会被自己的说明文字喂红
#: （`UserController` 的决策记录 javadoc 必然点名 `generateMenus`，实测形态见 `_strip_java_comments`）。
_PROSE_ONLY_INJECTIONS = {
    "把 `generateMenus` 写进一行注释（提到 ≠ 长回来）": (
        "controller",
        lambda s: s.replace(
            "    private String extractUserId(Authentication authentication) {",
            "    // 这里曾经有 generateMenus（第四处菜单源，issue #5236 已删）\n"
            "    private String extractUserId(Authentication authentication) {",
            1)),
}


def test_each_fourth_source_assertion_can_go_red() -> None:
    """注入式红证：**每一条**判据都要有能**单独**变红的负向夹具（否则它只是空断言）。"""
    base = {
        "controller": _read(USER_CONTROLLER),
        "dto": _read(USER_INFO_RESPONSE),
        "wire": _read(WIRE_TYPES),
        "store": _read(AUTH_STORE),
    }
    assert _fourth_menu_source_problems(*base.values()) == [], (
        "对照组：未注入时裁决判据必须全绿（否则红证无从归因）")
    for label, (which, mutate) in _FOURTH_SOURCE_INJECTIONS.items():
        parts = dict(base)
        parts[which] = mutate(parts[which])
        assert parts[which] != base[which], f"{label}：注入没生效（锚点失配）—— 同步本判据"
        assert _fourth_menu_source_problems(*parts.values()), f"{label}：判据没有变红 ⇒ 它是空断言"
    for label, (which, mutate) in _PROSE_ONLY_INJECTIONS.items():
        parts = dict(base)
        parts[which] = mutate(parts[which])
        assert parts[which] != base[which], f"{label}：注入没生效（锚点失配）—— 同步本判据"
        assert _fourth_menu_source_problems(*parts.values()) == [], (
            f"{label}：判据被**说明文字**喂红（读的是原文而不是代码）⇒ 修完了还会红，交不出绿")
