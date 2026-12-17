"""跨端**静态归属机具**（工具 HTTP 调用点 ↔ admin-api 端点）—— issue #5246 抽出共用。

本文件由 `tests/test_tool_payload_backend_contract.py`（issue #3570 建的 payload 契约门禁）
**原样搬出**，唯一改动 = 把「非注解 POJO 形参 → 字段集合」解析器改为**显式注入**：
本模块**只用标准库**（ast / re / dataclasses / functools / pathlib），才能被仓库根的
`tests/unit_ci_workflows/` 复用 —— 那个 CI job 只 `pip install pytest pyyaml`，没有 pydantic。
而 Java DTO 字段解析器住在 `tests/test_tool_field_name_contract.py`（`from app.tools.base import BaseTool`
⇒ 需要 pydantic），因此由需要 `query_fields` 的调用方自己传进来。

**不复制第二份解析器**（#3570 的教训：两套门禁各管一摊必然口径漂移）：两个消费方共用本文件 ——
① `tests/test_tool_payload_backend_contract.py` —— payload 键 ⊆ 接收端可读键；
② `tests/unit_ci_workflows/test_agent_permission_parity.py` —— 工具权限码 ↔ 端点生效码 ↔ 菜单节点。

> 谁需要 `query_fields`（Spring 把非注解 POJO 形参按 query 绑定到其字段）：传 `resolve_pojo_fields`。
> 不传 ⇒ 该来源不并入（对「只判端点/权限码」的消费方无影响）。**这是显式参数而不是静默默认**，
> 因为静默默认会让「忘了传」退化成一条永远为空的断言。
"""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Callable, Optional


_REPO_ROOT = Path(__file__).resolve().parents[3]
_TOOLS_DIR = Path(__file__).resolve().parent.parent / "app" / "tools"
_JAVA_MAIN = _REPO_ROOT / "backend" / "admin-api" / "src" / "main" / "java"

# 工具源码里 payload 的四种形态（app/utils/http_client.py::AdminApiClient 的形参名）
PAYLOAD_KWARGS = ("json_data", "params", "data")

# payload 之外的合法透传 kwarg（同一 client 形参，非 payload 载体）：
#   tenant_id / user_id → X-Tenant-Id / X-User-Id 头；timeout → 请求超时；
#   headers             → extra_headers（`_get_headers` 合并，真实工具已在用）
# 单一事实源：扫描器（_tool_calls）与「未知 kwarg」用例共用本常量，避免两处漂移。
CLIENT_PASSTHROUGH_KWARGS = ("tenant_id", "user_id", "timeout", "headers")
# ══════════════════════════════════════════════════════════════════════════
# 一、Java 侧：端点 → 接收端可读键
# ══════════════════════════════════════════════════════════════════════════


def _path_template(node: ast.AST) -> str | None:
    """把路径表达式渲染成模板字符串（f-string 占位符 → `{...}`）。"""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        out = []
        for v in node.values:
            if isinstance(v, ast.Constant):
                out.append(str(v.value))
            else:
                out.append("{...}")
        return "".join(out)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        # 无法静态求值的操作数（f-string 之外的拼接，如 "/api/x/" + ticket_id）→ 视作路径变量 `{}`
        left = _path_template(node.left)
        right = _path_template(node.right)
        if left is None and right is None:
            return None
        return (left if left is not None else "{}") + (right if right is not None else "{}")
    return None


def _norm_path(path: str) -> str:
    """归一化端点路径：去 query、`{var}`/`{...}`→`{}`、去尾斜杠。"""
    path = path.split("?", 1)[0]
    path = re.sub(r"\{[^{}]*\}", "{}", path)
    return path.rstrip("/")


#: 权限校验的**两种形态**（issue #6378）：注解式 `@RequirePermission("x")` 与命令式
#: `permissionInterceptor.requirePermission("x")`（issue #4148 的既有机制，与 AOP 拦截**同一份**判定）。
FORM_ANNOTATION = "annotation"
FORM_IMPERATIVE = "imperative"

#: 权限码的**唯一**提取口：两种形态共用这一个正则 + 同一个规范化函数（`permission_codes`）。
#: 🔴 各写一套必然漂 —— 同一把码在两种写法下被解析成两个值，而两边都"看起来对"
#: （这正是 issue #6378 要治的：判据 8 只认注解，命令式校验被当成「没有校验」）。
_PERMISSION_CODE_RE = re.compile(
    r"(?P<form>@RequirePermission|(?<![A-Za-z0-9_@$])requirePermission)"
    r"\s*\(\s*(?:value\s*=\s*)?[\"'](?P<code>[^\"']+)[\"']"
)
_CLASS_DECL_RE = re.compile(r"\bclass\s+\w+")


#: Java 注释（`//…` 与 `/* … */`）—— 注解解析前必须先剥掉：本仓大量 javadoc/行内注释
#: 逐字写着 `@RequirePermission("…")` 作为**说明**（如「本方法无 @RequirePermission」），
#: 不剥会把说明当成真注解 ⇒ 生效码判错（issue #5246 实测）。
_JAVA_COMMENT_RE = re.compile(r"//[^\n]*|/\*.*?\*/", re.S)

#: 向前回看的窗口（映射注解之前紧邻的注解区不会超过这个长度）。
_ANNOTATION_BACK_WINDOW = 400


def _strip_java_comments(text: str) -> str:
    """把 Java 注释替换成**等长空格**（保持每个字符的下标不变）。

    ⚠️ **必须等长**（issue #6367 包 P2 实测的坑）：早先实现是 `.sub(" ", text)`，
    注释被**压成一个空格** ⇒ 掩码串比原文短得多（实测 7803 → 4528 字节），
    于是「在掩码串上 `finditer` 拿到 `mm.end()`、再拿去切**原文**」会**整体错位**
    （切到注释正文里 ⇒ 端点路径解析成空、幽灵端点照旧）。
    等长掩码后，掩码串的下标与原文**逐位对应**，两类用法都安全：
    ① 只在窗口内找 token（`_annotations_before` / `_class_permission`）；
    ② 在掩码串上找注解位置、再用同一位置切原文取参数（`java_endpoints`）。
    """
    return _JAVA_COMMENT_RE.sub(lambda m: " " * (m.end() - m.start()), text)


def _annotations_before(src: str, idx: int) -> str:
    """映射注解 `idx` **之前紧邻**的注解区（截止上一个 `}`/`{`/`;`）。

    为什么必须向后看：本仓两种写法并存 —— `@RequirePermission(...)` 既可写在
    `@GetMapping` **之后**（`AfterSalesController` 的类级），也可写在**之前**
    （`StockBatchController` 七个端点全部如此，`BriefingController` / `ProductionPoolController`
    / `StockLedgerController` 同款）。只向前看会把前一类整片判成「未注解」⇒ 漏判。
    """
    window = _strip_java_comments(src[max(0, idx - _ANNOTATION_BACK_WINDOW):idx])
    # 🔴 括号感知（issue #10023）：注解实参里可以出现 `{}` 数组（`legacy = {"order:create"}`）——
    # 朴素的 `rfind("}")` 会把切点落在注解内部 ⇒ 该端点被读成「未注解」。
    # 从右往左扫：括号内的 `{}` 不算边界，只有**括号外**的 `;` / `}` / `{` 才是。
    depth = 0
    cut = -1
    for i in range(len(window) - 1, -1, -1):
        c = window[i]
        if c == ")":
            depth += 1
        elif c == "(":
            depth = max(0, depth - 1)
        elif depth == 0 and c in "};{":
            cut = i
            break
    return window[cut + 1:]


def permission_codes(text: str, form: str | None = None) -> list[str]:
    """从**已剥注释**的 Java 文本里取权限码（`form` 缺省 = 两种形态都要）。

    唯一的规范化实现：注解式与命令式**走同一段代码**，所以同一个码字面量在两种写法下
    必然得到**逐字相同**的返回值（判据见 `tests/unit_ci_workflows/test_rbac_imperative_permission.py`）。
    """
    assert form in (None, FORM_ANNOTATION, FORM_IMPERATIVE), f"未知的权限校验形态：{form!r}"
    out: list[str] = []
    for m in _PERMISSION_CODE_RE.finditer(text):
        hit_form = FORM_ANNOTATION if m.group("form").startswith("@") else FORM_IMPERATIVE
        if form is None or hit_form == form:
            out.append(m.group("code").strip())
    return out


def _class_permission(src: str) -> str | None:
    """controller 的**类级** `@RequirePermission`（= 第一个类声明的注解区里的那一个）。

    取第一个类声明**之前**的注解区：一个 controller 文件里后续/嵌套类的注解不属于
    controller 本体。找不到 ⇒ `None`（未注解；由消费方的判据处置，不在这里静默兜底）。
    """
    m = _CLASS_DECL_RE.search(src)
    if not m:
        return None
    hits = permission_codes(_strip_java_comments(src[: m.start()]), form=FORM_ANNOTATION)
    return hits[-1] if hits else None


class _JavaParse:
    """Java controller 静态解析（verb + 路径 → @RequestBody 类型 / Map 体读键 / query 参数）。"""

    _METHOD_RE = re.compile(r"@(Get|Post|Put|Patch|Delete)Mapping\b")
    _CLASS_MAPPING_RE = re.compile(r"@RequestMapping\s*\(\s*(?:value\s*=\s*)?[\"']([^\"']*)[\"']")
    _PATH_ATTR_RE = re.compile(r"(?:value|path)\s*=\s*[\"']([^\"']*)[\"']")


def _split_sig_args(sig: str) -> list[str]:
    """按顶层逗号切分方法形参（跳过泛型尖括号与括号嵌套）。"""
    parts, depth, angle, buf = [], 0, 0, []
    in_str: str | None = None
    for ch in sig:
        if in_str:
            buf.append(ch)
            if ch == in_str:
                in_str = None
            continue
        if ch in "\"'":
            in_str = ch
            buf.append(ch)
        elif ch == "(":
            depth += 1
            buf.append(ch)
        elif ch == ")":
            depth -= 1
            buf.append(ch)
        elif ch == "<":
            angle += 1
            buf.append(ch)
        elif ch == ">":
            angle -= 1
            buf.append(ch)
        elif ch == "," and depth == 0 and angle == 0:
            parts.append("".join(buf))
            buf = []
        else:
            buf.append(ch)
    if buf:
        parts.append("".join(buf))
    return [p.strip() for p in parts if p.strip()]


def _method_signature(src: str, start: int) -> tuple[str, int] | None:
    """从注解结束处向后取方法签名（到方法体 `{` 为止），返回 (签名, `{` 下标)。

    先跳过注解自身的参数列表（`@PostMapping("/x")` 的括号），否则括号配平会整体偏移。
    """
    i = start
    while i < len(src) and src[i].isspace():
        i += 1
    if i < len(src) and src[i] == "(":
        depth_, in_str_ = 0, None
        while i < len(src):
            ch = src[i]
            if in_str_:
                if ch == in_str_ and src[i - 1] != "\\":
                    in_str_ = None
            elif ch in "\"'":
                in_str_ = ch
            elif ch == "(":
                depth_ += 1
            elif ch == ")":
                depth_ -= 1
                if depth_ == 0:
                    i += 1
                    break
            i += 1
    start = i
    i, depth, in_str = start, 0, None
    while i < len(src):
        ch = src[i]
        if in_str:
            if ch == in_str and src[i - 1] != "\\":
                in_str = None
        elif ch in "\"'":
            in_str = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif ch == "{" and depth == 0:
            return src[start:i], i
        elif ch == ";" and depth == 0:
            return None
        i += 1
    return None


def _split_leading_annotations(sig: str) -> tuple[str, str]:
    """切出「方法签名前导注解区」与「从返回类型开始的余下文本」。

    前导注解区是 `@RequirePermission` **唯一**可能出现的位置（方法级注解必须紧邻签名），
    权限对账（issue #5246）靠它取方法级生效码 ⇒ 返回而不是丢弃。
    """
    s = sig.lstrip()
    while s.startswith("@"):
        m = re.match(r"@[\w.]+", s)
        if not m:
            break
        s = s[m.end() :].lstrip()
        if not s.startswith("("):
            continue
        depth, in_str, i = 0, None, 0
        while i < len(s):
            ch = s[i]
            if in_str:
                if ch == in_str and s[i - 1] != "\\":
                    in_str = None
            elif ch in "\"'":
                in_str = ch
            elif ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    i += 1
                    break
            i += 1
        s = s[i:].lstrip()
    consumed = len(sig) - len(s)
    return sig[:consumed], s


def _strip_leading_annotations(sig: str) -> str:
    """剥掉方法签名前的连续方法级注解，只返回从返回类型开始的文本（保持既有调用口径）。"""
    return _split_leading_annotations(sig)[1]


def _balanced_block(src: str, open_idx: int) -> str:
    """取 `{` 开始的整段配平代码块。"""
    depth = 0
    for i in range(open_idx, len(src)):
        if src[i] == "{":
            depth += 1
        elif src[i] == "}":
            depth -= 1
            if depth == 0:
                return src[open_idx : i + 1]
    return src[open_idx:]


#: 命令式校验的**唯一锚**（= `PermissionInterceptor.requirePermission(String)`，issue #4148 的既有机制）。
_IMPERATIVE_ANCHOR_RE = re.compile(r"(?<![A-Za-z0-9_@$])requirePermission\s*\(")

#: 跟着「同文件内的校验载体」往下的深度上限（helper → helper 一层够用；上限只为防递归）。
_IMPERATIVE_DEPTH = 3

#: 形如 `name(...) {` 但**不是方法定义**的 Java 关键字（控制流 / 匿名类）—— 不登记成载体。
#: 🔴 不排掉它们会**假阳**：`if (...) { permissionInterceptor.requirePermission(...) }` 会让
#: 全文件每个带 `if (` 的端点都被读成「有校验」（本仓 `AgentOrderController` 正是这个形状）。
_NOT_A_DEFINITION = frozenset(
    {"if", "for", "while", "switch", "catch", "synchronized", "try", "do", "else", "return",
     "new", "throw", "assert", "case", "yield"}
)


def _method_definitions(masked: str) -> dict[str, int]:
    """本文件里的方法定义 → 方法体 `{` 的下标（`masked` = 已剥注释的等长掩码串）。

    只认**参数里不含嵌套括号**的签名。认不出的签名**不猜**：那个方法不算校验载体
    ⇒ 端点仍按「没有任何校验」处理（保守方向 = 宁可判红，也不静默放行）。
    """
    out: dict[str, int] = {}
    for m in re.finditer(r"\b([A-Za-z_]\w*)\s*\([^()]*\)\s*(?:throws\b[^{]*)?\{", masked):
        name = m.group(1)
        if name in _NOT_A_DEFINITION:
            continue
        if re.search(r"\bnew\s+$", masked[max(0, m.start() - 16) : m.start()]):
            continue  # 匿名类 `new Foo(...) { ... }`，不是命名方法
        out.setdefault(name, m.end() - 1)
    return out


def _imperative_check(
    masked: str,
    body: str,
    defs: dict[str, int],
    bodies: dict[str, str],
    depth: int = _IMPERATIVE_DEPTH,
) -> tuple[frozenset[str], bool]:
    """方法体（含**同文件内**校验载体的传递闭包）里的命令式校验 = (码字面量集, 是否有校验)。

    两件事**分开报**，因为它们能判到的东西不同：
    · 码：`requirePermission("order:refund")` 这种**字面量实参**才判得出（同一个 `permission_codes`）；
    · 有校验：`requirePermission(permission)` 这种动态实参判不出码，但「这里确实做了一次校验」
      是能判的（`checked=True`）。把两者揉成一个值 = 猜 —— 码判不出就如实记「校验存在、码不可静态判定」。

    载体识别（issue #6378 的真实形态）：端点体调用本文件的私有判定
    （`ImageRecognitionController.requireTargetPermission(targetType)` 内部才是
    `permissionInterceptor.requirePermission(permission)`）⇒ 只扫端点体本体会把它读成「没有校验」，
    台账因此虚高两条。顺带一条负控：**注释里的提法不算**（`masked` 已剥注释）。
    """
    codes: set[str] = set()
    checked = bool(_IMPERATIVE_ANCHOR_RE.search(body))
    if checked:
        codes |= set(permission_codes(body, form=FORM_IMPERATIVE))
    if depth <= 0:
        return frozenset(codes), checked
    for name in {m.group(1) for m in re.finditer(r"(?<![\w.])([A-Za-z_]\w*)\s*\(", body)}:
        brace = defs.get(name)
        if brace is None or name == "requirePermission":
            continue
        sub = bodies.get(name)
        if sub is None:
            sub = bodies[name] = _balanced_block(masked, brace)
        sub_codes, sub_checked = _imperative_check(masked, sub, defs, bodies, depth - 1)
        codes |= set(sub_codes)
        checked = checked or sub_checked
    return frozenset(codes), checked


_NON_POJO_TYPES = frozenset(
    {
        "String", "Integer", "Long", "Boolean", "Double", "Float", "BigDecimal",
        "int", "long", "boolean", "double", "float",
        "HttpServletRequest", "HttpServletResponse", "HttpSession", "Principal",
        "Authentication", "MultipartFile", "List", "Set", "Collection", "Page",
        "Map", "Optional", "Object",
    }
)

@dataclass(frozen=True)
class JavaEndpoint:
    verb: str
    path: str                     # 归一化
    controller: str               # 相对 java 根的文件名（含目录）
    line: int
    body_type: str | None         # @RequestBody 的类名；Map 体为 None
    body_var: str | None
    map_reads: frozenset[str]     # Map 体在 handler 作用域内读到的键
    params: frozenset[str]        # @RequestParam 名
    path_vars: frozenset[str]     # @PathVariable 名
    query_fields: frozenset[str]  # 非注解 POJO 形参（Spring 按 query param 绑定）字段
    class_permission: str | None = None   # 类级 @RequirePermission（无注解 ⇒ None）
    method_permission: str | None = None  # 方法级 @RequirePermission（覆盖类级；无 ⇒ None）
    # 命令式校验（issue #6378）：方法体（含同文件校验载体的传递闭包）里的 `requirePermission(...)`
    imperative_permissions: frozenset[str] = frozenset()  # 静态取得到的码字面量（可能为空）
    imperative_check: bool = False                        # 存在命令式校验（**哪怕码判不出**）

    @property
    def permission(self) -> str | None:
        """端点的**生效**权限码：方法级优先、其次类级。

        与 `PermissionInterceptor` 的解析顺序同口径（`https://github.com/zhaokai-mgzn/migao/wiki/RBAC`
        「方法级注解优先、其次类级」）—— 本属性是权限对账（issue #5246）的唯一取值口。
        ⚠️ 它**只**反映注解（静态码）；命令式校验见 `checked`（issue #6378）。
        """
        return self.method_permission or self.class_permission

    @property
    def checked(self) -> bool:
        """端点**有没有**权限校验（注解式**或**命令式）—— 判据 8 的唯一取值口。

        与 `permission` 分开的理由：命令式校验的码可能是动态实参（`requirePermission(permission)`），
        静态判不出码，但「做了校验」是能判的。判据要的是「有没有沉默放行」⇒ 用本属性。
        """
        return self.permission is not None or self.imperative_check

@lru_cache(maxsize=1)
def _java_sources() -> dict[str, str]:
    if not _JAVA_MAIN.is_dir():
        return {}
    return {
        str(p.relative_to(_JAVA_MAIN)): p.read_text(encoding="utf-8")
        for p in _JAVA_MAIN.rglob("*.java")
    }


def java_endpoints(
    resolve_pojo_fields: Optional[Callable[[str], frozenset]] = None,
    java_sources: Optional[dict] = None,
) -> dict[tuple[str, str], tuple[JavaEndpoint, ...]]:
    """解析全部 controller 的端点（verb + 归一化路径 → 端点；同路径多 verb 各自成条）。

    `java_sources`：**显式传入**的 {相对 java 根路径: 源码}（缺省 = 读磁盘）。存在的理由 =
    注入式红证：消费方要能对「改过的源码文本」跑同一份解析器，而不是只能对被篡改过的磁盘
    文件跑（否则「注入改内存文本、判据仍读磁盘」⇒ 判据永远不变红 = 空断言，issue #5246 实测踩过）。
    """
    out: dict[tuple[str, str], list[JavaEndpoint]] = {}
    srcs = _java_sources() if java_sources is None else java_sources
    for rel, src in srcs.items():
        if "/controller/" not in rel.replace("\\", "/"):
            continue
        class_permission = _class_permission(src)
        class_base = ""
        # 🔴 注释必须先剥（**同一份** `_strip_java_comments`；掩码等长 ⇒ `mm.end()` 偏移对原文仍有效）：
        # javadoc 里逐字写 `{@code @PostMapping("/x")}` 当说明时，不剥会被当成**真注解** ⇒ 同一个方法
        # 多出**幽灵端点**（issue #6367 包 P2 实测：`ImageRecognitionController` 的类文档提了一句
        # `{@code @PostMapping}` ⇒ `/api/admin/**` 无码端点现取 9 → 11，把「只许缩短」的台账顶红）。
        # 与 `_annotations_before` / `_class_permission` 同源：那两处早就剥了，这里此前漏了。
        masked = _strip_java_comments(src)
        # 命令式校验的载体表（本文件内）；`bodies` 是**惰性**缓存 —— 只有真被调用到的载体才切块。
        defs = _method_definitions(masked)
        helper_bodies: dict[str, str] = {}
        cm = _JavaParse._CLASS_MAPPING_RE.search(masked)
        if cm and cm.start() < masked.find("class "):
            class_base = cm.group(1)
        for mm in _JavaParse._METHOD_RE.finditer(masked):
            verb = mm.group(1).upper()
            ann_tail = src[mm.end() : mm.end() + 200]
            # 同注解内的 path（`@PostMapping("/x")` / `@PostMapping(value="/x")` /
            # `@GetMapping({"", "/tree"})` 数组形态 —— 一个方法可映射多条路径）
            subs = _annotation_paths(ann_tail)
            sig_info = _method_signature(src, mm.end())
            if sig_info is None:
                continue
            sig, brace = sig_info
            body_type = body_var = None
            params: set[str] = set()
            path_vars: set[str] = set()
            query_fields: set[str] = set()
            # 方法名前的**方法级注解**（如 @RequirePermission("...")）必须先剥掉，
            # 否则 `find("(")` 会定位到注解的括号 → 形参整体错位（曾漏掉 GET/POST /users 的
            # `page` 与 `@RequestBody Map body`）。
            ann_head, sig_head = _split_leading_annotations(sig)
            # 方法级生效码：**映射注解之前**的注解区 + 之后的紧邻注解区里那一个
            # （两种书写顺序都覆盖；方法级覆盖类级 —— 同 `PermissionInterceptor.resolveRequirePermission`）
            ann_region = _annotations_before(src, mm.start()) + ann_head
            method_permission = (permission_codes(ann_region, form=FORM_ANNOTATION) or [None])[-1]
            params_src = (
                sig_head[sig_head.find("(") + 1 : sig_head.rfind(")")]
                if "(" in sig_head
                else ""
            )
            for raw in _split_sig_args(params_src):
                # 去掉前置注解，取类型 + 变量名
                ann_names = re.findall(r"@(\w+)", raw)
                stripped = re.sub(r"@\w+(?:\([^)]*\))?", " ", raw).strip()
                tm = re.match(r"([\w.<>,\[\]\s]+?)\s+(\w+)$", stripped)
                if not tm:
                    continue
                type_raw, name = tm.group(1).strip(), tm.group(2)
                base_type = type_raw.split("<")[0].split(".")[-1].strip()
                if "RequestBody" in ann_names:
                    if base_type == "Map":
                        body_var = name
                    else:
                        body_type = base_type
                elif "RequestParam" in ann_names:
                    nm = re.search(r"\b(?:name|value)\s*=\s*[\"']([^\"']+)[\"']", raw)
                    params.add(nm.group(1) if nm else name)
                elif "PathVariable" in ann_names:
                    nm = re.search(r"\b(?:name|value)\s*=\s*[\"']([^\"']+)[\"']", raw)
                    path_vars.add(nm.group(1) if nm else name)
                elif base_type not in _NON_POJO_TYPES and base_type[:1].isupper():
                    # 非注解 POJO 形参：Spring 按 query param 绑定到其字段（如 ProductQueryRequest）；
                    # 不是 DTO 命名的类解析不到字段 → 不追加来源（不影响断言）
                    try:
                        pojo_fields = (
                            resolve_pojo_fields(base_type)
                            if resolve_pojo_fields is not None
                            else frozenset()
                        )
                    except AssertionError:
                        pojo_fields = frozenset()
                    query_fields |= set(pojo_fields)
            map_reads: set[str] = set()
            if body_var:
                body = _balanced_block(src, brace)
                for pat in (
                    rf"\b{re.escape(body_var)}\.get\s*\(\s*[\"']([^\"']+)[\"']",
                    rf"\b{re.escape(body_var)}\.getOrDefault\s*\(\s*[\"']([^\"']+)[\"']",
                    rf"\b{re.escape(body_var)}\.containsKey\s*\(\s*[\"']([^\"']+)[\"']",
                ):
                    map_reads |= set(re.findall(pat, body))
            # 命令式校验（issue #6378）：在**掩码串**上扫（注释里的提法不算校验 —— 本仓大量 javadoc
            # 逐字写着 `{@link PermissionInterceptor#requirePermission(String)}` 当说明）。
            imperative_permissions, imperative_check = _imperative_check(
                masked, _balanced_block(masked, brace), defs, helper_bodies
            )
            # Spring：方法级 path 一律**相对**类级 base 拼接（不以 "/" 覆盖 base），
            # 但类级 base 缺失时（部分 controller 直接写全路径）方法级即全路径。
            ep_base = dict(
                verb=verb,
                controller=rel,
                line=src[: mm.start()].count("\n") + 1,
                body_type=body_type,
                body_var=body_var,
                map_reads=frozenset(map_reads),
                params=frozenset(params),
                path_vars=frozenset(path_vars),
                query_fields=frozenset(query_fields),
                class_permission=class_permission,
                method_permission=method_permission,
                imperative_permissions=imperative_permissions,
                imperative_check=imperative_check,
            )
            for sub in subs or [""]:
                seg = sub.strip()
                if not class_base or (seg and seg.startswith(_norm_path(class_base))):
                    full = _norm_path(seg)
                else:
                    full = _norm_path(f"{class_base.rstrip('/')}/{seg.lstrip('/')}")
                out.setdefault((verb, full), []).append(JavaEndpoint(path=full, **ep_base))
    return {k: tuple(v) for k, v in out.items()}


def _annotation_paths(ann_tail: str) -> list[str]:
    """取 `@XxxMapping(...)` 里的路径列表（支持数组形态与 value=/path= 属性）。"""
    text = ann_tail.lstrip()
    if not text.startswith("("):
        return [""]
    depth, end, in_str = 0, None, None
    for i, ch in enumerate(text):
        if in_str:
            if ch == in_str and text[i - 1] != "\\":
                in_str = None
        elif ch in "\"'":
            in_str = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                end = i
                break
    seg = text[1:end] if end is not None else text[1:]
    if not seg.strip():
        return [""]
    pm = _JavaParse._PATH_ATTR_RE.search(seg)
    if pm:
        # value=/path= 属性：取该属性值（可能为 {...} 数组），只收大括号内的字符串
        tail = seg[pm.start() :]
        brace = tail.find("{")
        tail = tail[: tail.find(")", 1)] if brace < 0 else tail[: tail.find("}") + 1]
        return _quoted(tail)
    # 位置参数写法：仅当首个 token 是字符串或数组括号时才当路径（避免把 produces= 当路径）
    if re.match(r"\s*[\[\{]\s*[\"']|\s*[\"']", seg):
        return _quoted(seg)
    return [""]


def _quoted(seg: str) -> list[str]:
    return re.findall(r"[\"']([^\"']*)[\"']", seg)
# ══════════════════════════════════════════════════════════════════════════
# 二、Python 侧：工具 payload 键静态提取
# ══════════════════════════════════════════════════════════════════════════

_CLIENT_METHODS = frozenset({"get", "post", "put", "patch", "delete"})


@dataclass
class ToolCall:
    file: str                              # app/tools/xxx.py
    line: int
    method: str
    path: str                              # 原始（模板化）
    endpoint: str                          # 归一化
    payload_kwarg: str | None              # json_data / params / data（None = 未传 payload）
    keys: tuple[tuple[str, int], ...] = ()  # 静态解析出的 payload 键
    dynamic: tuple[tuple[str, int], ...] = ()  # 无法静态解析的构造点

    @property
    def key_set(self) -> frozenset[str]:
        return frozenset(k for k, _ in self.keys)


def _dict_keys(node: ast.Dict) -> tuple[list[tuple[str, int]], list[tuple[str, int]]]:
    keys, dyn = [], []
    for k in node.keys:
        if k is None:  # `{**other}`
            dyn.append(("<** 展开>", node.lineno))
            continue
        if isinstance(k, ast.Constant) and isinstance(k.value, str):
            keys.append((k.value, k.lineno))
        else:
            dyn.append((ast.unparse(k)[:40], k.lineno))
    return keys, dyn


def _helper_return_keys(
    callee: str, module_funcs: dict[str, ast.AST]
) -> tuple[list[tuple[str, int]], list[tuple[str, int]]] | None:
    """跟随模块/类内 payload 构造 helper（`payload = _build_notify_payload(...)`）。

    只认「helper 里有 return 字典字面量」这一种形态（收其 `return {...}` 的键）；
    认不出就返回 None，让调用方按动态构造登记 —— 不猜、不静默放过。
    """
    fdef = module_funcs.get(callee)
    if fdef is None:
        return None
    keys: list[tuple[str, int]] = []
    dyn: list[tuple[str, int]] = []
    found = False
    for node in ast.walk(fdef):
        if not isinstance(node, ast.Return) or node.value is None:
            continue
        if isinstance(node.value, ast.Dict):
            k, d = _dict_keys(node.value)
            keys += k
            dyn += d
            found = True
        elif isinstance(node.value, ast.Name):
            k, d = _resolve_named(node.value.id, fdef, node.lineno, module_funcs)
            keys += k
            dyn += d
            found = True
    if not found:
        return None
    return keys, dyn


def _resolve_payload_expr(
    expr: ast.AST,
    func_node: ast.AST,
    before_line: int,
    module_funcs: dict[str, ast.AST] | None = None,
) -> tuple[list[tuple[str, int]], list[tuple[str, int]]]:
    """解析 payload 表达式 → (静态键, 动态点)。

    `before_line` 之前的同名赋值 / `name["k"]=v` / `name.update(...)` 全部计入
    （只看调用点**之前**的语句，避免审计脚本「整函数作用域收键」导致的串扰假阳性）。
    """
    module_funcs = module_funcs or {}
    if isinstance(expr, ast.Constant) and expr.value is None:
        return [], []  # `params or None` 的兜底分支：语义是「不传 payload」，不是动态键
    if isinstance(expr, ast.Dict):
        return _dict_keys(expr)
    if isinstance(expr, ast.Name):
        return _resolve_named(expr.id, func_node, before_line, module_funcs)
    if isinstance(expr, ast.BoolOp):
        # `params=params or None`（短路兜底写法）：各操作数都可能是实际发出的 payload
        keys: list[tuple[str, int]] = []
        dyn: list[tuple[str, int]] = []
        for v in expr.values:
            k, d = _resolve_payload_expr(v, func_node, before_line, module_funcs)
            keys += k
            dyn += d
        return keys, dyn
    if isinstance(expr, ast.IfExp):
        keys = []
        dyn = []
        for v in (expr.body, expr.orelse):
            k, d = _resolve_payload_expr(v, func_node, before_line, module_funcs)
            keys += k
            dyn += d
        return keys, dyn
    if isinstance(expr, ast.Call):
        callee = (
            expr.func.id
            if isinstance(expr.func, ast.Name)
            else expr.func.attr
            if isinstance(expr.func, ast.Attribute)
            else ""
        )
        if callee == "dict":
            keys = [(kw.arg, kw.lineno) for kw in expr.keywords if kw.arg]
            return keys, [] if keys else [("<dict() 动态>", expr.lineno)]
        followed = _helper_return_keys(callee, module_funcs)
        if followed is not None:
            return followed
    return [], [(ast.unparse(expr)[:40], getattr(expr, "lineno", 0))]


def _resolve_named(
    name: str,
    func_node: ast.AST,
    before_line: int,
    module_funcs: dict[str, ast.AST] | None = None,
    _seen: frozenset[str] = frozenset(),
) -> tuple[list[tuple[str, int]], list[tuple[str, int]]]:
    module_funcs = module_funcs or {}
    if name in _seen:
        return [], []
    _seen = _seen | {name}
    keys: list[tuple[str, int]] = []
    dyn: list[tuple[str, int]] = []
    resolved_any = False
    for node in ast.walk(func_node):
        if not hasattr(node, "lineno") or node.lineno >= before_line:
            continue
        # name = {...} / name: Dict = {...} / name = other
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if node.value is None:
                continue
            for tgt in targets:
                if isinstance(tgt, ast.Name) and tgt.id == name:
                    resolved_any = True
                    if isinstance(node.value, ast.Dict):
                        k, d = _dict_keys(node.value)
                        keys += k
                        dyn += d
                    elif isinstance(node.value, ast.Name):
                        k, d = _resolve_named(
                            node.value.id, func_node, node.lineno, module_funcs, _seen
                        )
                        keys += k
                        dyn += d
                    elif isinstance(node.value, ast.Call):
                        callee = (
                            node.value.func.id
                            if isinstance(node.value.func, ast.Name)
                            else getattr(node.value.func, "attr", "")
                        )
                        followed = _helper_return_keys(callee, module_funcs)
                        if followed is None:
                            dyn.append((ast.unparse(node.value)[:40], node.lineno))
                        else:
                            keys += followed[0]
                            dyn += followed[1]
                    else:
                        dyn.append((ast.unparse(node.value)[:40], node.lineno))
        # name["k"] = v
        if isinstance(node, ast.Assign):
            for tgt in node.targets:
                if (
                    isinstance(tgt, ast.Subscript)
                    and isinstance(tgt.value, ast.Name)
                    and tgt.value.id == name
                ):
                    resolved_any = True
                    if isinstance(tgt.slice, ast.Constant) and isinstance(tgt.slice.value, str):
                        keys.append((tgt.slice.value, tgt.lineno))
                    else:
                        dyn.append((f"{name}[{ast.unparse(tgt.slice)[:30]}]", tgt.lineno))
        # name.update({...}) / name.update(k=v)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if (
                node.func.attr == "update"
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == name
            ):
                resolved_any = True
                for a in node.args:
                    if isinstance(a, ast.Dict):
                        k, d = _dict_keys(a)
                        keys += k
                        dyn += d
                    else:
                        dyn.append((ast.unparse(a)[:40], node.lineno))
                for kw in node.keywords:
                    if kw.arg:
                        keys.append((kw.arg, kw.lineno))
    if not resolved_any:
        # 形参 / 外部来源（如 LLM 直供的自由字典）→ 静态不可解析，必须显式登记
        dyn.append((f"<{name} 来自函数形参或外部，静态不可解析>", before_line))
    return keys, dyn


@lru_cache(maxsize=1)
def tool_calls() -> tuple[ToolCall, ...]:
    calls: list[ToolCall] = []
    for path in sorted(_TOOLS_DIR.glob("*.py")):
        rel = f"app/tools/{path.name}"
        tree = ast.parse(path.read_text(encoding="utf-8"))
        funcs = [
            n
            for n in ast.walk(tree)
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
        ]
        # helper 名 → 定义（payload 常由 `_build_xxx_payload(...)` 返回字典构造）
        funcs_by_name = {f.name: f for f in funcs}
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            fn = node.func
            if not isinstance(fn, ast.Attribute) or fn.attr not in _CLIENT_METHODS:
                continue
            if not node.args:
                continue
            raw_path = _path_template(node.args[0])
            if not raw_path or not raw_path.startswith("/api"):
                continue
            # 只保留最内层闭包函数（payload 一般在同一函数内构造）
            enclosing = [f for f in funcs if f.lineno <= node.lineno <= f.end_lineno]
            enclosing.sort(key=lambda f: (f.end_lineno - f.lineno))
            scope = enclosing[0] if enclosing else tree
            payload_kw = None
            keys: list[tuple[str, int]] = []
            dyn: list[tuple[str, int]] = []
            for kw in node.keywords:
                if kw.arg in PAYLOAD_KWARGS:
                    payload_kw = kw.arg
                    k, d = _resolve_payload_expr(kw.value, scope, node.lineno, funcs_by_name)
                    keys += k
                    dyn += d
                elif kw.arg is not None and kw.arg not in CLIENT_PASSTHROUGH_KWARGS:
                    dyn.append((f"未知 kwarg {kw.arg}=（client 不支持 → TypeError）", node.lineno))
            calls.append(
                ToolCall(
                    file=rel,
                    line=node.lineno,
                    method=fn.attr.upper(),
                    path=raw_path,
                    endpoint=_norm_path(raw_path),
                    payload_kwarg=payload_kw,
                    keys=tuple(sorted(set(keys))),
                    dynamic=tuple(dyn),
                )
            )
    return tuple(calls)


# ══════════════════════════════════════════════════════════════════════════
# 端点索引（verb + 归一化路径 → 端点）—— 供两个消费方共用
# ══════════════════════════════════════════════════════════════════════════


class JavaEndpointIndex:
    """`java_endpoints()` 的索引：端点表 + 路径模板正则 + 查表。

    `resolve_pojo_fields` 见模块头：需要 `query_fields` 的消费方必须显式传入。
    """

    def __init__(
        self,
        resolve_pojo_fields: Optional[Callable[[str], frozenset]] = None,
        java_sources: Optional[dict] = None,
    ):
        self._by_key = java_endpoints(resolve_pojo_fields, java_sources)
        self._regexes = {
            key: re.compile("^" + re.escape(p).replace(re.escape("{}"), "[^/]+") + "$")
            for key, p in ((k, k[1]) for k in self._by_key)
        }

    def endpoints(self) -> dict:
        return self._by_key

    def regexes(self) -> dict:
        return self._regexes

    def lookup(self, verb: str, path: str):
        """按 (verb, 归一化路径) 查端点；模板不匹配时按「具体 id ↔ 路径变量」正则回退。"""
        exact = self._by_key.get((verb, _norm_path(path)))
        if exact:
            return exact
        hits = []
        for (v, _p), rx in self._regexes.items():
            if v == verb and rx.match(_norm_path(path)):
                hits.extend(self._by_key[(v, _p)])
        return tuple(hits)
