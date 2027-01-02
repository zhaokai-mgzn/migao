# case_ids: MC-012, HR-011, PG-018, OR-081
"""**Agent 功能权限 ≡ 页面权限** 的机械对账（issue #5246）。

## 用户裁定（本守卫的唯一理由，2026-09-23）

> 「admin-api 与 tools 按项目最新要求重新设计……**Agent 的功能权限必须与页面权限保持一致，
> 不得造成权限泄露**」

## 为什么必须有机械判据（病根）

权限面有**四个各自维护的集合**，任何一处改动都**不会有东西变红**：

| 集合 | 载体 | 漂移形态（实测） |
|---|---|---|
| **S1 工具** | `backend/ai-agent-service/app/tools/*.py` 的 `required_permissions` / `read_only` / `allowed_roles` | 44 个工具里只有 21 个声明权限码，其余靠**手写角色白名单**（#4106 F3/F4 说的漂移病根）；`inventory_manage.allowed_roles` 里还留着 C 端角色 `customer` |
| **S2 端点** | `backend/admin-api/src/main/java/com/migao/admin/controller/**` 的 `@RequirePermission`（**方法级优先于类级**，同 `PermissionInterceptor.resolveRequirePermission`） | 类级读码盖住写端点（`AgentProductController` 的 `product:list` 盖住 4 个 PATCH/POST）；11 个 controller 完全没有注解 |
| **S3 菜单** | **三处**菜单源（`frontend/admin-web/src/config/menu.ts`、`MenuController.MENU_TREE`、`AuthService.buildMenusByPermissions`）—— 第四处（`UserController.generateMenus`）已于 issue #5236 整段删除，本守卫**双向**钉住它不得长回来 | 同一节点多源各写各的码（`售后工单` = `order:refund`，而客服岗位没有该码）；被删的第四处当时是**5 节点遗留树**（`product:manage` 粗码），没有任何守卫覆盖 |
| **S4 岗位** | 内置岗位默认权限（`RegistrationService.initializeDefaultRolesAndPermissions` 的 `attachDefaultPermissions` + `RoleService.getPermissionCodesForRole` 硬编码回退） | 岗位持 `processing:view` 却**没有**对应菜单节点 ⇒ 经 Agent 能查到页面里看不到的生产数据；issue #5291 起：岗位的**读**码与菜单节点码由判据 10 逐面钉住 |

## 三条授权面（对账必须同时覆盖）

1. **工具层** `BaseTool.check_permission`（Python，友好错误 + 纵深防御）；
2. **端点层** `@RequirePermission` + `PermissionInterceptor`（**权威闸**：`ServiceTokenFilter` 在
   `X-User-Id` 命中本租户商户员工时挂**真实角色**，故工具调用同样受端点细粒度校验）。
   ⚠️ 端点侧有**两种**校验形态（issue #6378）：注解式 `@RequirePermission("码")` 与**命令式**
   `PermissionInterceptor.requirePermission("码")` —— 两者由 `JavaEndpointIndex` 一并解析
   （`JavaEndpoint.checked`；码由同一个 `permission_codes` 提取，见 `tool_http_attribution.py`）；
3. **菜单层** 前端侧边栏 `/api/auth/me` 的 `permissions`/`menus` 过滤。

## 判据（每条都有**注入式红证**，见文件末尾 `test_every_judgement_can_go_red`）

1. **B 端可达的工具一律声明权限码** —— 白名单**不是手写清单**：唯一豁免口径 = 「该工具在本仓
   **没有任何 admin-api HTTP 调用点**」（纯本地），且逐条登记在 `LOCAL_ONLY_TOOLS` 并**双向相等**
   （陈旧条目也红）。
2. **工具码 ≡ 它调用的每个已注解端点的生效码**（集合相等；未注解端点必须登记在
   `UNANNOTATED_ENDPOINTS` 里 —— 沉默放行正是本单要治的失效模式）。
   ⚠️ **跨码工具有具名出口**（issue #4923 新增，与判据 5 的 `READ_WRITE_EXCEPTIONS` 同族）：
   等式成立的前提是「一把工具的所有端点**同码**」；工具同时消费跨码端点时该等式结构性不可能成立
   ⇒ 走 `CODE_DIVERGENCE_EXCEPTIONS` **具名登记**（`code`/`diverges`/`live`/`why`/`where` +
   条数上限现取）。**未登记的分歧照旧红**，登记项本身也参与对账（陈旧 ⇒ 红）。
   判别力自证见 `test_divergence_ledger_is_load_bearing`（三形态注入 + 还原必绿）。
3. **工具码 ≡ 其对应菜单节点的码**（读工具必须持节点码；写工具允许持该页的写码，登记在
   `PAGE_WRITE_CODES`），且**菜单源在交集上同构**（同一节点名不得两处不同码），
   并**双向**钉住第四处菜单源已删（issue #5236）：被删符号不得长回来，且它缺席时解析器不得静默恒绿。
4. **零权限泄露**：对每个内置岗位 R 与每个已编码工具 T —— `R 可调 T ⇒ R 看得见 T 的菜单节点`
   （用户逐字要求）。
5. **读写码不错配**：`read_only=True` 的工具不得只要求写码；写工具不得只要求读码。
   冲突项走**具名例外** `READ_WRITE_EXCEPTIONS`（每条带理由 + 建议修法，不允许沉默跳过），
   且该表**只许缩短**：条数**现取**、上限登记在 `READ_WRITE_EXCEPTIONS_CEILING`
   （issue #5291 起 = **0**：三个域的读码补齐后，一条例外都不该再挂着）。
6. **角色白名单卫生**：声明了权限码的工具不得再声明 `allowed_roles`（第二份不生效的假门禁）；
   `allowed_roles` 里不得出现 C 端角色（`customer`/`agent`）与幽灵角色（`tenant_admin`/`worker`，
   admin-api 里没有角色行/权限映射）—— 除非该工具**确实**是 C 端可达的（`c_end_reachable`）。
7. **`c_end_reachable` 不得手写**：必须逐字等于「该工具是否被**小布（C 端）**的 skill 绑定」
   （从 `app/agents/agents/xiaobu.py` 的 `skill_names` + `app/graph/skills/*.py` 的 `*_TOOLS` 推导）。
8. **无权限校验的端点 = 显式登记的决定**（不是沉默）：每个**既没有注解式也没有命令式**校验
   （`ep.checked` 为假 —— 命令式 = `PermissionInterceptor.requirePermission(...)`，issue #6378）的端点
   必须命中 `UNANNOTATED_ENDPOINTS` 的某条已登记口径；登记项不得陈旧。同理 `REGISTERED_RESIDUALS`
   逐条登记**已知但本单不修**的残留（带理由 + 去向）。
9. **解析器自检（防恒绿空跑）**：注解条数守恒 / 两处权限目录逐值相等 / 回退里的角色必须是种子岗位
   或已登记的历史角色 / 菜单码 ∈ 权限目录 / 各集合非空。⚠️ **岗位默认权限的值级判据已迁到判据 14**
   （issue #5683）：早先这里另持一张**手工维护的 5 个读码白名单**（`SEED_PARITY_READ_CODES`，只在
   两处都定义该角色时判这 5 个码）—— 覆盖有洞且靠人维护，故删除，改为逐角色码**穷举**。
10. **三个域的读码「四面锚定」**（issue #5291 收口）：新增的读码在**目录 / 承载工具 / 菜单节点 /
    端点 / 岗位**五处逐面登记（`READ_CODE_ANCHORS`），任一面掉码都红 —— 含「把读码从菜单源删掉」
    与「只读工具退回管理码」两种回归形态。**例外表缩小≠判据失去判别力**：该条与判据 5 的台账
    一起，把「删条目」这件事变成**可红**的动作（见 `test_exception_ledger_only_shrinks`）。
11. **前端页面守卫（`ROUTE_PERMISSION_MAP`）前缀序 + 码锚定**（issue #5291 收口）：#5291 改了它
    **5 个前缀**，而它此前**全仓零判据**（PR #5516 自己登记为「未固化项」）⇒ 改错不会有东西变红。
    三段：① 更宽的前缀不得排在更具体的子路径之前（`find()` 先命中即短路 ⇒ `/production` 排到
    `/production/pool|remnants|saving-board` 之前会让三个管理码页面按读码判定）；② 码必须在
    权限目录里（否则该路由对所有角色恒 403）；③ 登记的前缀必须解析到 `config/menu.ts` 的节点、
    且码逐字相等，**未登记的前缀不登记即红**（台账 `ROUTE_MENU_ANCHORS` / `ROUTE_WITHOUT_MENU_NODE`）。
12. **菜单节点码 ≡ 该页第一屏读端点码**（issue #5675 新增；#5675 收口包补第 ⑤ 段）：侧边栏
    **可见性**只由节点码决定，而点进去成不成由端点码决定 ⇒ 两侧不同就是「可见面与可做面脱钩」
    （持节点码而不持端点码的人「菜单看得见、点进去 403」）。五段：① 每个带 `path` 的节点必须登记
    锚点；② 四跳**现取**（页面 → `useEffect` 驱动的调用 → `lib/api.ts` 的 URL → Java 生效码，
    任一跳解析不出来即红，**不静默跳过**）；③ 节点码必须等于该页第一屏**每个**非 None 端点码，
    否则具名登记进 `MENU_READ_PARITY_RESIDUALS`（**只许缩短**：不一致消失而条目还在也红）；
    ④ **零 403 受害者** —— 持节点码的岗位（种子 ∪ 回退）必须同时持该页第一屏的每个端点码
    （确有受害者 ⇒ 必须在该路径的 `victims_ack` 里逐条认领）；⑤ **多端点页的适用面前提**：
    ③ 的命题只在「第一屏**恰好一个**读端点码」的页面上适定 —— 第一屏并发 ≥2 个不同码的页面
    必须具名登记在 `MULTI_READ_ENDPOINT_PAGES` 且码集**逐值冻结**（未登记 / 与现取不符 /
    已不再多码 ⇒ 都红）。该表登记的是**结构事实**、**不是豁免**：多端点页的不一致照样要进 ③ 的
    残留台账、受害者照样要 ④ 的认领。
    锚点表 = `MENU_READ_ENDPOINT_ANCHORS`（`path` → 页面 + 逐页读出来的第一屏调用）。
13. **注释里的「计数 / 点名」声明 ≡ 代码现值**（#5675 收口包新增）：说明文字先写对、代码后来变了，
    而**没有任何东西会红** —— 本单实测两例（生产域读码目录的「8 个只读工具」已漂成 9；
    `StockBatchController` 类 javadoc 的「四个读面」实为 7 个 GET 端点）。
    机制 = 策展表 `COMMENT_CLAIMS`（逐条登记：源码键 + 逐字锚 + 复核口径），
    漂移 / 锚被改写 / 该处出现写死条数 ⇒ 红。⚠️ **边界（如实登记）**：只覆盖**已登记**的声明
    （全仓按「N 个……」扫会命中大量叙述句与**引用的历史文本** ⇒ 噪声淹掉判据），未登记的计数声明
    **不在射程**。与判据面「注释不是代码」（#5272）**方向相反、不冲突**：那条禁止把注释当声明**读**，
    本条的对象**就是注释文本**、真值在代码那一侧（读注释是为了**证伪**注释）。

## 明确的边界（**不要**把本守卫读成覆盖面更大）

- **C 端不在本守卫射程内**：C 端 JWT 没有权限码（`UserIdentity.permissions` 默认空），且
  `ServiceTokenFilter` 对 `X-User-Id ∈ {customer, agent}`（或无 `X-User-Id`）回退成 `service` 权威，
  `PermissionInterceptor.hasBypassRole` 直通 ⇒ **admin-api 侧对 C 端没有权限码校验**，
  C 端的隔离靠业务层的 `X-User-Id` 过滤（`/api/customer/**` 与 `/api/admin/agent/**` 各自过滤）。
  见 `backend/admin-api/src/main/java/com/migao/admin/security/ServiceTokenFilter.java` 与
  `.../security/PermissionInterceptor.java`。本守卫只判「商户员工」这条线。
- **菜单源不做全树同构**（那是 #5236 的产品裁定）：本守卫只比**交集**（同名节点不得两处不同码），
  并把未覆盖部分登记进 `REGISTERED_RESIDUALS`（见 `problems_registered_decisions`）。
- **第四处菜单源已删（issue #5236）**：`UserController.generateMenus` 整段删除 ⇒ `menu:user` 允许解析出
  **空表**；但放行**有条件**（剥注释后的代码面必须一个被删符号都没有），且符号一长回来判据 3 立刻红 ——
  「对象没了 ⇒ 把断言删掉」是本守卫明确拒绝的形态（见 `problems_menu_parity` ④ 与 `parse_menus`）。
- **该对象的三条判据仍有漏网形态（如实登记，不粉饰）**：一个**换名 + 换 DTO + 从未接回响应**的私有菜单表
  （纯死代码）符号面 / 解析面 / 结构面都看不见 —— 它与「任意死代码」静态不可区分，登记为残留
  （见 `REGISTERED_RESIDUALS` 的「第四处菜单源（已于 #5236 删除）」）。
- **解析口径（issue #5272）：注释不是代码** —— `parse_agent_skills` 用标准库 `tokenize` 按**真字符串
  token** 取 skill 名：注释里的带引号 skill 名、文档字符串里的举例都**不算绑定**。修前它按双引号
  字面量扫**原文** ⇒ `mibao.py` 解绑说明注释里的 `"settings"` 被读成「仍绑定」，得到**与事实相反**的
  假红（判据 1 报 2 条），当时只能靠「本注释不得给 skill 名加双引号」的规避说明绕过。
- **判据 12 的两条适用面限制（#5675 收口：如实登记，不粉饰 —— 不登记的限制就是未来的空断言）**：
  ① **只对「第一屏恰好一个读端点码」的页面适定**。第一屏**并发**多个码时，「节点码 ≡ 该页第一屏
     读端点码」这个命题本身**不适定**（不存在「那一个」码）⇒ 这类页面必须具名登记在
     `MULTI_READ_ENDPOINT_PAGES`（码集逐值冻结），而不是被硬凑一个码糊过去。附带一层：
     「`useEffect` 一定在**挂载时**跑」也没有机械证明（依赖形态多样）—— 停靠点是逐页读过的锚点 +
     「该调用由某个 effect 驱动、不是纯交互路径」。
  ② **受害者复算的岗位来源只有两处**（`RegistrationService` 种子 ∪ `RoleService` 硬编码回退，
     外加 V129 ②-b 谓词的前提自证）。`users.permissions` 的**员工级权限快照**（员工管理勾选即最终
     权限，按设计**与岗位脱钩**）与租户**自建岗位**的 `role_permissions` 都**读不到** ⇒ 一个在
     「岗位权限 / 员工管理」页里**手工只勾了读码、没勾管理码**的岗位，今天就是多码页面上的真受害者，
     而 ④ 看不见它。本条是**已知缺口**（`0 受害者` 的读数只在上述两处来源上成立），不是「已覆盖」。
- 本守卫**只读源码文本**（零依赖：只用标准库 + 共用的静态归属机具
  `backend/ai-agent-service/tests/tool_http_attribution.py`），不连库、不跑 LLM。
"""

from __future__ import annotations

import ast
import importlib.util
import io
import re
import sys
import tokenize
from dataclasses import dataclass, field, replace
from functools import lru_cache
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
AI_SERVICE = REPO_ROOT / "backend" / "ai-agent-service"
TOOLS_DIR = AI_SERVICE / "app" / "tools"
SKILLS_DIR = AI_SERVICE / "app" / "graph" / "skills"
AGENTS_DIR = AI_SERVICE / "app" / "agents" / "agents"
JAVA_MAIN = REPO_ROOT / "backend" / "admin-api" / "src" / "main" / "java"
CONTROLLER_DIR = JAVA_MAIN / "com" / "migao" / "admin" / "controller"
SERVICE_DIR = JAVA_MAIN / "com" / "migao" / "admin" / "service"
MENU_TS = REPO_ROOT / "frontend/admin-web/src/config/menu.ts"
#: 前端**页面守卫**（`ROUTE_PERMISSION_MAP`，issue #5291 改了 5 个前缀而此前无任何判据 —— 判据 11）。
ROUTE_LAYOUT = REPO_ROOT / "frontend" / "admin-web" / "src" / "app" / "(dashboard)" / "layout.tsx"
MENU_CONTROLLER = CONTROLLER_DIR / "MenuController.java"
AUTH_SERVICE = SERVICE_DIR / "AuthService.java"
USER_CONTROLLER = CONTROLLER_DIR / "UserController.java"
REGISTRATION_SERVICE = SERVICE_DIR / "RegistrationService.java"
PERMISSION_SERVICE = SERVICE_DIR / "PermissionService.java"
#: 登录面的第二个 `switch` 副本（issue #5699 的 **A7**；P2 由它派生「角色 → 码」的第三面）。
USER_SERVICE = SERVICE_DIR / "UserService.java"
ROLE_SERVICE = SERVICE_DIR / "RoleService.java"
ATTRIBUTION_PATH = AI_SERVICE / "tests" / "tool_http_attribution.py"

# ══════════════════════════════════════════════════════════════════════════════
# 一、共用的静态归属机具（**不造第二套解析器**：issue #3570 的教训）
# ══════════════════════════════════════════════════════════════════════════════


def _load_attribution():
    """按路径加载 `tool_http_attribution`（零依赖；与 payload 契约门禁**同一份**机具）。"""
    name = "migao_tool_http_attribution"
    if name in sys.modules:
        return sys.modules[name]
    assert ATTRIBUTION_PATH.is_file(), f"共用归属机具不存在：{ATTRIBUTION_PATH}（路径漂移 ⇒ 红）"
    spec = importlib.util.spec_from_file_location(name, ATTRIBUTION_PATH)
    mod = importlib.util.module_from_spec(spec)
    # `from __future__ import annotations` + `@dataclass` 需要模块已在 sys.modules 里
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


ATTR = _load_attribution()

# append（**不是** insert）：只作脚本模式的兜底解析路径，避免遮蔽同名模块（与 conftest 同款理由）。
sys.path.append(str(REPO_ROOT / "tests"))

from unit_ci_workflows._source_parsing import (  # noqa: E402  （#5323 第 1 条：Java 剥注释的唯一实现）
    java_code,
    java_literals,
)


# ══════════════════════════════════════════════════════════════════════════════
# 二、读源（**全部走源码文本**，便于注入式红证：改一处文本 ⇒ 判据必红）
# ══════════════════════════════════════════════════════════════════════════════


def _tool_sources() -> dict[str, str]:
    return {
        f"tool:{p.name}": p.read_text(encoding="utf8")
        for p in sorted(TOOLS_DIR.glob("*.py"))
        if p.name not in ("__init__.py", "base.py", "registry.py", "langchain_adapter.py")
    }


def _java_controller_sources() -> dict[str, str]:
    return {
        f"java:controller/{p.relative_to(CONTROLLER_DIR).as_posix()}": p.read_text(encoding="utf8")
        for p in sorted(CONTROLLER_DIR.rglob("*.java"))
    }


def _source_map() -> dict[str, str]:
    """判据的全部输入（注入式红证就是替换这里的某一项文本）。"""
    srcs = dict(_tool_sources())
    srcs.update(_java_controller_sources())
    for key, path in (
        ("java:service/RegistrationService.java", REGISTRATION_SERVICE),
        ("java:service/PermissionService.java", PERMISSION_SERVICE),
        ("java:service/RoleService.java", ROLE_SERVICE),
        ("java:service/UserService.java", USER_SERVICE),
        ("java:service/AuthService.java", AUTH_SERVICE),
        ("menu:frontend", MENU_TS),
        ("menu:controller", MENU_CONTROLLER),
        ("menu:auth", AUTH_SERVICE),
        ("menu:user", USER_CONTROLLER),
        ("route:layout.tsx", ROUTE_LAYOUT),
    ):
        assert path.is_file(), f"被判据引用的文件不存在：{path}（路径漂移 ⇒ 红，不得静默跳过）"
        srcs[key] = path.read_text(encoding="utf8")
    for p in sorted(SKILLS_DIR.glob("*.py")):
        srcs[f"skill:{p.name}"] = p.read_text(encoding="utf8")
    for name in ("mibao", "xiaobu"):
        p = AGENTS_DIR / f"{name}.py"
        srcs[f"agent:{name}"] = p.read_text(encoding="utf8")
    # 判据 12（issue #5675）：页面源码 + 前端 api 客户端。**必须进源码表**（而不是现读磁盘）——
    # 否则「改页面第一屏调用」这类注入不会改变判据输入 ⇒ 判据永远不变红（空断言）。
    assert API_TS.is_file(), f"被判据引用的文件不存在：{API_TS}（路径漂移 ⇒ 红，不得静默跳过）"
    srcs["frontend:api.ts"] = API_TS.read_text(encoding="utf8")
    # 第二个 api 源（issue #6579）：新接口面单开模块（api.ts 有行数棘轮）。
    # 🔴 不在源码表里 ⇒ 注入不生效 / 第一屏调用解析不出 URL ⇒ fail-closed 断言，不静默跳过。
    assert API_CONFIG_READINESS_TS.is_file(), (
        f"被判据引用的文件不存在：{API_CONFIG_READINESS_TS}（路径漂移 ⇒ 红，不得静默跳过）"
    )
    srcs["frontend:api-config-readiness.ts"] = API_CONFIG_READINESS_TS.read_text(encoding="utf8")
    # 第三个 api 源（issue #10561）：操作日志页第一屏读端点在同名独立模块里。
    assert API_AUDIT_TS.is_file(), (
        f"被判据引用的文件不存在：{API_AUDIT_TS}（路径漂移 ⇒ 红，不得静默跳过）"
    )
    srcs["frontend:audit-api.ts"] = API_AUDIT_TS.read_text(encoding="utf8")
    assert V129_SQL.is_file(), f"被判据引用的文件不存在：{V129_SQL}（路径漂移 ⇒ 红，不得静默跳过）"
    srcs["sql:V129"] = V129_SQL.read_text(encoding="utf8")
    for path, anchor in MENU_READ_ENDPOINT_ANCHORS.items():
        page = DASHBOARD_APP / anchor.page
        assert page.is_file(), (
            f"判据 12 的锚点指向的页面不存在：{page}（`MENU_READ_ENDPOINT_ANCHORS['{path}']` "
            "陈旧/路径漂移 ⇒ 红，不得静默跳过）"
        )
        srcs[f"page:{path}"] = page.read_text(encoding="utf8")
    return srcs


# ── 2.1 工具声明 ──────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class ToolDecl:
    file: str                      # `app/tools/xxx.py`
    name: str
    read_only: bool
    required_permissions: tuple[str, ...]
    c_end_reachable: bool
    declared_allowed_roles: tuple[str, ...] | None   # None = 类体未声明（吃 BaseTool 默认值）
    destructive: bool
    description: str
    #: 只读 action 集（`READ_ONLY_ACTIONS` 模块常量或类体字面量；未声明 ⇒ 空集）。
    #: 判据 10 用它判「部分写工具的读码是否仍管辖一条真的只读路径」（issue #8618）。
    read_only_actions: frozenset[str] = frozenset()
    endpoints: tuple[tuple[str, str, str | None], ...] = ()   # (verb, 归一化路径, 生效码)


def _class_literal(node: ast.ClassDef, attr: str):
    """类体里 `attr = <literal>` 的值（未声明 ⇒ None；非字面量 ⇒ None 并由自检报出）。"""
    for st in node.body:
        if (
            isinstance(st, ast.Assign)
            and len(st.targets) == 1
            and isinstance(st.targets[0], ast.Name)
            and st.targets[0].id == attr
        ):
            try:
                return ast.literal_eval(st.value)
            except ValueError:
                return None
    return None


def _declares(node: ast.ClassDef, attr: str) -> bool:
    return any(
        isinstance(st, ast.Assign)
        and len(st.targets) == 1
        and isinstance(st.targets[0], ast.Name)
        and st.targets[0].id == attr
        for st in node.body
    )


def _module_const(tree: ast.Module, name: str):
    """模块级常量字面量（`READ_ONLY_ACTIONS = frozenset({...})`）⇒ 值；取不到 ⇒ None。"""
    for st in tree.body:
        if (isinstance(st, ast.Assign) and len(st.targets) == 1
                and isinstance(st.targets[0], ast.Name) and st.targets[0].id == name):
            try:
                return ast.literal_eval(st.value)
            except ValueError:
                # `frozenset({...})`：取调用参数里的字面量集合
                if isinstance(st.value, ast.Call) and st.value.args:
                    try:
                        return ast.literal_eval(st.value.args[0])
                    except ValueError:
                        return None
    return None


def parse_tools(sources: dict[str, str]) -> tuple[ToolDecl, ...]:
    """S1：`app/tools/*.py` 里每个 `name = "..."` 的工具类声明。"""
    out: list[ToolDecl] = []
    for key, text in sorted(sources.items()):
        if not key.startswith("tool:"):
            continue
        tree = ast.parse(text)
        for node in ast.walk(tree):
            if not isinstance(node, ast.ClassDef):
                continue
            name = _class_literal(node, "name")
            if not isinstance(name, str):
                continue
            ro = _class_literal(node, "read_only")
            rp = _class_literal(node, "required_permissions")
            ar = _class_literal(node, "allowed_roles")
            # `read_only_actions`：类体字面量，或类体引用模块常量（如 `READ_ONLY_ACTIONS`）
            roa = _class_literal(node, "read_only_actions")
            if roa is None:
                for st in node.body:
                    if (isinstance(st, ast.Assign) and len(st.targets) == 1
                            and isinstance(st.targets[0], ast.Name)
                            and st.targets[0].id == "read_only_actions"
                            and isinstance(st.value, ast.Name)):
                        roa = _module_const(tree, st.value.id)
            out.append(
                ToolDecl(
                    file=f"app/tools/{key.split(':', 1)[1]}",
                    name=name,
                    read_only=True if ro is None else bool(ro),
                    required_permissions=tuple(rp or ()),
                    c_end_reachable=bool(_class_literal(node, "c_end_reachable") or False),
                    declared_allowed_roles=None if ar is None else tuple(ar),
                    destructive=bool(_class_literal(node, "destructive") or False),
                    description=str(_class_literal(node, "description") or ""),
                    read_only_actions=frozenset(
                        str(a) for a in (roa or ()) if isinstance(a, str)
                    ),
                )
            )
    assert out, "工具解析出 0 个声明 ⇒ 判据会空跑（fail-closed）"
    return tuple(out)


# ── 2.2 端点生效码（复用共用归属机具）─────────────────────────────────────────


def _java_sources_from(sources: dict[str, str]) -> dict[str, str]:
    """把守卫的源码表投影成共用机具要的 {相对 java 根: 源码} 形态。

    为什么必须这样做（而不是让机具读磁盘）：注入式红证改的是**内存里的源码文本**，
    若端点解析仍读磁盘 ⇒ Java 侧的任何注入都不会改变判据输入 ⇒ 判据永远不变红（空断言）。
    实测踩过：`⑨ 删掉一个 @RequirePermission` 注入后判据 8 纹丝不动。
    """
    out: dict[str, str] = {}
    for key, text in sources.items():
        if key.startswith("java:controller/"):
            out[f"com/migao/admin/controller/{key.split('/', 1)[1]}"] = text
        elif key.startswith("java:service/"):
            out[f"com/migao/admin/service/{key.split('/', 1)[1]}"] = text
    return out


def _endpoint_index(sources: dict[str, str]):
    return ATTR.JavaEndpointIndex(java_sources=_java_sources_from(sources))


def endpoints_by_tool(index) -> dict[str, tuple[tuple[str, str, str | None], ...]]:
    """S1×S2：每个工具文件的 HTTP 调用点 → 目标端点的**生效**权限码（含**在飞端点**登记）。"""
    out: dict[str, list[tuple[str, str, str | None]]] = {}
    for call in ATTR.tool_calls():
        eps = index.lookup(call.method, call.endpoint)
        for ep in eps:
            out.setdefault(call.file, []).append((call.method, ep.path, ep.permission))
        if not eps:
            # 契约先行（issue #5314）：Agent 侧按冻结契约先编码、服务端由另一个包并行实现
            # ⇒ 端点暂时在 admin-api 里查不到。**必须**显式登记后才按契约码参与对账
            # （否则本工具会被判据 1 读成「纯本地工具」、判据 2 拿空集比 codes ⇒ 两条红，
            #   而它们与真漂移长得一模一样）；未登记 ⇒ 一律照旧红（判据 1/2 不静默放行）。
            pending = PENDING_ENDPOINTS.get(f"{call.file}|{call.method} {call.endpoint}")
            if pending:
                out.setdefault(call.file, []).append(
                    (call.method, call.endpoint, pending.get("code"))
                )
    return {k: tuple(sorted(set(v))) for k, v in out.items()}


# ── 2.3 菜单来源（三处现役 + 第四处已删的登记） ──────────────────────────────────────────────────────────


@dataclass(frozen=True)
class MenuTsNode:
    """`config/menu.ts` 的一个节点（判据 3 只用 `name`/`code`；判据 12 还要 `path`）。"""

    key: str
    name: str
    path: str | None
    code: str | None


def parse_menu_ts_nodes(text: str) -> tuple[MenuTsNode, ...]:
    """`frontend/admin-web/src/config/menu.ts` 的**节点表** —— 本文件里 menu.ts 的**唯一**解析。

    🔴 issue #5675：判据 12 要按 `path` 锚「该页第一屏读端点」⇒ 把旧的 `_iter_menu_ts`
    （只产出 `name → code`）就地扩成结构化节点表，`_iter_menu_ts` 改为它的**投影**。
    **不另起第二个 menu.ts 解析器**（同一份文件被多处各解析一遍是 issue #3570 的教训）。

    切分口径与旧版**逐字一致**（以 `key:` 为分隔，chunk 内取 `name` / `path` / `permissionCode`）
    ⇒ 组头（无 `path`）照旧解析出来、`parse_menus` 的读数一字不变。
    """
    keys = list(re.finditer(r"key:\s*'([^']+)'", text))
    out: list[MenuTsNode] = []
    for i, m in enumerate(keys):
        end = keys[i + 1].start() if i + 1 < len(keys) else len(text)
        chunk = text[m.end():end]
        nm = re.search(r"name:\s*'([^']+)'", chunk)
        if not nm:
            continue
        pm = re.search(r"path:\s*'([^']+)'", chunk)
        cm = re.search(r"permissionCode:\s*'([^']+)'", chunk)
        out.append(
            MenuTsNode(
                key=m.group(1),
                name=nm.group(1),
                path=pm.group(1) if pm else None,
                code=cm.group(1) if cm else None,
            )
        )
    return tuple(out)


def _iter_menu_ts(text: str):
    """`frontend/admin-web/src/config/menu.ts`：`key` → 其后的 `name` / `permissionCode`。

    （判据 3 的投影 —— 与判据 12 共用 `parse_menu_ts_nodes`，**不是**第二份解析。）
    """
    for node in parse_menu_ts_nodes(text):
        yield node.name, node.code


def _iter_menu_controller(text: str):
    """`MenuController.MENU_TREE`：`MenuNode("<code>", "<label>")` 声明 → 变量表。"""
    decls = re.findall(r'MenuNode\s+(\w+)\s*=\s*new MenuNode\("([^"]*)",\s*"([^"]*)"\)', text)
    for _var, code, label in decls:
        yield label, (code or None)


def _iter_menu_auth(text: str):
    """`AuthService.buildMenusByPermissions`：`permissions.contains("code")` + `menuItem(key, name, path)`。"""
    # RBAC v2（#10023）：条件可以是 `permissions.contains("order:view") || permissions.contains("order:list")`
    # （新码 + 旧码兼容）⇒ 允许 `|| permissions.contains("...")` 链，取**第一个**码为节点码。
    pattern = re.compile(
        r'permissions\.contains\("([^"]+)"\)(?:\s*\|\|\s*permissions\.contains\("[^"]+"\))*\)\s*\{\s*\n\s*\w+\.add\(\s*menuItem\("([^"]+)",\s*"([^"]+)"'
    )
    for m in pattern.finditer(text):
        yield m.group(3), m.group(1)


def _iter_menu_user(text: str):
    """`UserController.generateMenus`（**第四处**，5 节点遗留树）：`.key(...)` + `.name(...)`。

    ⚠️ 该对象已于 issue #5236 **整段删除** ⇒ 本迭代器在**方法不存在**时返回空（而非抛错），
    但空表**不是**无条件放行：前提由 `fourth_menu_source_symbols` 判（代码面确实无被删符号），
    见 `parse_menus`。对象回来时它必须仍能解析出节点 —— 否则「空表」会把回归读成缺席。
    """
    pattern = re.compile(
        r'permissions\.contains\("([^"]+)"\)\)\s*\{\s*\n\s*menus\.add\([^;]*?\.key\("([^"]+)"\)\s*\n\s*\.name\("([^"]+)"\)',
        re.S,
    )
    for m in pattern.finditer(text):
        yield m.group(3), m.group(1)


#: 第四处菜单源的**被删符号**（issue #5236 整段删除后，只允许出现在**注释**里 ——
#: 删除落码时写入的决策记录 javadoc 必然点名它们）。口径与
#: `tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py` 的
#: 「不得再长出第四处独立菜单表」一致（`\bgenerateMenus\b` + `MenuItem`）：那边判它不得长回来，
#: 这边还要判「它不在时解析器不许瞎」。
_FOURTH_MENU_SOURCE_RE = re.compile(r"\bgenerateMenus\b|MenuItem")


def fourth_menu_source_symbols(text: str) -> list[str]:
    """`UserController` **代码面**（剥注释后）残留的被删符号；空表 = 第四处菜单源确实不在。

    🔴 必须剥注释（`ATTR._strip_java_comments`）：扫原文会把判据**永久喂红** —— migao-dev-flow
    §17.3「判据被自己的文案喂红」，同族实证见
    `tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py` 的 `_strip_java_comments`。
    """
    return sorted(set(_FOURTH_MENU_SOURCE_RE.findall(ATTR._strip_java_comments(text))))


MENU_SOURCES = {
    "frontend": ("menu:frontend", _iter_menu_ts),
    "controller": ("menu:controller", _iter_menu_controller),
    "auth": ("menu:auth", _iter_menu_auth),
    "user": ("menu:user", _iter_menu_user),
}


def parse_menus(sources: dict[str, str]) -> dict[str, dict[str, str | None]]:
    """S3：菜单源的 `节点名 → 权限码`（无码节点值为 None）。

    ⚠️ 第四处（`menu:user`）自 issue #5236 起**已删除** ⇒ 允许解析出**空表**；另三源照旧
    fail-closed（解析出 0 个节点 = 判据空跑 ⇒ 红）。空表放行**只有一个前提**：剥注释后的代码面
    一个被删符号都没有（`fourth_menu_source_symbols`）。符号在、节点却解析出 0 个 ⇒ 照旧抛错
    —— 这就是「对象缺席不得让解析器静默恒绿」的机械形态（换名长回会被它抓住）。
    """
    out: dict[str, dict[str, str | None]] = {}
    for label, (key, it) in MENU_SOURCES.items():
        text = sources[key]
        nodes = dict(it(text))
        if not nodes:
            absent = label == "user" and not fourth_menu_source_symbols(text)
            assert absent, (
                f"菜单源 `{label}`（{key}）解析出 0 个节点 ⇒ 判据会空跑（fail-closed）"
                + (
                    f"：第四处菜单源虽已按 issue #5236 删除，但代码面仍有被删符号 "
                    f"{fourth_menu_source_symbols(text)} ⇒ 「对象在、解析器却没解析出来」不许静默"
                    if label == "user"
                    else ""
                )
            )
        out[label] = nodes
    return out


# ── 2.4 权限目录与岗位矩阵 ────────────────────────────────────────────────────

#: 权限目录行 = `{ "名称", "码", "资源", "动作", "描述" }`（五列，见 `RegistrationService` 建行处）。
#: 五个分组**全捕获**：`parse_catalog` 只取第 2 组（码），`parse_catalog_rows` 取全部。
#: 🔴 这是**同一个**正则——加捕获组不改变码列取值（`parse_catalog` 仍逐值相同），
#: 目的是让「码 → 元数据」也有**唯一一份**解析实现（issue #5699 的 P2），而不是在别处再写一个。
_CATALOG_ROW_RE = re.compile(
    r'\{\s*"([^"]*)",\s*"([^"]+)",\s*"([^"]*)",\s*"([^"]*)",\s*"([^"]*)"\s*\}'
)


def parse_catalog_rows(
    reg_text: str, perm_text: str
) -> tuple[tuple[tuple[str, str, str, str, str], ...], tuple[tuple[str, str, str, str, str], ...]]:
    """权限目录两处的**整行**读数：`(名称, 码, 资源, 动作, 描述)` 五元组序列。

    与 `parse_catalog` 是**同一份**正则、同一次扫描 —— 后者只是本函数的第 2 列投影
    （「码 → 元数据」不许有第二份解析实现）。
    """
    reg = tuple(_CATALOG_ROW_RE.findall(reg_text))
    perm = tuple(_CATALOG_ROW_RE.findall(perm_text))
    assert reg and perm, "权限目录解析出 0 条 ⇒ 判据会空跑（fail-closed）"
    return reg, perm


def parse_catalog(reg_text: str, perm_text: str) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """权限目录两处：`RegistrationService.defaultPermissions` 与 `PermissionService` 的懒补种目录。"""
    rows_reg, rows_perm = parse_catalog_rows(reg_text, perm_text)
    return tuple(row[1] for row in rows_reg), tuple(row[1] for row in rows_perm)


def _java_string_arg(body: str, callee: str) -> str:
    """Java 片段里 `callee("字面量")` 的**字面量值**（按**词法**定位；取不到 ⇒ `""`）。

    `#5323` 第 1 条：旧口径 `re.search(r'code\\("([^"]+)"\\)', body)` 在**原文**上搜 ⇒
    注释里写一行 `// .code("ghost")` 就被读成该岗位的角色码（首命中即取）。现口径 = 剥注释
    （`java_code`）+ 词法取字面量（`java_literals`）并按**前缀**归属到 `callee`。
    """
    for pos, value in java_literals(body):
        if body[:pos].rstrip().endswith(callee):
            return value
    return ""


def parse_role_descriptions(reg_text: str) -> dict[str, str]:
    """S4（描述面）：内置岗位的**描述**（`Role.builder()...description("x")`）。

    与 `parse_role_defaults` **同一份定位与词法**（先剥注释 `java_code`、再 `java_literals`
    按前缀归属到 `description(`）—— 不另写第二套解析实现（issue #3570 的教训）。
    返回 `{角色码: 描述}`；取不到描述的角色不进表（空表由调用方 fail-closed）。
    """
    code = java_code(reg_text)
    out: dict[str, str] = {}
    for var, body in dict(
        re.findall(r'Role\s+(\w+)\s*=\s*Role\.builder\(\)(.*?)\.build\(\);', code, re.S)
    ).items():
        role_code = _java_string_arg(body, "code(")
        desc = _java_string_arg(body, "description(")
        if role_code and desc:
            out[role_code] = desc
    assert len(out) >= 5, f"内置岗位描述解析出 {len(out)} 条 ⇒ 判据会空跑（fail-closed）：{sorted(out)}"
    return out


def parse_role_defaults(reg_text: str) -> dict[str, frozenset[str]]:
    """S4：内置岗位默认权限（`Role.builder()...code("x")` 变量 + `attachDefaultPermissions` 列表）。

    `#5323` 第 1 条（required 判据）：三处取值**一律先剥 Java 注释**（共享实现
    `_source_parsing.java_code`，**引号感知** ⇒ 字符串里的 `//`（`"http://x"`）不会被截断），
    再按**词法**取字面量（`java_literals`）—— 注释里写一个 `code("x")` 或 `"x"` 不再被读成声明。
    旧口径在**原文**上跑 `re.findall(r'"([^"]+)"', …)`：注释里的码被当成「真的挂了这个码」
    （假绿：漏检「该挂没挂」；兼假红：判禁用码 / 多余码时）。
    """
    code = java_code(reg_text)
    var_to_code: dict[str, str] = {}
    for var, body in dict(
        re.findall(r'Role\s+(\w+)\s*=\s*Role\.builder\(\)(.*?)\.build\(\);', code, re.S)
    ).items():
        role_code = _java_string_arg(body, "code(")
        if role_code:
            var_to_code[var] = role_code
    out: dict[str, frozenset[str]] = {}
    for m in re.finditer(
        r"attachDefaultPermissions\(tenantId,\s*(\w+),\s*(List\.of\(([^)]*)\)|permissionByCode\.keySet\(\))",
        code,
        re.S,
    ):
        var, arg, codes = m.group(1), m.group(2), m.group(3)
        role = var_to_code.get(var)
        assert role, f"`attachDefaultPermissions` 的变量 `{var}` 找不到对应角色码（解析失配 ⇒ 红）"
        if arg.startswith("permissionByCode"):
            out[role] = frozenset({"*"})       # admin 恒为全部权限
        else:
            out[role] = frozenset(value for _pos, value in java_literals(codes or ""))
    assert len(out) >= 5, f"内置岗位解析出 {len(out)} 个 ⇒ 判据会空跑（fail-closed）：{sorted(out)}"
    return out


#: 默认锚点：回退面（`RoleService`）。issue #5699 的 P2 用 `anchor=` 复用**同一个**函数去读
#: `UserService.getRolePermissions`（形态逐字相同：`case "x" -> List.of(...)`）——
#: 🔴 复用而不是另写一个：同一形态的第二次实现必然漂移（issue #3570 的教训）。
ROLE_SWITCH_ANCHOR = "getPermissionCodesForRole(String roleCode)"

#: 第二个 `switch` 副本的锚点 = **A7**（`UserService.getRolePermissions`，登录面）。
#: 它与回退面**形态逐字相同**（同一种 `case "x" -> List.of(...)`），故复用同一个解析函数。
ROLE_SWITCH_ANCHOR_USER_SERVICE = "getRolePermissions(String roleCode)"


def parse_role_fallback(role_text: str, anchor: str = ROLE_SWITCH_ANCHOR) -> dict[str, frozenset[str]]:
    """S4（回退口径）：`RoleService.getPermissionCodesForRole` 的硬编码 `case "x" -> List.of(...)`。

    口径同 `parse_role_defaults`（`#5323` 第 1 条）：先剥注释再按**词法**取字面量 ——
    注释里的 `case "x" -> List.of("y");` 不算回退分支。方法找不到 ⇒ 红（fail-closed；
    旧版这里 `find()` 返回 -1 时静默切片，会让回退表**空表恒绿**）。

    `anchor` 默认 = 回退面；传别的**同形态**方法签名即可读第二个 `switch` 副本
    （P2 用它读 `UserService.getRolePermissions`，设计真值源 §1.1 的 **A7**）。
    锚点找不到 ⇒ 红（fail-closed：锚点漂移不得退化成空表恒绿）。
    """
    code = java_code(role_text)
    start = code.find(anchor)
    assert start != -1, f"锚点方法 `{anchor}` 找不到（解析失配 ⇒ 红）"
    body = code[start:]
    out = {
        m.group(1): frozenset(value for _pos, value in java_literals(m.group(2)))
        for m in re.finditer(r'case\s+"([^"]+)"\s*->\s*List\.of\(([^;]*?)\);', body, re.S)
    }
    assert out, f"锚点 `{anchor}` 下解析出 0 个 `case` ⇒ 判据会空跑（fail-closed）"
    return out


# ── 2.5 skill 绑定（B 端 / C 端可达性的**唯一**真值源）────────────────────────


def _literal_list_at(text: str, open_idx: int) -> tuple[list[str], int] | None:
    """从 `[` 起做括号配平，返回 (字面量值, `]` 下标)。

    不能用 `\\[.*?\\n\\]` 这类正则：本仓既有**单行**列表（`SETTINGS_TOOLS = ["a", "b"]`）也有
    **多行且 `]` 不另起一行**的列表（`DATA_TOOLS = [... "interact"]`）⇒ 正则只认得其中一种，
    另一种被静默丢掉（实测：15 个 skill 只解析出 9 个 —— 少掉的正是 C 端商品/算料/知识三支）。
    """
    depth = 0
    i = open_idx
    in_str: str | None = None
    while i < len(text):
        ch = text[i]
        if in_str:
            if ch == in_str and text[i - 1] != "\\":
                in_str = None
        elif ch in "\"'":
            in_str = ch
        elif ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
            if depth == 0:
                try:
                    value = ast.literal_eval(text[open_idx: i + 1])
                except (ValueError, SyntaxError):
                    return None
                return list(value), i
        i += 1
    return None


def parse_skill_bindings(sources: dict[str, str]) -> dict[str, tuple[str, ...]]:
    """skill 名 → 工具清单（`SkillConfig(name="x")` + 同模块的 `*_TOOLS`）。"""
    out: dict[str, tuple[str, ...]] = {}
    for key, text in sources.items():
        if not key.startswith("skill:"):
            continue
        nm = re.search(r'(?:SkillConfig|create_skill_config)\(\s*\n?\s*name="([^"]+)"', text)
        tools: tuple[str, ...] = ()
        for m in re.finditer(r"^([A-Z_]+_TOOLS)\s*(?::[^=]+)?=\s*\[", text, re.M):
            parsed = _literal_list_at(text, m.end() - 1)
            if parsed and all(isinstance(x, str) for x in parsed[0]):
                tools = tuple(parsed[0])
                break
        if nm and tools:
            out[nm.group(1)] = tools
    assert len(out) >= 12, f"skill 绑定解析出 {len(out)} 个 ⇒ 判据会空跑（fail-closed）：{sorted(out)}"
    return out


#: tokenize 里「不是代码」的 token：注释是独立的 `COMMENT`；文档字符串只是**别处**的 `STRING`。
_PY_TRIVIA = frozenset(
    {tokenize.NL, tokenize.NEWLINE, tokenize.INDENT, tokenize.DEDENT, tokenize.ENDMARKER, tokenize.COMMENT}
)


def _py_tokens(text: str, where: str) -> list[tokenize.TokenInfo]:
    """Python 源码的 token 流（**不可 tokenize ⇒ 红**：fail-closed，不许静默恒绿）。"""
    try:
        return list(tokenize.generate_tokens(io.StringIO(text).readline))
    except (tokenize.TokenError, IndentationError, SyntaxError) as exc:
        raise AssertionError(f"{where} 无法 tokenize（{exc}）⇒ 解析失配 ⇒ 红（同步本判据）") from exc


def _py_string_token(tok: tokenize.TokenInfo, where: str) -> str:
    """一个 `STRING` token 的字面量值（f-string / bytes 等取不出 ⇒ 红，不静默丢）。"""
    try:
        value = ast.literal_eval(tok.string)
    except (ValueError, SyntaxError) as exc:
        raise AssertionError(f"{where} 里 `{tok.string}` 不是字符串字面量（{exc}）⇒ 解析失配 ⇒ 红") from exc
    assert isinstance(value, str), f"{where} 里 `{tok.string}` 解析出 {type(value).__name__} ⇒ 解析失配 ⇒ 红"
    return value


def _py_assigned_strings(text: str, key: str, where: str) -> list[str]:
    """Python 源码里 `key="…"` / `key=[…]` 的**真字符串字面量**（注释与文档字符串都不算）。

    issue #5272 的病灶 → 修法：旧口径在**原文**上跑 `m.group(1)` + `re.findall(r'"([^"]+)"', …)`
    ⇒ `skill_names` 附近**注释**里带双引号的 skill 名被读成「仍绑定」（与事实相反的假红：实测把
    `settings` 的工具悄悄拉进 B 端工具集 ⇒ 判据 1 报 2 条；`mibao.py` 作者只能写注释规避）。
    现口径 = 标准库 `tokenize` 按 **token** 取值：注释是独立的 `COMMENT`、文档字符串是**别处的**
    `STRING`，两者都不落在 `key` 的值里 ⇒ 「注释不是代码」由词法保证，且 `#` 出现在字符串 /
    三引号内部也不会被误切。
    ⚠️ **不要**退回 `re.sub(r"#.*", "", text)` 这类朴素剥法：字符串里的 `#` 会被一起切掉 ⇒ 新的错判。
    """
    toks = [t for t in _py_tokens(text, where) if t.type not in _PY_TRIVIA]
    for i, tok in enumerate(toks):
        if tok.type != tokenize.NAME or tok.string != key:
            continue
        tail = toks[i + 1:]
        if not tail or tail[0].string != "=":
            continue
        value = tail[1:]
        if not value:
            continue
        if value[0].type == tokenize.STRING:
            return [_py_string_token(value[0], where)]
        if value[0].string != "[":
            continue
        depth, out = 0, []
        for item in value:
            if item.type == tokenize.OP and item.string in "([{":
                depth += 1
            elif item.type == tokenize.OP and item.string in ")]}":
                depth -= 1
                if depth <= 0:
                    return out
            elif depth == 1 and item.type == tokenize.STRING:
                out.append(_py_string_token(item, where))
        return out                       # 值未闭合 ⇒ 交出已收集到的，由调用方 fail-closed
    return []


def parse_agent_skills(sources: dict[str, str], agent: str) -> tuple[frozenset[str], str | None]:
    """某人格的 `skill_names` + `fallback_skill`（**读真字符串 token**；注释/文档字符串不算绑定）。"""
    where = f"agent:{agent}"
    text = sources[where]
    names = _py_assigned_strings(text, "skill_names", where)
    assert names, f"`{agent}` 的 `skill_names` 解析失配 ⇒ 红"
    fb = _py_assigned_strings(text, "fallback_skill", where)
    return frozenset(names), (fb[0] if fb else None)


# ══════════════════════════════════════════════════════════════════════════════
# 三、核定表（**判据的唯一来源**；新增/改动必须显式落在这里 —— diff 里看得见）
# ══════════════════════════════════════════════════════════════════════════════

#: 工具 → 其对应菜单节点（**节点名逐字取自现役三处菜单源**）。
#: 取值口径（issue #5246 的裁定）：**节点的码就是该工具应当持有的码**；
#: 节点无码（全员可见）⇒ 该工具只受端点层约束。
TOOL_MENU_NODE: dict[str, str] = {
    "order_query": "订单管理",
    "order_manage": "订单管理",
    "order_create": "订单管理",
    # issue #8157：商品归因只读取订单列表读面（`order:list` = 本节点码）⇒ 登记在同一节点。
    "sales_attribution": "订单管理",
    "after_sales_manage": "售后工单",
    "customer_manage": "客户列表",
    "dashboard_stats": "经营报表",
    "finance_api": "财务对账",
    "session_manage": "在线接待",
    "employee_manage": "员工管理",
    "role_manage": "岗位权限",
    # 🔴 2026-10-09（issue #6580）：菜单项「加工项管理」「工艺配置」已**移除**（功能体并入
    # `/settings` 生产设置页内的配置域）⇒ 承载工具改登到**该页的菜单节点**「生产设置」
    # （工具与端点码一字未动 —— 登记的是「它的码属于哪个菜单节点」，不是改授权）。
    "settings_manage": "生产设置",    "notification_manage": "通知中心",
    "product_search": "商品管理",
    "product_detail": "商品管理",
    "product_manage": "商品管理",
    "product_update": "商品管理",
    "sku_update": "商品管理",
    # issue #5314：批量改价 / 批量库存调整（`product:create` = 商品列表页的写码）
    "product_batch_update": "商品管理",
    "inventory_manage": "商品管理",
    "batch_stock_query": "商品管理",
    "category_manage": "商品管理",
    "processing_item_query": "生产设置",
    "processing_item_manage": "生产设置",
    "processing_order_query": "作业单",
    "processing_order_generate": "作业单",
    "processing_order_update": "作业单",
    "production_progress_query": "作业单",
    "production_worklog_query": "作业单",
    "piecework_query": "计件工资",
    "knowledge_search": "知识库",
    # ── B 端只读模块覆盖（issue #5247）：新增只读工具 → 逐个登记「它的码属于哪个菜单节点」──
    "stock_ledger_query": "商品管理",            # product:list
    "inbound_order_query": "入库单",             # inbound:view
    "operation_catalog_query": "生产设置",   # 端点方法级 processing:manage（#5247 新增，收窄）
    # 🔴 2026-10-17（issue #7087）：「每日简报」菜单项已删除 ⇒ 本工具（码 `dashboard:view`）
    # 的锚点改钉**仍在树上的**「经营看板」节点（该码现在只由它承载，零授权 delta）。
    "briefing_query": "经营报表",                # dashboard:view
    "craft_calc_config_query": "生产设置",   # processing:manage（生产域无专属读码）
    # issue #7514：算料配置**写面**（`processing:manage` = 该页的页内写码，见 PAGE_WRITE_CODES
    # 的 `production:view` 键）⇒ 判据 3 的「写工具可持页内写码」口径成立，零授权面改动。
    "craft_calc_config_update": "生产设置",
    "processing_order_set_query": "作业单",    # processing:manage（套件读面 = 加工单读面同码，#5246 收尾）
    # 工艺配置读面聚合（issue #4923）：6 个读端点；工具声明生产域**读**码 `production:view`
    # （与「生产设置」节点同码）。⚠️ 端点侧生效码仍分三档（order:list / processing:manage /
    # production:view）⇒ 判据 2 的「工具码 ≡ 端点码」现为**具名缺口**，见 `CODE_DIVERGENCE_EXCEPTIONS`。
    "craft_config_query": "生产设置",
    # 营销海报（issue #7351）：只读，码 `product:list` 与「商品管理」节点逐字同码
    # （它读的就是商品档案；海报是商品素材的衍生，不新增页面/权限面）。
    "marketing_poster": "商品管理",
    # 商品图生成（issue #7541）：只读，码 `product:list` 与「商品管理」节点逐字同码
    # （它读的就是商品档案的主图；生成图是商品素材的衍生，不新增页面/权限面）。
    "product_image_generate": "商品管理",
}

#: 该菜单**页**允许的写码（判据 3 的「写工具可持页内写码」口径）：
#: 页面读码 → 从该页发起的写动作所用的码。
PAGE_WRITE_CODES: dict[str, frozenset[str]] = {
    "product:list": frozenset({"product:create", "product:category", "product:manage", "product:view"}),
    "product:view": frozenset({"product:manage", "product:create", "product:category", "product:list", "product:category:view"}),
    # issue #5246 第二批（用户裁定本轮一并收口）：订单/客户/财务/会话四域**拆出真写码** ——
    # 此前写动作挂在读码上（只读持有者因此拿到写能力）。写码**没有菜单节点**（按钮级），
    # 故在此登记「它属于哪个页」；判据 4 会按所属页的读码反查岗位可见性。
    "order:view": frozenset({"order:manage", "order:refund", "order:update", "order:create", "order:list"}),  # RBAC v2（#10023）：含旧码 order:list（工具过渡期仍声明它）
    "after_sales:view": frozenset({"after_sales:manage", "order:refund"}),
    "customer:view": frozenset({"customer:manage", "customer:create"}),
    "finance:view": frozenset({"finance:manage", "finance:create"}),
    "agent:session": frozenset({"agent:session:manage", "agent:session:view"}),
    "agent:session:view": frozenset({"agent:session:manage", "agent:session"}),
    # issue #5291：生产域新增**读**码 `production:view` ⇒ 本键由 `processing:manage` 改名而来
    #（节点的读码变了，页内写码不变）：该页发起的写动作仍用 `processing:manage`（加工项 CRUD）
    # 与 `processing:update`（生成/改加工单）。
    "production:view": frozenset({"processing:manage", "processing:update", "system:manage", "production:manage", "production:execute", "production:inspect"}),
    # 🔴 2026-10-09（issue #6580）：`system:manage` 并入本页写码 —— 合并后「生产设置」
    # （`/settings`）页内的**经营域**（企业信息 / AI 客服 / 工人端页面 / 通知设置）由该码把守，
    # 而页面 `gate` = 菜单节点码 = `production:view`（真实配置者 operator / product_manager 持它）。
    # ⇒ 「页内写码」这一栏必须显式登记该码：否则承载经营域的只读工具（如 `settings_manage`）
    # 会因「声明的码既不是任何菜单节点码、也不在 PAGE_WRITE_CODES 里」被判红。
    # ⚠️ 本键**不放宽**判据 4/5：`system:manage` 的持有者仍只有 admin（恒 `*`）⇒ 不新增任何可见面。
    "employee:list": frozenset({"employee:create", "employee:view", "employee:manage"}),
    "employee:view": frozenset({"employee:manage", "employee:create", "employee:list"}),
    "knowledge:view": frozenset({"knowledge:manage"}),
    "inbound:view": frozenset({"inbound:manage", "inbound:create"}),
}

#: 页内**读**码（判据 3/4 的第三个落点，issue #5291）：某个**只读子面**没有独立侧边栏节点
#: （它挂在某页之内，例如「商品分类」没有自己的菜单项、其管理入口在商品列表页里），
#: 但仍需要一个可授予的**读**码 —— 于是登记为「该页读码 → 页内读码」。
#: 与 `PAGE_WRITE_CODES` 对称：两者合起来 = 「这一页**名下**的全部码」。
#: 判据：该码必须有人用（判据 3 ②）、持它的岗位必须看得见**这一页**（判据 4）、
#: 且它必须在 `READ_CODE_ANCHORS` 里登记（判据 10）。
PAGE_READ_CODES: dict[str, frozenset[str]] = {
    # 商品分类读码：`CategoryController.getCategoryTree` + 只读工具 `category_manage`
    # （分类管理没有独立侧边栏入口 ⇒ 归属「商品列表」页）。
    "product:list": frozenset({"product:category:view"}),
    "product:view": frozenset({"product:category:view"}),
}

#: 纯本地工具（**无任何 admin-api HTTP 调用点** ⇒ 没有可对账的端点码）。
#: 与「实际解析出的无调用点工具集」必须**双向相等**（陈旧条目也红）。
LOCAL_ONLY_TOOLS: dict[str, str] = {
    # issue #5247：`validate_input` **退出本表** —— 它是写操作的前置校验，B 端只读化后
    # 已从全部 8 个 skill 解绑（绑着它就会把「skill 校验自己执行不了的写工具」重新引入，
    # 正是 A5 账本要治的形态）⇒ 它不再是「B 端可达且无调用点」的工具（C 端仍绑，见
    # `tests/test_skill_tool_reachability.py` 的 A5 域闸门）。
    "interact": "纯本地交互卡构造（confirm/choice/form 的载荷生成）：无 admin-api 调用点",
    # issue #5368 包 2（Agent 深通道）：`image_recognize` 是**纯本地**能力 ——
    # 调一次 vision 模型 + 跑 `app/vision/**` 的纯函数（识别 / 消歧 / 解读），
    # 产出「同页填充计划」交给 `chat.py` 的瞬时 SSE 事件；**没有任何 admin-api HTTP 调用点**
    # ⇒ 没有可对账的端点码（与 `interact` 同一豁免口径）。可达性只由 B 端两个 skill 的
    # 工具集决定（`product` / `order`；米宝不绑 ⇒ C 端零改动）。
    "image_recognize": "纯本地图片识别 + 同页填充计划构造（只调 vision 模型与 app/vision 纯函数）：无 admin-api 调用点",
    # issue #5989（P1 导航类指引）：`nav_guide` 的答案来自**仓内登记表**
    # `app/context/menu_navigator.py`（`config/menu.ts` 的镜像 + 显式登记的意图表）
    # ⇒ **没有任何 admin-api HTTP 调用点**，没有可对账的端点码（与 `interact` 同一豁免口径）。
    # 可达性只由 B 端 `general` 兜底 skill 的工具集决定（米宝不绑 ⇒ C 端零改动）。
    "nav_guide": "纯本地导航指引（功能 ⇄ 菜单路径 ⇄ 权限码的仓内登记表 + 会话权限裁剪）：无 admin-api 调用点",
    # issue #11079（2027-01-02）：AI 记忆对话式自助出口 —— 直接读写本服务自己的 `user_memories`
    # （tenant+user+agent_type 取执行上下文身份，模型参数改不了）；**无 admin-api HTTP 调用点**
    # ⇒ 没有可对账的端点码（与 interact / image_recognize 同一豁免口径）。
    "memory_manage": "纯本地用户记忆读写（UserMemoryManager）：无 admin-api 调用点",
}

#: 读码后缀（判据 5 的机械口径）：`模块:动作` 的动作 ∈ 这些 ⇒ 读码，其余 ⇒ 写/管理码。
READ_CODE_ACTIONS = frozenset({"view", "list", "detail", "session"})

#: 读写码冲突的**具名例外**（判据 5）：每条必须带理由 + 建议修法；条目陈旧（不再冲突）也红。
#:
#: 🔴 issue #5291（用户 2026-09-25 裁定「方案①：新增读码」）：本表**已清空** —— 原 10 条**同源**
#: （分类 / 权限目录 / 生产域三个域**没有读码** ⇒ 只读工具只能持管理码）已由「三个域各新增一个读码」
#: 根治（`product:category:view` / `system:view` / `production:view`，四处同批：三处菜单源 + 岗位矩阵，
#: 读端点与只读工具同批迁移）。逐条处置见 issue #5291 与本次 PR body。
#:
#: **只许缩短的靶子** = 下面那个上限（条数**现取** ⇒ 表一变长就红，抬高上限必须在 diff 里显式改这一行）。
READ_WRITE_EXCEPTIONS: dict[str, str] = {}

#: `READ_WRITE_EXCEPTIONS` 的**条数上限**（判据 5 的台账面）：issue #5291 清空后为 **0**。
#: 设计口径（migao-dev-flow §23 G1「豁免台账只许缩短、条数现取、命中数涨跌都红」）：
#: 例外表是**燃尽靶子**而不是垃圾场 —— 新增一条必须在同一 diff 里抬高本上限并写明理由（评审可见）。
READ_WRITE_EXCEPTIONS_CEILING = 0

#: **「工具码 ≠ 端点生效码」的具名登记**（判据 2 的**有意保留**出口；issue #4923 新增）。
#:
#: 判据 2 的原口径是 `set(工具声明码) == set(端点生效码)` —— 它成立的前提是「一把工具的所有端点
#: **同码**」。当一个工具同时消费**跨码端点**时，该等式**结构性不可能成立**（除非工具持多个码 =
#: 把写码塞进只读工具的声明面，那是判据 5 要治的粒度债）⇒ 必须有**具名出口**，否则只剩两条坏路：
#: ① 静默放宽等式（判据失去判别力）；② 为了凑等式去改端点授权面（授权变更，且会改掉岗位集合）。
#:
#: 形态与 `READ_WRITE_EXCEPTIONS` / `MENU_READ_PARITY_RESIDUALS` 同族（本仓既有的「有意保留 +
#: 具名 + 归因」口径，见 `frontend/admin-web/src/config/menu.ts` 的 #5699 P4 段：**零 delta 的才
#: 收敛；会改变岗位集合的 ⇒ 具名登记、有意保留**）：
#:   · **未登记的分歧 ⇒ 判据 2 红**（沉默分歧照旧不许）；
#:   · **陈旧登记 ⇒ 判据 2 红**（分歧消失/形态变了而条目还在 ⇒ 逼后来者销账，台账**只许缩短**）；
#:   · **条数上限当场现取**（下面一行）—— 加条目必须在同一 diff 里改它（评审可见）。
#:
#: 每条字段（缺任一 ⇒ 判据 2 红）：
#:   `code`（工具声明的码）· `diverges`（与声明码不同的端点路径，定界）· `live`（那些端点**现取**的
#:   生效码，逐值冻结 ⇒ 端点侧一改就红）· `why`（为什么现在不动）· `where`（去向）。
CODE_DIVERGENCE_EXCEPTIONS: dict[str, dict[str, object]] = {
    # RBAC v2（#10023）P1c：菜单/端点先切 order:view，工具仍声明旧码 order:list —— 工具权限是 any，
    # 旧码用户照旧可用；新码用户要等 P4 翻种子时把工具一并切到 order:view（届时删本条）。
    # ── issue #8618（2026-11-04，B 端工具缺口接回）：第四条／第五条 ─────────────────
    # 形态 = 「工具**必须**声明入口码，而它的端点在别的域」的既有结构性分歧（与上一条同族），
    # 不是新口径。两条都写清 why/where 与**重启条件**（陈旧即红，由 `_divergence_ledger_problems` 判）。
    "processing_item_manage": {
        "code": "processing:manage",
        "diverges": [
            "/api/admin/processing-categories",
            "/api/admin/processing-items/{}",
        ],
        "live": {
            "/api/admin/processing-categories": "production:view",
            "/api/admin/processing-items/{}": "production:view",
        },
        "why": (
            "issue #8618（B 端工具缺口接回）：`processing_item_manage` 接回 B 端后暴露了它的既有事实 —— "
            "**读端点挂 `production:view`、写端点挂 `processing:manage`**（`ProcessingItemController` / "
            "`ProcessingCategoryController` 是**类级** `@RequirePermission(\"processing:manage\")`，"
            "而 GET 的读面在 #5291 之后挂到了生产读码）。工具只能声明一个入口码：声明读码会让"
            "「新增加工项」的持码人（`product_manager` 持 `processing:manage`）进不了工具；"
            "声明写码则与 GET 的读码不等 —— 两条路都改授权面，属需人工裁定的五类，本单不做。"
            "🔴 **为什么不构成越权**：工具声明的是**入口码**（它属于哪类操作面），不是数据面授权 —— "
            "每个端点仍由 admin-api 自己的 `@RequirePermission` 逐面把关；缺码 ⇒ 403 ⇒ 工具 "
            "fail-closed 并把 admin-api 的拒绝如实转述。"
        ),
        "where": (
            "工具声明 `processing:manage`（写面 / 管理码，与「加工项与加工费」后台页的写操作同码）；"
            "`GET /api/admin/processing-items/{}` 与 `GET /api/admin/processing-categories` 生效码 "
            "`production:view`。两侧**本单零改动**（未碰任何 `@RequirePermission`）。"
            "**重启条件** = 若将来由人工裁定「加工项读面应归并到 `processing:manage`」（或反方向），"
            "则本条目**改判或删除**（陈旧即红）；届时同批要改的是控制器注解 + 工具声明 + 岗位目录三处。"
            "判据 = `tests/unit_ci_workflows/test_agent_permission_parity.py` 的判据 2。"
        ),
    },
    "craft_config_query": {
        "code": "production:view",
        "diverges": [
            "/api/admin/production/routing-gaps",
            "/api/admin/production/route-signals",
            "/api/admin/production/orders/routing-anomalies",
            "/api/admin/production/stuck-points",
        ],
        "live": {
            "/api/admin/production/routing-gaps": "order:list",
            "/api/admin/production/route-signals": "order:list",
            "/api/admin/production/orders/routing-anomalies": "processing:manage",
            "/api/admin/production/stuck-points": "order:list",
        },
        "why": (
            "issue #4923：本工具（只读，声明生产域**读**码 `production:view`）消费 6 个读端点，"
            "其中 4 个的**生效码**不是读码 —— `routing-gaps`/`route-signals`/`stuck-points` 落"
            "`ProductionController` 的**类级** `order:list`（无方法级注解），"
            "`orders/routing-anomalies` 挂方法级**写码** `processing:manage`。"
            "收敛到 `production:view` 会**收窄** {customer_service, finance, sales}（他们持 "
            "`order:list`、不持生产读码）；`stuck-points` 另有跨页硬理由："
            "`frontend/admin-web/src/app/(dashboard)/processing-orders/[id]/production/page.tsx` "
            "（端点口径 `order:list`）也在调它 ⇒ 收敛会让客服/销售/财务在该页 403（页面残缺）。"
            "**零 delta 的只有 `orders/routing-anomalies`**（`processing:manage` 与 "
            "`production:view` 的持有岗位集合逐值相同 = {operator, product_manager}）"
            "—— 但它是一个 GET 挂写码的**既有**粒度缺陷，收敛仍属授权面改动，本单不动。"
        ),
        "where": (
            "**本单不改任何权限面**（`ProductionController` 零改动）⇒ 工具声明的读码 ≠ 4 个端点的"
            "既有码，是**接受的缺口**。重启条件 = 生产域读码收敛单落地（届时按语义改判本条目："
            "零 delta 的 `orders/routing-anomalies` 先收敛，`order:list` 那三个要么同批收敛、"
            "要么按 #5699 P4 的口径继续具名保留）；收口后本条目必须**删除**（陈旧即红）。"
        ),
    },
    # ── issue #7514（第三条；上限同批显式 2 → 3）────────────────────────────────
    # 「**写工具**的读前校验与写面同路径、但生效码不同」——`GET` 按 issue #5291 挂方法级
    # **读**码 `production:view`，`PUT` 仍是类级**写**码 `processing:manage`。
    # 这不是漂移，是**读写分码**的必然结果：本工具既要取「改前真值」（读面，只读权限即可）
    # 又要写回（写面）。
    "craft_calc_config_update": {
        "code": "processing:manage",
        "diverges": ["/api/admin/production/craft-calc-config"],
        "live": {"/api/admin/production/craft-calc-config": "production:view"},
        "why": (
            "issue #7514：算料配置的写面必须「先 GET 取当前真值 → 逐键核对 before → 整体 PUT」"
            "（`PUT` 是 upsert + 全量替换，少带一个键就等于把它清空）。GET 与 PUT 是**同一路径"
            "不同方法**、生效码不同：`CraftCalcConfigController.get` 挂方法级读码 "
            "`production:view`（issue #5291），`put` 走类级写码 `processing:manage`。"
            "工具声明写面码（A 档可逆写的写权限口径），工具层 `check_permission` 只放行持 "
            "`processing:manage` 的岗位 = {operator, product_manager}（⊂ 持 `production:view` 的"
            "岗位集合）⇒ **零授权面放宽**；读前校验那一步由端点侧读码在服务端再兜一次。"
        ),
        "where": (
            "**本单不改任何权限面**（`CraftCalcConfigController` 零改动）⇒ 工具声明的写码 ≠ GET 的"
            "既有读码，是**接受的缺口**。重启条件 = 该控制器读写面收敛到同一码（届时按语义改判本条："
            "若读面回到 `processing:manage`，`diverges` 变空 ⇒ 本条目**必须删除**，陈旧即红）；"
            "若将来把写面拆出独立写码，也在同一次改动里改判本条目。"
        ),
    },
    # ── issue #5980（第二条；上限同批显式 1 → 2）────────────────────────────────
    # 「同一条 API 被**两个守卫码不同的页面/消费者**共用」——这是**结构事实**，不是漂移：
    # `GET /api/admin/roles/all` 的唯一前端调用方是「员工管理」页岗位下拉
    # （该页守卫码 `employee:list`），而生意管家 `role_manage` 工具（挂「岗位权限」页、声明
    # `system:view`）也消费它 —— 两个消费者对同一端点各有**正确但不同**的最小码。
    # 收敛到任意一侧都会**弄坏另一侧的既有功能**。
    "role_manage": {
        "code": "system:view",
        "diverges": ["/api/admin/roles/all"],
        "live": {
            "/api/admin/roles/all": "employee:view",
        },
        "why": (
            "issue #5980：`GET /api/admin/roles/all` 在修前**无任何 `@RequirePermission`**"
            "（`docs/wiki/RBAC.md` 的「放行策略现状」分支 ③ ⇒ 对全部商户员工开放，含 0 权限岗位）。"
            "逐调用方核对后取**覆盖面最小但足够**的既有读码 `employee:list`：唯一调用方是"
            "`frontend/admin-web/src/lib/api.ts` 的 `employeeApi.loadPositions()`（「员工管理」页的岗位下拉），"
            "而该页的节点码 / 路由守卫码本来就是 `employee:list` ⇒ **岗位下拉零回归**。"
            "收敛到 `system:view` 会让**运营**（持 `employee:list`、不持 `system:view`）的岗位下拉变空"
            "—— 那正是 issue #5980 要避免的功能故障。工具侧声明的是「岗位权限」页读码 `system:view`"
            "（`TOOL_MENU_NODE['role_manage'] = 岗位权限`，判据 3 要求工具至少持本页读码），"
            "而本端点的正确守卫码由**另一个页面**（员工管理页）决定 ⇒ 工具的码集"
            "`{system:view}` 与端点码 `{employee:list}` 结构性不等（同一条 API 被两个守卫码不同的页面共用）。"
            "⚠️ 同批修正：`GET /api/admin/roles` 与 `/roles/{id}` 取 `system:view`"
            "（它们是「岗位权限」页的第一屏读端点，节点码 = `system:view`）⇒ 与工具**同码**、不在本条目里。"
        ),
        "where": (
            "`/api/admin/roles/all` 的生效码 = `employee:list`（本单落地），工具声明 `system:view`；"
            "**重启条件** = 若将来把「员工管理」页的岗位下拉改为走一个**专用**岗位目录读端点"
            "（只服务该页、只要求 `employee:list`），则本条目应改为「工具码 ≡ 端点码」并**删除**"
            "（陈旧即红）。判据 = `tests/unit_ci_workflows/test_agent_permission_parity.py` 的判据 2。"
        ),
    },
    # ── issue #6217（第三条；上限同批显式 2 → 3）────────────────────────────────
    # **跨域具名视图**固有的形态：一个视图要横跨**三个权限面**（客户 / 订单 / 售后），
    # 而仓内**没有任何一个码**同时覆盖这三面 ⇒ 工具声明的「入口码」必然 ≠ 其中两个端点的生效码。
    "customer_manage": {
        # 🔴 issue #8618：接回 `update` 后**入口码 = 读码 ∪ 写码**（粗筛并集，进入工具后按
        # action 逐端点复检）⇒ 登记为 `codes`（多个入口码）。写码 `customer:create` 的依据 =
        # `PUT /api/admin/customers/{id}` 的 `@RequirePermission`。
        "codes": ["customer:view", "customer:manage"],
        "diverges": ["/api/admin/after-sales", "/api/admin/orders"],
        "live": {
            "/api/admin/after-sales": "after_sales:view",
            "/api/admin/orders": "order:view",
        },
        "why": (
            "issue #6217（族 3 包 4 / V1：客户价值分层 / 流失预警视图）：新增的"
            " `customer_manage(action=\"value_view\")` 要横跨**三个权限面**才能回答"
            "「哪些老客户最近不下单了 / 谁最值得维护」—— 客户档案（`customer:view`）+ 订单"
            "（`order:list`）+ 售后工单（`after_sales:view`）。"
            "**为什么不能收敛**：① 收敛到**联合**（工具声明三个码）会**收窄**既有能力 ——"
            " `customer_manage` 的其余四个只读 action（list / detail / list_tags / profile_view）"
            " 目前只需 `customer:view`，要求联合码等于把客户列表从「只持客户读码」的岗位"
            "（客服 / 销售）手里拿走：那是**授权面改动**，属需人工裁定的五类之一，本单不做；"
            "② 收敛到其中**任一个**（如 `order:list`）是同一收窄的另一条路（客户列表反而要订单码）；"
            "③ 把三个码塞进 `required_permissions` 还会让 `customer_manage` 与「客户管理」菜单节点"
            " 的码不再一致（判据 3 的锚定关系被破坏）。"
            "🔴 **为什么这不构成越权**：工具声明的码是**入口码**（它属于哪个页面），不是数据面授权 ——"
            " `_value_view` 的三条取数各自带**调用方自己的** tenant/user 令牌走 admin-api，"
            " 每个端点仍由 `@RequirePermission` 逐面把关；缺任一码 ⇒ 该面 403 ⇒ 工具**fail-closed**"
            "（`cross_domain_fetch_failed`）并在消息里**点名**缺哪个码（判据 ="
            " `backend/ai-agent-service/tests/test_customer_manage.py::TestCustomerValueAction`"
            " 的 `test_any_face_failure_is_fail_closed_and_names_the_permission`，三面各注入一次）。"
            " ⇒ 「只持 `customer:view` 的人能拿到订单/售后数据」这条路径**不存在**。"
        ),
        "where": (
            "工具声明 `customer:view`（客户域读码，与「客户管理」菜单节点同码）；"
            "`/api/admin/orders` 生效码 `order:list`、`/api/admin/after-sales` 生效码 `after_sales:view`"
            " —— 两侧**本单零改动**（未碰任何 `@RequirePermission`）。"
            "**重启条件** = 若将来由人工裁定「跨域视图应有自己的联合权限面」（例如为族 3 的跨域视图"
            "设计一个 `cross_domain:view` 之类的码，或裁定 value_view 必须要求联合码），则本条目"
            "**改判或删除**（陈旧即红）；届时同批要改的是工具声明 + 菜单节点锚定 + 岗位目录三处。"
            "判据 = `tests/unit_ci_workflows/test_agent_permission_parity.py` 的判据 2。"
        ),
    },
}

#: `CODE_DIVERGENCE_EXCEPTIONS` 的**条数上限**（**现取** ⇒ 加条目必须在同一 diff 里改这一行）。
#: issue #5980：1 → 2（新增 `role_manage` 那条；上限本身就是「例外表只许缩短」的闸门）。
#: issue #6217：2 → 3（新增 `customer_manage` 那条 —— 跨域视图横跨三个权限面，仓内无单码可覆盖）。
#: issue #7514：3 → 4（新增 `craft_calc_config_update` 那条 —— 写工具的「读前校验 + 写面」
#: 同路径不同方法、读写分码，工具声明写面码后与 GET 的读码结构性不等）。
#: 🔴 issue #8618（2026-11-04）：4 → **5**。新增两条**结构性**分歧（都因「容量收窄/接回写面」而
#: 必然出现，且都属「工具声明的入口码 ≠ 全部端点生效码」的既有形态）：
#:   · `customer_manage` —— 接回写 action 后，**入口码**要同时含读码 `customer:view` 与写码
#:     `customer:create`（`PUT /api/admin/customers/{id}` 的生效码），故与「读面 + 跨域取数面」
#:     的生效码集合不再相等（跨域面本就已登记在 `CODS` 表里）；
#:   · `processing_item_manage` —— 接回 B 端后暴露了它的**读端点为 `production:view`**、写端点
#:     为 `processing:manage`（类级注解）这一既有事实：工具只能声明一个入口码。
#: 两条都在下面 `CODE_DIVERGENCE_EXCEPTIONS` 里逐条登记了 why/where 与重启条件。
CODE_DIVERGENCE_EXCEPTIONS_CEILING = 5

#: **在飞端点**的显式登记（判据 1/2 的补集；issue #5314）。
#:
#: 病根：`endpoints_by_tool` 只收录**能在 admin-api 源码里查到**的端点。契约先行
#: （Agent 侧按冻结契约先编码、服务端由另一个包并行实现）时工具会暂时「一个端点都查不到」
#: ⇒ 判据 1 把它读成**纯本地工具**（`LOCAL_ONLY_TOOLS` 双向核对 ⇒ 红）、判据 2 拿空集比
#: `required_permissions`（⇒ 红）。这两条红**不是漂移**，是"服务端还没合入"——
#: 但它与真漂移长得一模一样，故必须**显式登记**（未登记 ⇒ 一律照旧红，不静默放行）。
#:
#: 纪律（与 `backend/ai-agent-service/tests/test_tool_payload_backend_contract.py` 的
#: `ENDPOINT_ALLOWLIST` 同族，逐条带 reason + owner + issue）：
#: **端点一旦在 admin-api 里落地 ⇒ 本条目变陈旧 ⇒ 判据 8 红**，逼承接包删掉它
#: （白名单即工作清单，不允许变成垃圾场）。
PENDING_ENDPOINTS: dict[str, dict[str, str]] = {
    # 当前为空：issue #5314 的两侧都已在 main 上（服务端端点由 #5339 合入
    # `AgentBatchController`，类级 `@RequirePermission("product:create")`）⇒ 三条在飞登记
    # 按本表纪律**已删除**（陈旧条目会被判据 8 判红），判据回到「拿真实端点的生效码对账」。
    # 留档（#5314，2026-09-24）：曾临时登记 `POST /api/admin/agent/batches` 与
    # `.../{}/execute`、`.../{}/revert` 三条（契约先行期，Agent 侧先编码、服务端未合入）。
}

#: 未注解端点的**显式登记**（判据 8；键 = `verb 归一化路径` 或 `verb /前缀*`）。
#: 口径 = `docs/wiki/RBAC.md` 的「权限注解面审计（issue #4727）」逐条结论：该放行的**登记为有意放行**。
UNANNOTATED_ENDPOINTS: dict[str, str] = {
    "GET /api/auth/*": "公开登录/OAuth/refresh（`permitAll`）+ 自助 me（#4727 第 8 行：加码 = 线上故障）",
    "POST /api/auth/*": "同上（登录/短信/绑定手机号/注册）",
    "GET /api/super-admin/*": "超管面不在 `/api/admin/**`，已由 `checkSuperAdminPermission()` 显式校验 `super_admin`",
    "PUT /api/super-admin/*": "同上",
    "GET /api/admin/menus": "静态权限目录常量；「员工管理」页的勾选树依赖它（#4727 第 6 行）",
    "GET /api/admin/user/info": "自助首屏：只返回当前用户自己的角色/权限/菜单（#4727 第 7 行）",
    # issue #5980：`GET /api/admin/roles` · `/roles/all` · `/roles/{id}` **三条已从本表删除**
    # （它们不再是「未注解端点」）—— 本守卫的「陈旧登记必须删除」面要求如此。
    # 其中 `/roles`·`/roles/all` 与生意管家 `role_manage` 工具的跨码关系具名登记在
    # `CODE_DIVERGENCE_EXCEPTIONS['role_manage']`（那才是它们现在的正确登记处）。
    "PUT /api/admin/settings/password": "自助改密：只改当前认证用户自己的密码（#4727 部分覆盖表）",
    # issue #6951：**版本探针**——`GET /api/version`（`VersionController`）是部署腿的**只读、无鉴权**读面
    # （探针没有凭据；它要能被**未鉴权**的探针读到，与 `/actuator/health` 同级）。
    # 语义 = 「线上跑的是哪个 build」：响应体**只有** 5 个非敏感键
    # （`app`/`sha`/`tag`/`builtAt`/`servedAt`，白名单判据 = `tests/unit_ci_workflows/test_served_version_verify.py`），
    # **不含**任何租户/业务/实例数据 ⇒ 拿不到越权面（加码反而会让判据退化：401 = 探不到）。
    # ⚠️ 它**没有** `@RequirePermission`：本守卫只读注解 ⇒ 必须在此显式登记（沉默放行 = 本单要治的失效模式）。
    # 判据 = `tests/unit_ci_workflows/test_agent_permission_parity.py::test_every_judgement_is_green`。
    # issue #6951 + #7373 复盘：**探针族**（`/api/version` 与 `/api/version/migrations`）—— 同源同性质：
    # 只读、无鉴权（部署后要能被**未带凭据**的探针读到；加权限码 ⇒ 探不到 ⇒ 判据退化成假绿），
    # 只回构建身份 / 迁移计数，**不含**迁移文件名、租户、业务数据、实例路径。
    # 两条共用**一条前缀登记**（不是两条）：台账只许缩短，探针族本质是一件事，不该各占一行。
    "GET /api/version*": "探针族（#6951 版本 + #7373 迁移事实）：只读、无鉴权、只回构建身份与迁移计数",
    # issue #8203（P0-03）：浏览器**错误上报**端点 `POST /api/client-errors`（`ClientErrorController`）
    # 是**刻意的公开面**：登录页崩了也要能上报（前端在故障态没有凭据）⇒ `SecurityConfig` 把它放进 `permitAll`。
    # 它**不读租户/业务数据**（只把 8 个白名单字段落**一行** SLF4J 日志，不建表不落库），
    # 且公开面三道闸缺一不可：8 KiB 体积上限（含分块无长度）/ 每 IP 30 条·分钟⁻¹ + 全局 600 / 字段白名单。
    # 加权限码 = 「白屏永远不上报」—— 正是本单要治的失效模式（沉默放行与过度加码在同一格）。
    # 判据 = 本文件 `test_every_judgement_is_green`
    #        + `backend/admin-api/src/test/java/com/migao/admin/controller/ClientErrorControllerTest.java`。
    "POST /api/client-errors": "白屏上报面：`permitAll` **有意放行**（8 KiB / 每 IP 30·分钟⁻¹ + 全局 600 / 三道去敏；不读业务数据）",
    # issue #9171：企业微信「微信客服」回调（公开面）。企业微信服务器没有登录态，
    # 准入靠 msg_signature + AES 解密 + receiveid 校验；未配置 token/aesKey ⇒ 503。
    # 不读租户/业务数据，只落 kf_inbox 并置 sync dirty；加权限码 = 平台回调全 401 = 消息全丢。
    "GET /api/kf/callback": "企微回调验证：`permitAll` 有意放行（msg_signature + receiveid；未配置 503）",
    "POST /api/kf/callback": "企微回调收件：同上（验签解密后只落 inbox，不读业务数据）",
    # issue #9181：AI/工作台 → 回复入队（内部服务面，ServiceTokenFilter 保护；
    # 无用户会话 ⇒ 不能加权限码，准入靠 X-Service-Token fail-closed）。
    "POST /api/internal/kf/reply": "内部回复入队：Service Token 保护；只入队 outbox，不直接发",
    "POST /api/internal/kf/decide": "内部介入判定：Service Token 保护；只读文本/状态，返回 decision",
    "POST /api/internal/kf/transfer": "内部转人工：Service Token 保护；建 working 会话 + trans(2)",
    "POST /api/internal/kf/end": "内部结束人工：Service Token 保护；trans(4) + 关闭当前段",
    "GET /api/admin/notifications*": "自助通知中心：收件人一律取 `SecurityContext` 当前用户（#4727 第 4 行）",
    "PUT /api/admin/notifications*": "同上（标记已读）",
    "DELETE /api/admin/notifications*": "同上（删除自己的通知）",
    # issue #6486 包 1：定时任务（用户「预约」）—— **自助语义**，与上三条同款：
    # 收件人 = 建单者自己（controller 从 SecurityContext 取，body 伪造不了）；
    # 既读不到别人的待办（RLS + 租户拦截器），也写不到别人名下 ⇒ 不影响他人 ⇒ 不加码。
    # （将来若开放「给他人设提醒」，那才是新权限面，须另案裁定。）
    "POST /api/admin/agent/scheduled-tasks*": "自助待办：建的是**自己的**提醒（#6486）",
    "GET /api/admin/agent/scheduled-tasks*": "同上（只看得到自己的待办）",
    "DELETE /api/admin/agent/scheduled-tasks*": "同上（只取消自己的待办）",
    "POST /api/admin/agent/audit-logs": "内部服务**取证上报**面：加码会让受限岗位的写操作审计被 403（#4727 第 11 行，"
                                        "取证缺口不可接受 —— 这是审计明说该放行的一条）",
    # issue #6378（2026-11-03）：`POST /api/admin/image-recognition` 与 `.../interpret` **两条已从本表删除**。
    # 它们**不是**「有意放行」：权限一直**有**，只是命令式（`PermissionInterceptor.requirePermission(...)`，
    # 一个入口覆盖 `product:create` / `order:create` 两个写码，`@RequirePermission` 表达不了分叉）
    # ⇒ 判据 8 现在认这种形态（`JavaEndpoint.checked`），两条端点不再是「没有任何校验」的端点。
    # 逐 target 的机械兜底仍在 `backend/admin-api/src/test/java/com/migao/admin/controller/`
    # 的 `ImageRecognitionControllerTest.java` / `ImageRecognitionInterpretControllerTest.java`；
    # 本守卫认的是「这里确实做了一次命令式校验」，**不判**它的码选得对不对（那是上述 Java 判据的活）。
    "GET /api/customer/*": "C 端人工会话面：不走 `/api/admin/**` 门禁，隔离靠业务层 `X-User-Id` 过滤",
    "POST /api/customer/*": "同上",
    "GET /api/worker/*": "工人端身份（#4716 设计 C11 预留）：`ADMIN_API_REJECTED_ROLES` 已把 worker 挡在 `/api/admin/**` 之外",
    "POST /api/worker/*": "同上",
    "GET /s/{}": "短链跳转（`permitAll`，无租户数据）",
    "GET /s/{}/json": "短链 JSON 解析面（issue #8196，`permitAll`）：小程序「扫普通链接二维码打开小程序」**不跟随 302** ⇒ 这一跳把短码换回 `{reportPath, token}`；响应键集**恰好**两个（不查企业编码，也不给租户 / 工人 / 订单 / 价格）⇒ 不新增任何 302 之外的数据面；旧 `GET /s/{}` 在**任何** Accept 下仍是 302（印刷品红线：已印出去的码不可重印）。判据 = backend/admin-api/src/test/java/com/migao/admin/controller/WorkerShortLinkControllerTest.java ",
    "GET /i/{}": "入库标签公开入口（issue #5052 P2，`permitAll`）：标签贴在布卷 / 塑料袋上，"
                 "纸上的码对**任何持码人等价** ⇒ 服务端 302 到落地页；**只回跳转、不泄露业务字段**"
                 "（响应体为空，`Location` 里只有落地页 + 短码 + 租户 id）。它与 `/s/{}` 是"
                 "**两个码空间**（入库标签 vs 报工短链），混用会把「扫标签」变成「进报工页」"
                 "⇒ 互斥判据见 tests/unit_ci_workflows/test_public_code_spaces_are_disjoint.py",
    "GET /s/b/{}": "整单批量裁剪码的浏览器兼容入口（issue #10453，`permitAll`）：码印在**成品帘加工单 / 面料单**上，"
                   "纸上的码对**任何**持码人等价 ⇒ 服务端 302 到报工页；走微信 `/s/` 规则下的专用子路径 `/s/b/<短码>`"
                   "（不与部位码 `/s/<短码>` 共用单段解释；旧 `/o/` 已随 issue #10397 移除）；无业务数据、查询参数恰好三个。",
    # issue #9871（生意管家打印站）：打印站面与打印页入口**刻意不走商家权限码** ——
    # 打印站没有商家登录态，凭据是「一次性配对码 / 设备 token / 一次性打印页 token」，
    # 认证都在端点内（PrintStationAgentController.requireStation / PrintStationJobService.resolvePrintPage）。
    # 管理面（/api/admin/print-stations 的配对码/撤销/任务）有 `@RequirePermission("system:manage")`；
    # 例外是下方 #10665 的租户内只读 team 面（普通员工可看），逐条登记。
    "POST /api/print-stations/pair": "打印站配对：凭一次性配对码（10 分钟）换设备 token；无商家登录态，认证在端点内（#9871）",
    "PUT /api/print-stations/agent/printers": "打印站上报本机打印机：凭设备 token（X-Print-Station-Token），认证在端点内（#9871）",
    "GET /api/print-stations/agent/stream": "打印站 SSE 长连接：凭设备 token，认证在端点内（#9871）",
    "POST /api/print-stations/agent/jobs/{}/result": "打印站回报任务进度：凭设备 token，认证在端点内（#9871）",
    # issue #10665：打印站工作台的默认出纸映射 —— 设备 token 读写自己的站点配置（认证在端点内）。
    "GET /api/print-stations/agent/defaults": "打印站读取本机默认出纸映射：凭设备 token，认证在端点内（#10665）",
    "PUT /api/print-stations/agent/defaults": "打印站保存本机默认出纸映射：凭设备 token，认证在端点内（#10665）",
    # issue #10665：租户内只读面**有意不加 system:manage** —— 普通商户员工也要能在终端查看
    # 本租户其他打印站与打印预览读取站点默认；只读 + 严格 TenantContext，不返回 token / 配对码 / 任务。
    "GET /api/admin/print-stations/team": "打印站工作台租户内只读列表：普通商户员工可看（#10665；管理面仍 system:manage）",
    "GET /api/admin/print-stations/team/{}/defaults": "打印站站点默认出纸只读：普通商户员工/打印预览可读（#10665）",
    "GET /api/print/pages/{}": "打印页入口：凭一次性打印页 token（10 分钟 / 用一次即焚）换单据描述（#9871）",
}

#: `RoleService.getPermissionCodesForRole` 里**有意保留**的历史角色（admin-api 无角色行/无种子）：
#: 它们是存量库里的岗位码，回退表保住兼容；新增任何角色都必须先落进种子矩阵，否则判据 9 红。
#: ⚠️ **`SEED_PARITY_READ_CODES` 已删**（issue #5683）：它是一张**手工维护的 5 个码**白名单，只在
#: 「种子与回退都定义了该角色」时判这 5 个码两面一致 —— 覆盖面上有两个洞：① 只管 5 个码，其余码
#: 漂移看不见；② 手工清单靠人记得往里加码。⇒ 换由**判据 14**（`problems_role_default_parity`）
#: **逐角色码穷举**承担（`回退 ⊆ 种子` 无条件 + 差异具名登记、只许缩短），无需人维护。

#: 🔴 **已整表销账**（issue #5699 的 **P6**，出口 (i)：正式定义 —— 人类 2026-09-27 裁定）：
#: `product_manager` / `knowledge_editor` 本单**进了种子矩阵**（`RegistrationService` 建 roles 行 +
#: 授默认码；存量租户由 `V137__formalize_legacy_roles.sql` 建行授权）⇒ 它们不再是「种子外的历史角色」
#: ⇒ 本表**清空**（销账，不是留两套真相）。清空后语义**更严**：任何回退里出现、种子里没有的角色码
#: 都会直接判红（判据 9 ③ 的 `if role not in LEGACY_ROLES_IN_FALLBACK` 分支）。
LEGACY_ROLES_IN_FALLBACK: dict[str, str] = {
}

#: **已知但不修**的残留（判据 8）：带理由 + 去向，禁止沉默。
REGISTERED_RESIDUALS: dict[str, dict[str, str]] = {
    "settings 域写面未注解": {
        "what": "`SettingsController` 的 `PUT /api/admin/settings` / 收款码写面 / 登录日志读面没有权限码",
        "why": "该域只有 `system:manage` 一个码（企业基础信息页），而设置读写是**全岗位自助**语义；"
               "加码会砍掉非管理员的基础设置能力 —— 属产品裁定，不在本单授权范围",
        "where": "本守卫 `UNANNOTATED_ENDPOINTS` 已逐条登记；去向：#5236 菜单/权限统一",
    },
    "通知模块无权限码": {
        "what": "`NotificationController` 六个端点里五个无码（仅 `POST` 补了 `system:manage`）",
        "why": "通知域在 admin-api 权限目录里**没有任何码**；读面是自助语义（收件人取当前用户）",
        "where": "去向：#5247（B 端通知能力下线）+ #5236；本守卫按『未覆盖模块』登记，不臆造码",
    },
    # 「生产域缺读码」**已于 issue #5291 消项**（用户 2026-09-25 裁定「方案①：新增读码」）：
    # 生产域读码 `production:view` 连同分类 / 权限目录两个读码一起落地（三处菜单源 + 岗位矩阵 +
    # 读端点 + 8 个只读工具同批迁移）⇒ 该条不再是残留，按「登记表只许缩短」从本表**删除**。
    "订单/客户/财务/会话缺写码": {
        "what": "`order_manage` / `customer_manage` / `finance_api` / `session_manage` 是写工具，"
                "但目录里对应资源只有读码（或唯一码即 `order:list` / `customer:view` / `finance:view` / `agent:session`）",
        "why": "新增写码 = 产品裁定（谁拿到该码就是一次授权变更）；本单授权范围只含两个**读**码"
               "（`after_sales:view` / `knowledge:view`）",
        "where": "见 `READ_WRITE_EXCEPTIONS` 逐条（含建议码名）；去向：#5236",
    },
    "生产池读端点仍是 processing:view（节点是 processing:manage）": {
        "what": "`ProductionPoolController` 的两个读端点（`GET /api/admin/production/pool`、`/pool/preview` 的读面）"
                "仍挂 `processing:view`，而『池看板』菜单节点是 `processing:manage`",
        "why": "与 `ProcessingOrderController` 同类（读码没有对应菜单节点）；但**没有任何 Agent 工具**"
               "调用这两个端点 ⇒ 不在本守卫判据 2/3/4 的射程内（工具侧已全部对账），"
               "改它只是端点收窄，属本单授权范围外的产品动作",
        "where": "实测（`tool_http_attribution.JavaEndpointIndex`）逐端点生效码可复算；去向：#5236",
    },
    "端点层写挂读码（非 Agent 可达）": {
        "what": "`ProductionController`（类级 `order:list` 下仍混着 `POST /orders/{}/ship`、"
                "`/instantiate`、`/operations/{}/report`、`/print` 等写端点）与 `UploadController` 的 "
                "`DELETE /files/{}`、`DELETE /upload/image`（挂 `dashboard:view`）",
        "why": "这些端点**没有任何 Agent 工具调用**（工具侧已全部对账）；订单/客户/财务/会话四域已在 "
               "issue #5246 追加单里拆出真写码（`order:update`/`order:create`/`customer:create`/"
               "`finance:create`/`agent:session:manage`），剩下这两处要么新增生产域写码/上传域码"
               "（产品裁定），要么改前端调用口径 —— 超出本单授权",
        "where": "`UNANNOTATED_ENDPOINTS` 只管「无码」；本项是「有码但码粒度错」，逐条记在这里；去向：#5236",
    },
    "craft_config_query 的端点跨码（Agent 可达）": {
        "what": "issue #4923：只读工具 `craft_config_query`（声明生产域**读**码 `production:view`）"
                "消费 6 个读端点，其中 4 个的**生效码**不是读码 —— `routing-gaps` / `route-signals` /"
                " `stuck-points` 落 `ProductionController` 的**类级** `order:list`（无方法级注解）、"
                "`orders/routing-anomalies` 挂方法级**写码** `processing:manage`",
        "why": "收敛到 `production:view` 会**收窄** {customer_service, finance, sales}（持 `order:list`、"
               "不持生产读码）；`stuck-points` 另有跨页硬理由：加工单生产明细页"
               "（`frontend/admin-web/src/app/(dashboard)/processing-orders/[id]/production/page.tsx`，"
               "端点口径 `order:list`）也在调它 ⇒ 收敛会让客服/销售/财务在该页 403。"
               "**零 delta 的只有 `orders/routing-anomalies`**（`processing:manage` 与 `production:view` "
               "的持有岗位集合逐值相同）—— 但它是 GET 挂写码的**既有**粒度缺陷，收敛仍属授权面改动",
        "where": "本条与判据 2 的具名出口**成对**：现取读数与「为什么现在不动」逐条冻结在 "
                 "`CODE_DIVERGENCE_EXCEPTIONS['craft_config_query']`（判据 2 消费它，陈旧/未登记都红）。"
                 "**本单不改权限面**；重启条件 = 生产域读码收敛单落地（届时零 delta 的先收敛，"
                 "`order:list` 那三个要么同批收敛、要么按 #5699 P4 口径继续具名保留）；去向：#4923",
    },
    "第四处菜单源（已于 #5236 删除）": {
        "what": "`UserController.generateMenus` 曾是**第四处**菜单源（5 节点遗留树：经营看板/商品管理/加工项管理/"
                "知识库管理/系统设置，粗码 `product:manage`），issue #5236 已**整段删除**（含唯一调用点与 "
                "`.menus(menus)` 构建行；端点 `GET /api/admin/user/info` 本体与 `UserInfoResponse.menus` 字段 **未动**）",
        "why": "删除取证（实测）：该表只有本类一个调用点；端点前端零调用（`frontend/admin-web/src/lib/api.ts` "
               "只调 `/api/auth/me`）；`docs/wiki/CONTRACT-LEDGER.md` 无本端点条目；测试只断言该端点状态码、"
               "0 处断言其 `menus` 内容。⇒ 「全树同构」的残留问题因此收窄为**三源之间**",
        "where": "本守卫不再把它当「登记残留」而是**双向钉住不得长回来**（判据 3 ④：符号面 + 解析面 + "
                 "结构面 `.menus(...)`）；全树同构仍不做（产品裁定）。"
                 "**残留（如实登记，不粉饰）**：三条判据看不见「换名 + 换 DTO + 且从未接回响应」的私有菜单表"
                 "（= 与任意死代码静态不可区分）—— 与 `test_menu_three_sources_are_isomorphic.py` 同口径，"
                 "登记为残留而不是假装覆盖。去向：#5236",
    },
    "MenuController 省略的节点": {
        "what": "**只剩「通知中心」**：它不在 `MenuController.MENU_TREE`（该树每个节点都必须有权限码，"
                "而通知中心是全员可见项）—— 但它在 `AuthService` 的下发面里。"
                "issue #5271 起服务端两处已镜像侧边栏（当时的 7 组；🔴 2026-10-17 issue #7087 起为"
                "**5 组 + 3 个一级项**：经营看板 / 商品管理 / 生产设置），本条残留原先列的其它节点"
                "**均已消除**",
        "why": "通知中心无权限码 ⇒ 结构上不进权限树（不是漏改）；三处菜单源（前端 / `MenuController` / "
               "`AuthService`）现已是**全树同构**，判据见 `test_menu_three_sources_are_isomorphic.py`"
               "（#5271 升级）；第四处源已于 issue #5236 **整段删除**（本单，不再是待统一的残留）",
        "where": "交集覆盖度由 `problems_menu_parity` 的 `CROSS_CHECKED_FLOOR` 自检；去向：#5236",
    },
    # 「权限码零消费」**已于 issue #7276 + #7282 消项**（2026-10-18）：
    #   · `order:detail` —— **接线**（订单详情 / 发货两条读面收码 + 页面拒绝态）；
    #   · `product:manage` —— **删码**（用户 2026-10-18 裁定「可以删」，迁移 V168 删库存量行与快照成员）。
    # 按「登记表只许缩短」从本表**删除**该条；这一类从此由**机械判据**兜住（不再是散文台账）：
    # `tests/unit_ci_workflows/test_rbac_derived_pages.py`
    # `test_every_grantable_code_has_a_server_side_enforcement_point`（可授予码必须有服务端强制点，
    # 台账 `CODE_WITHOUT_ENFORCEMENT` 现取 = 0）。
    "行为评测用例未补": {
        "what": "本单未新增/修改 `.github/cases/**` 的行为用例（如「客服经生意管家查售后不再 403」的正向对照）",
        "why": "B 端 skill 工具绑定与提示词属 #5247（在其上 rebase），行为面用例应与绑定同批落地",
        "where": "去向：#5247（input 已写进 PR 说明）",
    },
}

#: 菜单源**交集**的覆盖度下限（自检：低于它说明解析面缩小了 ⇒ 红）。
#: 实测值见 `problems_menu_parity` 的报错文案（**不写死读数**：它会随菜单重排漂移）；不写死到刚好相等，
#: 留余量 —— 但**只许上调**：改小它等于把「不检查」伪装成「检查过」。
#: （#5271 全树重排后实测 = 19：`frontend ∩ controller` 19 / `frontend ∩ auth` 13 / `menu:user` 已空）
CROSS_CHECKED_FLOOR = 8


@dataclass(frozen=True)
class World:
    """判据的全部输入（注入式红证 = 用改过的文本重建它）。"""

    tools: tuple[ToolDecl, ...]
    endpoints: dict[str, tuple[tuple[str, str, str | None], ...]]
    all_eps: dict[tuple[str, str], tuple]
    menus: dict[str, dict[str, str | None]]
    route_guard: tuple[tuple[str, str], ...]
    catalog: tuple[str, ...]
    catalog_perm_service: tuple[str, ...]
    roles: dict[str, frozenset[str]]
    role_fallback: dict[str, frozenset[str]]
    skills: dict[str, tuple[str, ...]]
    b_end_tools: frozenset[str]
    c_end_tools: frozenset[str]
    sources: dict[str, str] = field(default_factory=dict)


def build_world(sources: dict[str, str]) -> World:
    tools = parse_tools(sources)
    index = _endpoint_index(sources)
    eps = endpoints_by_tool(index)
    skills = parse_skill_bindings(sources)
    c_skill_names, c_fallback = parse_agent_skills(sources, "xiaobu")
    b_skill_names, b_fallback = parse_agent_skills(sources, "mibao")
    c_skills = set(c_skill_names) | ({c_fallback} if c_fallback else set())
    b_skills = set(b_skill_names) | ({b_fallback} if b_fallback else set())
    c_tools = {t for s in c_skills for t in skills.get(s, ())}
    b_tools = {t for s in b_skills for t in skills.get(s, ())}
    assert c_tools, "C 端工具集解析为空 ⇒ 判据会空跑（fail-closed）"
    assert b_tools, "B 端工具集解析为空 ⇒ 判据会空跑（fail-closed）"
    tools = tuple(
        ToolDecl(**{**t.__dict__, "endpoints": eps.get(t.file, ())}) for t in tools
    )
    reg_cat, perm_cat = parse_catalog(
        sources["java:service/RegistrationService.java"], sources["java:service/PermissionService.java"]
    )
    return World(
        tools=tools,
        endpoints=eps,
        all_eps=index.endpoints(),
        menus=parse_menus(sources),
        route_guard=parse_route_guard(sources["route:layout.tsx"]),
        catalog=reg_cat,
        catalog_perm_service=perm_cat,
        roles=parse_role_defaults(sources["java:service/RegistrationService.java"]),
        role_fallback=parse_role_fallback(sources["java:service/RoleService.java"]),
        skills=skills,
        b_end_tools=frozenset(b_tools),
        c_end_tools=frozenset(c_tools),
        sources=sources,
    )


def world() -> World:
    return build_world(_source_map())


def _by_name(w: World) -> dict[str, ToolDecl]:
    return {t.name: t for t in w.tools}


def _c_end_reachable(w: World) -> frozenset[str]:
    """C 端可达工具集（**推导**：米宝的 skill_names + fallback → 各自 `*_TOOLS`）。"""
    return w.c_end_tools


def _coded_b_end(w: World) -> list[ToolDecl]:
    return [t for t in w.tools if t.name in w.b_end_tools and t.required_permissions]


def _node_code(w: World, node_name: str) -> str | None:
    """节点码（以**前端侧边栏** `config/menu.ts` 为真值源；节点不存在 ⇒ KeyError 由判据报出）。"""
    return w.menus["frontend"][node_name]


def _is_read_code(code: str) -> bool:
    return code.split(":")[-1] in READ_CODE_ACTIONS


def _endpoint_patterns() -> dict[str, str]:
    return UNANNOTATED_ENDPOINTS


# ══════════════════════════════════════════════════════════════════════════════
# 四、判据（纯函数：输入 `World`，输出问题清单 —— 空 = 绿）
# ══════════════════════════════════════════════════════════════════════════════


def problems_missing_codes(w: World) -> list[str]:
    """判据 1：B 端可达的工具必须声明权限码；白名单 = 「无 admin-api 调用点」且双向相等。"""
    out: list[str] = []
    derived = {
        t.name for t in w.tools if t.name in w.b_end_tools and not t.endpoints
    }
    if derived != set(LOCAL_ONLY_TOOLS):
        out.append(
            "纯本地工具登记表与实际不符（陈旧条目 = 白名单在偷偷变长）：\n"
            f"    实际无 admin-api 调用点的 B 端工具 = {sorted(derived)}\n"
            f"    登记表 = {sorted(LOCAL_ONLY_TOOLS)}"
        )
    for t in w.tools:
        if t.name not in w.b_end_tools or t.required_permissions:
            continue
        if t.name in LOCAL_ONLY_TOOLS:
            continue
        # 🔴 **自助面的具名出口**（issue #6486 包 2）：工具**不声明码**合规 ⟺ 它调用的
        # **每一个**端点都是**已登记**的未注解端点（`UNANNOTATED_ENDPOINTS`，逐条带理由）。
        # 判据 8 已经对那张台账做**双向**对账（未登记即红 / 陈旧即红），这里**复用**同一套
        # 匹配机具（`_matches_registered`，不造第二套解析器 —— #3570 的教训）。
        # **不是放宽**：端点**未登记** ⇒ 照旧落进下面的 `out.append`；红证 ⑥ 仍有效
        # （`role_manage` 的端点带码、根本不在该台账里）。
        if t.endpoints and all(
            any(_matches_registered(f"{verb} {path}", {pat: ""}) for pat in UNANNOTATED_ENDPOINTS)
            for verb, path, _ in t.endpoints
        ):
            continue
        out.append(
            f"{t.name}（{t.file}）：B 端可达、又**有** admin-api 调用点"
            f"（{[f'{v} {p}' for v, p, _ in t.endpoints][:3]}…），却未声明 required_permissions —— "
            "加码前它靠手写角色白名单把关，必然与目录漂移（#4106 F3/F4）"
        )
    return out


def problems_endpoint_parity(w: World) -> list[str]:
    """判据 2：工具码 ≡ 它调用的每个端点生效码；未注解端点必须显式登记。"""
    out: list[str] = []
    for t in _coded_b_end(w):
        codes = set(t.required_permissions)
        effective = {p for _, _, p in t.endpoints if p}
        if codes != effective:
            # 跨码工具的**具名**出口（issue #4923）：登记了才放行，其余一律照旧红；
            # 登记项本身也参与对账（陈旧 / 现取不符 / 缺字段 ⇒ 红）—— 见 `_divergence_ledger_problems`。
            entry = CODE_DIVERGENCE_EXCEPTIONS.get(t.name)
            # 登记的入口码集合：新形态 `codes`（多个入口码，issue #8618）/ 旧形态 `code`（单码）。
            registered_codes = set(entry.get("codes") or [entry.get("code")]) if entry else set()
            registered = bool(entry) and codes == registered_codes and all(
                _divergence_entry_problems(t, entry)
            )
            if not registered:
                out.append(
                    f"{t.name}（{t.file}）：required_permissions={sorted(codes)} ≠ "
                    f"其端点生效码 {sorted(effective)}"
                    f"（端点：{sorted({f'{v} {p} → {c}' for v, p, c in t.endpoints})}）"
                    "\n      ⇒ 若这是**有意保留**（端点跨码、收敛会改岗位集合）⇒ 在 "
                    "`CODE_DIVERGENCE_EXCEPTIONS` 具名登记（含 code / diverges / live / why / where）；"
                    "否则按「工具码 ≡ 端点码」修工具或端点"
                )
            else:
                out.extend(_divergence_entry_problems(t, entry))
        for verb, path, perm in t.endpoints:
            if perm is not None:
                continue
            key = f"{verb} {path}"
            if not _matches_registered(key, UNANNOTATED_ENDPOINTS):
                out.append(
                    f"{t.name} 调用了**未登记**的未注解端点 `{key}` —— "
                    "沉默放行正是本单要治的失效模式（登记进 UNANNOTATED_ENDPOINTS 并写明理由）"
                )
    out.extend(_divergence_ledger_problems(w))
    return out


def _divergence_ledger_problems(w: World) -> list[str]:
    """`CODE_DIVERGENCE_EXCEPTIONS` 自身的对账（判据 2 的台账面；issue #4923）。

    两件事**都不是**「额外加严」而是「让台账成台账」：
      ① **未登记的分歧** —— 逐值现取，凡是「工具码 ≠ 端点生效码」且没登记的 ⇒ 红
         （把「沉默的分歧」变成「必须显式决定」）；
      ② **台账只许缩短** —— 条数**现取**（`> CEILING` 即红）、**陈旧条目**红
         （现取分歧集合与登记集合不一致、工具不存在、声明码不是台里那一个 ⇒ 都红）。
    缺字段（why/where 等）在 `_divergence_entry_problems` 里逐条报。
    """
    out: list[str] = []
    if len(CODE_DIVERGENCE_EXCEPTIONS) > CODE_DIVERGENCE_EXCEPTIONS_CEILING:
        out.append(
            f"`CODE_DIVERGENCE_EXCEPTIONS` **又长回来了**：条数现取 = "
            f"{len(CODE_DIVERGENCE_EXCEPTIONS)} > 上限 {CODE_DIVERGENCE_EXCEPTIONS_CEILING}"
            "（加一条例外必须在同一 diff 里显式改上限那一行 —— 评审可见）"
        )
    for name, entry in sorted(CODE_DIVERGENCE_EXCEPTIONS.items()):
        declared_fields = ("diverges", "live", "why", "where")
        empty = [f for f in declared_fields if not entry.get(f)]
        # 入口码二选一：单码 `code`（旧形态）/ 多码 `codes`（issue #8618 起）—— 两者都必须真给
        if not (entry.get("code") or entry.get("codes")):
            empty.append("code")
        if entry.get("code") and entry.get("codes"):
            empty.append("code 与 codes 同时出现（二选一）")
        if empty:
            out.append(
                f"`CODE_DIVERGENCE_EXCEPTIONS['{name}']` 缺字段 {empty}"
                "（理由/去向缺一即红 —— 例外表不是垃圾桶）"
            )
    return out


def _divergence_entry_problems(t: ToolDecl, entry: dict) -> list[str]:
    """单条登记 vs 现取读数（返回空 = 该条登记兑现、可放行）。"""
    entry_codes = set(entry.get("codes") or [entry.get("code")])
    if (not entry_codes or None in entry_codes
            or not all(isinstance(c, str) for c in entry_codes)
            or not isinstance(entry.get("diverges"), list)):
        return [f"`CODE_DIVERGENCE_EXCEPTIONS['{t.name}']` 的 code/codes/diverges 形态非法"]
    live = {
        path: perm for verb, path, perm in t.endpoints if perm not in entry_codes
    }
    problems = []
    if sorted(live) != sorted(entry["diverges"]):
        problems.append(
            f"`CODE_DIVERGENCE_EXCEPTIONS['{t.name}'].diverges` 与**现取**分歧端点不一致："
            f"现取 = {sorted(live)} / 登记 = {sorted(entry['diverges'])}"
            "（分歧消失或形态变了 ⇒ 条目变陈旧，必须改判或删除）"
        )
    recorded_live = entry.get("live") or {}
    if dict(recorded_live) != live:
        problems.append(
            f"`CODE_DIVERGENCE_EXCEPTIONS['{t.name}'].live` 与**现取**生效码不一致："
            f"现取 = {dict(sorted(live.items()))} / 登记 = {dict(sorted(recorded_live.items()))}"
            "（端点侧授权面被改了 ⇒ 重新裁定这条保留还是销账）"
        )
    return problems


def _matches_registered(key: str, table: dict[str, str]) -> bool:
    verb, _, path = key.partition(" ")
    for pattern in table:
        p_verb, _, p_path = pattern.partition(" ")
        if p_verb and p_verb != verb:
            continue
        if p_path.endswith("*"):
            if path.startswith(p_path[:-1]):
                return True
        elif p_path == path:
            return True
    return False


def problems_menu_parity(w: World) -> list[str]:
    """判据 3：工具码 ≡ 菜单节点码（写工具可持页内写码/跨页读码）+ 三处菜单源在交集上同构
    + 第四处菜单源（issue #5236 已删）不得长回来（两种口径都钉）。"""
    out: list[str] = []
    by_name = _by_name(w)
    front = w.menus["frontend"]
    node_codes = {c for c in front.values() if c}
    write_codes = {c for fam in PAGE_WRITE_CODES.values() for c in fam}
    read_codes = {c for fam in PAGE_READ_CODES.values() for c in fam}
    # ① 每个已编码的 B 端工具都必须有节点登记（否则「没登记」会被读成「没问题」）
    for t in _coded_b_end(w):
        if t.name not in TOOL_MENU_NODE:
            out.append(f"{t.name}：已声明权限码但未登记对应菜单节点（TOOL_MENU_NODE）⇒ 判据 3/4 会跳过它")
    for name in TOOL_MENU_NODE:
        if name not in by_name:
            out.append(f"TOOL_MENU_NODE 里的 `{name}` 不是现存工具（陈旧登记）")
    # ② 每个码都必须有出处：某个菜单节点的码，或已登记的页内写码
    for name, node_name in sorted(TOOL_MENU_NODE.items()):
        t = by_name.get(name)
        if t is None or not t.required_permissions:
            continue
        for code in t.required_permissions:
            if code not in node_codes and code not in write_codes and code not in read_codes:
                out.append(
                    f"{name}：声明的码 `{code}` 既不是任何菜单节点的码、也不在 PAGE_WRITE_CODES 里"
                    "（= 没有页面对应的能力 / 新码没登记）"
                )
        if node_name not in front:
            out.append(
                f"{name} 的菜单节点『{node_name}』在 `config/menu.ts` 里不存在 "
                "（节点名漂移 ⇒ 先改本登记表再改代码）"
            )
            continue
        node_code = front[node_name]
        if node_code is None:
            continue          # 全员可见节点：无码可对
        codes = set(t.required_permissions)
        # 锚定口径：工具必须**至少持有一个「本页的码」**（节点码，或从本页发起的写码）——
        # 至于它另外还读别的页（如 `order_create` 在建单流程里读商品 `product:list`），
        # 那部分由判据 ②（码必须有出处）与判据 4（跨页可见性）分别把关。
        anchor = (
            {node_code}
            | set(PAGE_WRITE_CODES.get(node_code, frozenset()))
            | set(PAGE_READ_CODES.get(node_code, frozenset()))
        )
        if not (codes & anchor):
            out.append(
                f"{name}：required_permissions={sorted(codes)} 与节点『{node_name}』"
                f"（本页码域 {sorted(anchor)}）无任何交集 ⇒ 工具做的事与它登记的页面不是同一件事"
            )
    # ③ 现役三处菜单源：**交集**上同名节点不得两处不同码
    checked: set[str] = set()
    base = {k: v for k, v in front.items() if v}
    for other, nodes in w.menus.items():
        if other == "frontend":
            continue
        common = {k for k in base if k in nodes and nodes[k]}
        checked |= common
        for node in sorted(common):
            if base[node] != nodes[node]:
                out.append(
                    f"菜单源不同构：节点『{node}』在 `frontend`={base[node]} / "
                    f"`{other}`={nodes[node]}（同名节点两处不同码 ⇒ 改一处不红）"
                )
    if len(checked) < CROSS_CHECKED_FLOOR:
        out.append(
            f"菜单源的**交集**只剩 {len(checked)} 个节点（下限 {CROSS_CHECKED_FLOOR}）"
            f"：{sorted(checked)} —— 解析面缩小 = 「没检查」被读成「检查过」"
        )
    # ④ 第四处菜单源（issue #5236 已整段删除）：**双向**钉住 —— 不是「对象没了就把断言删掉」。
    #    正向（符号面）：`UserController` 的**代码面**不得再出现被删符号（原名长回、换名构造
    #    `MenuItem` 都拦得住）—— 判据改挂在「不得再长出第四处」这件事上，与
    #    `tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py` 的
    #    `test_no_fourth_menu_source` 同口径（只读剥注释后的代码，不吃自己的说明文字）；
    #    反向（解析面）：符号不在却解析出节点 ⇒ 解析器认错了对象（空表只对「真的不在」成立）。
    #    ⚠️ 两条**缺一不可**：只留正向 ⇒ 换名长回时解析器空表、判据以为「没长回来」照样绿；
    #    只留反向 ⇒ 对象整段消失就没人管了（判据随对象一起被删除 = 丢覆盖）。
    user_text = w.sources.get("menu:user", "")
    user_symbols = fourth_menu_source_symbols(user_text)
    if user_symbols:
        out.append(
            f"第四处菜单源又长回来了：`UserController` 的代码面出现 {user_symbols} —— issue #5236 "
            "已把它整段删除（它与另三源都不一致、且实测无任何消费方）；新增菜单必须走三源之一"
            "（`frontend/admin-web/src/config/menu.ts` / `MenuController.MENU_TREE` / "
            "`AuthService.buildMenusByPermissions`），否则它又是判据射程之外的第 N 处"
        )
    elif w.menus.get("user"):
        out.append(
            f"`UserController` 代码面已无被删符号，却仍解析出 {len(w.menus['user'])} 个菜单节点 —— "
            "解析器认错了对象（空表只对「第四处确实不在」成立 ⇒ 同步本判据）"
        )
    elif ".menus(" in ATTR._strip_java_comments(user_text):  # noqa: SLF001
        out.append(
            "`UserController` 的响应构建又挂上了 `.menus(...)`（issue #5236 已把 "
            "`GET /api/admin/user/info` 收窄为**不下发菜单**）—— 这条判据**不看名字**："
            "无论那份菜单表叫什么、用什么 DTO，只要它重新接到响应上，就又是三源之外的第 N 处"
        )
    return out


def _code_owner_pages(w: World) -> dict[str, set[str]]:
    """码 → 拥有它的菜单节点名集合（节点码直接命中；写码按 `PAGE_WRITE_CODES` 反查所属页）。"""
    owners: dict[str, set[str]] = {}
    for node, code in w.menus["frontend"].items():
        if code:
            owners.setdefault(code, set()).add(node)
    for page_code, writes in PAGE_WRITE_CODES.items():
        pages = owners.get(page_code, set())
        for code in writes:
            owners.setdefault(code, set()).update(pages)
    for page_code, reads in PAGE_READ_CODES.items():
        pages = owners.get(page_code, set())
        for code in reads:
            owners.setdefault(code, set()).update(pages)
    return owners


def problems_leakage(w: World) -> list[str]:
    """判据 4（**用户逐字要求**）：R 持有工具声明的码 ⇒ R 在菜单里看得见对应的页面节点。

    为什么对**每个码**做（而不是只对该工具的「主节点」）：工具的码可能跨页
    （`order_create` 同时持 `order:list` 与 `product:list`，因为它在建单流程里读商品），
    只查主节点会漏掉「R 能经 Agent 读商品、却看不到商品列表」这一半。
    写码没有节点（它是按钮级），按 `PAGE_WRITE_CODES` 反查**所属页**的节点。
    """
    out: list[str] = []
    owners = _code_owner_pages(w)
    declared: set[str] = set()
    for t in _coded_b_end(w):
        declared |= set(t.required_permissions)
    for role, perms in sorted(w.roles.items()):
        if "*" in perms:
            continue
        for code in sorted(declared & perms):
            pages = owners.get(code)
            if not pages:
                out.append(
                    f"权限泄露：码 `{code}`（岗位 `{role}` 持有、且被某个 Agent 工具声明）"
                    "**在任何菜单源里都没有节点** ⇒ 「Agent 做得到、页面里看不到」"
                )
                continue
            if not any(w.menus["frontend"].get(p) == code or code in PAGE_WRITE_CODES.get(
                    w.menus["frontend"].get(p) or "", set()) or code in PAGE_READ_CODES.get(
                    w.menus["frontend"].get(p) or "", set()) for p in pages):
                out.append(f"权限泄露：码 `{code}` 的归属节点解析失败（{sorted(pages)}）—— 同步本判据")
                continue
            visible = [
                p for p in pages
                if code in PAGE_WRITE_CODES.get(w.menus["frontend"].get(p) or "", set())
                or code in PAGE_READ_CODES.get(w.menus["frontend"].get(p) or "", set())
                or w.menus["frontend"].get(p) == code
            ]
            if not any((w.menus["frontend"].get(p) or "") in perms or w.menus["frontend"].get(p) is None
                       for p in visible):
                out.append(
                    f"权限泄露：岗位 `{role}` 持 `{code}` ⇒ 可经 Agent 用该能力，"
                    f"但菜单节点 {sorted(visible)} 需要的码"
                    f"（{[w.menus['frontend'].get(p) for p in visible]}）该岗位没有 ⇒ "
                    "「页面里看不到、Agent 却做得到」（用户裁定禁止）"
                )
    return out


def problems_read_write(w: World) -> list[str]:
    """判据 5：只读工具不得持写码；写工具不得只持读码（冲突走具名例外）。"""
    out: list[str] = []
    excused: set[str] = set()
    for t in _coded_b_end(w):
        codes = list(t.required_permissions)
        reads = [c for c in codes if _is_read_code(c)]
        writes = [c for c in codes if not _is_read_code(c)]
        conflict = (t.read_only and writes) or (not t.read_only and not writes and reads)
        if not conflict:
            continue
        if t.name in READ_WRITE_EXCEPTIONS:
            excused.add(t.name)
            continue
        if t.read_only and writes:
            out.append(
                f"{t.name}：`read_only=True`（只读）却要求写/管理码 {writes} ⇒ "
                "持读码的员工会被假拒绝，或（反向）读工具实际要求了写授权"
            )
        else:
            out.append(
                f"{t.name}：`read_only=False`（会写数据）却只要求读码 {reads} ⇒ "
                "只读持有者拿到写能力（端点层若同为读码，则**没有任何一层**拦它）"
            )
    # 台账面（issue #5291）：例外表**只许缩短** —— 条数**现取**，超过登记上限即红。
    # 形态：把某个只读工具的码改回管理码、并把它登记进例外表（正是例外表存在的理由）
    # ⇒ 「具名例外」的老检查会放行，**只有**这一条能拦（红证见 `test_exception_ledger_only_shrinks`）。
    if len(READ_WRITE_EXCEPTIONS) > READ_WRITE_EXCEPTIONS_CEILING:
        out.append(
            f"读写例外表**又长回来了**：{len(READ_WRITE_EXCEPTIONS)} 条 > 上限 "
            f"{READ_WRITE_EXCEPTIONS_CEILING}（issue #5291 已为分类 / 权限目录 / 生产域补齐读码 "
            "`product:category:view` / `system:view` / `production:view` ⇒ 只读工具不得再靠具名例外持"
            "管理码）。登记表是**燃尽靶子**：确需新增，必须在同一 diff 里显式抬高 "
            "`READ_WRITE_EXCEPTIONS_CEILING` 并写明理由"
        )
    for name, reason in READ_WRITE_EXCEPTIONS.items():
        if name not in excused:
            out.append(f"读写例外 `{name}` 已不冲突（或工具不存在）⇒ 陈旧例外必须删除：{reason[:40]}…")
        if not reason.strip():
            out.append(f"读写例外 `{name}` 缺理由（具名例外必须带理由 + 建议修法）")
    return out


C_END_ROLES = frozenset({"customer", "agent"})
GHOST_ROLES = frozenset({"tenant_admin", "worker"})


def problems_role_list_hygiene(w: World) -> list[str]:
    """判据 6：角色白名单卫生（假门禁 / C 端角色 / 幽灵角色）。

    口径：C 端角色写进 `allowed_roles` **只在两种情况下合法** ——
    ① 该工具**确实**被 C 端 skill 绑定（`derived_c_end`，如 `interact` / `validate_input`；
       C 端没有权限码，角色层就是它唯一的门禁）；② 工具**没有任何 admin-api 调用点**
       （纯本地：角色层管不到跨服务能力，幽灵角色也无从 403）。
    其余情况 = 「B 端独占能力对 C 端/幽灵角色开口子」（issue #5246 点名的 latent leak 形态）。
    """
    out: list[str] = []
    derived_c_end = _c_end_reachable(w)
    for t in w.tools:
        if t.name not in w.b_end_tools or t.declared_allowed_roles is None:
            continue
        declared = set(t.declared_allowed_roles)
        if t.required_permissions:
            out.append(
                f"{t.name}：同时声明 `required_permissions` 与 `allowed_roles` —— "
                "权限码在场时角色白名单**不生效**，留着只是第二份会漂移的假门禁"
            )
            continue
        if not t.endpoints:
            continue          # 纯本地工具：角色层不构成跨服务能力
        bad_c = declared & C_END_ROLES
        if bad_c and t.name not in derived_c_end:
            out.append(
                f"{t.name}：`allowed_roles` 含 C 端角色 {sorted(bad_c)}，而该工具**没有**被任何 "
                "C 端 skill 绑定（B 端独占）⇒ 横向越权隐患"
            )
        bad_g = declared & GHOST_ROLES
        if bad_g:
            out.append(
                f"{t.name}：`allowed_roles` 含幽灵角色 {sorted(bad_g)} —— "
                "admin-api 里没有该角色的行/权限映射，放行只会在端点层 403（跨服务口径断裂）"
            )
    return out


def problems_c_end_flag(w: World) -> list[str]:
    """判据 7：`c_end_reachable` ≡ 「被米宝（C 端）的 skill 绑定」（不得手写）。"""
    out: list[str] = []
    derived = _c_end_reachable(w)
    for t in w.tools:
        if not t.required_permissions:
            continue
        should = t.name in derived
        if bool(t.c_end_reachable) != should:
            out.append(
                f"{t.name}：`c_end_reachable={t.c_end_reachable}` 但按 skill 绑定推导应为 {should} —— "
                "C 端 JWT 没有权限码，标错会让 C 端全量失效，或让 B 端独占工具对 C 端开口子"
            )
    return out


def problems_registered_decisions(w: World) -> list[str]:
    """判据 8：**没有任何校验的端点** = 显式登记的决定（登记不得陈旧）；残留必须带理由与去向。

    issue #6378：取值口从 `ep.permission is None`（只认注解）换成 `not ep.checked`
    （注解式**或**命令式 `requirePermission(...)`）—— 命令式校验此前被读成「没有校验」，
    台账因此虚高（两条图片识别端点被登记成「未注解」，实际有校验）。
    """
    out: list[str] = []
    hit: set[str] = set()
    for (verb, path), eps in sorted(w.all_eps.items()):
        for ep in eps:
            if ep.checked:
                continue
            key = f"{verb} {path}"
            matched = [p for p in UNANNOTATED_ENDPOINTS if _matches_registered(key, {p: ""})]
            if not matched:
                out.append(f"未注解端点 `{key}` 未登记（沉默放行 = 本单要治的失效模式）")
            hit |= set(matched)
    for pattern in UNANNOTATED_ENDPOINTS:
        if pattern not in hit:
            out.append(f"未注解端点登记项 `{pattern}` 已无对应端点（陈旧登记必须删除）")
    # 在飞端点登记（#5314）：条目必须**真的还在飞** —— 端点已在 admin-api 落地 ⇒ 删除它，
    # 让判据 1/2 回到「拿真实端点的生效码对账」（否则登记会静默盖住真实端点的码漂移）。
    for key, entry in sorted(PENDING_ENDPOINTS.items()):
        for field_name in ("code", "reason", "owner", "issue"):
            if not str(entry.get(field_name, "")).strip():
                out.append(f"在飞端点登记 `{key}` 缺 `{field_name}`（必须写清契约码与归属）")
        call_file, _, call_key = key.partition("|")
        verb, _, path = call_key.partition(" ")
        if (verb, path) in w.all_eps:
            out.append(
                f"在飞端点登记 `{key}` 的端点**已在 admin-api 落地**"
                f"（{call_file} 的 {verb} {path} 现在查得到）⇒ 陈旧登记必须删除，"
                "改由真实端点的生效码对账"
            )
    for name, entry in REGISTERED_RESIDUALS.items():
        for field_name in ("what", "why", "where"):
            if not entry.get(field_name, "").strip():
                out.append(f"残留登记 `{name}` 缺 `{field_name}`（必须写清理由与去向）")
    return out


def problems_self_checks(w: World) -> list[str]:
    """判据 9：解析器自检（防恒绿空跑 + 两处目录同源 + 回退矩阵一致）。

    每条都是「解析器自己失效」的形态：注解漏解析、目录两处不同步、岗位矩阵与硬编码回退漂移。
    """
    out: list[str] = []
    # ① 注解条数守恒：源文件里的 `@RequirePermission` 条数 == 解析出的注解位点数
    sites: dict[str, set] = {}
    for (verb, path), eps in w.all_eps.items():
        for ep in eps:
            if ep.method_permission:
                sites.setdefault(ep.controller, set()).add((ep.method_permission, ep.line))
            if ep.class_permission:
                sites.setdefault(ep.controller, set()).add((ep.class_permission, -1))
    for rel, src in w.sources.items():
        if not rel.startswith("java:controller/"):
            continue
        stripped = ATTR._strip_java_comments(src)  # noqa: SLF001
        total = len(ATTR.permission_codes(stripped, form=ATTR.FORM_ANNOTATION))  # noqa: SLF001
        parsed = len(sites.get(f"com/migao/admin/controller/{rel.split('/', 1)[1]}", set()))
        if total != parsed:
            out.append(
                f"{rel}：`@RequirePermission` 条数守恒失败（源里 {total} 条 / 解析到 {parsed} 处）"
                " —— 有注解没被解析（写法变了）或解析器把非注解当成了注解"
            )
    # ② 两处权限目录逐值相等
    if set(w.catalog) != set(w.catalog_perm_service):
        out.append(
            "权限目录两处不同步：RegistrationService 与 PermissionService "
            f"（差集 {sorted(set(w.catalog) ^ set(w.catalog_perm_service))}）—— "
            "存量租户的岗位权限页会缺码/多码"
        )
    # ③ 回退里的角色必须是种子岗位或已登记的历史角色。
    #    🔴 **值级判据不在这里**（issue #5683）：`回退 ⊆ 种子` 与「两处差异具名登记、只许缩短」由
    #    判据 14（`problems_role_default_parity`）**逐角色码穷举**承担 —— 本段此前另持一张 5 码
    #    白名单（覆盖面有洞且靠人维护）；两套真值源必然分叉，故只留一处。
    for role in sorted(w.role_fallback):
        if role in w.roles:
            continue
        if role not in LEGACY_ROLES_IN_FALLBACK:
            out.append(
                f"`RoleService` 回退里的角色 `{role}` 既不在种子岗位矩阵、也没登记为历史角色"
                f"（岗位码漂移）—— 登记进 LEGACY_ROLES_IN_FALLBACK 或补种子"
            )
    # ④ 菜单码必须都在权限目录里（打错一个字母就查不到）
    known = set(w.catalog)
    for source, nodes in sorted(w.menus.items()):
        for node, code in sorted(nodes.items()):
            if code and code not in known:
                out.append(f"菜单源 `{source}` 的节点『{node}』用了目录里没有的码 `{code}`")
    # ⑤ 各集合非空（fail-closed）
    for label, value in (
        ("工具", len(w.tools)),
        ("端点", sum(len(v) for v in w.all_eps.values())),
        ("岗位", len(w.roles)),
        ("skill", len(w.skills)),
        ("B 端工具", len(w.b_end_tools)),
        ("C 端工具", len(w.c_end_tools)),
    ):
        if value < 5:
            out.append(f"{label}解析出 {value} 个 —— 解析面塌了（判据会空跑）")
    return out


# ══════════════════════════════════════════════════════════════════════════════════════
# issue #5291：三个域新增读码的**锚定台账**（判据 10 的唯一来源）
# ══════════════════════════════════════════════════════════════════════════════════════


@dataclass(frozen=True)
class ReadCodeAnchor:
    """一个**新增读码**的五处落点（判据 10 逐面复核；任一面掉码 ⇒ 红）。"""

    domain: str                                  # 业务域（红证文案用）
    tool: str                                    # 承载它的**只读**工具（判据 5 的载体）
    node_sources: tuple[tuple[str, str], ...]    # (菜单源标签, 节点名) —— 该源里该节点必须 == 本码
    legacy_code: str                             # 迁移前的管理/写码（读码回退 ⇒ 判据 5/10 红）
    page_code: str | None                        # 无独立菜单节点时：挂在哪个页读码下
    endpoints: tuple[str, ...]                   # 该码必须生效的关键读端点（`verb 路径`）
    role_holders: tuple[str, ...]                # 原持 legacy_code、必须同批持有本码的内置岗位


#: 三个域读码的锚定登记表（issue #5291：用户 2026-09-25 裁定「新增读码」）。
#:
#: ⚠️ **如实登记的两条边界**（不粉饰）：
#:   ① `auth` 源只登记**解析器看得见**的节点（`_iter_menu_auth` 只取 `permissions.contains(...)` 块内
#:      **首个** `menuItem`，而生产组那三个节点的 `if` 块以注释开头 ⇒ 解析面看不见它们）。
#:      `AuthService` 侧的同码由 `AuthServiceTest` 的**渲染面**断言兜住（按 `production:view` 拿菜单，
#:      断言「作业看板/工艺配置/计件工资」可见、按 `processing:manage` 拿只剩池看板）—— 那是行为级判据，
#:      不是文本级判据。本表**不**用「源码里出现过这个字符串」来假装覆盖。
#:   ② `system:view` 的 `role_holders` 为空是**有意**：内置岗位里只有 admin 持 `system:manage`（恒 `*`），
#:      其余岗位**一个都不给** —— 给 operator 就是让运营看见「岗位权限」页并读到权限目录（放宽，禁止）。
READ_CODE_ANCHORS: dict[str, ReadCodeAnchor] = {
    "product:category:view": ReadCodeAnchor(
        domain="商品分类",
        tool="category_manage",
        # 分类管理**没有独立侧边栏节点**（入口在商品列表页内）⇒ 走 `PAGE_READ_CODES` 挂页。
        node_sources=(),
        legacy_code="product:category",
        page_code="product:view",
        endpoints=("GET /api/admin/categories/tree", "GET /api/admin/categories"),
        role_holders=("operator",),
    ),
    "system:view": ReadCodeAnchor(
        domain="岗位权限 / 权限目录",
        tool="role_manage",
        node_sources=(("frontend", "岗位权限"), ("controller", "岗位权限"), ("auth", "岗位权限")),
        legacy_code="system:manage",
        page_code=None,
        endpoints=("GET /api/admin/permissions",),
        role_holders=(),
    ),
    "production:view": ReadCodeAnchor(
        domain="生产域",
        tool="processing_order_query",
        node_sources=(
            ("frontend", "作业单"), ("controller", "作业单"),
            ("frontend", "计件工资"), ("controller", "计件工资"),
            # 🔴 2026-10-09（issue #6580）：「加工项管理」「工艺配置」两个节点已**移除**，
            # 合并后的入口 = 尾部独立项「生产设置」（节点码即本读码）。
            # ⚠️ **只钉 frontend 侧，controller 侧有意缺席**（如实登记，不是漏改）：
            # `MenuController` 的 org-center 组里那个「生产设置（经营域）」节点**必须**持
            # `system:manage`（它的唯一用途就是让经营域的码仍可授予，见 `ACTION_NODES['org-center']`），
            # 而 `parse_menus()['controller']` 是 `name → code` 的**扁平**映射 ⇒ 顶层那个
            # `production:view` 叶子会被同名/近名条目遮蔽，钉它只会得到「码 ≠ 读码」的假红。
            # 该侧的等价守护由「三源同构」判据（顶层布局序列 + 组内前缀子序列）+ 清单
            # `menus.controller` 的零 delta 对账承担。
            ("frontend", "生产设置"),
        ),
        legacy_code="processing:manage",
        page_code=None,
        endpoints=(
            "GET /api/admin/processing-orders",
            "GET /api/admin/processing-items",
            "GET /api/admin/processing-order-sets",
            "GET /api/admin/production/operations-catalog",
            "GET /api/admin/production/routings",
            "GET /api/admin/production/craft-calc-config",
            "GET /api/admin/agent/production/progress",
            "GET /api/admin/agent/production/worklog",
            "GET /api/admin/agent/production/piecework",
        ),
        role_holders=("operator",),
    ),
}


def problems_read_code_anchoring(w: World) -> list[str]:
    """判据 10：三个域读码的**五面锚定**（issue #5291）—— 任一面掉码 ⇒ 红。

    为什么必须有**这一条**（既有判据 2/3/4 各自都有漏网形态 ⇒ 「删读码」这件事没人看得见）：
      ① 判据 3 的锚定对「节点**无码**」是**跳过**（`node_code is None ⇒ continue`：全员可见节点）；
      ② 菜单源的**交会同构**只比「两处都有码」的节点 —— 一方掉成无码 ⇒ 它退出交集 ⇒ 不报；
      ③ 判据 4 只在**真有岗位持该码**时才看得见「码没有节点」；岗位一旦没回填，它连看都不看。
    ⇒ 「把读码从某处删掉 / 退回管理码」必须有一条**能红**的判据，否则删码 = 授权语义悄悄消失
    （这正是 issue #5246/#5247 那批「代码收窄了、语义没落地」的同族形态）。
    """
    out: list[str] = []
    by_name = _by_name(w)
    for code, a in sorted(READ_CODE_ANCHORS.items()):
        # ① 权限目录：两处**集合相等**由判据 9② 判；这里判该码**在**目录里（否则岗位权限页勾不到）
        if code not in set(w.catalog):
            out.append(f"读码 `{code}`（{a.domain}）不在权限目录里 ⇒ 「岗位权限」页勾不到它")
        # ② 承载工具：必须**仍声明**本码、且仍是只读（退回管理码 = 本单要治的病复发）
        t = by_name.get(a.tool)
        if t is None:
            out.append(f"读码 `{code}` 登记的承载工具 `{a.tool}` 不存在（陈旧登记）")
        else:
            if code not in t.required_permissions:
                out.append(
                    f"{a.tool} 未声明读码 `{code}`（现声明 {list(t.required_permissions)}）"
                    "⇒ 只读工具退回管理码"
                )
            if not t.read_only:
                # 🔴 issue #8618：工具可以是「部分写」（#5247 收窄的工具又接回了**写** action，
                # 如 `category_manage` 的 `create`）。此时读码仍然成立**当且仅当**：
                # ① 它真有只读 action（读码真的管辖那条读路径）；② 写路径用**另一个**码
                # （否则读码被写路径共用 ⇒ 「读/写分码」的授权语义又塌回去了）。
                read_actions = set(getattr(t, "read_only_actions", None) or ())
                write_codes = set(t.required_permissions) - {code}
                if not read_actions:
                    out.append(
                        f"{a.tool} 既非只读工具、也没有任何只读 action ⇒ 读码 `{code}` 的"
                        "「只读」语义无从成立")
                elif not write_codes:
                    out.append(
                        f"{a.tool} 的写路径也用读码 `{code}`（required_permissions="
                        f"{list(t.required_permissions)}）⇒ 读/写不再分码（把读码挂在写面 = "
                        "只读持有者能改数据）")
        # ③ 菜单源：登记的每个 (源, 节点) 都必须**在**该源里、且码**逐字等于**本码
        for src, node in a.node_sources:
            nodes = w.menus.get(src, {})
            if node not in nodes:
                out.append(
                    f"菜单源 `{src}` 里没有节点『{node}』⇒ 读码 `{code}` 的锚点缺席"
                    "（菜单被改 / 解析面变了）"
                )
            elif nodes[node] != code:
                out.append(
                    f"菜单源 `{src}` 的节点『{node}』码 = `{nodes[node]}` ≠ 读码 `{code}` "
                    "⇒ 改/删一处菜单源即可悄悄回退"
                )
        # ④ 无独立节点的读码必须挂在某页读码之下，否则「码没有出处」（判据 3 ② 也会报）
        if a.page_code is not None and code not in PAGE_READ_CODES.get(a.page_code, frozenset()):
            out.append(
                f"读码 `{code}` 未登记在页 `{a.page_code}` 的 `PAGE_READ_CODES` 里 ⇒ 码没有出处"
            )
        # ⑤ 端点：登记的关键读端点必须**确实**挂本码（判据 2 管「工具码 ≡ 端点码」，这里管「哪几个端点」）
        for key in a.endpoints:
            verb, _, path = key.partition(" ")
            eps = w.all_eps.get((verb, path))
            if not eps:
                out.append(f"读码 `{code}` 登记的端点 `{key}` 在 admin-api 里查不到（陈旧登记 / 路径漂移）")
            elif not any(ep.permission == code for ep in eps):
                out.append(
                    f"端点 `{key}` 未挂读码 `{code}`"
                    f"（生效码 {sorted({ep.permission for ep in eps}, key=str)}）"
                )
        # ⑥ 岗位：原持 legacy 管理码的内置岗位必须**同批**持有本码（拆码不许变成收权）
        for role in a.role_holders:
            perms = w.roles.get(role)
            if perms is None:
                out.append(f"读码 `{code}` 登记的岗位 `{role}` 不在种子岗位矩阵里（陈旧登记）")
            elif "*" not in perms and code not in perms:
                out.append(
                    f"岗位 `{role}` 原持 `{a.legacy_code}`，却没有同批拿到读码 `{code}` ⇒ "
                    "拆码把它的菜单/Agent 面**收权**了（只收窄不放宽的反面）"
                )
    return out


# ── 判据 11：前端**页面守卫**（`ROUTE_PERMISSION_MAP`，issue #5291 的收口面）─────────────────
#
# 为什么必须有这一条：#5291 改了它 **5 个前缀**，而它此前**全仓零判据**（PR #5516 自己把它登记进
# 「未固化项」）⇒ 改错不会有东西变红。而它带着一个真实的权限面风险：`find()` 是**首个前缀命中**，
# 所以「更宽的前缀排在更具体的子路径之前」会把子路径整个遮蔽 —— `layout.tsx` 的 `/production`
#（读码）若排到 `/production/pool|remnants|saving-board`（管理码）之前，访问池看板就会按
# `production:view` 判定 ⇒ **两个方向的错都有**（持 `processing:manage` 者被 403、
# 持 `production:view` 者反而通行）。


def _strip_ts_line_comments(text: str) -> str:
    """剥掉 TS **行注释**（只在字符串**外**截断）——「注释不是代码」的口径，见 issue #5272/#5323。"""
    out_lines: list[str] = []
    for line in text.splitlines():
        quoted: str | None = None
        cut = len(line)
        i = 0
        while i < len(line):
            ch = line[i]
            if quoted is not None:
                if ch == quoted:
                    quoted = None
            elif ch in "'\"`":
                quoted = ch
            elif ch == "/" and line[i : i + 2] == "//":
                cut = i
                break
            i += 1
        out_lines.append(line[:cut])
    return "\n".join(out_lines)


_ROUTE_ENTRY_RE = re.compile(r"\{\s*prefix:\s*'([^']*)'\s*,\s*code:\s*'([^']*)'\s*\}")


def parse_route_guard(text: str) -> tuple[tuple[str, str], ...]:
    """解析 `layout.tsx` 的 `ROUTE_PERMISSION_MAP`（条目 = `(prefix, code)`，**保持源序**）。

    保持源序是前提：遮蔽只在「顺序」上有意义。注释一律剥掉（注释里贴的样例条目不算条目）。
    """
    entries = tuple(_ROUTE_ENTRY_RE.findall(_strip_ts_line_comments(text)))
    assert entries, (
        "`ROUTE_PERMISSION_MAP` 解析为空 ⇒ 判据 11 会空跑（fail-closed）。"
        "锚点漂移时先修解析器，**不得**让它静默通过。"
    )
    return entries


#: 路由前缀 → `config/menu.ts` 的**节点名**（判据 11 ③ 的锚点台账）。
#: 真值在**菜单源**一侧（复用同一份 `parse_menus`，不造第二个解析器）：本表只登记
#: 「这个页面在侧边栏里是哪个节点」，**不复写码** —— 码由菜单源现取比对。
ROUTE_MENU_ANCHORS: dict[str, str] = {
    # issue #5699（P4）：『经营看板』节点在 P4 之前**无码**（两侧取值不同 ⇒ 曾登记在
    # `ROUTE_WITHOUT_MENU_NODE`）；P4 把节点码补成 `dashboard:view`（= 该页第一屏读码 = 守卫码）
    # ⇒ 销账后回到「有节点锚」这一侧。
    "/dashboard": "经营报表",
    "/after-sales": "售后工单",
    "/orders": "订单管理",
    "/products": "商品管理",
    # 🔴 2026-10-09（issue #6580）：「加工项管理」节点已移除 ⇒ 本前缀改钉**合并后的入口节点**
    # 「生产设置」（旧路径 `/production/processing` 现为重定向到该页的兼容前缀）。
    # 该页重定向由 `/production/processing` 与 `/production/routings` 两条守卫前缀共同承接，
    # 两者**同一码** `production:view` ⇒ 不触发判据 11① 的遮蔽。
    "/processing": "生产设置",
    "/production/pool": "批量派单",
    "/production/remnants": "余料台账",
    "/production/saving-board": "省料分析",
    "/production": "作业单",
    # 质检记录（issue #7140 = #5652 的商家面）：守卫码 = 菜单节点码 = 该页三个端点的**方法级**
    # `production:inspect`（读待检清单 / 读流水 / 录判定同码 —— 写面也在该码下，故不登记写例外）。
    "/quality-inspections": "质检记录",
    # 返工单（issue #7377）：守卫码 = 菜单节点码 = 该页第一屏读端点（GET /api/admin/rework-orders）的
    # 方法级 `after_sales:view`（与售后工单同码）—— 写动作走 `order:refund`，不在菜单码里体现。
    "/rework-orders": "返工单",
    "/customers": "客户列表",
    "/finance": "财务对账",
    # 🔴 2026-10-24（issue #7593，用户裁定「审批中心菜单放置到右上角……不要单独搞个菜单」）：
    # 「审批中心」菜单项**已撤除** ⇒ 本锚点**销账**（陈旧登记即红），改登记进 `ROUTE_WITHOUT_MENU_NODE`。
    # 守卫前缀 `/approvals` 与码 `finance:view` **一字未动**（页面仍在、地址栏直达仍被拦）；
    # 入口 = 顶栏 `ApprovalBell`（前端组件，不参与菜单节点判据）。
    "/employees": "员工管理",
    # 🔴 2026-10-09（issue #6580）：节点改名「企业基础信息」→「**生产设置**」、节点码改
    # `production:view`（守卫码同批改，见 `(dashboard)/layout.tsx` 的 `ROUTE_PERMISSION_MAP`）。
    "/settings/audit-logs": "操作日志",
    "/settings/enterprise": "企业资料",
    "/settings": "生产设置",
    "/knowledge": "知识库",
    "/roles": "岗位权限",
    # 🔴 2026-10-17（issue #7087）：「每日简报」**菜单项已删除**（结论卡改挂在「经营看板」上、
    # 由企业开关驱动）⇒ 本锚点**销账**（陈旧登记即红），改登记进 `ROUTE_WITHOUT_MENU_NODE`
    # —— 守卫前缀 `/briefing` 仍在 `ROUTE_PERMISSION_MAP` 里（= `dashboard:view`，旧深链不 404、
    # 重定向薄壳进得去），只是**不再有菜单节点**可钉。
    # ⚠️ `/dashboard` 那条一字未动：节点码仍是 `dashboard:view`（零授权 delta）。
    # 发货单（issue #5939）：新菜单节点 ⇒ 路由守卫（`(dashboard)/layout.tsx` 的 ROUTE_PERMISSION_MAP）
    # 与节点必须成对登记（判据 11 ③：未登记即红）。
    "/shipments": "发货单",
    # 入库单（issue #5976）：菜单节点早有码 `inbound:view`，而守卫表此前**没有这一项** ⇒
    # 「菜单隐藏、地址栏直达不被拦」。本前缀同时覆盖 `/inbound-orders/new`。
    # 供应商（issue #7369）：新菜单节点 ⇒ 守卫与节点成对登记（判据 11 ③）。
    "/suppliers": "供应商",
    # 采购单（issue #7369 段 4）：页面守卫码 = 菜单节点码 = 第一屏读端点码（三处逐字同码）。
    "/purchase-orders": "采购单",
    "/inbound-orders": "入库单",
    # 在线接待（issue #5977）：守卫表此前只有 `/chat` ⇒ 覆盖不到 `/agent-workspace/*`。
    # 登记的是**父前缀** `/agent-workspace`（子树唯一菜单节点 = 「在线接待」；根 = 重定向占位页、
    # `sessions` = 会话监控都**没有侧边栏节点**）—— 三者同一码 `agent:session`（= 该节点码）。
    "/agent-workspace": "在线接待",
    # 库存明细（issue #6404）：新菜单节点 + 新路由守卫**成对登记**（判据 11 ③：未登记即红）。
    # 节点码 = 守卫码 = 该页第一屏读端点码（`StockLedgerController` 方法级 `product:list`）。
    "/stock-ledger": "库存明细",
    # 盘点单（issue #7373）：节点码 = 守卫码 = 该页第一屏读端点码（`StocktakeController` 方法级 `inbound:view`）。
    "/stocktakes": "盘点单",
    # 出库单（V196 / issue #7750）：新菜单节点 ⇒ 守卫与节点成对登记（判据 11 ③）。
    "/outbound-orders": "出库单",
    # 🔴 2026-10-09（issue #6580）：`/settings/params`（「参数总览」一级项）已撤掉 ⇒ 本锚点
    # **删除**（陈旧登记即红：该 path 已不在 `config/menu.ts`）；旧链 `/settings/params` 保留为
    # 重定向（其守卫前缀 `/settings/params` 随之登记进 `ROUTE_WITHOUT_MENU_NODE`）。
}

#: 没有可钉菜单节点的路由前缀（逐条带理由；**新增路由不登记即红** —— 见判据 11 ③ 末段）。
ROUTE_WITHOUT_MENU_NODE: dict[str, str] = {
    "/chat": "会话页没有侧边栏节点（「在线接待」的路径是 `/agent-workspace/human-sessions`）⇒ 守卫码 `agent:session` 无节点可钉",
    "/categories": "分类管理**没有独立侧边栏节点**（入口在商品列表页内，同 `READ_CODE_ANCHORS`）⇒ 该码由判据 10 的 `PAGE_READ_CODES['product:list']` 承担",
    "/processing-orders": "作业单唯一入口已并入「作业看板」（issue #4357）⇒ 本前缀只作旧链接兼容，节点归「作业看板」",
    # 🔴 2026-10-09（issue #6580）：下面三条都是「**旧入口保留、不再有菜单项**」的兼容前缀 ——
    # 仓内口径 = 旧深链不 404 ⇒ 页面/重定向保留、守卫码保留，但**菜单项已移除**（故无节点可钉）。
    # ⚠️ 判据 11③ 的「无节点必须逐条带理由」正是为这种形态设的：删菜单项时**必须**来这里登记，
    # 否则「地址栏直达不被拦」会静默发生。
    "/production/processing": "「加工项管理」菜单项已移除（issue #6580：功能体并入 `/settings` 生产设置页内的配置域）⇒ 本前缀只作旧链兼容（重定向 `/settings?domain=processing-fee`），节点归「生产设置」",
    # ⚠️ 2026-10-13（issue #6825）**措辞改准**：改前写「重定向 `/settings?domain=craft-route`」，
    # 而实测**只有** `?tab=calc` 那一支会重定向（`production/routings/page.tsx` 的 `router.replace`
    # → `/settings?domain=calc`：算料写面已收敛进算料口径域）；无 `tab` / `tab=process` / `tab=cut`
    # **仍在本页渲染功能体**（薄壳保留，理由见 `docs/design/enterprise-settings-redesign.md` §6 债务第 4 条）。
    # 本条的用途不变（该前缀没有菜单节点可钉），但不许再把「部分重定向」写成「整体重定向」。
    "/production/routings": "「工艺配置」菜单项已移除（issue #6580：功能体并入 `/settings`）⇒ 本前缀没有菜单节点可钉、节点归「生产设置」；⚠️ **只有** `?tab=calc` 这一支是旧链兼容重定向（issue #6825 → `/settings?domain=calc`），其余形态仍在 `/production/routings` 渲染本页功能体",
    "/settings/params": "「参数总览」一级项已撤掉（issue #6580：内容回到 `/settings` 页内的配置域）⇒ 本前缀只作旧链兼容（重定向 `/settings`），节点归「生产设置」",
    "/settings/wechat-kf": "微信客服接入（issue #9230）是设置子页，入口从 `/settings` 进入、无独立侧边栏节点；守卫码 `system:manage` 与页面写面（secret 加密落库）同源",
    "/settings/print-stations": "生意管家打印站（issue #9871）是设置子页，入口从 `/settings` 的「企业信息」域进入、无独立侧边栏节点；守卫码 `system:manage` 与打印站管理面端点（PrintStationController 类级）同码",
    # 🔴 2026-10-17（issue #7087）：「每日简报」**菜单项已删除** ⇒ 本前缀**不再有菜单节点可钉**
    # （与上面四条同族形态 = 「旧入口保留、菜单项移除」）。守卫前缀 `/briefing` 仍在
    # `(dashboard)/layout.tsx` 的 `ROUTE_PERMISSION_MAP` 里、码一字不动（`dashboard:view`），
    # 页面已是**重定向薄壳** → `/dashboard`（`briefing/page.tsx`，正文删除）⇒ 旧深链不 404。
    # ⚠️ 判据 11③ 要求「无节点必须逐条带理由」：这条就是那个理由（不许删守卫前缀来「对齐」）。
    # 2026-12-29（issue #10837）：价格本菜单项已按用户要求从「订单/商品」组移除（页面与路由保留）
    "/price-books": "「价格本」二级菜单已移除（issue #10837）⇒ 页面与路由守卫保留（`order:list`），无菜单节点可钉；地址栏直达仍受守卫拦",
    "/briefing": "「每日简报」菜单项已移除（issue #7087：结论卡改挂在「经营看板」上、由企业开关驱动）⇒ 本前缀只作旧深链兼容（重定向薄壳 → `/dashboard`），**无菜单节点可钉**（节点归「经营看板」，同码 `dashboard:view`）",
    # 报表中心（issue #8852，用户 2026-11-09）：「经营概览」+「报表中心」合并为一页「经营报表」
    # ⇒ `/reports` 只剩重定向薄壳（→ `/dashboard`），无菜单节点可钉；守卫前缀与码一字不动。
    "/reports": "「报表中心」菜单项已并入「经营报表」（issue #8852）⇒ 本前缀只作旧深链兼容（重定向薄壳 → `/dashboard`），**无菜单节点可钉**（节点归「经营报表」，同码 `dashboard:view`）",
    # 🔴 2026-10-24（issue #7593，用户裁定「审批中心菜单放置到右上角……不要单独搞个菜单」）：
    # 这是**新形态**（不是旧链兼容）—— 页面完整保留、**入口本身**就是顶栏待办入口（`ApprovalBell`），
    # 菜单里没有它、也**不该**有它。守卫前缀与码一字不动（`finance:view`，与「财务对账」同码
    # ⇒ 有财务读权的岗位照旧进得去；无码者地址栏直达仍被拦）。
    # ⚠️ 判据 11③ 要求「无节点必须逐条带理由」：这条就是那个理由（**不许**为了「对齐」把页面或守卫删掉）。
    # 该页第一屏读端点（`approvalApi.list`，类级 `finance:view`）的码一致性由 `ApprovalController`
    # 的类级注解 + `approvals.test.tsx` 承担（菜单节点已不存在 ⇒ 判据 12 的命题在此页不适定）。
    "/approvals": "「审批中心」菜单项已移除（issue #7593：入口改为**顶栏待办入口** `ApprovalBell`）⇒ 页面与守卫保留、**无菜单节点可钉**；码仍为 `finance:view`（与「财务对账」同码，零授权 delta）",
    # 缺料风险（issue #6282）：**新页面、暂无侧边栏节点**（本包 = 页面本体；入口随之）。
    # 守卫码 = 该页第一屏读端点（`GET /api/admin/materials/shortage`，`MaterialShortageController`
    # 方法级）的 `product:list` —— 与「省料分析 / 库存明细」同一把尺子，零授权 delta。
    # ⚠️ 菜单节点落地时**必须**把本条目销账并改登记进 `ROUTE_MENU_ANCHORS` + `MENU_READ_ENDPOINT_ANCHORS`
    # （判据 12 的覆盖段：菜单节点 ⇄ 第一屏读端点锚点**双向相等**）。
    "/production/material-shortage": "缺料风险页**尚无菜单节点**（issue #6282 本包只落页面本体；侧边栏节点牵动前端三列清单 + 服务端两处菜单源，属独立变更面）⇒ 页面与守卫保留、**无菜单节点可钉**",
}


def problems_route_guard(w: World) -> list[str]:
    """判据 11：`ROUTE_PERMISSION_MAP` 的**前缀序**与**码锚定**（issue #5291 收口）。

    三段（缺任何一段这条判据就有漏网形态）：
      ① **前缀序不得遮蔽**：任何条目的前缀都不得是**更早**条目的真前缀（`find()` 先命中即短路）；
      ② **码必须在权限目录里**：否则该路由**对所有角色恒 403**（码名打错 / 码已删）；
      ③ **前缀 ↔ 菜单节点**：登记的前缀必须解析到 `config/menu.ts` 的节点、且码逐字相等
         （侧边栏看得见而页面 403，或反之）；**未登记的前缀不登记即红**，台账陈旧也红。
    """
    out: list[str] = []
    entries = w.route_guard
    prefixes = [p for p, _ in entries]

    for p in sorted({q for q in prefixes if prefixes.count(q) > 1}):
        out.append(f"路由前缀 `{p}` 重复登记 ⇒ `find()` 只命中第一条，后一条是**死条目**")
    for p in prefixes:
        if not p.startswith("/"):
            out.append(f"路由前缀 `{p}` 不以 `/` 开头 ⇒ `pathname.startsWith` 永不命中（守卫失效）")

    # ① 遮蔽：更宽的前缀排在更具体的子路径之前 ⇒ 子路径永远命中不到
    for i, (p, _) in enumerate(entries):
        for q in prefixes[:i]:
            if p != q and p.startswith(q):
                out.append(
                    f"路由 `{q}` 排在更具体的 `{p}` 之前 ⇒ `{p}` 被短路成死条目："
                    "持更宽那侧码的人通吃、持该页自己的码的人被 403（两个方向的错都有）"
                )

    # ② 码必须在权限目录里
    catalog = set(w.catalog)
    for c in sorted({c for _, c in entries} - catalog):
        out.append(f"路由守卫要求码 `{c}`，它不在权限目录里 ⇒ 该路由**对所有角色恒 403**")

    # ③ 前缀 ↔ 菜单节点（真值 = 菜单源）
    known = set(prefixes)
    nodes = w.menus.get("frontend", {})
    for p, node in sorted(ROUTE_MENU_ANCHORS.items()):
        if p not in known:
            out.append(f"`ROUTE_MENU_ANCHORS` 登记的前缀 `{p}` 已不在 `ROUTE_PERMISSION_MAP` 里（陈旧登记）")
            continue
        if node not in nodes:
            out.append(f"`ROUTE_MENU_ANCHORS['{p}']` 指的节点『{node}』在 `config/menu.ts` 里不存在（陈旧登记）")
            continue
        guard_code = next(c for pp, c in entries if pp == p)
        if nodes[node] != guard_code:
            out.append(
                f"路由 `{p}` 的守卫码 = `{guard_code}` ≠ 菜单节点『{node}』的码 = `{nodes[node]}` "
                "⇒ 侧边栏与页面守卫各说各话（一方改了、另一方没跟上）"
            )

    for p in sorted(set(ROUTE_WITHOUT_MENU_NODE) - known):
        out.append(f"`ROUTE_WITHOUT_MENU_NODE` 登记的 `{p}` 已不在 `ROUTE_PERMISSION_MAP` 里（陈旧登记）")
    for p in sorted(known - set(ROUTE_MENU_ANCHORS) - set(ROUTE_WITHOUT_MENU_NODE)):
        out.append(
            f"路由 `{p}` 既没有菜单节点锚点、也没有「无节点」理由 ⇒ **新增页面守卫必须先登记**"
            "（否则它改了码不会有东西变红）"
        )
    return out


# ══════════════════════════════════════════════════════════════════════════════
# 判据 12 的专属面：菜单节点码 ≡ 该页**第一屏读端点**的生效码（issue #5675）
# ══════════════════════════════════════════════════════════════════════════════

#: 前端页面目录（Next.js 路由组；`MENU_READ_ENDPOINT_ANCHORS` 的 `page` 相对它拼）。
DASHBOARD_APP = REPO_ROOT / "frontend" / "admin-web" / "src" / "app" / "(dashboard)"
#: 前端 api 客户端（判据 12 的**第二跳**：`xxxApi.fn` → HTTP 端点）。
API_TS = REPO_ROOT / "frontend" / "admin-web" / "src" / "lib" / "api.ts"
#: 第二个 api 源文件（issue #6579）：`api.ts` 有行数棘轮 ⇒ 新面单开模块；
#: 判据 12 的第二跳必须能看见它（否则第一屏调用解析不出 URL ⇒ 锚点自证红）。
API_CONFIG_READINESS_TS = (
    REPO_ROOT / "frontend" / "admin-web" / "src" / "lib" / "api-config-readiness.ts"
)
#: 第三个 api 源（issue #10561）：操作日志 API 单开模块（api.ts 有行数棘轮）。
API_AUDIT_TS = (
    REPO_ROOT / "frontend" / "admin-web" / "src" / "lib" / "audit-api.ts"
)
#: 存量回填迁移（**第三个**岗位来源：读码回填谓词，与种子同谓词）。
V129_SQL = (
    REPO_ROOT / "backend/admin-api/src/main/resources/db/migration"
    / "V129__backfill_domain_read_permissions.sql"
)


@dataclass(frozen=True)
class MenuReadAnchor:
    """一条「节点 → 页面」的锚（判据 12 里**唯一**手写的东西）。

    `page` 是相对 `frontend/admin-web/src/app/(dashboard)/` 的页面文件；**端点与码一律现取**：
      ① `parse_menu_ts_nodes` 给出该节点的 `path` / `permissionCode`；
      ② 页面源码里**由 `useEffect` 驱动**的 api 调用（第一屏，不是点击才跑）；
      ③ `lib/api.ts` 把 api 函数解析成 URL；
      ④ `JavaEndpointIndex` 给出该 URL 的**生效码**（方法级优先）。
    四跳都是读源码，**没有一处靠推断**（issue #5675 范围①的要求）。
    """

    node: str
    page: str
    calls: tuple[str, ...]


#: `menu.ts` 节点 `path` → 页面文件 + **该页第一屏真实调用的 api 函数**（逐页读源码得出，不是推断）：
#: 只收「挂载即跑」那条链上的调用 —— 勾选/翻页/tab 切换才跑的调用（如 `/production/pool` 的
#: `preview`、`/knowledge` 的候选/模板、`/production/routings` 的算料配置）**不收**，
#: 否则会把交互面的码算成第一屏的码（实测踩过：入库单页的「建单表单」商品下拉会让
#: `product:list` 混进来，凭空造出并不存在的 403 受害者）。
#: **每个带 `path` 的节点都必须在这里**（未登记即红）。
MENU_READ_ENDPOINT_ANCHORS: dict[str, MenuReadAnchor] = {
    "/dashboard": MenuReadAnchor("经营报表", "dashboard/page.tsx", (
        "dashboardApi.getStats", "dashboardApi.getOrderTrend",
        "dashboardApi.getProductRanking", "dashboardApi.getRecentOrders",
        "briefingApi.getConfig")),
    # 🔴 issue #8852：报表中心并入「经营报表」后 `/reports` 是重定向薄壳（无菜单节点）⇒ 本锚点销账；
    # 报表五卡的第一屏读端点随组件进入 `/dashboard`，端点码仍是 `dashboard:view`（与页面码同码）。
    # 🔴 2026-10-17（issue #7087）：`/briefing` 的锚点**销账** —— 该页只剩 `redirect('/dashboard')`
    # （正文删除）⇒ **第一屏没有任何读端点调用**，而本台账的每个 `path` 都必须对应一个菜单节点
    # （「节点码 ≡ 该页第一屏读端点码」这条判据在**没有节点**时无从成立）。
    # ⇒ 销账（陈旧登记即红），而不是给它硬凑一个 zero-call 的形态 ——
    # 路由/守卫/重定向仍由判据 11 的 `ROUTE_WITHOUT_MENU_NODE['/briefing']` 承接。
    # ⚠️ `/dashboard` 那条一字未动（含 `briefingApi.getConfig`：结论卡仍在经营看板上，开关驱动它）。
    "/agent-workspace/human-sessions": MenuReadAnchor(
        "在线接待", "agent-workspace/human-sessions/page.tsx",
        ("agentSessionApi.getSessions", "agentSessionApi.getSession")),
    "/knowledge": MenuReadAnchor("知识库", "knowledge/page.tsx", ("knowledgeApi.getCards",)),
    "/products": MenuReadAnchor("商品管理", "products/page.tsx", ("productApi.getProducts",)),
    "/orders": MenuReadAnchor("订单管理", "orders/page.tsx", ("orderApi.getOrders",)),
    "/after-sales": MenuReadAnchor("售后工单", "after-sales/page.tsx", ("afterSalesApi.getTickets",)),
    "/customers": MenuReadAnchor("客户列表", "customers/page.tsx", (
        "customerApi.getCustomers", "customerApi.getCustomerTags")),
    "/finance": MenuReadAnchor("财务对账", "finance/page.tsx", (
        "financeApi.getSummary", "financeApi.getTransactions", "financeApi.getReconciliation")),
    # 🔴 2026-10-24（issue #7593）：「审批中心」菜单项已撤除（入口改顶栏 `ApprovalBell`）⇒ 页面第一屏
    # 读端点（`approvalApi.list`，类级 `finance:view`）**不再有菜单节点可对**，本锚点同批销账。
    # 该页的读码仍由 `ROUTE_WITHOUT_MENU_NODE['/approvals']` 的理由承担（与 `/briefing` 同族形态）。
    "/production": MenuReadAnchor("作业单", "production/page.tsx", ("processingOrderApi.list",)),
    "/production/pool": MenuReadAnchor("批量派单", "production/pool/page.tsx",
                                       ("poolBoardApi.getBoard",)),
    # 计件工资（issue #5653 追加）：本页第一屏**两块读面** —— 报表（`summary`）+ 结算单列表
    # （`settlements`，两处都是 `production:view` ⇒ 码集仍是一个 ⇒ 不需要 `MULTI_READ_ENDPOINT_PAGES`）。
    # 新读端点消费面**真实新增**了 ⇒ 台账同步（不是「改判据迁就实现」）。
    "/production/piecework": MenuReadAnchor("计件工资", "production/piecework/page.tsx",
                                            ("productionApi.getPieceworkSummary",
                                             "productionApi.getPieceworkSettlements")),
    # 质检记录（issue #7140 = #5652 的商家面；#7945 改判后 PC 只读）：
    # 第一屏 = 指标（stats）+ 质检流水（list），两者方法级码都是 `production:inspect`；
    # 待检清单（targets）已从 PC 撤下（判定入口只在手机端）⇒ 不再登记为第一屏调用。
    "/quality-inspections": MenuReadAnchor("质检记录", "quality-inspections/page.tsx",
                                           ("qualityInspectionApi.list",
                                            "qualityInspectionApi.stats")),
    # 返工单（issue #7377）：节点码 `after_sales:view` = 本页第一屏读端点（`reworkOrderApi.list`）的
    # 方法级码 —— 与售后工单同域复用，零授权 delta。
    "/rework-orders": MenuReadAnchor("返工单", "rework-orders/page.tsx", ("reworkOrderApi.list",)),
    # 供应商（issue #7369）：节点码 inbound:view = 本页第一屏读端点（GET /api/admin/suppliers）的
    # 方法级 @RequirePermission（逐字同码，不新造 supplier:view）。
    "/suppliers": MenuReadAnchor("供应商", "suppliers/page.tsx", ("supplierApi.list",)),
    # 采购单（issue #7369 段 4）：节点码 inbound:view = 本页第一屏读端点（GET /api/admin/purchase-orders）的方法级码。
    "/purchase-orders": MenuReadAnchor("采购单", "purchase-orders/page.tsx", ("purchaseOrderApi.list",)),
    "/inbound-orders": MenuReadAnchor("入库单", "inbound-orders/page.tsx", ("inboundOrderApi.list",)),
    # 发货单（issue #5939）：菜单节点码 `order:list` = 本页第一屏读端点码（GET /api/admin/shipments）
    # —— 取**既有**码（不新造 shipment:view），与「订单列表」同一把尺子。
    "/shipments": MenuReadAnchor("发货单", "shipments/page.tsx", ("shipmentApi.list",)),
    "/production/remnants": MenuReadAnchor("余料台账", "production/remnants/page.tsx",
                                           ("remnantApi.ledger",)),
    # 🔴 2026-10-07（issue #6459）：省料看板首屏重做后**只调一条读面**（`saving-board`）——
    #    旧的 `savingBoardApi.trend` 随「单位产出消耗」表一起从页面上退场 ⇒ 本锚点同步缩短
    #    （口径 = 只许缩短：声明陈旧会被判据 12 当场点名为「锚点声明的 X 不在 effect 驱动面上」）。
    "/production/saving-board": MenuReadAnchor("省料分析", "production/saving-board/page.tsx",
                                               ("savingBoardApi.board",)),
    # 库存明细（issue #6404）：节点码 `product:list` = 本页第一屏读端点
    # （`GET /api/admin/stock-ledger`，`StockLedgerController` 的**方法级** `@RequirePermission`）
    # —— 与「省料看板」同款：按子菜单粒度把节点码收敛到该页读码，不新造权限点。
    # ⚠️ 只收挂载即跑的 `stockLedgerApi.ledger`（由 `load` 在 `useEffect` 里触发）；
    # 商品搜索框的 `productApi.getProducts` 是**点击才跑**，按本节口径**不收**（否则会把交互面的码
    # 算成第一屏的码 —— 节注释里记着实测踩过的同款坑）。
    "/stock-ledger": MenuReadAnchor("库存明细", "stock-ledger/page.tsx", ("stockLedgerApi.ledger",)),
    # 盘点单（issue #7373）：第一屏只有列表一个读端点（明细是**点击行**才拉的，按本节口径不收）。
    "/stocktakes": MenuReadAnchor("盘点单", "stocktakes/page.tsx", ("stocktakeApi.list",)),
    # 🔴 V196 / issue #7750：出库单（`/outbound-orders`）第一屏读 `GET /api/admin/outbound-orders`
    # （方法级 `inbound:view`，与菜单节点码同一把尺子）。
    "/outbound-orders": MenuReadAnchor("出库单", "outbound-orders/page.tsx", ("outboundOrderApi.list",)),
    "/employees": MenuReadAnchor("员工管理", "employees/page.tsx", (
        "employeeApi.getEmployees", "employeeApi.loadPositions")),
    "/roles": MenuReadAnchor("岗位权限", "roles/page.tsx", (
        "roleApi.getRoles", "permissionApi.getPermissions")),
    # 🔴 2026-10-09（issue #6580）**口径收窄**（不是放宽，见本条目注释）：
    # 只收**本页自身 `useEffect` 驱动面**的调用 —— `load()`（`useEffect(() => { void load() }, [load])`）
    # 里的五个生产配置域读面，全部 = `production:view`（= 菜单节点码 = 路由守卫码）⇒ 本例**单码页**。
    # 为什么此前登记了 8 个：合并页里 `settingsApi.getSettings` / `getAiConfig` / `briefingApi.getConfig`
    # 都在**域面板子组件**里、且面板本身**按各自码条件挂载**（`config-center-domains.ts` 的
    # `requiredCode` + 页内 `.filter(d => has(d.requiredCode))`；#6573 既定口径「不持该码的域不渲染也不请求」）
    # ⇒ 对不持 `system:manage` 的生产岗（operator / product_manager），这三个调用**根本不会发生**：
    # 把它们算作「该页第一屏读端点」会把**条件挂载的域面**误当成无条件第一屏 ⇒ 凭空造出
    # 「菜单看得见、点进去 403」的读数（本轮实测：判据 12 的残留台账 / 零 403 段 / 多端点页表 /
    # 可见性 gap 四处同时红）。收窄后四处机械约束同时满足，且**不解释任何真实不一致**。
    # ⚠️ 边界（如实登记）：若将来经营域改成**无条件挂载**（去掉域级门控），本锚点必须同批把那三个调用
    # 收回来 —— 判据 12 的「声明面自证」（②-a：声明的调用必须仍在该页 effect 驱动面上）只看**包含**
    # 关系，收不回这一条（放宽方向）由 `test_rbac_submenu_granularity.py` 的零 403 段与页面自身判据承重。
    # 🔴 2026-11-04（issue #6579）**锚点再收窄**：配置主线的读数改由**一个聚合端点**给
    # （`GET /api/admin/config-readiness`，方法级 `production:view`）⇒ 原先那五个生产域读面
    # **不再是本页第一屏的调用**（它们分别由各域面板按需自取）。剩下的两个调用都是：
    #   · `configReadinessApi.get` —— 主线的唯一读面（本页 effect 驱动）；
    #   · `productionApi.getCraftCalcConfig` —— 算料域面板要**整份配置**（聚合端点只给 `source`），
    #     同一个码 `production:view`（不引入第二个第一屏码）。
    # ⚠️ 口径不变（只许缩短 + 不得凭空多算）：声明的调用必须仍在该页 effect 驱动面上。
    "/settings/audit-logs": MenuReadAnchor("操作日志", "settings/audit-logs/page.tsx",
                                           ("auditApi.getAuditLogs",)),
    "/settings/enterprise": MenuReadAnchor("企业资料", "settings/enterprise/page.tsx", (
        "settingsApi.getSettings",)),
    "/settings": MenuReadAnchor("生产设置", "settings/page.tsx", (
        "configReadinessApi.get", "productionApi.getCraftCalcConfig")),
    # 🔴 2026-10-09（issue #6580）：`/settings/params`（「参数总览」一级项）已撤掉 ⇒ 本锚点
    # **删除**（该 path 已不在 `menu.ts`；陈旧登记即红）。
    "/notifications": MenuReadAnchor("通知中心", "notifications/page.tsx",
                                     ("notificationApi.getNotifications",)),
}


@dataclass(frozen=True)
class MenuReadResidual:
    """残留登记的四件套：**理由 + 显形条件 + 谁负责**，外加（有 403 受害者时必需的）**认领**。"""

    reason: str
    surfaces_when: str
    owner: str
    #: 该路径**确有** 403 受害者时，逐条认领（谁、缺什么码、为什么本单不改）——空 ⇒ 受害者段判红；
    #: 反过来，若无受害者却写了认领 ⇒ 陈旧认领，也判红（它在替未来的真受害者放行）。
    victims_ack: str = ""


#: 🔴 **只许缩短的残留台账**（issue #5675）：`节点码 ≠ 该页第一屏读端点码` 且本单**有意不修**的项。
#: 两条机械约束（都在 `problems_menu_read_parity` 里判）：
#:   ① 台账里**每一条**都必须仍然真的不一致 —— 不一致消失而条目还在 ⇒ **红**（逼人删掉它）；
#:   ② 判据发现的**每一个**不一致都必须在这里具名 —— 未登记 ⇒ **红**。
#: 于是「新增一处不一致」与「修好了却不销账」都是可红的动作，台账只会变短。
#:
#: ⚠️ 与 `MULTI_READ_ENDPOINT_PAGES` 的分工（#5675 收口包）：**本台账装「不一致性」**（设计上要被
#: 销掉的债 ⇒ 只许缩短）；**那张表装「结构性事实」**（一页第一屏并发哪几个码，冻结、不承诺缩短）。
#: 分工不是修辞：把结构事实塞进本台账，「只许缩短」的压力会变成「硬凑一个码」的动机 —— 而硬凑
#: 一个码就得改某侧注解 ⇒ 改某个岗位集合的可见性或可做性（本台账三条多端点项的 `reason` 逐条记着
#: 为什么两个方向都不能走）。
MENU_READ_PARITY_RESIDUALS: dict[str, MenuReadResidual] = {
    # 🔴 2026-10-09（issue #6580）**整表销账**（P4 的目标形态恢复：每个子菜单恰好一个码）。
    # 唯一那条 `/settings` 已随上一条口徑收窄而消失：该页第一屏（本页自身 effect 驱动面）**只有一个码**
    # `production:view`，与菜单节点码、路由守卫码三处同码 ⇒ 既没有残留、也没有 403 受害者。
    # ⚠️ 这不是放宽：本表**只许缩短**，且「不一致消失而条目还在 ⇒ 红」照旧 ——
    # 谁若把某个域的无条件调用接回页面自身 effect（造出真·多码第一屏），本表与
    # `MULTI_READ_ENDPOINT_PAGES` 两条机械约束会同时要求具名登记。
}


@dataclass(frozen=True)
class MultiReadEndpointPage:
    """一页第一屏**并发多个不同码**的读端点时的**结构性**登记（#5675 收口包新增）。"""

    node: str
    #: 该页第一屏**现取**到的全部非 None 端点码（判据逐值比对 ⇒ 多一个 / 少一个都红）。
    codes: frozenset[str]
    reason: str
    owner: str


#: 🔴 多端点页登记表（#5675 收口包）：判据 12 的命题「节点码 ≡ 该页**第一屏读端点码**」只在
#: 「第一屏**恰好一个**读端点码」的页面上适定。#5675 正是按这个前提修的「计件工资」页 ——
#: 它的 PR body 逐字写着「两页第一屏都**只调一个读端点**（无聚合旁路），故不存在『硬凑一对』的情形」。
#: 而下面这些页面在同一时刻**并发** ≥2 个不同码的第一屏读端点 ⇒ 不存在「那一个」码可对齐；
#: 硬凑一个码 = 改某个岗位集合的可见性或可做性（每条的 `reason` 记着两个方向各会改谁）。
#:
#: 三条机械约束（都在 `problems_menu_read_parity` 里判）：
#:   ① **覆盖**：第一屏现取到 ≥2 个不同码的页面**必须**在此具名（未登记 ⇒ 红）—— 判据 12 的
#:      「单端点」前提被打破时必须有东西提醒，否则它会在无人察觉时退化成空断言；
#:   ② **冻结**：登记的码集必须与**现取**逐值相等（多一个 / 少一个 ⇒ 红）—— 给某页新增或改挂一个
#:      第一屏端点码，不会被「这页已经登记过了」吞掉；
#:   ③ **陈旧**：已不再并发多码的页面（或 path 已不在 `menu.ts`）必须删掉本条（⇒ 红）——
#:      结构性登记与残留台账同口径，**只许缩短**。
#: 🔴 **本表不是豁免**：它**不解释任何不一致**。节点码只命中其中一个码 ⇒ 该页**同时**进
#: `MENU_READ_PARITY_RESIDUALS`（判据 12 第 ③ 段）；持节点码却缺其余码的岗位 ⇒ 照旧走第 ④ 段
#: 的零 403 受害者与 `victims_ack` 认领。表里今天只剩 `/settings` 一条（P4 把另外两条按子菜单粒度收敛掉了），它同时仍在残留台账里。
MULTI_READ_ENDPOINT_PAGES: dict[str, MultiReadEndpointPage] = {
    # 🔴 2026-10-09（issue #6580）**整表销账**（同上一张表）：本轮之前唯一一条 `/settings`
    # 随锚点口径收窄而不再是多码页。三态判据照旧由 `test_multi_endpoint_registry_is_self_clearing`
    # 用**内存合成**的坏形态压（该夹具已改为合成，不再依赖真表里有数据）。
}


def _js_block(text: str, open_brace: int) -> str:
    """从 `{` 起做括号配平取块（TS/JS 源码的粗粒度切分，够用即止）。

    ⚠️ 如实登记：字符串/注释里的裸花括号会干扰配平。失配的后果是**块偏大或偏小**，
    偏大 ⇒ 多收调用（更容易红），偏小 ⇒ 可能漏判 —— 故有两道补偿：`/notifications` 这类
    极简页也照样解析出调用（解析出 0 个调用 ⇒ 红），且注入式红证覆盖两个方向。
    """
    depth = 0
    for i in range(open_brace, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return text[open_brace:i + 1]
    return text[open_brace:]


def page_first_screen_text(page_text: str) -> str:
    """页面源码里**由 `useEffect` 驱动**的可执行面（= 判「第一屏读端点」的语料）。

    = 每个 `useEffect(() => { … }, […])` 的块体 ∪ 这些块体里**被调用**的本地函数定义体
    （一跳：`useEffect(() => { load() }, [load])` 是仓里最常见的形态）。
    「点击才跑」的处理函数**不在**这个面里 ⇒ 把第一屏调用挪进按钮不会静默通过。

    ⚠️ 边界（如实登记）：`useEffect` 的依赖形态多样（`[]` / `[loader]` / `[tab]`），本判据**不**逐一
    证明「该 effect 一定在挂载时跑」；它证明的是「这些调用由某个 effect 驱动、不是纯交互路径」。
    真正的锚是台账里逐条读过的页面（`MENU_READ_ENDPOINT_ANCHORS`）+ 下面四跳现取的端点码。
    """
    parts: list[str] = []
    driven: set[str] = set()
    for m in re.finditer(r"useEffect\(\s*\(\)\s*=>\s*\{", page_text):
        body = _js_block(page_text, m.end() - 1)
        parts.append(body)
        driven |= set(re.findall(r"\b(\w+)\s*\(", body))
    for name in sorted(driven):
        for pat in (rf"const\s+{name}\s*=\s*useCallback\(", rf"function\s+{name}\s*\("):
            for m in re.finditer(pat, page_text):
                brace = page_text.find("{", m.end())
                if brace != -1:
                    parts.append(_js_block(page_text, brace))
    return "\n".join(parts)


def parse_frontend_api_calls(text: str, *extra_texts: str) -> dict[tuple[str, str], tuple[str, str]]:
    """前端 api 客户端：`(api 对象名, 方法名) → (verb, url)`。

    🔴 键**必须带对象名**：方法名跨对象大量重名（`list` / `preview` / `detail` …）——
    只按方法名解析会把 `processingOrderApi.list` 读成 `inboundOrderApi.list` 的 URL
    （issue #5675 实测踩过：拿错端点 ⇒ 判据拿别人的码去比）。

    🔴 `extra_texts`（issue #6579）：`lib/api.ts` 有**只许向下**的行数棘轮
    （`tests/unit_ci_workflows/loc_freeze_ledger.json`）⇒ 新接口面单开模块
    （`lib/api-config-readiness.ts`）。若解析器只认 `api.ts`，新模块里的调用会解析不出 URL
    ⇒ 锚点自证当场红；更糟的形态是「为了过判据把调用塞回 api.ts」（棘轮上限一到就写不进去）。
    ⇒ 解析器接受**多个 api 源文件**，语义不变（同一套 `(对象, 方法)` 键）。
    """
    out: dict[tuple[str, str], tuple[str, str]] = {}
    for source in (text, *extra_texts):
        for m in re.finditer(r"export const (\w+)\s*=\s*\{", source):
            obj = m.group(1)
            segment = _js_block(source, m.end() - 1)
            for call in re.finditer(
                r"request\.(get|post|put|patch|delete)\s*(?:<[^()]*>)?\s*\(\s*[`'\"]([^`'\"]+)",
                segment,
                re.S,
            ):
                decls = re.findall(r"\n\s*(\w+)\s*:\s*(?:async\s*)?\(", segment[:call.start()])
                if decls:
                    out.setdefault((obj, decls[-1]), (call.group(1).upper(), call.group(2)))
    assert len(out) >= 100, f"api.ts 只解析出 {len(out)} 个调用 ⇒ 判据会空跑（fail-closed）"
    return out


def _norm_endpoint_url(url: str) -> str:
    """`/api/admin/agent-sessions/${id}` → `…/{}`（与 `JavaEndpointIndex` 的模板口径对齐）。"""
    return re.sub(r"\$\{[^}]*\}", "{}", url)


def _effective_codes(w: World, verb: str, url: str) -> tuple[str | None, ...] | None:
    """端点的**生效码**（精确命中优先，其次 `{}` 模板正则回退）；端点查不到 ⇒ None。"""
    path = _norm_endpoint_url(url)
    exact = w.all_eps.get((verb, path))
    if exact:
        return tuple(sorted((ep.permission for ep in exact), key=str))
    hits: list[str | None] = []
    for (v, tpl), eps in w.all_eps.items():
        if v != verb:
            continue
        rx = re.compile("^" + re.escape(tpl).replace(re.escape("{}"), "[^/]+") + "$")
        if rx.match(path):
            hits.extend(ep.permission for ep in eps)
    return tuple(sorted(set(hits), key=str)) if hits else None


def _holder_roles(w: World, code: str | None) -> tuple[str, ...]:
    """三处岗位来源（种子 / 硬编码回退）里持该码的岗位（`*` 通配恒真）。"""
    if code is None:
        return ()
    out: set[str] = set()
    for label, table in (("seed", w.roles), ("fallback", w.role_fallback)):
        for role, codes in table.items():
            if "*" in codes or code in codes:
                out.add(f"{role}@{label}")
    return tuple(sorted(out))


def problems_menu_read_parity(w: World) -> list[str]:
    """判据 12：`menu.ts` 每个节点的码 ≡ 它 `path` 对应页面**第一屏读端点**的生效码（issue #5675）。

    病根：菜单**可见性**只由节点码决定，而点进去成不成由端点码决定 ⇒ 两侧不同就是「可见面与可做面
    脱钩」：持节点码而不持端点码的人「菜单看得见、点进去 403」（潜伏；受害人群今天为空，但可显形）。
    五段（缺任何一段这条判据就有漏网形态）：
      ① **覆盖**：每个带 `path` 的节点必须登记锚点（未登记 ⇒ 红）；锚点也不得陈旧/错人；
      ② **四跳现取**：页面 → `useEffect` 驱动的调用 → `lib/api.ts` 的 URL → Java 生效码
         （任一跳解析不出来 ⇒ 红，**不静默跳过**）；
      ③ **一致性**：节点码必须等于该页第一屏**每个**非 None 端点码，否则必须具名登记在
         `MENU_READ_PARITY_RESIDUALS`（台账**只许缩短**：不一致消失而条目还在 ⇒ 红）；
      ④ **零 403 受害者（逐岗位复算）**：任何持节点码的岗位，必须同时持该页第一屏的每个端点码
         —— 这是「菜单看得见 ⇒ 点进去一定打得开」的机械形态（种子 + 回退两处来源）；
      ⑤ **多端点页的适用面前提**：第一屏现取到 ≥2 个不同码的页面必须具名在
         `MULTI_READ_ENDPOINT_PAGES` 且码集逐值冻结（未登记 / 与现取不符 / 已不再多码 ⇒ 红）。
         ⚠️ ⑤ **不替代** ③④：本表**不是豁免**（多端点页的不一致照样要进残留台账、受害者照样要认领）；
         它保证的是「③ 的『那一个码』前提在哪些页面上不成立」这件事**一直被记着**。
    """
    out: list[str] = []
    nodes = [n for n in parse_menu_ts_nodes(w.sources["menu:frontend"]) if n.path]
    by_path = {n.path: n for n in nodes}
    api_calls = parse_frontend_api_calls(
        w.sources["frontend:api.ts"],
        # 第二个 api 源（issue #6579）：`.get()` 而不是 `[]` —— 注入式红证用的源码表可能只裁了一部分，
        # 缺这一项时不是「静默放行」（锚点解析不出 URL 会当场断言失败），而是给出可读的缺失原因。
        w.sources.get("frontend:api-config-readiness.ts", ""),
        w.sources.get("frontend:audit-api.ts", ""),
    )

    # ⓪ 复算的**前提自证**（issue #5675）：存量租户那一路（V129）必须仍是「读码 ← 只授给
    #    原本持管理码的岗位」。它是「可见性零变化」复算的第三个来源 —— 谓词被改成「授给所有人」
    #    或「授给只持旧读码的岗位」时，本判据的种子/回退复算**看不出来**，故必须单独钉住。
    v129 = w.sources.get("sql:V129", "")
    branch = v129[v129.find("-- ②-b"): v129.find("-- ②-c")] if "-- ②-b" in v129 else ""
    for literal, why in (
        ("'production:view'", "生产域读码本身"),
        ("'processing:manage'", "回填谓词（只授给原本持管理码的岗位）"),
    ):
        if literal not in branch:
            out.append(
                f"`V129__backfill_domain_read_permissions.sql` 的 ②-b 段（生产域读码回填）里找不到 "
                f"{literal} —— {why}变了 ⇒ 「持读码的岗位集合 = 持管理码的岗位集合」这条"
                "可见性零变化复算的前提不再成立（本单的复算以它为前提）"
            )

    # ① 覆盖 + 锚点卫生（陈旧锚点 / 锚错人都不许静默）
    for path in sorted(set(MENU_READ_ENDPOINT_ANCHORS) - set(by_path)):
        out.append(f"`MENU_READ_ENDPOINT_ANCHORS['{path}']` 在 `config/menu.ts` 里找不到该 path（陈旧登记）")
    for path in sorted(set(by_path) - set(MENU_READ_ENDPOINT_ANCHORS)):
        out.append(
            f"菜单节点『{by_path[path].name}』（`{path}`）没有登记「第一屏读端点」锚点 ⇒ "
            "**新增菜单节点必须先登记**（否则它的节点码与页面读码脱钩时不会有东西变红）"
        )

    mismatching: list[str] = []
    endpoint_codes_by_path: dict[str, set[str]] = {}
    for path, node in sorted(by_path.items()):
        anchor = MENU_READ_ENDPOINT_ANCHORS.get(path)
        if anchor is None:
            continue
        if anchor.node != node.name:
            out.append(
                f"锚点 `{path}` 指的是『{anchor.node}』，而 `config/menu.ts` 该 path 现在是『{node.name}』"
                "（路径↔节点漂移 ⇒ 锚错人）"
            )
            continue
        page_rel = f"frontend/admin-web/src/app/(dashboard)/{anchor.page}"
        page_text = w.sources.get(f"page:{path}")
        if page_text is None:
            out.append(f"锚点 `{path}` 的页面源码没进源码表（{page_rel}）—— 路径漂移 ⇒ 红")
            continue
        # ②-a **声明面自证**：台账声明的每个调用必须仍在该页的「effect 驱动面」上 ——
        #     挪进纯交互路径（点击/勾选才跑）就不再是第一屏调用 ⇒ 声明陈旧，必须同步台账。
        corpus = page_first_screen_text(page_text)
        for call in anchor.calls:
            if call not in corpus:
                out.append(
                    f"锚点 `{path}` 声明的 `{call}` 不在『{node.name}』（`{page_rel}`）的"
                    " **effect 驱动面**上 ⇒ 它已被挪到纯交互路径（第一屏不再调它）或声明陈旧"
                    " ⇒ 同步 `MENU_READ_ENDPOINT_ANCHORS`"
                )
        codes: list[str | None] = []
        for call in anchor.calls:
            obj, fn = call.split(".", 1)
            target = api_calls.get((obj, fn))
            if target is None:
                out.append(
                    f"『{node.name}』第一屏调了 `{call}`，但 `frontend/admin-web/src/lib/api.ts` 里"
                    "解析不出它的 URL ⇒ 判据不静默跳过（端点未知即红）"
                )
                continue
            verb, url = target
            eps = _effective_codes(w, verb, url)
            if eps is None:
                out.append(
                    f"『{node.name}』第一屏的 `{call}` → `{verb} {url}` 在 admin-api 的端点表里查不到"
                    "（端点未落地/路径漂移 ⇒ 红）"
                )
                continue
            codes.extend(eps)
        real_codes = sorted({c for c in codes if c is not None})
        endpoint_codes_by_path[path] = set(real_codes)
        if not real_codes:
            # 第一屏全部落在**未注解端点**上（判据 8 已逐条登记那些端点）⇒ 本判据无数可对。
            continue
        for code in real_codes:
            if code == node.code:
                continue
            mismatching.append(path)
            if path not in MENU_READ_PARITY_RESIDUALS:
                out.append(
                    f"『{node.name}』（`{path}`）的节点码 = `{node.code}`，而该页第一屏读端点要 "
                    f"`{code}`（{page_rel}）⇒ 可见面与可做面脱钩。"
                    "**要么对齐两处码，要么在 `MENU_READ_PARITY_RESIDUALS` 里具名登记"
                    "（理由 + 显形条件 + 谁负责）**"
                )

    # ③ 台账只许缩短（不一致消失而条目还在 ⇒ 红）
    for path in sorted(set(MENU_READ_PARITY_RESIDUALS) - set(mismatching)):
        out.append(
            f"`MENU_READ_PARITY_RESIDUALS['{path}']` 已不再不一致（两侧现同码或该节点已不在）"
            " ⇒ **删掉这条登记**（台账只许缩短；陈旧条目会把下一次真回归读成「已登记」）"
        )
    for path, residual in sorted(MENU_READ_PARITY_RESIDUALS.items()):
        empty = [
            name for name, value in (("reason", residual.reason),
                                     ("surfaces_when", residual.surfaces_when),
                                     ("owner", residual.owner))
            if not value.strip()
        ]
        if empty:
            out.append(f"`MENU_READ_PARITY_RESIDUALS['{path}']` 缺字段 {empty}（理由/显形条件/谁负责缺一即红）")

    # ④ 零 403 受害者：持节点码 ⇒ 必持该页第一屏的每个端点码（逐岗位复算：种子 ∪ 硬编码回退）。
    #    🔴 **面外不是安全区**（migao-dev-flow §23 G4）：只算种子会漏掉「无 role_permissions 记录的
    #    历史账号」（回退路径），而那正是「菜单看得见、点进去 403」最容易存活的地方。
    #    已有具名登记的路径 ⇒ 必须由该条登记的 `victims_ack` **逐条认领**（不认领照样红）。
    victims_by_path: dict[str, list[str]] = {}
    for path, node in sorted(by_path.items()):
        endpoint_codes = endpoint_codes_by_path.get(path, set())
        if not endpoint_codes or not node.code:
            continue
        for role in _holder_roles(w, node.code):
            missing = sorted(c for c in endpoint_codes if role not in _holder_roles(w, c))
            if not missing:
                continue
            victims_by_path.setdefault(path, []).append(f"{role} 缺 {missing}")
            residual = MENU_READ_PARITY_RESIDUALS.get(path)
            if residual is not None and residual.victims_ack.strip():
                continue  # 已具名认领（见 `victims_ack`）
            out.append(
                f"🔴 403 受害者：岗位 `{role}` 持节点码 `{node.code}`（看得见『{node.name}』）"
                f"却不持该页第一屏读端点码 {missing} ⇒ 「菜单看得见、点进去 403」"
                "（零受害者段：新增岗位/改码都会在这里变红；确有裁定 ⇒ 在该路径的登记里写 `victims_ack`）"
            )
    for path, residual in sorted(MENU_READ_PARITY_RESIDUALS.items()):
        if residual.victims_ack.strip() and path not in victims_by_path:
            out.append(
                f"`MENU_READ_PARITY_RESIDUALS['{path}'].victims_ack` 声称认领了 403 受害者，"
                "但逐岗位复算**一个都没有** ⇒ 陈旧认领，删掉它（否则它会替未来的真受害者放行）"
            )

    # ⑤ 多端点页的**结构性**登记（#5675 收口包）：判据 12 的命题只在「第一屏恰好一个读端点码」的
    #    页面上适定。并发多码的页面必须具名，且码集**逐值冻结** —— 这一段的判别力形态是
    #    「某页悄悄多/少一个第一屏码」（节点码恰好命中新码时 ③ 一声不响 ⇒ 只有这里看得见）。
    #    🔴 本段**不是豁免**：它放行的每一条都仍受 ③（不一致即登记）与 ④（受害者认领）管辖。
    live_multi = {p: set(c) for p, c in endpoint_codes_by_path.items() if len(c) >= 2}
    for path in sorted(set(live_multi) - set(MULTI_READ_ENDPOINT_PAGES)):
        out.append(
            f"`{path}` 的第一屏现取到 {sorted(live_multi[path])} —— **多个不同码**，但没登记在 "
            "`MULTI_READ_ENDPOINT_PAGES` ⇒ 多端点页必须具名（判据 12 的「节点码 ≡ 那**一个**读端点码」"
            "命题对多端点页不适定；本表登记**结构事实**、不是豁免，不一致仍须进 "
            "`MENU_READ_PARITY_RESIDUALS`）"
        )
    for path in sorted(set(MULTI_READ_ENDPOINT_PAGES) - set(live_multi)):
        if path not in by_path:
            out.append(
                f"`MULTI_READ_ENDPOINT_PAGES['{path}']` 的 path 已不在 `config/menu.ts` ⇒ 删掉本条"
                "（结构性登记也**只许缩短**）"
            )
        elif path in endpoint_codes_by_path:
            out.append(
                f"`MULTI_READ_ENDPOINT_PAGES['{path}']` 已**不再并发多码**（该页第一屏现取 "
                f"{sorted(endpoint_codes_by_path[path])}）⇒ **删掉这条登记**"
                "（陈旧的结构性登记会把下一次真漂移读成「已登记」）"
            )
        # path 在菜单里、却没有现取码（锚点段已红）⇒ 本段不重复报，避免给出错误读数。
    for path, entry in sorted(MULTI_READ_ENDPOINT_PAGES.items()):
        node = by_path.get(path)
        if node is not None and node.name != entry.node:
            out.append(
                f"`MULTI_READ_ENDPOINT_PAGES['{path}']` 指的是『{entry.node}』，而 `config/menu.ts` "
                f"该 path 现在是『{node.name}』（路径↔节点漂移 ⇒ 锚错人）"
            )
        live = live_multi.get(path)
        if live is not None and live != set(entry.codes):
            out.append(
                f"`MULTI_READ_ENDPOINT_PAGES['{path}']` 登记的码集 {sorted(entry.codes)} 与**现取** "
                f"{sorted(live)} 不符 ⇒ 同步登记（多一个 / 少一个都必须有人看一眼：这页的"
                "「第一屏读端点码集」变了）"
            )
        empty = [name for name, value in (("reason", entry.reason), ("owner", entry.owner))
                 if not value.strip()]
        if empty:
            out.append(f"`MULTI_READ_ENDPOINT_PAGES['{path}']` 缺字段 {empty}（理由/谁负责缺一即红）")
    return out


# ══════════════════════════════════════════════════════════════════════════════
# 判据 13 的专属面：**注释里的「计数 / 点名」声明 ≡ 代码现值**（#5675 收口包）
# ══════════════════════════════════════════════════════════════════════════════
#
# 病根（本单实测两例，形态完全相同）：说明文字**先写对**、代码**后来变了**，而**没有任何东西会红**——
#   ① `RegistrationService` 的生产域读码目录写「四个侧边栏节点、四个页面的读端点、以及 8 个只读工具」：
#      端点那一半**从来就不成立**（#5291 只搬了两个），工具那一半 **8 → 9** 也漂了（且没有判据守着它）；
#   ② `StockBatchController` 的类 javadoc 写「四个读面……另有一个消耗台账分页端点」：
#      该控制器今天有 **7 个** GET 端点（#5159 的两个省料端点根本没被写进去）。
# 两句都是**给后来人读的**，而后来人（#5675 的包）正是照第 ① 句把归因写成了「#5291 漏改」——
# **一次漂移的注释 = 下一次误判的输入**。
#
# 🔴 与 #5272「注释不是代码」**不冲突**（方向相反）：那条禁止把注释当权限声明**读**；
# 本条的对象**就是注释文本本身**，真值在**代码**那一侧 —— 读注释是为了**证伪**注释，不是拿它当证据。
#
# ⚠️ 覆盖面（如实登记，不粉饰）：**只覆盖已登记的声明** —— 本表是**策展**清单，不是全仓扫描。
# 全仓按「N 个……」扫会命中大量叙述句与**引用的历史文本**（例如本单同时改准的那段「本段曾写……」），
# 噪声会把判据淹掉；**未登记的计数声明不在射程**（这就是本判据的边界）。


@dataclass(frozen=True)
class CommentClaim:
    """一条注释声明的登记：`anchor` 是它在源码里的**逐字锚**，`kind` + `arg` 决定**现取**怎么复核它。"""

    source: str
    anchor: str
    kind: str
    arg: object
    why: str


#: 本单（#5675 收口包）**逐条复核过**、并从此**钉住**的注释声明。
#: 新增条目 = 声明「这段文字的条数/点名必须与代码一致」；改动被钉的代码 ⇒ 这里立刻红。
COMMENT_CLAIMS: tuple[CommentClaim, ...] = (
    CommentClaim(
        source="java:service/RegistrationService.java",
        anchor="① **三个侧边栏节点**",
        kind="menu-node-count",
        arg=("production:view", 3),
        why=(
            "生产域读码的三个侧边栏节点（作业看板 / 计件工资 / 生产设置）"
            "—— 🔴 2026-10-09（issue #6580）：原五个里的「加工项管理」「工艺配置」两个菜单项已移除、"
            "「参数总览」一级项已撤掉，合并后的唯一入口「生产设置」节点码由 system:manage 改为本读码"
        ),
    ),
    CommentClaim(
        source="java:service/RegistrationService.java",
        anchor="**两个**只读端点：`/operations-catalog`、`/routings`",
        kind="endpoint-code",
        arg=(("GET", "/api/admin/production/operations-catalog"),
             ("GET", "/api/admin/production/routings"), "production:view"),
        why="#5291 声称只搬了这两个只读端点 —— 点名的端点必须真的存在、且真的挂该读码",
    ),
    CommentClaim(
        source="java:service/RegistrationService.java",
        anchor="**不写死条数**",
        kind="no-hardcoded-count",
        arg=(r"[0-9]+ ?个只读工具",),
        why="承载该码的只读工具条数会随工具增删变化（实测 8→9）⇒ 这段刻意不写数字；写回来即红",
    ),
    CommentClaim(
        source="java:controller/ProductionController.java",
        anchor="两个**只读**端点（{@code /operations-catalog}、{@code /routings}）",
        kind="endpoint-code",
        arg=(("GET", "/api/admin/production/operations-catalog"),
             ("GET", "/api/admin/production/routings"), "production:view"),
        why="同一份声明在 `ProductionController` 的类注记里也有一份（两处都得能被现取复核）",
    ),
    CommentClaim(
        source="java:controller/StockBatchController.java",
        anchor="**9 个 GET 端点**",
        kind="get-endpoint-count",
        arg=("/api/admin/batch-stock/", 9),
        why="该控制器的读面条数（#5675 改准为 7 个；#7604 增加批次余量分页读面 ⇒ 8 个；#10745 增加批次损耗统计读面 ⇒ 9 个）",
    ),
)


def problems_comment_claims(w: World) -> list[str]:
    """判据 13：注释里的声明必须能被**现取**复核（漂移 / 锚被改写 / 违规数字 ⇒ 红）。

    四类出口（都只读源码文本 ⇒ 与判据 12 同款、零依赖）：
      · `menu-node-count`：声明「N 个节点」⇒ 与 `menu.ts` 现取的同码节点数比；
      · `get-endpoint-count` / `seed-role-count`：与端点表 / 种子矩阵的现取计数比；
      · `endpoint-code`：注释**点名**的端点必须存在，且生效码逐值等于声明值；
      · `no-hardcoded-count`：该处**刻意不写死**的条数，若被写回来（匹配 `arg` 的正则）即红。
    锚找不到 ⇒ 也是红（声明被改写/删除却没同步登记 —— 否则本表会静默过期）。
    """
    out: list[str] = []
    menu_nodes = parse_menu_ts_nodes(w.sources["menu:frontend"])
    for claim in COMMENT_CLAIMS:
        text = w.sources.get(claim.source)
        if text is None:
            out.append(f"判据 13 的登记指向的源不在源码表里：`{claim.source}`（路径漂移 ⇒ 红）")
            continue
        idx = text.find(claim.anchor)
        if idx == -1:
            out.append(
                f"判据 13：「{claim.anchor}」这条声明在 `{claim.source}` 里已找不到**逐字锚** "
                f"⇒ 它被改写/删除却没有同步登记（{claim.why}）"
            )
            continue
        if claim.kind == "menu-node-count":
            code, expected = claim.arg
            live = sum(1 for n in menu_nodes if n.code == code)
            if live != expected:
                out.append(
                    f"判据 13：`{claim.source}` 声明「{claim.anchor}」= {expected} 个，而 `menu.ts` 里 "
                    f"code == `{code}` 的节点**现值 {live} 个** ⇒ 注释与代码不符（{claim.why}）"
                )
        elif claim.kind == "endpoint-code":
            *eps, code = claim.arg
            for verb, path in eps:
                got = w.all_eps.get((verb, path))
                codes = sorted({e.permission for e in got}) if got else None
                if codes is None:
                    out.append(f"判据 13：注释点名的 `{verb} {path}` 在 admin-api 里**查不到** ⇒ 点名失实（{claim.why}）")
                elif code not in codes:
                    out.append(
                        f"判据 13：注释点名 `{verb} {path}` 声称挂 `{code}`，**现值 {codes}** "
                        f"⇒ 声明与代码不符（{claim.why}）"
                    )
        elif claim.kind == "no-hardcoded-count":
            (pattern,) = claim.arg
            # 扫**该声明的本行与上一行**（不含其后）：后面常是**引用的历史文本**
            # （本单实测：留档那句「本段曾写……8 个只读工具……」会把本判据**喂红** ——
            #   §17.3「判据被自己的文案喂红」的同款，故射程刻意收在声明本行 + 上一行）。
            line_start = text.rfind("\n", 0, idx) + 1
            prev_start = text.rfind("\n", 0, max(0, line_start - 1)) + 1
            line_end = text.find("\n", idx)
            span = text[prev_start: line_end if line_end != -1 else len(text)]
            if re.search(pattern, span):
                out.append(
                    f"判据 13：`{claim.source}` 的「{claim.anchor}」所在两行里出现了**写死的条数**"
                    f"（匹配 `{pattern}`）⇒ 它没有判据守着、只会腐烂（{claim.why}）"
                )
        elif claim.kind == "get-endpoint-count":
            prefix, expected = claim.arg
            live = sum(1 for (verb, path) in w.all_eps if verb == "GET" and path.startswith(prefix))
            if live != expected:
                out.append(
                    f"判据 13：`{claim.source}` 声明「{claim.anchor}」= {expected} 个，而 `{prefix}` 前缀下"
                    f"的 GET 端点**现值 {live} 个** ⇒ 注释与代码不符（{claim.why}）"
                )
        elif claim.kind == "seed-role-count":
            code, expected = claim.arg
            live = len([r for r, codes in w.roles.items() if r != "admin" and code in codes])
            if live != expected:
                out.append(
                    f"判据 13：`{claim.source}` 声明「{claim.anchor}」= {expected} 个内置岗位持 `{code}`，"
                    f"**现取 {live} 个** ⇒ 注释与代码不符（{claim.why}）"
                )
        else:
            out.append(f"判据 13：登记里的 kind `{claim.kind}` 未知（登记写错 ⇒ 本判据对它是空跑）")
    return out


# ══════════════════════════════════════════════════════════════════════════════
# 判据 14 的专属面：**同一岗位默认权限写在两处** ⇒ 逐值不变量 + 授权变更 census（issue #5683）
# ══════════════════════════════════════════════════════════════════════════════
#
# 同一个岗位的默认权限被写在**两处** ——
#   ① 种子矩阵 `RegistrationService.initializeDefaultRolesAndPermissions`（新租户建租户时写
#      `role_permissions`；镜像 / 存量口径取它）；
#   ② 回退 switch `RoleService.getPermissionCodesForRole`（无 `role_permissions` 记录的历史账号走它）。
#
# 🔴 **本判据的口径**：它**不**主张「两处必须逐值相等」—— 「差异是否应当存在」是一次**授权决定**
# （改回退 = 改这批历史账号的可见面 / 可做面），判据不能替人做。它主张的是两条**可机械判**的：
#   ① **回退不得比种子更宽**：`回退 − 种子` 非空 ⇒ **无条件红**（**无登记出口**）—— 那是「绕过岗位
#      权限页」的真放宽形态，任何理由都不成立；
#   ② **差异必须具名登记、且只许缩短**：`种子 − 回退` 的**逐值差异集**必须与
#      `ROLE_FALLBACK_DIVERGENCES` 里那一条登记**逐值相同**（未登记 ⇒ 红；差异变了 ⇒ 红；差异消失
#      而条目还在 ⇒ 红）⇒「差异悄悄变大」与「悄悄缩小却不销账」都不许静默。
#
# ⚠️ **更正留痕（issue #5683 的第一版前提有误，此处如实记录、不抹掉）**：第一版把这处差异写成
# 「两处靠注释声称同步、已分叉而未登记」。**该前提是错的** ——
#   · issue #5291 那处注释说的是「**两个域读码**与种子矩阵逐值同步」（`product:category:view` /
#     `production:view`，二者确实都在回退里），是一句**窄话**，被读成了「全面声明」；
#   · `operator` 的那 4 码差距**此前已经被登记**：见
#     `backend/ai-agent-service/tests/test_tool_permission_codes.py` 的
#     `TestRoleMirrorGuardIsNotVacuous.test_operator_seed_is_a_superset_of_the_hardcoded_fallback`
#     （docstring 逐字「**登记的现实差异**：seed（25 码）⊃ 回退（21 码…）」，断言 `fallback < seeded`）。
# ⇒ 本判据的价值不在「发现分叉」，而在把那条**只覆盖 operator、只写在一处测试里**的登记，变成
# **逐角色码穷举 + 只许缩短 + 带授权变更 census** 的常驻台账（② 段）。
# 🔴 **那条既有绊线的处置（人类 2026-09-27 裁定，已落地）**：「仍然补码，并同批把那条绊线由 `⊂`
# 放宽为 `⊆`」—— 理由 = 它的自述目的（「防『回退悄悄比 seed 更宽』被当成等价」）由 `⊆` 就**完整**
# 满足，写 `⊂` 多禁了一个方向（禁止两处相等）⇒ 属「**意图较宽、实现更严**」形态。该改写**只放宽
# 这一个方向**，并带三条红证/阴性对照（`test_the_subset_tripwire_is_still_a_tripwire`：
# 更宽 ⇒ 红 / 相等 ⇒ 不红 / 更窄不由它拦）。本判据与它是**分工**：那条只判「不得更宽」，
# 本判据判「差异具名登记 + 只许缩短 + 授权变更 census」。
#
# 🔴 **明确的边界（不要把本判据读成覆盖面更大）** —— 不登记的限制就是未来的空断言：
#   ① **只覆盖「两处都有定义」的角色码**。历史遗留岗位（`product_manager` / `knowledge_editor`）在
#      issue #5699 的 **P6（出口 i）**之前**不在种子矩阵里** ⇒ 「两处逐值相等」这个命题对它们当时**不适定**；
#      **P6 之后它们进了种子矩阵** ⇒ 本段对它们**同样适用**（逐角色码穷举守着）。
#   ② **只解析源码文本**：种子面靠 `parse_role_defaults` 读 `attachDefaultPermissions(…List.of(…))`
#      与 `permissionByCode.keySet()`，回退面靠 `parse_role_fallback` 读 `case "x" -> List.of(…)`。
#      换形态（把种子挪进 SQL/YAML、把 switch 改成 Map、用常量变量拼列表）⇒ 解析面**读不到** ——
#      届时由各自的 fail-closed 断言兜（`len(out) >= 5`、方法找不到即红），不是静默通过。
#   ③ **不判「值本身对不对」**：两处一起把某个码写错（都多 / 都少）本判据**看不出来** ——
#      那一半由判据 2/3/4/10 承担（工具码 ≡ 端点码 ≡ 菜单节点码 / 零权限泄露 / 读码四面锚定）。
#   ④ **运行时快照面不在射程**：`users.permissions`（员工级快照，按设计**与岗位脱钩**）与租户
#      **自建岗位**的 `role_permissions` 都不是本判据的来源 —— 只判「内置岗位的两处默认定义」。


@dataclass(frozen=True)
class RoleFallbackDivergence:
    """一个角色码上「种子矩阵 ↔ 硬编码回退」的逐值差异（issue #5683 的**只许缩短**台账条目）。"""

    #: 种子有、回退无 —— 回退路径上的账号**少拿到** ⇒ 「菜单看得见、点进去 403」的形态。
    missing: frozenset[str]
    #: 回退有、种子无 —— **真放宽**（回退绕过岗位权限页）。🔴 本判据**不给它登记出口**：
    #: 字段在这里只为「逐值冻结」的比对形态完整，非空即红。
    extra: frozenset[str]
    reason: str
    #: **显形条件**：这条差异在**什么情况下**会让用户看见（照 `MenuReadResidual` 的三件套形态；
    #: 缺它就是「登记了却没人知道它会怎么爆」）。空 ⇒ 红。
    surfaces_when: str
    owner: str
    issue: str


#: 🔴 **只许缩短的差异台账**（issue #5683）：种子矩阵 ↔ 硬编码回退逐值对照后**仍存**的差异。
#: 三条机械约束（都在 `problems_role_default_parity` 里判）：
#:   ① **未登记即红**：现取到的任何差异（多授 / 少授）必须在此具名；
#:   ② **逐值冻结**：登记项的 `missing` / `extra` 必须与**现取**逐值相同 —— 多一个、少一个都红
#:      （「差异悄悄变大」与「差异悄悄变小却不销账」都不许静默）；`extra` 非空则**无条件红**；
#:   ③ **陈旧即红**：差异已消失而条目还在 ⇒ 红（逼人删掉它 ⇒ 台账只会变短，**销账是必须动作**）。
#: 条数上限 `ROLE_FALLBACK_DIVERGENCE_CEILING` **现取**（只许缩短）。
#:
#: 今天在册的三条 = 客服 / 销售 / 财务「种子有码、回退**没有 case**（落 `default` ⇒ 空表）」。
#: 它们是**超出 #5683 已批准范围**的更大一处授权变更（补码 = 让这三个岗位的历史账号从**零权限**
#: 变成有权限），#5683 **只量化、只提请裁定**，故**有意留在台账里**，由人类裁定后另行销账。
ROLE_FALLBACK_DIVERGENCES: dict[str, RoleFallbackDivergence] = {}

#: 差异台账的**现取**条数上限（只许缩短）：issue #5683 收口后 = **0**
#: （operator 的 4 码差距对齐、客服/销售/财务三岗补上 case ⇒ 台账已**整表销账**）。
#: 今天任何一个角色码只要出现未登记的差异 ⇒ 红；「登记了却已补齐」也是红。
ROLE_FALLBACK_DIVERGENCE_CEILING = 0

#: issue #5683 **生效前**的回退集合逐值冻结（`git show origin/main:<path>` 的读数，2026-09-27）——
#: 「本单新增了哪些码」= 现取 − 本基线：不许靠提交信息或人的记忆去记（那是不可复算的）。
#: 🔴 本基线是**历史事实**，任何后续改动都**不得**改它（要记新变更就另开一段基线）。
FALLBACK_BASELINE_BEFORE_5683: dict[str, frozenset[str]] = {
    "operator": frozenset({
        "after_sales:view", "agent:session", "agent:session:manage", "customer:create",
        "customer:view", "dashboard:view", "employee:list", "finance:create", "finance:view",
        "knowledge:view", "order:create", "order:detail", "order:list", "order:refund",
        "order:update", "processing:manage", "product:category", "product:category:view",
        "product:create", "product:list", "production:view",
    }),
    "product_manager": frozenset({
        "dashboard:view", "processing:manage", "product:category", "product:category:view",
        "product:create", "product:list", "production:view",
    }),
    #: issue #5979（2026-10-02 人类裁定「应允许」）：`knowledge_editor` **此前不在本基线里**
    #: ⇒ 它后来的整个码集都不会被读成「新增」，census 对它的授权变更**结构性失明**
    #: （`AUTHORIZATION_CENSUS['knowledge:manage']` 会被判「陈旧登记」）。
    #: ⇒ 按本基线的自述口径（「#5683 生效**前**的回退集合逐值冻结」）补登它的**当时读数**：
    #: `[dashboard:view, product:list]`。这是「把失明的角色纳入读数面」，**不是**修改历史事实。
    "knowledge_editor": frozenset({"dashboard:view", "product:list"}),
    # 这三个角色**补码前在 switch 里根本没有 `case`** ⇒ 落 `default -> List.of()` ⇒ **空表**。
    # 「空表」在这里逐字记为空集（不是「没有这一项」）：基线要能区分「当时没有 case」与「当时查不到」。
    "customer_service": frozenset(),
    "sales": frozenset(),
    "finance": frozenset(),
}


@dataclass(frozen=True)
class AuthorizationCensusEntry:
    """一个**被新增**到回退集合的权限码 → 它使哪些面变为可达（#5683 硬约束 2：给不出就不许合并）。"""

    #: 哪些岗位码的回退集合里新增了它（逐值比对现取 —— 多写 / 少写都红）。
    roles: tuple[str, ...]
    #: 生效码 == 本码的 admin-api 端点（`VERB 路径`，路径用 `{}` 表模板）。必须非空。
    endpoints: tuple[str, ...]
    #: 挂本码的菜单节点（`<菜单源>:<节点名>`）。无节点 ⇒ 空（本码不决定任何菜单可见性）。
    menu_nodes: tuple[str, ...]
    #: 声明本码的 B 端 Agent 工具。无 ⇒ 空（Agent 面不因本码变宽）。
    tools: tuple[str, ...]
    #: 为什么「现在可达」（给人读的理由；机械判据**不依赖**它，故它写错不会假绿）。
    reachable: str


#: 🔴 **授权变更 census**（issue #5683 硬约束 2）：回退集合**新增**的每个码逐条列出「哪些端点 /
#: 菜单节点 / Agent 工具因此变为可达」。机械判据（`problems_role_default_parity` ② 段）：
#:   · 新增了码却没登记 ⇒ **红**；登记了并没真新增的码 ⇒ **红**（陈旧）；
#:   · 登记的岗位集必须 == 现取；列的端点必须真存在**且生效码就是本码**；菜单节点同理；工具同理。
#: 于是「补码」这件事不可能悄悄发生 —— 每一个码都必须同时交代它打开了哪几扇门。
AUTHORIZATION_CENSUS: dict[str, AuthorizationCensusEntry] = {
    "product:view": AuthorizationCensusEntry(
        roles=('customer_service', 'knowledge_editor', 'operator', 'product_manager', 'sales'),
        endpoints=('GET /api/admin/materials/shortage', 'GET /api/admin/products', 'GET /api/admin/products/export', 'GET /api/admin/products/import-template', 'GET /api/admin/products/low-stock-by-color', 'GET /api/admin/products/{}'),
        menu_nodes=('auth:商品管理', 'controller:商品管理', 'frontend:商品管理'),
        tools=('inventory_manage', 'marketing_poster', 'order_create', 'product_detail', 'product_image_generate', 'product_search'),
        reachable=('RBAC v2（issue #10023）：product:view 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "product:manage": AuthorizationCensusEntry(
        roles=('customer_service', 'operator', 'product_manager'),
        endpoints=('DELETE /api/admin/pricing/books/{}/{}', 'DELETE /api/admin/products/{}', 'GET /api/admin/agent/batches/{}', 'GET /api/admin/products/ai-images/estimate', 'PATCH /api/admin/agent/products/{}', 'PATCH /api/admin/agent/products/{}/skus/price', 'PATCH /api/admin/agent/products/{}/skus/{}', 'PATCH /api/admin/agent/products/{}/stock', 'POST /api/admin/agent/batches', 'POST /api/admin/agent/batches/{}/execute', 'POST /api/admin/agent/batches/{}/execute-async', 'POST /api/admin/agent/batches/{}/revert', 'POST /api/admin/agent/batches/{}/revert-async', 'POST /api/admin/agent/products', 'POST /api/admin/products', 'POST /api/admin/products/ai-images', 'POST /api/admin/products/batch/delete', 'POST /api/admin/products/batch/off-shelf', 'POST /api/admin/products/batch/on-shelf', 'POST /api/admin/products/import', 'PUT /api/admin/pricing/books/protocol', 'PUT /api/admin/pricing/books/tier', 'PUT /api/admin/pricing/books/vip-level', 'PUT /api/admin/products/{}', 'PUT /api/admin/products/{}/recommend', 'PUT /api/admin/products/{}/status'),
        menu_nodes=(),
        tools=('product_batch_update', 'product_manage', 'product_update', 'sku_update'),
        reachable=('RBAC v2（issue #10023）：product:manage 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "customer:manage": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('DELETE /api/admin/customer-tags/{}', 'DELETE /api/admin/customers/{}', 'DELETE /api/admin/customers/{}/tags/{}', 'POST /api/admin/customer-tags', 'POST /api/admin/customers/import/analyze', 'POST /api/admin/customers/import/commit', 'POST /api/admin/customers/import/preview', 'POST /api/admin/customers/{}/tags/{}', 'PUT /api/admin/customer-tags/{}', 'PUT /api/admin/customers/{}', 'PUT /api/admin/customers/{}/credit', 'PUT /api/admin/customers/{}/owner'),
        menu_nodes=(),
        tools=('customer_manage',),
        reachable=('RBAC v2（issue #10023）：customer:manage 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "inbound:manage": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('DELETE /api/admin/warehouse-locations/{}', 'GET /api/admin/inbound-orders/opening-template', 'PATCH /api/admin/inbound-orders/{}', 'PATCH /api/admin/warehouse-locations/{}', 'POST /api/admin/inbound-orders', 'POST /api/admin/inbound-orders/opening-import', 'POST /api/admin/outbound-orders', 'POST /api/admin/purchase-orders', 'POST /api/admin/purchase-orders/{}/close', 'POST /api/admin/purchase-orders/{}/receive', 'POST /api/admin/stock-transfers', 'POST /api/admin/stocktakes', 'POST /api/admin/stocktakes/{}/cancel', 'POST /api/admin/stocktakes/{}/complete', 'POST /api/admin/stocktakes/{}/count', 'POST /api/admin/suppliers', 'POST /api/admin/warehouse-locations', 'POST /api/admin/warehouse-locations/batch', 'POST /api/admin/warehouses', 'PUT /api/admin/suppliers/{}'),
        menu_nodes=('controller:入库单操作',),
        tools=(),
        reachable=('RBAC v2（issue #10023）：inbound:manage 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "production:manage": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'operator', 'sales'),
        endpoints=('POST /api/admin/production/orders/{}/instantiate', 'POST /api/admin/production/orders/{}/operations/{}/report', 'POST /api/admin/production/orders/{}/ship'),
        menu_nodes=(),
        tools=(),
        reachable=('RBAC v2（issue #10023）：production:manage 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "finance:manage": AuthorizationCensusEntry(
        roles=('finance', 'operator'),
        endpoints=('POST /api/admin/finance/receipts/{}/allocations', 'POST /api/admin/finance/transactions', 'POST /api/admin/supplier-payments', 'POST /api/admin/supplier-payments/{}/void'),
        menu_nodes=(),
        tools=(),
        reachable=('RBAC v2（issue #10023）：finance:manage 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "employee:view": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('GET /api/admin/roles/all', 'GET /api/admin/users', 'GET /api/admin/users/{}', 'GET /api/admin/workers', 'GET /api/admin/workers/operations'),
        menu_nodes=('auth:员工管理', 'controller:员工管理', 'frontend:员工管理'),
        tools=('employee_manage',),
        reachable=('RBAC v2（issue #10023）：employee:view 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "agent:session:view": AuthorizationCensusEntry(
        roles=('customer_service', 'operator'),
        endpoints=('GET /api/admin/agent-sessions', 'GET /api/admin/agent-sessions/agents', 'GET /api/admin/agent-sessions/me', 'GET /api/admin/agent-sessions/monitor', 'GET /api/admin/agent-sessions/{}', 'GET /api/admin/agent-sessions/{}/customer', 'GET /api/admin/agent-sessions/{}/customer/candidates', 'POST /api/admin/agent-sessions'),
        menu_nodes=('auth:在线接待', 'controller:在线接待'),
        tools=('session_manage',),
        reachable=('RBAC v2（issue #10023）：agent:session:view 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "after_sales:manage": AuthorizationCensusEntry(
        roles=('customer_service', 'operator'),
        endpoints=('POST /api/admin/after-sales', 'POST /api/admin/agent/after-sales', 'PUT /api/admin/after-sales/{}/status'),
        menu_nodes=(),
        tools=(),
        reachable=('RBAC v2（issue #10023）：after_sales:manage 是两态模型的新码（新账号默认授予，旧码经 legacy 兼容继续放行）。'),
    ),
    "order:list": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'sales'),
        # 🔴 issue #7276：详情读面 `GET /api/admin/orders/{}` 与同页发货读面 `.../shipments`
        # **移出**本码（改挂 `order:detail`）—— 本码从此只管「列表 + 统计 + 改单/建单的试算族」。
        endpoints=('GET /api/admin/agent/payment-qrcodes', 'GET /api/admin/pricing/books', 'GET /api/admin/pricing/quote', 'GET /api/admin/production/orders/{}/operations', 'GET /api/admin/production/orders/{}/piecework', 'GET /api/admin/production/route-signals', 'GET /api/admin/production/routing-gaps', 'GET /api/admin/production/scan', 'GET /api/admin/production/stuck-points', 'GET /api/admin/settings/payment-qrcodes', 'GET /api/admin/shipments', 'POST /api/admin/orders/auto-features', 'POST /api/admin/orders/craft-calc', 'POST /api/admin/orders/door-width-plan', 'POST /api/admin/orders/fee-preview', 'POST /api/admin/orders/stock-preview'),


        menu_nodes=('auth:发货单', 'controller:发货单', 'frontend:发货单'),
        tools=(),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「订单管理」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；17 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/agent/orders/mine；GET /api/admin/agent/orders/resolve；GET /api/admin/agent/payment-qrcodes 等）；Agent 侧 1 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（order_query）。'),
    ),
    "order:detail": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'sales'),
        # 🔴 issue #7276（人类 2026-10-18 裁定「让订单详情这个码真正生效」）：本码此前是**零消费死码**
        # RBAC v2（#10023）：两条读面已切到 order:view；本码暂只作菜单节点码（存量经端点 legacy 继续可用）。
        endpoints=('GET /api/admin/orders/{}/print-logs', 'POST /api/admin/orders/{}/print-logs'),
        menu_nodes=('controller:订单详情',),
        # 无工具声明本码（原 `logistics_track` 随轨迹退场，#9570）。
        tools=(),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「订单详情」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**。'
                   '🔴 issue #7276 起本码**真正拦得住人**：两条读面的生效码就是它 ⇒ 无本码的岗位读详情/发货明细一律 403（改前挂 `order:list`，'
                   '「只勾订单列表」的岗位照样读得到详情 —— 这正是用户报的「提示没权限却仍能访问」）。'
                   '页外消费方同批对齐：发货单页 / 发货操作页（前端读面）。'),
    ),
    "order:create": AuthorizationCensusEntry(
        # issue #5988（2026-10-02 人类裁定「应允许」）：销售**下单**是本职。
        roles=('sales',),
        endpoints=('POST /api/admin/migration/orders/analyze', 'POST /api/admin/migration/orders/commit', 'POST /api/admin/migration/orders/preview'),

        menu_nodes=(),
        tools=(),
        reachable=('issue #5988（人类 2026-10-02 裁定「应允许」）：销售此前持 `order:list`/`order:detail`'
                   '（看得见订单）却没有 `order:create` ⇒ 建单 403（#5246 有意把写码只给运营）。'
                   '本码不挂菜单节点（订单管理的节点码是 `order:list`）⇒ 补它**不改变任何菜单可见性**，'
                   '只把「下单」这个动作打通：2 个端点的生效码就是本码 ⇒ 由 403 变为可写'
                   '（POST /api/admin/agent/orders；POST /api/admin/orders）；'
                   'Agent 侧 1 个工具声明本码 ⇒ 生意管家的建单工具对销售由「权限不足」变为可达（order_create）。'),
    ),
    "order:update": AuthorizationCensusEntry(
        # 🔴 issue #9893（人类 2026-12-15 裁定 B）：客服**确认收款**是本职。
        # 生产现场 kefu5（客服）点「收款 / 确认付款」⇒ 403「没有权限执行此操作」——
        # 该端点的生效码 `PUT /api/admin/orders/{}/payment` 自 #5246 起就是本码，而本码只授给
        # `admin`（`*`）与 `operator` ⇒ 客服必 403。用户逐字「这个不应该做权限拦截才对」，
        # 追问中选定「B 给客服补 order:update（改动最小）」+ 可确认收款的岗位 = 客服 / 运营（已可）。
        roles=('customer_service',),
        endpoints=('POST /api/admin/logistics/orders/{}/waybill', 'POST /api/admin/logistics/waybills/batch'),

        menu_nodes=(),
        tools=(),
        reachable=('issue #9893（人类 2026-12-15 裁定 B）：客服此前**没有** `order:update` ⇒ 订单的写动作'
                   '（确认收款 / 改状态 / 取消 / 改备注 / 改物流 / 改跟进 / 改内容 / 删单 / 催单 / 取号）'
                   '一律 403 —— 生产现场就是「kefu5 点确认收款提示没权限」。本码不挂菜单节点'
                   '（「订单管理」节点码是读码 `order:list`）⇒ 补它**不改变任何菜单可见性**，'
                   '只把 12 个写端点的生效码打通：由 403 变为可写（其中 '
                   '`PUT /api/admin/orders/{}/payment` = 本单的直接病因）；Agent 侧 1 个工具声明本码'
                   ' ⇒ 生意管家的订单写工具对客服由「权限不足」变为可达（order_manage）。'
                   '🔴 census 的 `roles` 只列**新增**者：运营在本基线里本来就有该码。'),
    ),
    "order:refund": AuthorizationCensusEntry(
        # issue #5988（2026-10-02 人类裁定「应允许」）：客服**处理售后**是本职（#5246 只给了读码）。
        roles=('customer_service',),
        endpoints=('POST /api/admin/rework-orders', 'POST /api/admin/rework-orders/{}/cancel', 'POST /api/admin/rework-orders/{}/complete', 'POST /api/admin/rework-orders/{}/start'),

        menu_nodes=(),
        tools=(),
        reachable=('issue #5988（人类 2026-10-02 裁定「应允许」）：客服此前持读码 `after_sales:view`'
                   '（#5246 补的）⇒ 「售后工单」菜单看得见，但**建单 / 改状态**仍要写码 `order:refund`'
                   ' ⇒ 该岗位**做不了本职**（菜单看得见、动作做不了）。本码不挂菜单节点'
                   '（「售后工单」节点码是 `after_sales:view`）⇒ 补它不改变任何菜单可见性，'
                   '只把 4 个写端点打通：2 个 POST + 2 个 PUT 的生效码就是本码 ⇒ 由 403 变为可写'
                   '（POST /api/admin/after-sales；POST /api/admin/agent/after-sales；'
                   'PUT /api/admin/after-sales/{}/status；PUT /api/admin/orders/{}/refund）。'
                   '🔴 无 Agent 工具声明本码：`after_sales_manage` 已于 issue #5247 收窄为只读'
                   '（写 action 从工具删除）⇒ 本次补码**不**放宽任何 Agent 面。'),
    ),
    "order:view": AuthorizationCensusEntry(
        # RBAC v2（issue #10023）P4：财务的回退从 order:list/order:detail 换成 order:view。
        roles=('finance',),
        endpoints=('GET /api/admin/agent/orders/funnel', 'GET /api/admin/agent/orders/funnel/sessions', 'GET /api/admin/agent/orders/mine', 'GET /api/admin/agent/orders/resolve', 'GET /api/admin/orders', 'GET /api/admin/orders/follow-status/stats', 'GET /api/admin/orders/statistics', 'GET /api/admin/orders/{}', 'GET /api/admin/orders/{}/follow-status', 'GET /api/admin/orders/{}/shipments'),
        menu_nodes=('auth:订单管理', 'controller:订单管理', 'frontend:订单管理'),
        tools=('order_query', 'sales_attribution'),
        reachable=('RBAC v2 两态读码：订单读面（列表/详情/统计/发货明细…）对财务由「旧码集合」收敛为单一 order:view；'
                   '旧码经 legacy 兼容继续放行（存量快照不重写）。'),
    ),
    "order:manage": AuthorizationCensusEntry(
        # RBAC v2（issue #10023）P4：客服 / 运营 / 销售的回退从旧的 create/update/refund 集合收敛为 order:manage。
        roles=('customer_service', 'operator', 'sales'),
        endpoints=('DELETE /api/admin/orders/{}', 'PATCH /api/admin/agent/orders/{}', 'POST /api/admin/agent/orders', 'POST /api/admin/orders', 'POST /api/admin/orders/{}/remark', 'PUT /api/admin/orders/{}/cancel', 'PUT /api/admin/orders/{}/content', 'PUT /api/admin/orders/{}/follow-status', 'PUT /api/admin/orders/{}/logistics', 'PUT /api/admin/orders/{}/payment', 'PUT /api/admin/orders/{}/refund', 'PUT /api/admin/orders/{}/status', 'PUT /api/admin/orders/{}/urgency'),
        menu_nodes=(),
        tools=('order_create', 'order_manage'),
        reachable=('RBAC v2 两态写码：订单全部写面（建单/改单/退款/删单/确认收款…）由单一 order:manage 把守；'
                   '旧码 order:create/order:update/order:refund 经 legacy 兼容继续放行。'),
    ),
    # 🔴 issue #8087（用户 2026-10-29 裁定 C）：`inbound:view` 上背着的三类负载拆成三把独立读码，
    # 运营（operator）是**唯一**新增持有者 —— 客服 / 销售 / 财务 / 商品管理员一律不回填，
    # 也就是「新的门只对运营开，其余岗位保持/收窄到他们本来该看的」。
    "supplier:view": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('GET /api/admin/suppliers', 'GET /api/admin/suppliers/payables', 'GET /api/admin/suppliers/unassigned-inbound'),
        menu_nodes=('auth:供应商', 'controller:供应商', 'frontend:供应商'),
        tools=(),
        reachable=('拆码前「供应商」与入库单共用一个码 ⇒ 看不到供应商的岗位连入库单也看不到、反之亦然；'
                   '拆码后运营凭本码直达供应商档案与应付款，而客服 / 销售 / 财务**不再**经 `inbound:view` '
                   '顺带看到供应商（裁定 C：只管理员与运营保留三把）。'),
    ),
    "purchase:view": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('GET /api/admin/purchase-orders', 'GET /api/admin/purchase-orders/{}'),
        menu_nodes=('auth:采购单', 'controller:采购单', 'frontend:采购单'),
        tools=(),
        reachable=('采购单从 `inbound:view` 拆出后只由运营持有；其余岗位的「采购单」菜单项随之消失，'
                   '端点由 200 变 403 —— 这是裁定 C 要求的收缩，不是回归。'),
    ),
    "stock:view": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('GET /api/admin/stocktakes', 'GET /api/admin/stocktakes/{}',
                   'GET /api/admin/outbound-orders', 'GET /api/admin/outbound-orders/{}'),
        menu_nodes=('auth:盘点单', 'controller:盘点单', 'frontend:盘点单',
                    'auth:出库单', 'controller:出库单', 'frontend:出库单'),
        tools=(),
        reachable=('盘点单与出库单从 `inbound:view` 拆出后只由运营持有；仓管类页面守卫（`/stocktakes`、'
                   '`/outbound-orders`）同批改成 `stock:view`，地址栏直达也不再放行其他岗位。'),
    ),
    "after_sales:view": AuthorizationCensusEntry(
        roles=('customer_service',),
        endpoints=('GET /api/admin/after-sales', 'GET /api/admin/after-sales/{}', 'GET /api/admin/agent/after-sales/mine', 'GET /api/admin/rework-orders', 'GET /api/admin/rework-orders/{}'),
        menu_nodes=('auth:售后工单', 'auth:返工单', 'controller:售后工单', 'controller:返工单', 'frontend:售后工单', 'frontend:返工单'),
        tools=('after_sales_manage',),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「售后工单」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；3 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/after-sales；GET /api/admin/after-sales/{}；GET /api/admin/agent/after-sales/mine）；Agent 侧 1 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（after_sales_manage）。'),
    ),
    "agent:session": AuthorizationCensusEntry(
        roles=('customer_service',),
        endpoints=('GET /api/admin/kf/media', 'GET /api/admin/kf/sessions/ai', 'GET /api/admin/kf/sessions/{}/messages', 'GET /api/admin/kf/stats', 'POST /api/admin/kf/media/images', 'POST /api/admin/kf/sessions/{}/return-to-ai', 'POST /api/admin/kf/sessions/{}/takeover'),
        menu_nodes=(),
        tools=(),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「在线接待」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；4 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/agent-sessions；GET /api/admin/agent-sessions/monitor；GET /api/admin/agent-sessions/{} 等）；Agent 侧 1 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（session_manage）。'),
    ),
    "agent:session:manage": AuthorizationCensusEntry(
        roles=('customer_service',),
        endpoints=('POST /api/admin/agent-sessions/{}/assign', 'POST /api/admin/agent-sessions/{}/customer/bind', 'POST /api/admin/agent-sessions/{}/customer/create', 'POST /api/admin/agent-sessions/{}/end', 'POST /api/admin/agent-sessions/{}/messages', 'PUT /api/admin/agent-sessions/me/status'),
        menu_nodes=(),
        tools=(),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：3 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（POST /api/admin/agent-sessions/{}/assign；POST /api/admin/agent-sessions/{}/end；POST /api/admin/agent-sessions/{}/messages）。'),
    ),
    "customer:view": AuthorizationCensusEntry(
        # issue #5988（2026-10-02 人类裁定「应允许」）：财务对账要读客户 ⇒ 新增 `finance`。
        roles=('customer_service', 'finance', 'sales'),
        endpoints=('GET /api/admin/customer-tags', 'GET /api/admin/customers', 'GET /api/admin/customers/profile-view', 'GET /api/admin/customers/receivable-aging', 'GET /api/admin/customers/{}', 'GET /api/admin/customers/{}/credit'),
        menu_nodes=('auth:客户列表', 'controller:客户列表', 'frontend:客户列表'),
        tools=('customer_manage',),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「客户列表」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；4 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/customer-tags；GET /api/admin/customers；GET /api/admin/customers/profile-view 等）；Agent 侧 1 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（customer_manage）。'),
    ),
    "dashboard:view": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'sales'),
        endpoints=('DELETE /api/admin/files/{}', 'DELETE /api/admin/upload/image', 'GET /api/admin/briefing/actions', 'GET /api/admin/briefing/config', 'GET /api/admin/briefing/history', 'GET /api/admin/briefing/snapshot', 'GET /api/admin/briefing/today', 'GET /api/admin/dashboard/active-sessions', 'GET /api/admin/dashboard/order-status', 'GET /api/admin/dashboard/order-trend', 'GET /api/admin/dashboard/pending-shipment-count', 'GET /api/admin/dashboard/pending-tasks', 'GET /api/admin/dashboard/processing-shipment-count', 'GET /api/admin/dashboard/product-ranking', 'GET /api/admin/dashboard/recent-orders', 'GET /api/admin/dashboard/stats', 'GET /api/admin/reports/inventory-aging', 'GET /api/admin/reports/order-margins', 'GET /api/admin/reports/quality-cost', 'GET /api/admin/reports/quality-cost/breakdown', 'GET /api/admin/reports/receivable-aging', 'GET /api/admin/reports/staff-performance', 'POST /api/admin/files/upload', 'POST /api/admin/files/upload-batch', 'POST /api/admin/upload/image', 'POST /api/admin/upload/images'),
        menu_nodes=('auth:经营报表', 'controller:经营报表', 'frontend:经营报表'),
        tools=('briefing_query', 'dashboard_stats'),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「经营看板」菜单节点（三处菜单源一致；2026-10-17 issue #7087 起它是**最前席位**一级项，原并列的「每日简报」菜单项已删除）对这些岗位**由不可见变可见**；18 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（DELETE /api/admin/files/{}；DELETE /api/admin/upload/image；GET /api/admin/briefing/config 等）；Agent 侧 2 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（briefing_query / dashboard_stats）。'),
    ),
    "finance:create": AuthorizationCensusEntry(
        roles=('finance',),
        endpoints=('POST /api/admin/approvals', 'POST /api/admin/approvals/{}/approve', 'POST /api/admin/approvals/{}/reject', 'POST /api/admin/approvals/{}/withdraw'),
        menu_nodes=(),
        tools=(),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：1 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（POST /api/admin/finance/transactions）。'),
    ),
    "finance:view": AuthorizationCensusEntry(
        roles=('finance',),
        endpoints=('GET /api/admin/approvals', 'GET /api/admin/approvals/{}', 'GET /api/admin/finance/orders/{}/margin', 'GET /api/admin/finance/receipts/{}/allocations', 'GET /api/admin/finance/reconciliation', 'GET /api/admin/finance/summary', 'GET /api/admin/finance/transactions', 'GET /api/admin/supplier-payments'),
        menu_nodes=('auth:财务对账', 'controller:财务对账', 'frontend:财务对账'),
        tools=('finance_api',),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「财务对账」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；3 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/finance/reconciliation；GET /api/admin/finance/summary；GET /api/admin/finance/transactions）；Agent 侧 1 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（finance_api）。'),
    ),
    "inbound:create": AuthorizationCensusEntry(
        roles=('operator',),
        # issue #7369：供应商建档/更新两个写端点复用本码（档案写面与入库单写面同群）。
        endpoints=('POST /api/admin/migration/inventory/analyze', 'POST /api/admin/migration/inventory/commit', 'POST /api/admin/migration/inventory/preview'),
        menu_nodes=(),
        tools=(),
        reachable=('建单 / 改单 / 期初导入三个写端点（外加期初模板读端点，注解口径如实照录）改用本码 ⇒ 补码前回退账号进得去「入库单」页（若已持 `inbound:view`）却**建不了单**；补码后与种子路径的运营同权。本码不挂菜单节点、无 Agent 工具声明它。'),
    ),
    "inbound:view": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'operator', 'sales'),
        # 🔴 issue #8087：供应商 / 采购单 / 盘点单 / 出库单 已从本码拆出（各自的独立读码见上面三条 census）
        # ⇒ 本码现在只承载入库单（及其批次/详情）三个读端点。
        endpoints=('GET /api/admin/finished-goods', 'GET /api/admin/inbound-orders', 'GET /api/admin/inbound-orders/batches', 'GET /api/admin/inbound-orders/{}', 'GET /api/admin/stock-transfers/{}', 'GET /api/admin/warehouse-locations', 'GET /api/admin/warehouses', 'GET /api/admin/warehouses/finished'),
        # issue #7369 / #8087：拆码后三处菜单源上只剩「入库单」与本码同码。
        menu_nodes=('auth:入库单', 'controller:入库单', 'frontend:入库单'),
        tools=('inbound_order_query',),
        reachable=('「入库单」菜单节点的**节点码就是本码**（三处菜单源一致）⇒ 补码前回退账号**根本看不见该节点**（issue #5271 新增的页面 = 菜单凭空消失）；补码后节点出现且三个读端点同时可读。Agent 侧 `inbound_order_query`（只读）同批对回退账号开放。'),
    ),
    "knowledge:view": AuthorizationCensusEntry(
        # 🔴 `roles` = **现取**（`w.role_fallback` 与本文件 `FALLBACK_BASELINE_BEFORE_5683` 的差集），
        # 逐值由判据复算 —— 不是「谁在种子里有它」。`knowledge_editor` 因 issue #5979 进了基线
        # ⇒ 它的 `knowledge:view` 同批被读成「新增」（见基线处说明）；而它在 #5683 前**根本没有 case**
        # （空表）⇒ 本码对它是**由不可见变可见**的真实授权变更，登记在此。
        roles=('customer_service', 'knowledge_editor'),
        endpoints=('GET /api/admin/knowledge/candidates', 'GET /api/admin/knowledge/candidates/pending-count', 'GET /api/admin/knowledge/cards', 'GET /api/admin/knowledge/cards/search', 'GET /api/admin/knowledge/gaps', 'GET /api/admin/knowledge/templates', 'GET /api/admin/playbooks', 'GET /api/admin/playbooks/stats'),
        menu_nodes=('auth:知识库', 'controller:知识库', 'frontend:知识库'),
        tools=('knowledge_search',),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「知识库」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；5 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/knowledge/candidates；GET /api/admin/knowledge/candidates/pending-count；GET /api/admin/knowledge/cards 等）；Agent 侧 1 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（knowledge_search）。'),
    ),
    "knowledge:manage": AuthorizationCensusEntry(
        # issue #5979（2026-10-02 人类裁定「应允许」）：知识编辑**维护**知识库是本职（读码之外还要写码）。
        roles=('knowledge_editor',),
        endpoints=('DELETE /api/admin/knowledge/cards/{}', 'POST /api/admin/knowledge/candidates/{}/adopt', 'POST /api/admin/knowledge/candidates/{}/adopt-edited', 'POST /api/admin/knowledge/candidates/{}/reject', 'POST /api/admin/knowledge/cards', 'POST /api/admin/knowledge/cards/{}/archive', 'POST /api/admin/knowledge/cards/{}/publish', 'POST /api/admin/knowledge/distill/conversations', 'POST /api/admin/knowledge/distill/documents', 'POST /api/admin/knowledge/gaps/{}/ignore', 'POST /api/admin/knowledge/templates/{}/apply', 'POST /api/admin/playbooks', 'POST /api/admin/playbooks/{}/activate', 'POST /api/admin/playbooks/{}/retire', 'PUT /api/admin/knowledge/cards/{}'),
        menu_nodes=(),
        tools=(),
        reachable=('issue #5979（人类 2026-10-02 裁定「应允许」）：知识编辑此前**一个 knowledge 码都没有**'
                   '（默认权限 = `[dashboard:view, product:list]`）⇒ 打开「知识库」被守卫拦下'
                   '（文案「当前账号缺少权限 knowledge:view」）。本码是**写**码：把守创建 / 编辑 / 删除 / '
                   '发布 / 归档 / 候选采纳与拒绝 / 模板套用 / 蒸馏等 11 个端点 ⇒ 由 403 变为可写。'
                   '它**不挂菜单节点**（「知识库」节点码是读码 `knowledge:view`，issue #5246 的读写分权）'
                   ' ⇒ 补它不改变菜单可见性，只让该岗位真正**做得成**本职。无 Agent 工具声明本码。'),
    ),
    "production:execute": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'operator', 'sales'),
        endpoints=('POST /api/admin/production/orders/{}/print',),
        menu_nodes=(),
        tools=(),
        reachable=('issue #5699 的 **I4**（人类 2026-09-27 裁定选 A）：四个**真写**端点此前只由**类级读码** `order:list` 把守 ⇒ 改挂写码 `production:execute`，并同批授予**今日持 `order:list`** 的四个岗位（客服 · 运营 · 销售 · 财务；admin 恒 `*`）⇒ **有效权限集合逐值不变**（这四个端点改前就在这批岗位的放行集里）。新码**只**挂这四个端点（别处一律不挂）⇒ 没有多开任何一扇门：无菜单节点、无 Agent 工具。'),
    ),
    "processing:update": AuthorizationCensusEntry(
        roles=('operator',),
        endpoints=('POST /api/admin/production/pool/dispatch',),
        menu_nodes=(),
        tools=(),
        reachable=('加工单更新 / 生成、派单执行三个写端点改用本码判定 ⇒ 补码前回退账号在「加工项管理」与「批量派单」上**改不了单**（种子路径的新账号能改）；另有两个 B 端 Agent 工具（`processing_order_update` / `processing_order_generate`）声明本码 ⇒ Agent 面对回退账号由「拿不到权限」变为「可写」。'),
    ),
    "processing:view": AuthorizationCensusEntry(
        roles=('customer_service', 'finance', 'operator', 'product_manager', 'sales'),
        endpoints=('GET /api/admin/production/pool', 'GET /api/admin/production/pool/processors', 'POST /api/admin/production/pool/preview'),
        menu_nodes=('auth:批量派单', 'controller:批量派单', 'frontend:批量派单'),
        tools=(),
        reachable=('「批量派单」页（`/production/pool`）的第一屏读端点 `GET /api/admin/production/pool` 要本码，而**节点码是 `processing:manage`** ⇒ 补本码前：回退账号（持管理码）**菜单看得见、点进去 403**；补本码后该页可读。本码**不挂任何菜单节点**（`menu.ts` 里无节点用它）⇒ 补它**不改变任何菜单的可见性**，只把已有节点背后的 API 打通 —— 这正是「补读码」方向不需要连带改节点码的原因。'),
    ),
    "product:list": AuthorizationCensusEntry(
        roles=('sales',),
        endpoints=('GET /api/admin/batch-stock/batches', 'GET /api/admin/batch-stock/batches/page', 'GET /api/admin/batch-stock/candidates', 'GET /api/admin/batch-stock/consumptions', 'GET /api/admin/batch-stock/distribution', 'GET /api/admin/batch-stock/reconcile', 'GET /api/admin/batch-stock/saving-board', 'GET /api/admin/batch-stock/saving-trend', 'GET /api/admin/stock-ledger'),
        menu_nodes=('auth:库存明细', 'auth:省料分析', 'controller:库存明细', 'controller:省料分析', 'frontend:库存明细', 'frontend:省料分析'),
        tools=('batch_stock_query', 'stock_ledger_query'),
        reachable=('补码前这三岗在回退路径上**零权限**（连「经营看板」都看不见）⇒ 补码后：「商品管理」菜单节点（三处菜单源一致）对这些岗位**由不可见变可见**；14 个端点的生效码就是本码 ⇒ 由 403 变可读/可写（GET /api/admin/batch-stock/batches；GET /api/admin/batch-stock/batches/page；GET /api/admin/batch-stock/candidates；GET /api/admin/batch-stock/consumptions 等）；Agent 侧 6 个工具声明本码 ⇒ 生意管家对这批账号由「权限不足」变为可达（batch_stock_query / inventory_manage / order_create / product_detail / product_search / stock_ledger_query）。'),
    ),
}


def problems_role_default_parity(w: World) -> list[str]:
    """判据 14：**同一岗位默认权限写在两处** ⇒ 逐值不变量 + 授权变更 census（issue #5683）。

    两段（缺任何一段这条判据都有一个漏网形态）：
      ① **⊆ 不变量 + 差异登记**：对**每一个**种子角色码（**穷举**，不只 `operator`）——
         `extra`（回退有、种子无）非空 ⇒ **无条件红**（真放宽，不提供登记出口）；
         `missing`（种子有、回退无）非空 ⇒ 必须与 `ROLE_FALLBACK_DIVERGENCES` 的登记**逐值相同**
         （未登记 / 差异变了 / 差异消失而条目还在 ⇒ 都红；条数上限只许缩短；三件套
         reason / surfaces_when / owner 缺一即红）。
         🔴 本段**不要求**两处逐值相等 —— 差异是否应存在是**授权决定**（见上方「更正留痕」）。
         ⚠️ **`missing` 这一半不是可有可无**：它拦的是最危险的形态 ——「XX 在种子里有码，而回退里
         **根本没有这个 case**」⇒ 落 `default -> List.of()` ⇒ **空表**。该形态的危害正在于
         `∅ ⊆ 种子` **恒真**：只判「回退不得更宽」会**全绿**，而该角色在回退路径上**零权限**
         （今天的 `customer_service` / `sales` / `finance` 就是，三条已具名登记）。
      ② **授权变更 census**：本单**新增**的每个码必须逐条给出「哪些端点 / 菜单节点 / Agent 工具
         因此变为可达」，且登记与代码**逐值相符**（少列一个新增码 ⇒ 红；列了没真加上去的码 ⇒ 红；
         列的端点生效码不是本码 ⇒ 红）。
    """
    out: list[str] = []
    # ── ① 不变量：**穷举**逐一对照（不抽样） ──
    # 回退面「没有 case」不等于「没有差异」：运行时会落 `default -> List.of()` ⇒ 口径是**空表**。
    live: dict[str, tuple[frozenset[str], frozenset[str]]] = {}
    for role in sorted(set(w.roles) | set(w.role_fallback)):
        seeded = w.roles.get(role)
        if seeded is None:
            continue                      # 只有回退一份定义（历史遗留岗位）⇒ 命题不适定，见 docstring ①
        if "*" in seeded:
            continue                      # admin：`*` 是通配（恒为全部权限），集合不可逐值比较
        fallback = frozenset(w.role_fallback.get(role, frozenset()))
        live[role] = (frozenset(seeded - fallback), frozenset(fallback - seeded))

    for role, (missing, extra) in sorted(live.items()):
        if extra:
            out.append(
                f"🔴 岗位 `{role}` 的**硬编码回退多出**种子矩阵没有的码 {sorted(extra)} ⇒ **真放宽**"
                "（回退路径绕过岗位权限页）。本判据**不给这条登记出口**：回退集合里不得出现种子"
                "（= 权限目录）没有的码"
            )
        entry = ROLE_FALLBACK_DIVERGENCES.get(role)
        if not missing and not extra:
            if entry is not None:
                out.append(
                    f"`ROLE_FALLBACK_DIVERGENCES['{role}']` 已**不再有差异**（两处现逐值相等）"
                    "⇒ **删掉这条登记**（台账只许缩短；陈旧条目会把下一次真分叉读成「已登记」）"
                )
            continue
        # 🔴 **最危险的形态单列文案**：「回退里根本没有这个 case」⇒ `default -> List.of()` ⇒ **空表**。
        #    它的危害恰恰在于 `∅ ⊆ 种子` **恒真** —— 只看「回退不得更宽」这一条会**全绿**
        #    （本判据之所以同时管 `missing`，就是为了拦它；这里把它**指名报出**，便于归因）。
        form = (
            f"回退 switch 里**根本没有 `case \"{role}\"`** ⇒ 落 `default -> List.of()` ⇒ **空表** "
            f"（⇒ 该角色在回退路径上**零权限**）"
            if role not in w.role_fallback
            else f"少授（种有回退无）{sorted(missing)}"
        )
        if entry is None:
            out.append(
                f"岗位 `{role}` 的默认权限在**两处不一致**且未登记：{form} / "
                f"多授（回退有种子无）{sorted(extra)} ⇒ 同一岗位「有权限快照的账号」与「无快照的历史账号」"
                "行为不同（真实 403 / 菜单凭空消失）。**要么对齐两处，要么在 "
                "`ROLE_FALLBACK_DIVERGENCES` 里具名登记（差异集 + 理由 + 显形条件 + 谁负责 + 单号）**"
            )
        elif entry.missing != missing or entry.extra != extra:
            out.append(
                f"`ROLE_FALLBACK_DIVERGENCES['{role}']` 登记的差异与**现取**不符："
                f"missing 登记 {sorted(entry.missing)} / 现取 {sorted(missing)}；"
                f"extra 登记 {sorted(entry.extra)} / 现取 {sorted(extra)} ⇒ 同步登记"
                "（差异集**逐值冻结**：多一个 / 少一个都必须有人看一眼）"
            )
    for role in sorted(set(ROLE_FALLBACK_DIVERGENCES) - set(live)):
        out.append(
            f"`ROLE_FALLBACK_DIVERGENCES['{role}']` 已**不再有差异**（两处现逐值相等，或该角色码"
            "已不在比对面内）⇒ **删掉这条登记**（台账只许缩短；陈旧条目会把下一次真分叉读成「已登记」）"
        )
    for role, entry in sorted(ROLE_FALLBACK_DIVERGENCES.items()):
        empty = [n for n, v in (("reason", entry.reason), ("surfaces_when", entry.surfaces_when),
                                ("owner", entry.owner), ("issue", entry.issue)) if not v.strip()]
        if empty:
            out.append(
                f"`ROLE_FALLBACK_DIVERGENCES['{role}']` 缺字段 {empty}"
                "（理由 / 显形条件 / 谁负责 / 单号缺一即红 —— 照 `MenuReadResidual` 的三件套形态）"
            )
    if len(ROLE_FALLBACK_DIVERGENCES) > ROLE_FALLBACK_DIVERGENCE_CEILING:
        out.append(
            f"差异台账**又长回来了**：现有 {len(ROLE_FALLBACK_DIVERGENCES)} 条 > 上限 "
            f"{ROLE_FALLBACK_DIVERGENCE_CEILING} ⇒ 台账**只许缩短**（新增一条差异不是「登记一下」"
            "就能过关的，得先有人裁定这次授权变更）"
        )

    # ── ② 授权变更 census：新增的码逐条给出「打开了哪几扇门」 ──
    added: dict[str, set[str]] = {}
    for role, before in FALLBACK_BASELINE_BEFORE_5683.items():
        now = frozenset(w.role_fallback.get(role, frozenset()))
        for code in sorted(now - before):
            added.setdefault(code, set()).add(role)
    for code in sorted(set(added) - set(AUTHORIZATION_CENSUS)):
        out.append(
            f"回退集合里**新增了**码 `{code}`（岗位 {sorted(added[code])}），但没有登记在 "
            "`AUTHORIZATION_CENSUS` ⇒ 授权变更必须逐条给出「哪些端点 / 菜单节点 / Agent 工具因此变为"
            "可达」（#5683 硬约束 2：给不出 census 就不许合并）"
        )
    by_name = _by_name(w)
    for code, entry in sorted(AUTHORIZATION_CENSUS.items()):
        roles_now = added.get(code)
        if roles_now is None:
            out.append(
                f"`AUTHORIZATION_CENSUS['{code}']` 的码**并没有**被新增到任何回退集合里 ⇒ 陈旧登记，"
                "删掉它（否则 census 会替一次不存在的授权变更背书）"
            )
            continue
        if set(entry.roles) != roles_now:
            out.append(
                f"`AUTHORIZATION_CENSUS['{code}']` 登记的岗位 {sorted(entry.roles)} 与**现取** "
                f"{sorted(roles_now)} 不符 ⇒ 同步登记（census 说的「谁被放宽了」必须与代码一致）"
            )
        if not entry.reachable.strip():
            out.append(f"`AUTHORIZATION_CENSUS['{code}']` 缺 `reachable`（为什么现在可达 —— 人读的理由）")
        # census 的核心 = 「这个码因此打开了哪几扇门」⇒ 端点 / 菜单节点 / 工具**至少有一个**，
        # 否则它一个面都没交代（`order:detail` 这类只作页/路由码、没有专门端点的码由菜单节点交代）。
        if not (entry.endpoints or entry.menu_nodes or entry.tools):
            out.append(
                f"`AUTHORIZATION_CENSUS['{code}']` 端点 / 菜单节点 / 工具**一个都没列** ⇒ census 的核心就是"
                "「因此变为可达的面」，空 census = 给不出 census"
            )
        for key in entry.endpoints:
            verb, _, path = key.partition(" ")
            eps = w.all_eps.get((verb, path))
            if eps is None:
                out.append(
                    f"`AUTHORIZATION_CENSUS['{code}']` 列的端点 `{key}` 在 admin-api 端点表里查不到"
                    "（路径漂移 / 该端点不存在 ⇒ 红）"
                )
                continue
            codes = sorted({str(ep.permission) for ep in eps})
            if codes != [code]:
                out.append(
                    f"`AUTHORIZATION_CENSUS['{code}']` 列的端点 `{key}` 生效码实为 {codes} ≠ `{code}` ⇒ "
                    "census 与代码不一致（census 必须逐条是**这个码**打开的面）"
                )
        for key in entry.menu_nodes:
            src, _, node = key.partition(":")
            if w.menus.get(src, {}).get(node) != code:
                out.append(
                    f"`AUTHORIZATION_CENSUS['{code}']` 列的菜单节点 `{key}` 实挂 "
                    f"`{w.menus.get(src, {}).get(node)}` ≠ `{code}`（或该节点已不在该菜单源里）"
                )
        for name in entry.tools:
            tool = by_name.get(name)
            if tool is None:
                out.append(f"`AUTHORIZATION_CENSUS['{code}']` 列的工具 `{name}` 不存在（改名 / 删除 ⇒ 红）")
            elif code not in (tool.required_permissions or ()):
                out.append(
                    f"`AUTHORIZATION_CENSUS['{code}']` 列的工具 `{name}` 并未声明本码 "
                    f"（现声明 {sorted(tool.required_permissions or ())}）"
                )
    return out


JUDGEMENTS = {
    "1 · B 端工具必须声明权限码": problems_missing_codes,
    "2 · 工具码 ≡ 端点生效码": problems_endpoint_parity,
    "3 · 工具码 ≡ 菜单节点码 + 四源同构": problems_menu_parity,
    "4 · 零权限泄露": problems_leakage,
    "5 · 读写码不错配": problems_read_write,
    "6 · 角色白名单卫生": problems_role_list_hygiene,
    "7 · c_end_reachable 不得手写": problems_c_end_flag,
    "8 · 未注解端点/残留已登记": problems_registered_decisions,
    "9 · 解析器自检": problems_self_checks,
    "10 · 三个域读码的锚定（issue #5291）": problems_read_code_anchoring,
    "11 · 页面守卫前缀序 + 码锚定（issue #5291）": problems_route_guard,
    "12 · 菜单节点码 ≡ 页面第一屏读端点码（issue #5675）": problems_menu_read_parity,
    "13 · 注释里的计数/点名声明 ≡ 代码现值（#5675 收口）": problems_comment_claims,
    "14 · 岗位默认权限两处定义的不变量 + 授权变更 census（issue #5683）": problems_role_default_parity,
}


# ══════════════════════════════════════════════════════════════════════════════
# 五、断言（每条判据一条；全部绿 = 本单的四集合互相对账成立）
# ══════════════════════════════════════════════════════════════════════════════


def test_every_judgement_is_green() -> None:
    """全部判据在**当前仓库**上全绿（红 = 权限面已经漂移，逐条问题见断言文案）。"""
    w = world()
    problems = {label: fn(w) for label, fn in JUDGEMENTS.items()}
    bad = {label: p for label, p in problems.items() if p}
    assert bad == {}, "权限对账判据未通过：\n" + "\n".join(
        f"  【{label}】\n    - " + "\n    - ".join(items[:12]) for label, items in bad.items()
    )


# ══════════════════════════════════════════════════════════════════════════════
# 六、注入式红证：**每一条**判据都要有能单独变红的负向夹具（否则它只是空断言）
# ══════════════════════════════════════════════════════════════════════════════


def _set_codes(text: str, filename: str, codes: str) -> str:
    """把 `app/tools/<filename>` 里第一个 `required_permissions = [...]` 换成 `codes`。"""
    new, n = re.subn(
        r"required_permissions\s*=\s*\[[^\]]*\]",
        f"required_permissions = {codes}",
        text,
        count=1,
    )
    assert n == 1, f"注入锚点失配：{filename} 里没有 `required_permissions = [...]`（同步本判据）"
    return new


def _add_allowed_roles(text: str, roles: str) -> str:
    """往工具类体里插一行 `allowed_roles = [...]`（锚 = 第一个 `read_only =`）。"""
    new, n = re.subn(r"(\n(\s+)read_only\s*=\s*\w+\n)", rf"\1\2allowed_roles = {roles}\n", text, count=1)
    assert n == 1, "注入锚点失配：工具类里没有 `read_only = ...` 行（同步本判据）"
    return new


def _add_role_code(text: str, role_fragment: str, code: str) -> str:
    """给 `RegistrationService` 的某个岗位默认列表**加**一个码（判据 4 的注入面）。

    注意注入方向：**不能**用「从岗位删码」来造泄露 —— 删码会同时删掉「R 持有该码」这个**前提**，
    判据随即变成空跑（这正是「不会红的断言」的形态）。泄露的正确形态是
    「岗位拿到了写码、却没有该页的读码」⇒ 给 `finance` 加 `employee:create`（它没有 `employee:list`）。
    """
    anchor = f"attachDefaultPermissions(tenantId, {role_fragment}, List.of("
    idx = text.find(anchor)
    assert idx != -1, f"注入锚点失配：找不到 `{anchor}`（锚必须落在 attach 调用上）"
    end = text.find("permissionByCode)", idx)
    assert end != -1, "注入锚点失配：找不到该岗位列表的结尾"
    block = text[idx:end]
    assert f'"{code}"' not in block, f"注入前提：该岗位已经有 `{code}`（换一个码）"
    return text[:idx] + block.replace("List.of(", f'List.of("{code}", ', 1) + text[end:]


def _drop_role_code(text: str, role_fragment: str, code: str) -> str:
    """在 RegistrationService 的某个岗位默认列表里删掉一个码。"""
    anchor = f"attachDefaultPermissions(tenantId, {role_fragment}, List.of("
    idx = text.find(anchor)
    assert idx != -1, f"注入锚点失配：找不到 `{anchor}`"
    end = text.find("permissionByCode)", idx)
    assert end != -1, "注入锚点失配：找不到该岗位列表的结尾"
    block = text[idx:end]
    new_block = block.replace(f'"{code}", ', "", 1)
    assert new_block != block, f"注入锚点失配：该岗位列表里没有 `{code}`"
    return text[:idx] + new_block + text[end:]


def _shadow_production_subpaths(text: str) -> str:
    """判据 11 ① 的注入：把 `/production`（**更宽**）挪到 `/production/pool` 之前。

    这是 #5291 的**顺序回归形态**（不是改一个字的假变异）：`find()` 先命中 `/production`
    ⇒ 排在它后面的 `/production/remnants`（管理码）/ `/production/saving-board`（商品读码）
    被短路成死条目 —— ① 判的是**前缀序**，与两侧码是否相同无关。
    """
    wide = "  { prefix: '/production', code: 'production:view' },\n"
    assert wide in text, "注入锚点失配：找不到 `/production` 那一行（同步本判据）"
    pool = "  { prefix: '/production/pool', code: 'processing:view' },\n"
    assert pool in text, "注入锚点失配：找不到 `/production/pool` 那一行（同步本判据）"
    return text.replace(wide, "", 1).replace(pool, wide + pool, 1)


def _swap(text: str, old: str, new: str) -> str:
    """判据 12 的注入：**整段换/删**（`old` 出现次数 ≠ 1 ⇒ 注入锚点失配，必须同步本判据）。"""
    assert text.count(old) == 1, f"注入锚点失配（出现 {text.count(old)} 次）：{old!r}"
    return text.replace(old, new, 1)


def _fallback_case_span(text: str, role: str) -> tuple[int, int]:
    """`RoleService` 回退 switch 里 `case "<role>" -> List.of(` … `);` 的区间（判据 14 的注入锚点）。"""
    anchor = f'case "{role}" -> List.of('
    idx = text.find(anchor)
    assert idx != -1, f"注入锚点失配：找不到 `{anchor}`（同步本夹具）"
    end = text.find(");", idx)
    assert end != -1, "注入锚点失配：找不到该 case 的 `List.of(...)` 结尾"
    return idx, end


def _drop_fallback_code(text: str, role: str, code: str) -> str:
    """从 `RoleService` 的某个回退 `case` 里删掉一个码（判据 14 的注入面）。

    只删**非注释行**里的码（`#5323`：注释里的码不是声明）—— 否则注入会打在注释上，
    「注入没生效」与「判据不红」将无法区分（那正是空断言的形态）。
    """
    idx, end = _fallback_case_span(text, role)
    head, block, tail = text[:idx], text[idx:end], text[end:]
    lines, removed = [], 0
    for line in block.split("\n"):
        if removed == 0 and not line.lstrip().startswith("//") and f'"{code}"' in line:
            line = re.sub(rf'"{re.escape(code)}"\s*,?\s*', "", line, count=1)
            removed += 1
        lines.append(line)
    assert removed == 1, f'注入锚点失配：`case "{role}"` 的代码行里没有 `{code}`（同步本夹具）'
    return head + "\n".join(lines) + tail


def _drop_fallback_case(text: str, role: str) -> str:
    """把 `RoleService` 回退 switch 里某个角色的**整个 `case`** 删掉（落 `default -> List.of()` ⇒ 空表）。

    判据 14 ① 里**最危险**的形态：`∅ ⊆ 种子` **恒真** ⇒ 只判「回退不得更宽」会全绿，
    而该角色在回退路径上零权限。必须有一条注入能**单独**打到它（⑭f）。
    """
    idx, end = _fallback_case_span(text, role)
    line_start = text.rfind("\n", 0, idx) + 1
    return text[:line_start] + text[end + len(");"):]


def _add_fallback_code(text: str, role: str, code: str) -> str:
    """往 `RoleService` 的某个回退 `case` 的列表**开头**加一个码（判据 14 的注入面）。"""
    idx, _end = _fallback_case_span(text, role)
    at = text.find("List.of(", idx)
    assert at != -1, "注入锚点失配：该 case 里找不到 `List.of(`"
    at += len("List.of(")
    return text[:at] + f'\n                    "{code}",' + text[at:]


def _injections() -> dict[str, tuple[str, "callable", "callable"]]:
    """`label` → (被判据读取的源键, 文本变异, 目标判据)。"""
    return {
        # ── 判据 14（issue #5683）：同一岗位默认权限写在两处 ⇒ 逐值不变量 ──
        # 三条注入分别打在不变量段与不变量的两个方向（少授 / 多授）上：
        "⑭a 从**回退**里删掉一个码（operator − processing:view）⇒ 判据 14 红": (
            "java:service/RoleService.java",
            lambda s: _drop_fallback_code(s, "operator", "processing:view"),
            problems_role_default_parity,
        ),
        "⑭b 从**种子**里删掉一个码（operator − processing:view）⇒ 判据 14 红": (
            "java:service/RegistrationService.java",
            lambda s: _drop_role_code(s, "operatorRole", "processing:view"),
            problems_role_default_parity,
        ),
        "⑭c 往回退里加一个**种子没有的**码（operator += ghost:code）⇒ 判据 14 红": (
            "java:service/RoleService.java",
            lambda s: _add_fallback_code(s, "operator", "ghost:code"),
            problems_role_default_parity,
        ),
        # ⑭f 打的是「**整角色没有 case** ⇒ 空表」形态 —— `∅ ⊆ 种子` 恒真，只判 ⊆ 会全绿。
        "⑭f 从 switch 里**删掉整个 case**（operator 落 default ⇒ 空表）⇒ 判据 14 红": (
            "java:service/RoleService.java",
            lambda s: _drop_fallback_case(s, "operator"),
            problems_role_default_parity,
        ),
        "① 工具码与目标端点不一致 ⇒ 判据 2 红": (
            "tool:order_query.py",
            lambda s: _set_codes(s, "order_query.py", '["dashboard:view"]'),
            problems_endpoint_parity,
        ),
        "② 往 B 端工具注入 C 端角色 ⇒ 判据 6 红": (
            "tool:role_manage.py",
            lambda s: _add_allowed_roles(s, '["admin", "customer"]'),
            problems_role_list_hygiene,
        ),
        "③ 岗位拿到页内读码却没有该页读码（finance += product:category:view）⇒ 判据 4 红": (
            # 锚点口径（issue #5247 改判）：注入的码**必须是「某个 B 端可达工具仍声明的码」**
            # —— 判据 4 只看 `declared`（B 端工具声明的码）∩ 岗位权限。
            # 原锚 `employee:create` 在 #5247 收窄 `employee_manage` 后**不再被任何 B 端工具声明**
            # ⇒ 判据 4 恒不报（红证空转，由 `test_every_judgement_can_go_red` 抓到，故改锚）。
            # 现锚（issue #5291 改判）：`product:category:view` —— 由只读工具 `category_manage` 声明，
            # 且经 `PAGE_READ_CODES` 归属「商品列表」页 ⇒ 财务岗没有 `product:list`（该页读码）
            # ⇒ 「Agent 拿得到、页面里看不见」成立。原锚 `product:category` 随读码拆分**退出声明面**
            #（工具不再声明它）⇒ 那时本注入会变成空断言，故同批改锚。
            "java:service/RegistrationService.java",
            lambda s: _add_role_code(s, "financeRole", "product:category:view"),
            problems_leakage,
        ),
        "③b 码没有任何菜单节点（改掉『售后工单』+『返工单』两个节点码）⇒ 判据 4 红": (
            # 锚点口径（issue #5247 改判）：**被改的节点码必须是「某个 B 端可达工具仍声明的码」**，
            # 否则判据 4 连这个码都不看（原锚改成的 `order:refund` 随 `after_sales_manage`
            # 收窄而退出 B 端声明面 ⇒ 注入变空断言）。现锚改成的 `order:list` 仍是 B 端声明码
            # （`order_query`），且改完后 `after_sales:view` 在四处菜单源里
            # **一个节点都没有** ⇒ 「Agent 查得到、页面里看不到」成立。
            # 🔴 issue #7377 起 `after_sales:view` 有**两个**节点（售后工单 + 返工单）⇒ 只改第一个
            # 留下一半，注入就变成空断言（实测：「判据没有变红 ⇒ 它是空断言」）⇒ 这里**全量替换**
            # （不带 count），把这个码从菜单面上真正清空。
            "menu:frontend",
            lambda s: s.replace("permissionCode: 'after_sales:view'", "permissionCode: 'order:list'"),
            problems_leakage,
        ),
        "④ 只改一处菜单源的节点码 ⇒ 判据 3 红": (
            "menu:controller",
            _diverge_shared_node,
            problems_menu_parity,
        ),
        "④b 第四处菜单源长回来（还原原名 + 真树 + 调用点）⇒ 判据 3 红": (
            # issue #5236 的**真实回归形态**（不是改一个字的假变异）：同时压住两条 ——
            # 符号面（判据 3 ④ 红）与解析面（还原后的树必须仍能被 `_iter_menu_user` 解析出来，
            # 否则「空表」会把「长回来了」读成「缺席」）。
            "menu:user",
            _restore_fourth_menu_source,
            problems_menu_parity,
        ),
        "④c 第四处菜单源**换名**长回并接回响应（无 generateMenus / MenuItem 字面量）⇒ 判据 3 红": (
            # 名-based 判据的漏网形态：只有结构面（`.menus(...)`）看得见 ⇒ 它自己的判别力证明。
            "menu:user",
            _regrow_fourth_source_renamed,
            problems_menu_parity,
        ),
        "⑤ 只读工具要求写码 ⇒ 判据 5 红": (
            "tool:order_query.py",
            lambda s: _set_codes(s, "order_query.py", '["product:create"]'),
            problems_read_write,
        ),
        "⑥ B 端工具清空权限码 ⇒ 判据 1 红": (
            "tool:role_manage.py",
            lambda s: _set_codes(s, "role_manage.py", "[]"),
            problems_missing_codes,
        ),
        "⑦ 手写 c_end_reachable ⇒ 判据 7 红": (
            "tool:knowledge_search.py",
            lambda s: s.replace("c_end_reachable = True", "c_end_reachable = False", 1),
            problems_c_end_flag,
        ),
        "⑧ 目录两处不同步 ⇒ 判据 9 红": (
            "java:service/PermissionService.java",
            lambda s: s.replace('"knowledge:view"', '"knowledge:view-typo"', 1),
            problems_self_checks,
        ),
        "⑩ 读端点被改挂写码（after_sales:view → order:refund）⇒ 判据 2 红": (
            # 唯一口径（issue #5247 改判）：**必须挑「某个 B 端可达工具真调用的端点」** ——
            # 判据 2 只对 `_coded_b_end`（B 端 skill 并集里的已编码工具）生效，挑一个
            # **没有任何 B 端 skill 绑定**的工具的端点 ⇒ 判据 2 依然绿 = 红证空转。
            # 实测踩过（同一处注入、两次失效）：
            #   ① 改 `OrderController`（人工表单端点）⇒ 不是任何工具的端点；
            #   ② 改 `AgentOrderController.PATCH /{id}`（issue #5246 的原锚，当时 `order_manage`
            #      还在 B 端）⇒ **#5247 把 `order_manage` 从 B 端解绑后本注入随即变成空断言**
            #      （`test_every_judgement_can_go_red` 立刻抓到，故本次改锚）。
            # 现锚 = `AfterSalesController` 的**读**端点 `GET /api/admin/after-sales`
            # （`after_sales_manage` 仍绑 B 端且仍调它）；把它的码改成写码后
            # 「工具码 ≡ 端点生效码」立刻不等 —— 形态 = 读面被挂写码（持读码者被假拒绝）。
            "java:controller/AfterSalesController.java",
            lambda s: s.replace('@RequirePermission("after_sales:view")',
                                '@RequirePermission("order:refund")', 1),
            problems_endpoint_parity,
        ),
        "⑪ 目录删掉新写码（customer:create）⇒ 两处目录不同步 ⇒ 判据 9 红": (
            "java:service/PermissionService.java",
            lambda s: s.replace('"customer:create"', '"customer:create-typo"', 1),
            problems_self_checks,
        ),
        "⑫ 岗位只拿到页内写码、没有该页读码（operator 去掉 product:view）⇒ 判据 4 红": (
            # 锚点口径（issue #5247 改判）：被删的**读**码必须与一个**仍在 B 端声明面里**的
            # 页内写码同页 —— 原锚删 `customer:view` 靠的是 `customer:create`（随
            # `customer_manage` 收窄退出声明面 ⇒ 注入变空断言）。
            # 现锚：operator 同时持 `product:list`（读）与 `product:category`（页内写码）
            # ⇒ 删掉读码后它仍能用 `category_manage` 查分类，但「商品列表」页要的
            # `product:list` 它没有 = 「Agent 做得到、页面里看不到」。
            "java:service/RegistrationService.java",
            lambda s: _drop_role_code(_drop_role_code(_drop_role_code(s, "operatorRole", "product:view"), "operatorRole", "product:list"), "operatorRole", "product:manage"),
            problems_leakage,
        ),
        "⑬ 把生产读码从**前端菜单源**删掉（作业看板 → 无码）⇒ 判据 10 红": (
            # issue #5291 的**真实回归形态**：节点仍在、只是 `permissionCode` 没了 ⇒
            # 判据 3 的锚定会**跳过**它（无码节点被读成「全员可见」）、交会同构也不再比它
            # ⇒ 只有判据 10 能拦（这正是「删读码必须有一条能红的判据」的理由）。
            "menu:frontend",
            # 锚点 = **作业看板**那一行（`path: '/production'`）—— 与注入名逐字对应；
            # 用「第一个 production:view」当锚会让失败文案点名另一个节点（读数与结论不符）。
            lambda s: s.replace(
                "path: '/production', permissionCode: 'production:view', ", "path: '/production', ", 1),
            problems_read_code_anchoring,
        ),
        "⑭ 生产读码只在**一处菜单源**回退成管理码（MenuController 作业看板）⇒ 判据 10 红": (
            "menu:controller",
            lambda s: s.replace(
                'new MenuNode("production:view", "作业单")',
                'new MenuNode("processing:manage", "作业单")', 1),
            problems_read_code_anchoring,
        ),
        "⑮ 承载工具退回管理码（processing_order_query → processing:manage）⇒ 判据 10 红": (
            # 与 ⑤ 成对（**但锚点必须是登记表里的「承载工具」**，否则本注入是空断言 ——
            # `READ_CODE_ANCHORS` 的 ② 只复核登记的那一个工具）：⑤ 证明判据 5 仍有判别力
            #（例外表清空后照样红），本注入证明**读码锚定**那条也拦得住「工具悄悄退回管理码」。
            "tool:processing_order_query.py",
            lambda s: _set_codes(s, "processing_order_query.py", '["processing:manage"]'),
            problems_read_code_anchoring,
        ),
        "⑨ 有人删掉一个 @RequirePermission ⇒ 端点变成未登记的无码端点 ⇒ 判据 8 红": (
            # 为什么不用「改路径名」来造这个红：`UNANNOTATED_ENDPOINTS` 里有 `GET /api/admin/notifications*`
            # 这类前缀口径 ⇒ 改个后缀仍会被前缀命中（实测：那样注入**不会**变红）。
            # 用「删注解」既是真实回归形态，也必然落到前缀之外。
            "java:controller/StockBatchController.java",
            lambda s: s.replace(
                '    @RequirePermission("product:list")\n    @GetMapping("/batches")',
                '    @GetMapping("/batches")', 1),
            problems_registered_decisions,
        ),
        "⑯ 把 `/production`（更宽）挪到 `/production/pool` 之前 ⇒ 子路径被短路 ⇒ 判据 11 红": (
            # 判据 11 ①（前缀序）：`find()` 先命中 ⇒ 三个管理码页面全部按读码判定。
            "route:layout.tsx",
            _shadow_production_subpaths,
            problems_route_guard,
        ),
        "⑰ 页面守卫码打错（`/categories` → `product:category:veiw`）⇒ 判据 11 红": (
            # 判据 11 ②（码必须在目录里）：码名不存在 ⇒ 该路由**对所有角色恒 403**（整页打不开）。
            # 锚点选 `/categories` 是**有意**：它不在 `ROUTE_MENU_ANCHORS` 里 ⇒ 只触发 ②，
            # 失败文案能干净归因（若选 `/knowledge` 会同时触发 ③，读数与结论对不上）。
            "route:layout.tsx",
            lambda s: s.replace(
                "{ prefix: '/categories', code: 'product:category:view' }",
                "{ prefix: '/categories', code: 'product:category:veiw' }",
                1,
            ),
            problems_route_guard,
        ),
        "⑱ 岗位权限页面守卫退回管理码（`/roles` → `system:manage`）⇒ 判据 11 红": (
            # 判据 11 ③（前缀 ↔ 菜单节点）：#5291 的**读码回退形态** —— 与 ⑬⑭⑮ 同族，
            # 但那一族只覆盖菜单源 / 工具，**页面守卫此前没有任何判据**。
            # 形态 = 侧边栏按 `system:view` 过滤、页面却要 `system:manage`
            # ⇒ 只持读码的岗位「看得见菜单、点进去 403」。
            "route:layout.tsx",
            lambda s: s.replace(
                "{ prefix: '/roles', code: 'system:view' }",
                "{ prefix: '/roles', code: 'system:manage' }",
                1,
            ),
            problems_route_guard,
        ),
        # ── 判据 12（issue #5675）：四类注入（改节点码 / 删节点码 / 改端点码 / 新增未登记的不一致）
        #    + 两类面内注入（台账陈旧、页面第一屏调用被换掉）──────────────────────────────
        "⑲ 改节点码（余料台账 `processing:manage` → `order:list`）⇒ 判据 12 红": (
            # 形态 = **新增一处未登记的不一致**：节点码与读端点码脱钩而台账里没有它。
            "menu:frontend",
            lambda s: _swap(
                s,
                "path: '/production/remnants', permissionCode: 'processing:manage'",
                "path: '/production/remnants', permissionCode: 'order:list'",
            ),
            problems_menu_read_parity,
        ),
        "⑳ 删节点码（余料台账的 permissionCode 整段删掉 ⇒ 码变 None）⇒ 判据 12 红": (
            "menu:frontend",
            lambda s: _swap(
                s,
                "path: '/production/remnants', permissionCode: 'processing:manage', ",
                "path: '/production/remnants', ",
            ),
            problems_menu_read_parity,
        ),
        "㉑ 改端点码（**本单修复的回退形态**：计件报表退回 `processing:manage`）⇒ 判据 12 红": (
            # 这是本单改动的**真实回归形态**（不是假变异）：谁把码改回去，判据立刻红
            # —— 且要变绿必须显式往台账里加一条登记（评审可见）。
            "java:controller/ProductionController.java",
            lambda s: _swap(
                s,
                '@GetMapping("/piecework/summary")\n    @RequirePermission("production:view")',
                '@GetMapping("/piecework/summary")\n    @RequirePermission("processing:manage")',
            ),
            problems_menu_read_parity,
        ),
        "㉒ 新增未登记的菜单节点 ⇒ 判据 12 红": (
            "menu:frontend",
            lambda s: _swap(
                s,
                "{ key: 'notifications', name: '通知中心', icon: 'Bell', path: '/notifications',",
                "{ key: 'ghost-surface', name: '幽灵页', icon: 'Bell', path: '/ghost-surface', "
                "permissionCode: 'order:list', keywords: [] },\n"
                "  { key: 'notifications', name: '通知中心', icon: 'Bell', path: '/notifications',",
            ),
            problems_menu_read_parity,
        ),
        "㉓ 改节点码（批量派单从**页面读码**改回独立码 `production:view`）⇒ 新增一处未登记的不一致 ⇒ 判据 12 红": (
            # issue #5699（P4）后该页节点码 = 该页唯一读码 `processing:view`；把它改成别的码
            # = 「新增一处未登记的不一致」（与 ⑲ 同类）。⚠️ P4 **之前**本注入测的是「陈旧」那一半
            #（把节点码改成读码让不一致消失）；P4 之后本注入的形态变了，陈旧那一半由 ㉓-bis 覆盖。
            "menu:frontend",
            lambda s: _swap(
                s,
                "path: '/production/pool', permissionCode: 'processing:view'",
                "path: '/production/pool', permissionCode: 'production:view'",
            ),
            problems_menu_read_parity,
        ),
        "㉓-bis 台账陈旧（`/settings` 的简报读端点被收敛到页面码 ⇒ 那处不一致消失而登记还在）⇒ 判据 12 红": (
            # 只许缩短的**另一半**：不一致修好了却不销账 ⇒ 红（否则陈旧条目会把下一次真回归
            # 读成「已登记」）。注入 = 把 `/settings` 第一屏的简报开关端点改挂页面码 `system:manage`
            # —— 那正是 P4 **讨论过但有意未做**的那条出口（见 `/settings` 的残留登记）⇒ 该页变单码
            # ⇒ 残留台账与多端点登记表**双双陈旧**。
            "java:controller/BriefingController.java",
            lambda s: _swap(
                s,
                '    @RequirePermission("dashboard:view")\n    @GetMapping("/config")',
                '    @RequirePermission("system:manage")\n    @GetMapping("/config")',
            ),
            problems_menu_read_parity,
        ),
        "㉔ 页面第一屏调用被换成别的端点（计件页改调 per-order 计件）⇒ 判据 12 红": (
            # 页面侧那一跳的判别力：声明的调用从「effect 驱动面」上消失 ⇒ 声明陈旧 ⇒ 红
            # （逼人同步台账，而不是让台账继续描述一个已经不存在的第一屏）。
            "page:/production/piecework",
            lambda s: _swap(
                s, "productionApi.getPieceworkSummary", "productionApi.getPiecework"),
            problems_menu_read_parity,
        ),
        # ── 判据 12 的**多端点页适用面**（#5675 收口包）：结构事实未登记 / 登记与现取不符 ────────
        "㉕ 单端点页的读端点改挂另一个码（省料看板的 `/saving-board` 改挂 `processing:manage`）⇒ 节点码 ≡ 页读码 被打破 ⇒ 判据 12 红": (
            # 形态 = 判据 12 的「菜单节点码 ≡ 页面第一屏读端点码」被打破。
            # 🔴 2026-10-07 改判（issue #6459）：省料看板首屏重做后**只调一条读面**（`saving-board`），
            # 原来那条「把 `saving-trend` 改挂 `processing:manage` ⇒ 该页变多码」的注入**已失效**
            # （页面不再读 `saving-trend` ⇒ 注入改变不了任何页码集 ⇒ 判据不红 = 空断言，实测被
            # `test_every_judgement_can_go_red` 逮到）。改为对本页**真正在读**的那个端点下手：
            # 读码由 `product:list` 变 `processing:manage` ⇒ 与节点码不再一致 ⇒ 当场红。
            "java:controller/StockBatchController.java",
            lambda s: _swap(
                s,
                '    @RequirePermission("product:list")\n    @GetMapping("/saving-board")',
                '    @RequirePermission("processing:manage")\n    @GetMapping("/saving-board")',
            ),
            problems_menu_read_parity,
        ),
        "㉖ 单码页重新变多码页（计件工资的 `/piecework/summary` 补方法级 `processing:manage`）⇒ 多端点页未登记 / 登记与现取不符 ⇒ 判据 12 红": (
            # 形态 = 某页的「第一屏读端点码集」变了而登记没跟。
            # 🔴 2026-10-09（issue #6580）**夹具换靶**（如实登记，不是放宽判据）：原注入改的是
            # `ProductionController` 的 `/route-rules` 注解 —— 该端点随「工艺配置」菜单项移除
            # **已不在任何页面的第一屏锚点里**（`/production/routings` 的锚点已随菜单项删除）⇒
            # 注入成了空断言（判据**正确地**不报）。现改打 `计件工资`（单码页）：
            # 给它唯一的第一屏读端点 `/piecework/summary` 补一个方法级 `processing:manage`
            # ⇒ 该页码集从 {production:view} 变成 {production:view, processing:manage}
            # ⇒「多端点页未登记」与「与现取不符」两支都必须看得见。
            "java:controller/ProductionController.java",
            lambda s: _swap(
                s,
                '    @GetMapping("/piecework/summary")\n    @RequirePermission("production:view")',
                '    @GetMapping("/piecework/summary")\n    @RequirePermission("processing:manage")',
            ),
            problems_menu_read_parity,
        ),
        # ── 判据 13（#5675 收口包）：注释里的计数 / 点名声明必须与代码现值一致 ────────────────
        #    🔴 **每一个 kind 都要有自己的红证**（否则那一支就是空断言）：计数类的红证必须改**代码**
        #    （改注释只会命中「锚失配」那一支），点名类的红证改**端点注解**，另有「锚被改写」一支。
        "㉗ 代码漂了而注释没跟（余料台账节点改挂 `production:view` ⇒ `menu.ts` 里该码节点 4→5）⇒ 判据 13 红（menu-node-count）": (
            "menu:frontend",
            lambda s: _swap(s, "path: '/production/remnants', permissionCode: 'processing:manage'",
                            "path: '/production/remnants', permissionCode: 'production:view'"),
            problems_comment_claims,
        ),
        "㉘ 注释里的声明被改写（`**两个**只读端点：…` 去掉加粗标记）⇒ 逐字锚失配 ⇒ 判据 13 红（锚卫生）": (
            "java:service/RegistrationService.java",
            lambda s: _swap(s, "**两个**只读端点：`/operations-catalog`、`/routings`",
                            "两处只读端点：`/operations-catalog`、`/routings`"),
            problems_comment_claims,
        ),
        "㉙ 点名的端点掉了码（`/operations-catalog` 改回 `processing:manage`）⇒ 判据 13 红（endpoint-code）": (
            "java:controller/ProductionController.java",
            lambda s: _swap(s, '    @GetMapping("/operations-catalog")\n    @RequirePermission("production:view")',
                            '    @GetMapping("/operations-catalog")\n    @RequirePermission("processing:manage")'),
            problems_comment_claims,
        ),
        "㉚ 把刻意不写死的条数写回来（该行加「今天 9 个只读工具」）⇒ 判据 13 红（no-hardcoded-count）": (
            "java:service/RegistrationService.java",
            lambda s: _swap(s, "**不写死条数**：工具会增删", "**不写死条数**（今天 9 个只读工具）：工具会增删"),
            problems_comment_claims,
        ),
        "㉛ 新增端点而注释没跟（该控制器加一个 GET ⇒ 7→8）⇒ 判据 13 红（get-endpoint-count）": (
            # 真实回归形态 = #5159 当年就是「加了端点没改类 javadoc」；本注入把它复现成一次改动。
            "java:controller/StockBatchController.java",
            lambda s: _swap(
                s,
                '    @RequirePermission("product:list")\n    @GetMapping("/saving-trend")',
                '    @RequirePermission("product:list")\n    @GetMapping("/ghost-read-face")\n'
                '    public ApiResponse<String> ghostReadFace() {\n        return ApiResponse.success("x");\n    }\n\n'
                '    @RequirePermission("product:list")\n    @GetMapping("/saving-trend")',
            ),
            problems_comment_claims,
        ),
    }


def _restore_fourth_menu_source(text: str) -> str:
    """把第四处菜单源**长回来**（issue #5236 的回归形态：原名 + 调用点 + 真树）。

    注入的是当初被删的那棵表的**结构**（`permissions.contains(...)` + `menus.add(MenuItem.builder()
    .key(...).name(...))`），不是「改一个字的假变异」⇒ 它让 `_iter_menu_user` 真的解析出节点
    （没有这一条，注入后仍是空表 ⇒ 判据 3 ④ 的「解析面」那一半永远测不到）。
    """
    assert not fourth_menu_source_symbols(text), "注入前提：`UserController` 代码面已有该符号（同步本判据）"
    method = (
        "\n    // issue #5236 回归注入：第四处菜单源长回来\n"
        "    private List<UserInfoResponse.MenuItem> generateMenus(List<String> permissions, List<String> roles) {\n"
        "        List<UserInfoResponse.MenuItem> menus = new ArrayList<>();\n"
        "        boolean isAdmin = roles.contains(\"admin\") || permissions.contains(\"*\");\n"
        "        if (isAdmin || permissions.contains(\"dashboard:view\")) {\n"
        "            menus.add(UserInfoResponse.MenuItem.builder()\n"
        "                    .key(\"dashboard\")\n"
        "                    .name(\"经营看板\")\n"
        "                    .build());\n"
        "        }\n"
        "        if (isAdmin || permissions.contains(\"knowledge:view\")) {\n"
        "            menus.add(UserInfoResponse.MenuItem.builder()\n"
        "                    .key(\"knowledge\")\n"
        "                    .name(\"知识库管理\")\n"
        "                    .build());\n"
        "        }\n"
        "        return menus;\n"
        "    }\n"
    )
    idx = text.rstrip().rfind("\n}")
    assert idx != -1, "注入锚点失配：`UserController` 的类体收尾 `}` 找不到（同步本判据）"
    return text[:idx] + method + text[idx:]


def _regrow_fourth_source_renamed(text: str) -> str:
    """**换名**长回第四处菜单源（既无 `generateMenus`、也无 `MenuItem` 字面量）+ 重新接到响应上。

    这是「按名字钉」的漏网形态：`_FOURTH_MENU_SOURCE_RE` 看不见它，`_iter_menu_user` 也解析不出节点
    ⇒ 只剩**结构面**（响应构建里的 `.menus(...)`）兜得住。

    ⚠️ 夹具只做**文本变异**、不编译（本判据零依赖、只读源码文本，与 ⑨「删注解」同族）；
    它压的是**结构事实**（有没有菜单表接到响应上），不是 Java 类型正确性。
    """
    assert not fourth_menu_source_symbols(text), "注入前提：`UserController` 代码面已有该符号（同步本判据）"
    injected = text.replace(
        "        // 构建响应\n        UserInfoResponse response = UserInfoResponse.builder()",
        "        // 构建响应（issue #5236 回归注入：第四处菜单源**换名**长回）\n"
        "        List<LegacyMenuNode> legacyMenus = buildLegacyMenuTable(permissions);\n"
        "        UserInfoResponse response = UserInfoResponse.builder()",
        1,
    )
    assert injected != text, "注入锚点失配：响应构建处找不到（同步本判据）"
    relinked = injected.replace(
        "                .permissions(permissions)\n",
        "                .permissions(permissions)\n                .menus(legacyMenus)\n",
        1,
    )
    assert relinked != injected, "注入锚点失配：`.permissions(permissions)` 构建行找不到（同步本判据）"
    return relinked.rstrip() + (
        "\n\n    private List<LegacyMenuNode> buildLegacyMenuTable(List<String> permissions) {\n"
        "        return List.of(new LegacyMenuNode(\"dashboard\", \"经营看板\"));\n"
        "    }\n"
    )


def _diverge_shared_node(text: str) -> str:
    """把 `MenuController` 的『作业看板』节点码改成**与其它菜单源不同**的值。

    选『作业看板』而不是『售后工单』：前者在三处菜单源里**同名**（才落在交集判据的射程内），
    后者在 `MenuController` 里叫「退换货」—— 名字都不同的节点本就不参与同构比对
    （这正是 `REGISTERED_RESIDUALS` 所登记「菜单源不做全树同构」的含义）。
    """
    m = re.search(r'new MenuNode\("([^"]+)", "作业单"\)', text)
    assert m, "注入锚点失配：`MenuController` 里找不到『作业看板』节点（同步本判据）"
    other = "order:list" if m.group(1) != "order:list" else "processing:manage"
    return text.replace(m.group(0), f'new MenuNode("{other}", "作业单")', 1)


def test_fourth_source_comment_mention_stays_green() -> None:
    """**负控**：被删符号只出现在**注释**里 ⇒ 判据 3 必须保持绿（判据读的是剥注释后的代码）。

    为什么必须有这条：`UserController` 的决策记录 javadoc **必然**点名 `generateMenus`
    （issue #5236 落码时就写了一段 ⚠️ 说明）⇒ 若判据扫原文，它会被自己的说明文字**永久喂红**
    （migao-dev-flow §17.3「判据被自己的文案喂红」）。

    与上面 ④b 注入**成对**才有判别力：**只有**「注入注释必须绿」+「注入代码必须红」同时成立，
    符号判据才是「读代码」而不是「读文本」—— 单看任何一边都可以是一条恒绿 / 恒红的空断言。
    """
    base = _source_map()
    text = base["menu:user"]
    assert not fourth_menu_source_symbols(text), "前提：现存 `UserController` 代码面已无被删符号"
    injected = text.replace(
        "public class UserController {",
        "public class UserController {\n"
        "    // 这里曾经有 generateMenus（第四处菜单源，issue #5236 已整段删除）\n"
        "    /* MenuItem 同理：只在注释里提到 ≠ 长回来 */",
        1,
    )
    assert injected != text, "注入锚点失配：`public class UserController {` 找不到（同步本判据）"
    assert fourth_menu_source_symbols(injected) == [], "剥注释失效：注释里的提及被当成了代码"
    sources = dict(base)
    sources["menu:user"] = injected
    assert not problems_menu_parity(build_world(sources)), (
        "负控失败：只在注释里提及被删符号 ⇒ 判据被自己的说明文字喂红了"
    )


# ── issue #5272：`skill_names` 的**解析口径**（注释不是代码）─────────────────────────


def _legacy_quote_scan(text: str, agent: str) -> frozenset[str]:
    """**旧口径逐字复刻**（issue #5272 的病灶）：在**原文**上按双引号扫 `skill_names=[...]`。

    ⚠️ 它**不是**被测解析器（被测的是 `parse_agent_skills`）—— 它只用来断言下面两条负红证的夹具
    是**真陷阱**：注入的注释 / 文档字符串在旧口径下**确实**会被读成绑定。没有这条前提断言，
    「注入后仍绿」可能只是因为注入点没落进射程（= 恒绿的空断言，`migao-acceptance` 明令禁止）。
    """
    m = re.search(r"skill_names=\[(.*?)\]", text, re.S)
    assert m, f"旧口径复刻：`{agent}` 的 `skill_names=[...]` 锚点失配（同步本夹具）"
    return frozenset(re.findall(r'"([^"]+)"', m.group(1)))


def _mibao_with_comment_near_skill_names(text: str) -> str:
    """往 `skill_names=[` 之后插一行**带双引号 skill 名**的注释（**代码零改动**）。"""
    anchor = "    skill_names=[\n"
    assert anchor in text, "注入锚点失配：`mibao.py` 的 `skill_names=[` 找不到（同步本夹具）"
    at = text.index(anchor) + len(anchor)
    injected = text[:at] + (
        '        # 解绑说明（自然写法）：这里曾绑 "settings"（issue #5247 用户裁定；#5272 负控）\n'
    ) + text[at:]
    assert injected != text, "注入没生效（锚点失配）"
    return injected


def _mibao_with_docstring_example(text: str) -> str:
    """往 `MIBAO_CONFIG` 之前插一段**文档字符串**举例（**代码零改动**）。"""
    anchor = "MIBAO_CONFIG = AgentConfig("
    assert anchor in text, "注入锚点失配：`MIBAO_CONFIG = AgentConfig(` 找不到（同步本夹具）"
    doc = (
        '"""文档举例（issue #5272 负控）：下面这一行只是说明文字 ——\n'
        'skill_names=["settings"] 不是绑定。\n'
        '"""\n'
    )
    at = text.index(anchor)
    injected = text[:at] + doc + text[at:]
    assert injected != text, "注入没生效（锚点失配）"
    return injected


def _mibao_with_real_binding(text: str) -> str:
    """往 `skill_names` 列表里**真**插一个 skill 名（**代码**，不是注释）。"""
    anchor = '        "staff",\n'
    assert anchor in text, '注入锚点失配：`mibao.py` 找不到 `"staff",` 行（同步本夹具）'
    injected = text.replace(anchor, anchor + '        "settings",\n', 1)
    assert injected != text, "注入没生效（锚点失配）"
    return injected


def _assert_inert(base: dict[str, str], mutate, what: str) -> None:
    """**口径纯判据**：`mutate` 只加注释 / 文档字符串 ⇒ **任何读数都不得变化**（差分必须为零）。

    🔴 为什么**不能**写成「读数 == 某个期望值」（`leaked == []` / `not problems_missing_codes(w)`）：
    `settings` 绑不绑是**产品裁定**（#5247 今天解绑，明天可以再绑）⇒ 那种写法把夹具的绿
    与产品当前状态**耦合**：产品真绑回去时，报出来的话会是「**注释**里的 `settings` 被读成了绑定」，
    而**真因是代码绑定** —— 读数与病因不一致（本单一路在治的形态）。
    差分口径只谈夹具要钉的东西：**注入注释 / 文档字符串不得改变任何读数**。
    状态无关性由 `test_negative_fixtures_are_state_blind` 钉住（先真绑一个 skill 再跑同一对夹具）。
    """
    text = base["agent:mibao"]
    injected = mutate(text)
    assert "settings" in _legacy_quote_scan(injected, "mibao"), (
        f"注入前提：旧口径必须真会把{what}读成绑定（否则本夹具是恒绿的空断言）"
    )
    sources = dict(base)
    sources["agent:mibao"] = injected
    assert parse_agent_skills(sources, "mibao") == parse_agent_skills(base, "mibao"), (
        f"{what}改变了 `skill_names` / `fallback_skill` 的读数："
        f"{sorted(parse_agent_skills(sources, 'mibao')[0])} vs {sorted(parse_agent_skills(base, 'mibao')[0])}"
    )
    w_base = build_world(base)
    w_mut = build_world(sources)
    assert w_mut.b_end_tools == w_base.b_end_tools, f"{what}改变了 B 端工具集"
    assert w_mut.c_end_tools == w_base.c_end_tools, f"{what}改变了 C 端工具集"
    drifted = sorted(label for label, fn in JUDGEMENTS.items() if fn(w_mut) != fn(w_base))
    assert not drifted, f"{what}改变了判据读数（差分不为零）：{drifted}"


def test_skill_name_in_a_comment_is_not_a_binding() -> None:
    """**负红证**（issue #5272）：`skill_names` 附近**注释**里带双引号的 skill 名 ⇒ 不算绑定。

    形态 = **差分必须为零**（口径纯，**不依赖产品当前绑没绑** —— 理由见 `_assert_inert` 的 🔴 段）。
    修前必红（现场实证：作者为绕过它写了「本注释不得给 skill 名加双引号」的规避说明）：
    旧口径把注释里的 `"settings"` 读成仍绑定 ⇒ 读数与 base 不同 ⇒ 本夹具立刻红。
    **成对**的正红证见 `test_real_skill_binding_is_still_a_binding` ——
    只有两边同时成立，解析口径才是「读代码」而不是「读文本」（单看任一边都是空断言）。
    """
    _assert_inert(_source_map(), _mibao_with_comment_near_skill_names, "注释里的带引号 skill 名")


def test_skill_name_in_a_docstring_is_not_a_binding() -> None:
    """**文档字符串负例**（issue #5272 要求 3）：文档里举例写 `skill_names=["settings"]` ⇒ 不算绑定。

    `tokenize` 下整段是**一个 `STRING` token**（不是 `NAME skill_names` + `=` + 列表）⇒
    `_py_assigned_strings` 看不见它；但同一段文本在旧口径里是**首个** `skill_names=[...]` 命中
    ⇒ 会被读成绑定（这正是判据 3 要治的形态）。判据同样走**差分**（`skill_names` 与 `fallback_skill` 一起比）。
    """
    _assert_inert(_source_map(), _mibao_with_docstring_example, "文档字符串里的举例")


def test_negative_fixtures_are_state_blind() -> None:
    """**口径纯的红证**（issue #5272）：产品**真**绑了一个 skill 时，上面两条负例夹具必须**仍绿**。

    做法：先造一份「真绑定」的 base（= 真实源码 + **代码**里加回 `"settings",`），再在同一 base 上
    跑那两条夹具 —— 它们只谈「注释 / 文档字符串不算绑定」，**不该**因为产品绑没绑而变红。

    判别力（本条自己会红）：夹具若退回「读数 == 期望值」的耦合形式（`leaked == []` /
    `not problems_missing_codes(w)`），在**真绑定**的 base 上必然红 —— 那正是「读数与病因不一致」
    的形态（报出来的是「注释被读成绑定」，真因却是代码绑定）。逐字变异证据见 PR body。

    ⚠️ 判别力前提**不靠产品状态**：除「真绑定」外再叠一处**判据必红**的注入（⑥ 清空 `role_manage`
    的权限码）⇒ 无论产品今天绑不绑 `settings`，耦合形式的夹具都会红（本条不会因产品裁定而假绿/假红）。
    """
    base = _source_map()
    bound = dict(base)
    bound["agent:mibao"] = _mibao_with_real_binding(base["agent:mibao"])
    bound["tool:role_manage.py"] = _set_codes(base["tool:role_manage.py"], "role_manage.py", "[]")
    assert "settings" in parse_agent_skills(bound, "mibao")[0], "注入没生效：真绑定没进对照 base"
    assert problems_missing_codes(build_world(bound)), (
        "注入前提：对照 base 上判据 1 必须是红的 —— 否则「耦合形式的夹具会红」无从证明"
    )
    _assert_inert(bound, _mibao_with_comment_near_skill_names, "注释里的带引号 skill 名（真绑定对照 base）")
    _assert_inert(bound, _mibao_with_docstring_example, "文档字符串里的举例（真绑定对照 base）")


def test_real_skill_binding_is_still_a_binding() -> None:
    """**正红证**（issue #5272 要求 2）：真往 `skill_names` 里插一个名字（**代码**，非注释）⇒ 判据照旧红。

    与负红证**同一注入点、同一 skill 名**（只差「代码 vs 注释」）⇒ 两者成对才证明
    「注释被忽略」没有把真绑定也一起忽略（判据强度未降，B 端不得绑写工具的判据一字未放宽）。
    ⚠️ 本夹具**有意**与产品状态相关（它钉的就是「真绑定 ⇒ 判据红」）⇒ 故**显式登记前提**：
    `settings` 当前必须**未**绑定 —— 产品若真绑回去，它会以**准确的前提失效**报出，
    而不是报成「判据被削弱了」（读数与病因一致）。
    """
    base = _source_map()
    assert "settings" not in parse_agent_skills(base, "mibao")[0], (
        "注入前提失效：产品**现在**真绑了 settings（本夹具的注入会退化成重复项，测不到东西）⇒ "
        "换一个未绑定的 skill 名并同步本夹具"
    )
    sources = dict(base)
    sources["agent:mibao"] = _mibao_with_real_binding(base["agent:mibao"])
    names, _fb = parse_agent_skills(sources, "mibao")
    assert "settings" in names, f"真绑定没被解析出来（漏判比假红更糟）：{sorted(names)}"
    w = build_world(sources)
    assert {"settings_manage", "notification_manage"} <= w.b_end_tools, "真绑定的工具没进 B 端工具集"
    assert problems_missing_codes(w), "真插入 skill 名后判据 1 没变红 ⇒ 判据被削弱了"


def test_pending_endpoint_registry_is_self_clearing(monkeypatch) -> None:
    """**在飞端点登记的自清判据**（#5314）：端点一落地，登记项必须被报成「陈旧」⇒ 逼人删除。

    为什么单独成例（而不是源文本注入）：登记表**当前为空**（服务端 #5339 已把
    `/api/admin/agent/batches*` 合入 `AgentBatchController`）—— 源注入的注入点已不存在，
    而「陈旧即红」这条判据仍必须**有能单独变红的证据**（否则它是空断言）。
    故用 monkeypatch 合成登记表：**正控** = 合成一条**端点真实存在**的登记 ⇒ 必须报；
    **负控** = 合成一条端点不存在的登记 ⇒ 不得报（否则任何人加条目都恒红）。
    """
    import sys as _sys
    mod = _sys.modules[__name__]
    w = world()
    real_key = "app/tools/product_batch_update.py|POST /api/admin/agent/batches"
    assert ("POST", "/api/admin/agent/batches") in w.all_eps, (
        "前提失效：该端点已不在 admin-api 源码里（本判据的正控就没有对象了）—— 同步本判据")
    entry = {"code": "product:create", "reason": "红证夹具（端点已落地）",
             "owner": "本判据", "issue": "#5314"}

    monkeypatch.setattr(mod, "PENDING_ENDPOINTS", {real_key: dict(entry)})
    hits = problems_registered_decisions(w)
    assert any("陈旧登记必须删除" in h for h in hits), (
        f"端点已落地却未报「陈旧登记」⇒ 自清判据失效（hits={hits}）")

    ghost_key = "app/tools/product_batch_update.py|POST /api/admin/agent/ghost-endpoint"
    monkeypatch.setattr(mod, "PENDING_ENDPOINTS", {ghost_key: dict(entry)})
    hits = problems_registered_decisions(w)
    assert not any("陈旧登记必须删除" in h for h in hits), (
        f"端点**不存在**的登记被判陈旧 ⇒ 负控失败（恒红，无法登记任何在飞端点）：hits={hits}")

    monkeypatch.setattr(mod, "PENDING_ENDPOINTS", {real_key: {"code": "product:create"}})
    hits = problems_registered_decisions(w)
    assert any("缺 `reason`" in h or "缺 `owner`" in h or "缺 `issue`" in h for h in hits), (
        f"登记项缺必填字段却未报 ⇒ 登记表会退化成垃圾场（hits={hits}）")


def test_multi_endpoint_registry_is_self_clearing(monkeypatch) -> None:
    """多端点页登记表（判据 12 ⑤）的**三态**都能单独变红：未登记 / 现取不符 / 已不再多码（#5675 收口包）。

    为什么单独成例：「未登记」那一态的**真实回归形态**由注入 ㉖ 走（改注解 ⇒ 某页码集变化；
    ⚠️ 2026-10-07 issue #6459 起 ㉕ 改判为「读码改挂 ⇒ 节点码 ≡ 页读码 被打破」那一态 —— 省料看板
    已不再读 `saving-trend`，旧注入成了空断言，被本判据的 `test_every_judgement_can_go_red` 逮到）；
    本例外加的三态是**登记表自身**的卫生 —— ②「现取不符」的两侧（多一个 / 少一个码）与 ③「陈旧」
    今天在真实源码里**没有**对应坏形态，只能靠合成登记来压（同 `test_pending_endpoint_registry_is_self_clearing`
    的做法：不合成 = 这三态永远是空断言）。
    """
    import sys as _sys
    mod = _sys.modules[__name__]
    w = world()
    assert not problems_menu_read_parity(w), "前提：当前树判据 12 全绿（否则本条的读数无从归因）"
    # ⚠️ 先留一份**未被 monkeypatch 过的**原表：下面每一态都替换模块级名字，裸名读到的已是被换掉那份。
    pristine = dict(MULTI_READ_ENDPOINT_PAGES)

    # ① 未登记：**内存注入**造一个真·多码页（不落盘）—— 把 `/roles` 的第二个读端点
    #    （`GET /api/admin/permissions`）在源码表里改挂 `order:list` ⇒ 该页第一屏并发
    #    {`system:view`, `order:list`}。清空登记表 ⇒ 该页必须被点名（登记表不是装饰）。
    #    🔴 2026-10-09（issue #6580）：本段原来直接用真表里那条 `/settings`；锚点口径收窄后
    #    真表已整表销账（每个子菜单恰好一个码 = P4 的目标形态）⇒ **必须内存合成**才好继续压这段
    #    （同本文件其余红证夹具的做法：不合成 = 这一段永远是空断言）。
    mutate_key = "java:controller/AdminPermissionController.java"
    mutated = _source_map()
    mutated[mutate_key] = mutated[mutate_key].replace(
        '@RequestMapping("/api/admin/permissions")\n@RequirePermission("system:view")',
        '@RequestMapping("/api/admin/permissions")\n@RequirePermission("order:list")',
    )
    assert mutated[mutate_key] != _source_map()[mutate_key], (
        "内存注入没生效（锚点失配）—— 同步本夹具（AdminPermissionController 的读端点注解形态）")
    mutated_world = build_world(mutated)
    monkeypatch.setattr(mod, "MULTI_READ_ENDPOINT_PAGES", {})
    hits = problems_menu_read_parity(mutated_world)
    assert any("/roles" in h and "多个不同码" in h for h in hits), (
        f"注入「一页两码」后清空登记表却未判「多端点页未登记」⇒ ⑤ 的覆盖段失效（hits={hits}）")
    #    反向：**真表为空**时当前树不得有任何页面被判「未登记」（= 全部页面恰好一个码）。
    hits = problems_menu_read_parity(w)
    assert not any("多个不同码" in h for h in hits), (
        f"当前树已无多码页，却仍有人被判「多端点页未登记」⇒ 覆盖段读错了对象（hits={hits}）")

    # ② 现取不符：把注入后那一页的登记码集**改宽一个**（多一个码）⇒ 必须报「与现取不符」。
    widened = {
        "/roles": MultiReadEndpointPage(
            node="岗位权限", codes=frozenset({"system:view", "order:list", "finance:view"}),
            reason="红证夹具（码集比现取多一个）", owner="本判据"),
    }
    monkeypatch.setattr(mod, "MULTI_READ_ENDPOINT_PAGES", widened)
    hits = problems_menu_read_parity(mutated_world)
    assert any("与**现取**" in h and "finance:view" in h for h in hits), (
        f"登记的码集比现取多一个码却未报 ⇒ ⑤ 的冻结段失效（hits={hits}）")

    # ③ 陈旧：把一个**单端点**页登记成多端点页 ⇒ 必须报「已不再并发多码 ⇒ 删掉这条登记」。
    monkeypatch.setattr(mod, "MULTI_READ_ENDPOINT_PAGES", {
        "/production/saving-board": MultiReadEndpointPage(
            node="省料分析", codes=frozenset({"product:list"}),
            reason="红证夹具（单端点页）", owner="本判据"),
    })
    hits = problems_menu_read_parity(w)
    assert any("已**不再并发多码**" in h for h in hits), (
        f"单端点页被登记成多端点页却未报「陈旧」⇒ ⑤ 的只许缩短段失效（hits={hits}）")

    # ④ path 已不在菜单里 ⇒ 同一段的另一个出口（删除而不是留着）。
    monkeypatch.setattr(mod, "MULTI_READ_ENDPOINT_PAGES", {
        "/ghost-surface": MultiReadEndpointPage(
            node="幽灵页", codes=frozenset({"order:list"}),
            reason="红证夹具（path 不存在）", owner="本判据"),
    })
    hits = problems_menu_read_parity(w)
    assert any("已不在 `config/menu.ts`" in h for h in hits), (
        f"登记了一个不在菜单里的 path 却未报 ⇒ 陈旧登记会永久留存（hits={hits}）")


def test_read_parity_victims_ack_is_load_bearing(monkeypatch) -> None:
    """`victims_ack` 是**承载字段**（判据 12 ④，#5675 收口包）：清空它 ⇒ 受害者必须立刻报出来。

    🔴 **issue #5699（P4）改了本夹具的取材方式**（如实登记）：P4 之前真表里唯一带认领的路径是
    `/production/processing`（`product_manager@fallback` 缺 `order:list` ⇒ 「加工费组合」tab 403）；
    P4 把该页收敛成**单码** `production:view` ⇒ 那个受害者**真的消失了**、认领也**销账**了
    （台账整表清空 ⇒ 再也拿不到「真认领」当夹具）。⇒ 本夹具改为**内存构造**：把
    `ProductionPoolController` 的读端点码在源码表里改成 `processing:manage`（**不落盘**），
    于是「节点码 processing:view ≠ 端点码 processing:manage」⇒ 持节点码而不持端点码的岗位
    （客服 / 销售 / 财务）重新成为真受害者 —— 这正是「菜单看得见、点进去 403」的机械形态。

    四段（缺任何一段这条「认领」就只是注释）：
      ① 基线：当前树判据 12 全绿、且**一个受害者都没有**（P4 的目标形态：每个子菜单恰好一个码）；
      ② 注入坏形态 + 具名登记（认领留空）⇒ 逐岗位复算必须报出受害者；
      ③ 反向：给一条**没有**受害者的路径写认领 ⇒ 判「陈旧认领」（否则它会替未来的真受害者放行）；
      ④ 认领是**有效出口**：同一处坏形态配上具名认领 ⇒ 必须变绿（否则该字段形同虚设）。
    """
    import sys as _sys
    mod = _sys.modules[__name__]
    w = world()
    baseline = problems_menu_read_parity(w)
    assert not baseline, "前提：当前树判据 12 全绿"
    assert not [h for h in baseline if "403 受害者" in h], "基线不得已有受害者读数"
    # ⚠️ 先留一份**未被 monkeypatch 过的**原表（下面每段都替换模块级名字）。
    pristine = dict(MENU_READ_PARITY_RESIDUALS)

    # ② 🔴 **内存构造**坏形态（不落盘）：把「批量派单」的读端点码改成管理码
    #    ⇒ 节点码（processing:view，menu.ts）≠ 端点码（processing:manage）
    #    ⇒ 持节点码而不持端点码的岗位重新变成真受害者。改磁盘的变异可能不被读到（见
    #    `docs/wiki/CI-CD.md`「红证机具的可靠性」），故本夹具**当场构造源码表**。
    pool_key = "java:controller/ProductionPoolController.java"
    mutated = _source_map()
    mutated[pool_key] = mutated[pool_key].replace(
        '@RequirePermission("processing:view")\n    @GetMapping',
        '@RequirePermission("processing:manage")\n    @GetMapping',
    )
    assert mutated[pool_key] != _source_map()[pool_key], (
        "内存注入没生效（锚点失配）—— 同步本夹具（ProductionPoolController 的读端点注解形态）")
    mutated_world = build_world(mutated)
    # 坏形态下该页确实两侧不同 ⇒ ③ 要求具名登记；本段先给一条**认领留空**的登记。
    bad = dict(MENU_READ_PARITY_RESIDUALS)
    bad["/production/pool"] = MenuReadResidual(
        reason="红证夹具（内存构造）：读端点码被改成管理码 ⇒ 节点码 ≠ 端点码",
        surfaces_when="夹具专用，不落盘",
        owner="本判据的红证夹具",
    )
    monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", bad)
    hits = problems_menu_read_parity(mutated_world)
    assert any("403 受害者" in h for h in hits), (
        "构造出「节点码 ≠ 端点码」后 ④ 的零 403 受害者段没有报出任何受害者 ⇒ "
        f"该段是空断言（hits={hits}）")
    assert any("403 受害者" in h and "processing:manage" in h for h in hits), (
        f"受害者读数没有指名缺的那个码（hits={hits}）")

    # ③ 反向：给一条**没有**受害者的路径写认领 ⇒ 陈旧认领必红。
    # ⚠️ 2026-10-09（issue #6580）**夹具换靶**（如实登记，不是放宽判据）：原夹具给 `/settings` 写
    # 假认领 —— 合并后 `/settings` 成了**多码页**（节点码 production:view + 经营域 system:manage
    # + 简报 dashboard:view），operator / product_manager 是**真受害者** ⇒ `/settings` 上写认领
    # **不再陈旧**（判据正确地放行它），夹具会退化成空断言。⇒ 改用**真无受害者**的 `/notifications`
    # （该页 `gate = null` ⇒ 没有节点码 ⇒ 逐岗位复算恒空）在内存里构造一条带认领的残留项。
    stale = dict(pristine)
    stale["/notifications"] = MenuReadResidual(
        reason="红证夹具（内存构造）：给一条**没有受害者**的路径写认领",
        surfaces_when="夹具专用，不落盘",
        owner="本判据的红证夹具",
        victims_ack="红证夹具：本路径无受害者",
    )
    monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", stale)
    hits = problems_menu_read_parity(w)
    assert any("陈旧认领" in h for h in hits), (
        f"无受害者却写了认领、判据没红 ⇒ 陈旧认领会替未来的真受害者放行（hits={hits}）")
    monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", pristine)

    # ④ 认领是**有效出口**：同一处坏形态配上具名认领 ⇒ 零 403 受害者段必须放行（否则认领形同虚设）。
    acked = dict(bad)
    acked["/production/pool"] = replace(
        bad["/production/pool"],
        victims_ack="红证夹具：本次注入的受害者由本段认领（真实场景 = 与端点码归属同批裁定）",
    )
    monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", acked)
    hits = problems_menu_read_parity(mutated_world)
    assert not [h for h in hits if "403 受害者" in h], (
        f"写了具名认领后受害者段仍判红 ⇒ 认领字段不是出口（hits={hits}）")

    # ⑤ P4 的目标形态（issue #5699）：每条带 `victims_ack` 的残留登记都必须是**承载的**
    #    —— 把它清空 ⇒ 零 403 受害者段必须立刻报出该路径的受害者（否则那行认领只是注释）。
    #    🔴 2026-10-09（issue #6580）**改判**（如实登记）：原断言是「台账里**不该有**任何带
    #    `victims_ack` 的条目」（P4 的销账目标）；而 #6580 把「生产设置」合并页的节点码改成
    #    `production:view` 之后，operator / product_manager **成为真受害者**（缺经营域 `system:manage`）
    #    —— 用户裁定接受该可见面缺口、并在台账里逐条认领。⇒ 断言从「不许有」改为「**每条都必须是
    #    承重的**」：清空它 ⇒ 必须报出受害者。这**不放宽**任何判据（陈旧的认领照样红，见 ③）。
    monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", pristine)
    # 🔴 2026-10-09（issue #6580）：真表已**整表销账**（锚点口径收窄后 `/settings` 是单码页）⇒
    # 第 ⑤ 段的本体改为**锁住这个结果**：谁往真表里加一条带认领的残留，都必须同时解释「为什么这页
    # 真的多码」—— 那会先撞上 ① 的「基线不得已有受害者」，这条则是第二道钉子。
    assert pristine == {}, f"真表应为空（P4 目标形态：每个子菜单恰好一个码）—— 实得 {pristine}"
    acked_paths = sorted(p for p, r in pristine.items() if r.victims_ack.strip())
    for path in acked_paths:
        # ⚠️ 受害者读数里出现的是**节点名**（『生产设置』），不是 `path` —— 断言按两者之一匹配。
        node_name = MENU_READ_ENDPOINT_ANCHORS[path].node
        without_ack = dict(pristine)
        without_ack[path] = replace(pristine[path], victims_ack="")
        monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", without_ack)
        hits = problems_menu_read_parity(w)
        assert any("403 受害者" in h and node_name in h for h in hits), (
            f"`{path}`（节点『{node_name}』）的 `victims_ack` 不是承载字段：清空它之后零 403 受害者段"
            f"没有报出该路径（说明那行认领是注释、不是机制）—— hits={hits}"
        )
    monkeypatch.setattr(mod, "MENU_READ_PARITY_RESIDUALS", pristine)


def test_role_fallback_divergence_ledger_is_load_bearing(monkeypatch) -> None:
    """差异台账**是承载字段**（判据 14 ①，issue #5683）—— 四段红证 + 一条对照组。

    台账若只是一张没人读的登记表，「只许缩短」就只是纪律。issue #5683 收口后台账**已整表销账**
    （`ROLE_FALLBACK_DIVERGENCES == {}`、上限 **0**）⇒ 今天任何一种差异都会直接撞上它：
      ① **对照组**：现取差异集为空、登记也为空 ⇒ 全绿；
      ② **新增未登记差异**（从回退删一个码）⇒ 必须红；
      ③ **「整角色没有 case ⇒ 空表」形态**（`∅ ⊆ 种子` 恒真 ⇒ 只看 ⊆ 会全绿）⇒ 必须**指名**红；
      ④ **陈旧条目**（差异不存在而登记还在）⇒ 必须红（**销账是必须动作，不是可选**）；
      ⑤ **台账只许缩短**：先制造一条**真实**差异再登记它 ⇒ 差异合法但**超上限 0** ⇒ 必须红。
    """
    import sys as _sys
    mod = _sys.modules[__name__]
    w = world()
    assert ROLE_FALLBACK_DIVERGENCES == {}, "前提：issue #5683 收口后差异台账应为空（整表销账）"
    assert not problems_role_default_parity(w), "对照组：当前树判据 14 全绿"

    # ② 新增未登记差异：从回退里删掉一个码
    src = _source_map()
    key = "java:service/RoleService.java"
    dropped = dict(src)
    dropped[key] = _drop_fallback_code(dropped[key], "operator", "processing:view")
    hits = problems_role_default_parity(build_world(dropped))
    assert any("未登记" in h and "processing:view" in h for h in hits), (
        f"回退少一个码却没被判「未登记差异」⇒ 台账不是承载字段（hits={hits}）")

    # ③ 「整角色没有 case ⇒ 空表」形态（`∅ ⊆ 种子` 恒真）⇒ 必须**指名**红
    cut = dict(src)
    cut[key] = _drop_fallback_case(cut[key], "sales")
    hits = problems_role_default_parity(build_world(cut))
    assert any("根本没有" in h and "sales" in h for h in hits), (
        f"删掉整段 `case \"sales\"` 却没被**指名**报出 ⇒ 该形态会静默（hits={hits}）")

    # ④ 陈旧条目：给一个**已无差异**的角色码插一条登记 ⇒ 红
    stale = {"operator": RoleFallbackDivergence(
        missing=frozenset({"ghost:code"}), extra=frozenset(),
        reason="红证夹具：该差异并不存在", surfaces_when="红证夹具：不会显形",
        owner="红证夹具", issue="#5683")}
    monkeypatch.setattr(mod, "ROLE_FALLBACK_DIVERGENCES", stale)
    hits = problems_role_default_parity(w)
    assert any("不再有差异" in h or "与**现取**不符" in h for h in hits), (
        f"差异已消失而条目还在、判据没红 ⇒ 陈旧条目会替下一次真分叉放行（hits={hits}）")

    # ⑤ 台账只许缩短：**真实**存在的差异 + 逐值相符的登记 ⇒ 差异合法，但超上限 0 ⇒ 红
    real = RoleFallbackDivergence(
        missing=frozenset({"processing:view"}), extra=frozenset(),
        reason="红证夹具：一条真实存在的差异", surfaces_when="红证夹具：不会显形",
        owner="红证夹具", issue="#5683")
    monkeypatch.setattr(mod, "ROLE_FALLBACK_DIVERGENCES", {"operator": real})
    hits = problems_role_default_parity(build_world(dropped))
    assert not [h for h in hits if "未登记" in h], (
        f"前提失效：逐值相符的登记不该被判「未登记」（hits={hits}）")
    assert any("又长回来了" in h for h in hits), (
        f"台账已销账（上限 0）却又长回一条、判据没红 ⇒ 「只许缩短」是空断言（hits={hits}）")
    monkeypatch.setattr(mod, "ROLE_FALLBACK_DIVERGENCES", ROLE_FALLBACK_DIVERGENCES)


def test_every_judgement_can_go_red() -> None:
    """**每条**判据都要有能单独变红的注入（改坏必红、还原必绿）。"""
    # 判据表 ↔ 注入表**一一对应**（防「新增判据忘了补注入」⇒ 该判据永远不会红 = 空断言；
    # 反向也防：注入指向已删判据 ⇒ 红证无从归因）。放在循环**之前**：这是纯表校验，
    # 失败时只报表差集，不与"哪条判据红了"混在一起。
    _covered = {fn for _key, _mutate, fn in _injections().values()}
    _missing = sorted(label for label, fn in JUDGEMENTS.items() if fn not in _covered)
    _orphan = sorted(label for label, (key, _m, fn) in _injections().items() if fn not in JUDGEMENTS.values())
    assert not _missing and not _orphan, (
        "判据表与注入表必须**互相覆盖**：缺注入 ⇒ 该判据永远不会红（空断言）；"
        "注入指向已删判据 ⇒ 红证无从归因。"
        f"\n  仅有判据、无注入：{_missing}"
        f"\n  注入指向未登记的判据：{_orphan}"
        "\n  （一条判据允许多个注入 —— 但每条判据至少要有一个。）"
    )
    base_sources = _source_map()
    base_world = build_world(base_sources)
    green = {label: fn(base_world) for label, fn in JUDGEMENTS.items()}
    assert all(not v for v in green.values()), (
        "对照组：未注入时全部判据必须全绿（否则红证无从归因）：\n"
        + "\n".join(f"  【{k}】{v[:2]}" for k, v in green.items() if v)
    )
    for label, (key, mutate, judgement) in _injections().items():
        sources = dict(base_sources)
        sources[key] = mutate(sources[key])
        assert sources[key] != base_sources[key], f"{label}：注入没生效（锚点失配）—— 同步本判据"
        mutated = build_world(sources)
        assert judgement(mutated), f"{label}：判据没有变红 ⇒ 它是空断言"


def test_divergence_ledger_is_load_bearing() -> None:
    """`CODE_DIVERGENCE_EXCEPTIONS`（判据 2 的具名出口，issue #4923）**必须承重**。

    病根（本单实测）：判据 2 的原口径 `set(工具码) == set(端点生效码)` 对**跨码工具结构性不可能成立**
    ——若只往台账里加条目而判据不读它，加条目就只是**注释**（绿了但没跑，`migao-acceptance` 点名的
    「空跑」形态）。本判据把台账的三种失效形态各自判红，且**直连 `problems_endpoint_parity` 本体**
    （不重写第二份判定）：

      ① **对照**：真实树 ⇒ 判据 2 绿（登记兑现）；
      ② **未登记的分歧**：把真工具的声明码改成**不在分歧集合里**的第三个码
         ⇒ 即使名字在台账里也**必须红**（否则台账成了「按名字 blanket 豁免」）；
      ③ **陈旧登记**：名字在台账里、但现取分歧集合与 `diverges` 不一致 ⇒ 红（台账只许缩短）；
      ④ **条数上限现取**：上限被改小 ⇒ 红（加条目必须显式改上限那一行）。
    """
    from dataclasses import replace as _replace

    global CODE_DIVERGENCE_EXCEPTIONS_CEILING

    base_sources = _source_map()
    w = build_world(base_sources)
    assert not problems_endpoint_parity(w), "① 前提：真实树上判据 2 全绿（登记兑现）"
    # `craft_config_query`（#4923）与 `role_manage`（#5980）**逐条**都必须被下面这段注入覆盖到
    # —— 台账加了第 N 条却不给它注入，等于那一条**没有判别力证据**（不许留空）。
    assert len(CODE_DIVERGENCE_EXCEPTIONS) == CODE_DIVERGENCE_EXCEPTIONS_CEILING, (
        "台账条数与上限不一致 ⇒ 先对齐上限那一行（上限本身就是「只许缩短」的闸门）"
    )
    for _name in sorted(CODE_DIVERGENCE_EXCEPTIONS):
        assert _name in {t.name for t in w.tools}, (
            f"`CODE_DIVERGENCE_EXCEPTIONS` 里的 `{_name}` 不是现存工具（陈旧登记）"
        )

    # ② 「声明码恰好是台里那一个」是**载荷条件**：加一个第三个码 ⇒ 名字在台账里也照样红
    tools = list(w.tools)
    idx = next(i for i, t in enumerate(tools) if t.name == "craft_config_query")
    tools[idx] = _replace(tools[idx], required_permissions=("production:view", "dashboard:view"))
    hits = problems_endpoint_parity(_replace(w, tools=tuple(tools)))
    assert any(
        "required_permissions=['dashboard:view', 'production:view']" in h
        and "CODE_DIVERGENCE_EXCEPTIONS" in h
        for h in hits
    ), f"② 失败：声明码不是台里那一个（多了第三个码）时判据 2 没红 ⇒ 台账是 blanket 豁免（hits={hits}）"

    # ③ 陈旧登记：现取分歧集合与 diverges 不一致 ⇒ 红
    live_ledger = {k: dict(v) for k, v in CODE_DIVERGENCE_EXCEPTIONS.items()}
    stale = {k: dict(v) for k, v in live_ledger.items()}
    stale["craft_config_query"]["diverges"] = list(stale["craft_config_query"]["diverges"])[:3]
    _swap_ledger(CODE_DIVERGENCE_EXCEPTIONS, stale)
    try:
        hits = problems_endpoint_parity(build_world(base_sources))
    finally:
        _swap_ledger(CODE_DIVERGENCE_EXCEPTIONS, live_ledger)
    assert any("与**现取**分歧端点不一致" in h for h in hits), (
        f"③ 失败：分歧记录变陈旧后判据 2 没红 ⇒ 条目不会老化（hits={hits}）"
    )
    # 还原后必须重新变绿（防「注入把台账改坏了」被误当成判据红了）
    assert not problems_endpoint_parity(build_world(base_sources)), "③ 还原后判据 2 必须回绿"

    # ④ 上限现取：上限低于条数 ⇒ 红（「只许缩短」的台账面）
    original_ceiling = CODE_DIVERGENCE_EXCEPTIONS_CEILING
    CODE_DIVERGENCE_EXCEPTIONS_CEILING = 0
    try:
        hits = problems_endpoint_parity(build_world(base_sources))
    finally:
        CODE_DIVERGENCE_EXCEPTIONS_CEILING = original_ceiling
    assert any("又长回来了" in h for h in hits), (
        f"④ 失败：上限被改小后判据 2 没红 ⇒ 条数台账是空断言（hits={hits}）"
    )


def _swap_ledger(target: dict, values: dict) -> None:
    """原地替换台账内容（判据在 helper 里直接读模块级字典 ⇒ 注入必须打在**同一个对象**上）。"""
    target.clear()
    target.update(values)


def test_exception_ledger_only_shrinks(monkeypatch) -> None:
    """例外表**只许缩短**（issue #5291 的收口面）：`READ_WRITE_EXCEPTIONS` 一旦变长即红。

    三段式（缺任何一段这条判据就是空断言）：
      ① **对照组**：当前树（表已清空）下判据 5 全绿；
      ② **删条目 ≠ 失去判别力**：把某个只读工具的码改回管理码 ⇒ 判据 5 **照样红**
         （例外表清空没有把这条能力一起删掉，与注入 ⑤ 同向互证）；
      ③ **台账能拦「加回一条例外」**：把该工具登记进例外表（这正是例外表当初存在的理由）
         ⇒ 「具名例外」的老检查放行，**只有**条数台账能拦 ⇒ 它必须红。

    为什么第 ③ 段必须有：只看 ①②，「例外表只许缩短」就只是**注释里的纪律** ——
    新增一条例外的 PR 会一路绿到 main（#5246/#5247 两批把它从 7 条喂到 10 条，无人被拦）。
    """
    base = _source_map()
    assert not problems_read_write(build_world(base)), "前提：当前树判据 5 全绿（例外表为空）"

    mutated = dict(base)
    key = "tool:processing_order_query.py"
    mutated[key] = _set_codes(mutated[key], "processing_order_query.py", '["processing:manage"]')
    hits = problems_read_write(build_world(mutated))
    assert any("`read_only=True`（只读）却要求写/管理码" in h for h in hits), (
        f"② 失败：只读工具改持管理码后判据 5 没红 ⇒ 删例外条目把判别力一起删掉了（hits={hits}）"
    )

    monkeypatch.setitem(
        READ_WRITE_EXCEPTIONS,
        "processing_order_query",
        "红证注入：假装这是本轮新欠的粒度债（具名例外必须带理由 + 建议修法）",
    )
    hits = problems_read_write(build_world(mutated))
    assert any("读写例外表**又长回来了**" in h for h in hits), (
        f"③ 失败：例外表加回一条后条数台账没红 ⇒ 「只许缩短」是空断言（hits={hits}）"
    )
    assert len(READ_WRITE_EXCEPTIONS) > READ_WRITE_EXCEPTIONS_CEILING


# ── issue #5323 第 1 条：岗位默认权限 / 角色码的**取值口径**（注释不是代码）───────────────


def _comment_only_attach_code(text: str, role_fragment: str, code: str) -> str:
    """在 `attachDefaultPermissions(...List.of(` 的**参数区里**插一行注释（**代码零改动**）。

    注入的码只出现在注释里 ⇒ 任何读数都不得变化（旧口径会把它读成「该岗位挂了这个码」）。
    """
    anchor = f"attachDefaultPermissions(tenantId, {role_fragment}, List.of("
    idx = text.find(anchor)
    assert idx != -1, f"注入锚点失配：找不到 `{anchor}`（同步本夹具）"
    end = text.find("permissionByCode)", idx)
    assert end != -1, "注入锚点失配：找不到该岗位列表的结尾"
    block = text[idx:end]
    injected = block.replace(
        "List.of(",
        f'List.of(\n                // 留档注释（代码零改动）："{code}" 已随 issue #5247 解绑，曾在此列表里\n                ',
        1,
    )
    assert injected != block, "注入没生效（锚点失配）"
    return text[:idx] + injected + text[end:]


def _comment_only_role_code(text: str, role_fragment: str, code: str) -> str:
    """在 `Role.builder()` 身体里插一行注释，其中写着 `code("…")`（**代码零改动**）。"""
    anchor = f"Role {role_fragment} = Role.builder()\n"
    idx = text.find(anchor)
    assert idx != -1, f"注入锚点失配：找不到 `{anchor}`（同步本夹具）"
    at = idx + len(anchor)
    return text[:at] + f'                // 留档注释（代码零改动）：曾写 code("{code}")\n' + text[at:]


def _comment_only_fallback_case(text: str, code: str) -> str:
    """在 `RoleService` 的 switch 里插一行注释，写着 `case "…" -> List.of("…");` 形态。"""
    anchor = 'case "admin" -> List.of("*");'
    idx = text.find(anchor)
    assert idx != -1, '注入锚点失配：找不到 `case "admin" -> List.of("*");`（同步本夹具）'
    line_start = text.rfind("\n", 0, idx) + 1
    inject = f'// 留档注释（代码零改动）：case "{code}" -> List.of("ghost:code");\n            '
    return text[:line_start] + inject + text[line_start:]


class TestRolePermissionParsingIsCommentAware:
    """`#5323` 第 1 条成对红证：权限码 / 角色码只认**代码**里的声明（required 判据）。"""

    def test_comment_only_injections_do_not_move_any_reading(self):
        """负例：三处各注入一行**注释**（代码零改动）⇒ 读数**逐值不变**（差分为零）。"""
        base = _source_map()
        reg = base["java:service/RegistrationService.java"]
        role_text = base["java:service/RoleService.java"]
        baseline_roles = parse_role_defaults(reg)
        baseline_fallback = parse_role_fallback(role_text)
        assert baseline_fallback, "前提：回退表解析非空（否则下面的负控是空跑）"

        injected = _comment_only_attach_code(reg, "financeRole", "ghost:code")
        assert injected != reg, "注入没生效（锚点失配）"
        assert parse_role_defaults(injected) == baseline_roles, (
            "`List.of(...)` 参数区里的**注释**被读成了「该岗位挂了这个码」")

        with_comment_code = _comment_only_role_code(reg, "financeRole", "ghost_role")
        assert with_comment_code != reg, "注入没生效（锚点失配）"
        assert parse_role_defaults(with_comment_code) == baseline_roles, (
            "`Role.builder()` 身体里注释中的 `code(\"…\")` 被读成了角色码")

        injected_role = _comment_only_fallback_case(role_text, "ghost")
        assert injected_role != role_text, "注入没生效（锚点失配）"
        assert parse_role_fallback(injected_role) == baseline_fallback, (
            "注释里的 `case \"…\" -> List.of(…)` 被读成了回退分支")

    def test_real_code_injection_does_move_the_reading(self):
        """正例（防修过头）：把码**真**写进 `List.of(...)` ⇒ 读数跟着变（判据照旧被行使）。"""
        reg = _source_map()["java:service/RegistrationService.java"]
        baseline = parse_role_defaults(reg)
        mutated = parse_role_defaults(_add_role_code(reg, "financeRole", "product:category"))
        assert mutated["finance"] == baseline["finance"] | {"product:category"}, sorted(mutated["finance"])

    def test_synthetic_comment_payloads_read_nothing(self):
        """负例（合成载荷）：三处都**只**在注释里声明 ⇒ 一个都不被读到；真写则读到。"""
        assert _java_string_arg('// .code("ghost_role")\n.code("finance")\n', "code(") == "finance"
        assert _java_string_arg('// .code("ghost_role")\n', "code(") == ""
        role_text = (
            "class S {\n"
            "    private List<String> getPermissionCodesForRole(String roleCode) {\n"
            "        return switch (roleCode) {\n"
            '            // case "ghost" -> List.of("ghost:code");\n'
            '            case "operator" -> List.of("order:list");\n'
            "        };\n"
            "    }\n"
            "}\n"
        )
        assert parse_role_fallback(role_text) == {"operator": frozenset({"order:list"})}
        real = role_text.replace('// case "ghost"', 'case "ghost"')
        assert parse_role_fallback(real) == {
            "ghost": frozenset({"ghost:code"}), "operator": frozenset({"order:list"})}, (
            "真写进 switch 的分支没被读到 ⇒ 判据恒绿（空断言）"
        )