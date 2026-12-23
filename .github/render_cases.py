#!/usr/bin/env python3
"""
render_cases.py — 用例契约渲染器（case-contract 单一源的两端）

输入 : cases/*.yml（唯一行为用例源，schema 见 design/16-case-contract.md）
输出 :
  1. eval_cases/                 — 生成物**包目录**（按域分包），供 local_runner.py 导入
     ├ __init__.py               — 按固定顺序汇总各域 CASES ⇒ ALL_CASES（+ 再导出 schema / 查询函数）
     ├ _schema.py                — EvalCase / Skill / Difficulty（**唯一**一份定义）
     └ <domain>.py               — 每域一个模块（由 cases/<domain>.yml 渲染）
  2. mibao-verification-cases.md — 生成物，人读 casebook

  历史（issue #8188）：这两个产物原先是一个 18000+ 行的单文件 `eval_cases.py`
  （全仓 churn 第一）⇒ 改成按域分包；`--out-eval` 的**参数名不变**，值改成**目录**。

★ 生成物禁止手改：改用例 → 改 cases/*.yml → 重新渲染。
  头部均有 GENERATED 标记；与源不一致时以 cases/*.yml 为准。

用法:
  python3 render_cases.py --cases .github/cases \
      --out-eval tests/agent_eval/eval_cases \
      --out-md docs/testing/mibao-verification-cases.md
"""
import argparse
import importlib.util
import json
import os
import re
import sys

GENERATED_HEADER = "# GENERATED FILE — DO NOT EDIT\n" \
                   "# 本文件由 render_cases.py 生成，勿手改（改了也留不住：下次重渲染会覆盖）\n" \
                   "# 源: cases/*.yml（case-contract 单一源）\n" \
                   "# 重新生成: python3 render_cases.py --cases <dir> --out-eval <包目录> --out-md <md>\n"

# 域 → 旧 eval_cases Skill 枚举（生成物兼容 local_runner 的导入面）
#
# ⚠️ **覆盖度契约（issue #5083）**：本表必须**显式**覆盖 `.github/cases/*.yml` 出现的
# 每一个域 —— 不许靠 `.get(domain, "GENERAL")` 的缺省静默兜底。缺省让「新增一个域」
# 无声落地成 `Skill.GENERAL`，而它与「**有意**映射到 GENERAL」在生成物里逐字相同、
# 静态不可区分 ⇒ 没有任何东西会因此变红。判据 =
# `tests/unit_ci_workflows/test_render_cases_domain_map.py`（D2/D3）。
#
# ⚠️ **`skill` 不是计分面**（判据 = 同文件 `TestSkillIsNotConsumed`）：
# `local_runner.py` 自建 `EvalCase` 时硬编码 `skill=Skill.GENERAL` 并注明
# 「域信息由 `_domain` 携带，runner 不消费 skill」；全仓唯一的 `.skill` 读取点是
# 生成物自带的 `print_summary()`（仅 `__main__` 可达的调试打印，无调用方）
# ⇒ 本表只影响生成物的**可读性/兼容面**，**不进任何计分或断言路径**。
#
# `Skill` 枚举只有 7 个值（product / order / aftersales / customer / cross / multi_turn /
# general）。下面标 `GENERAL` 的那些域是**后端 / 单测契约域**（API 层、工具注册器、
# 领域本体、前端设计 token、令牌刷新 ……），本就不属任何 LLM skill ——
# 映射到 `GENERAL` 是**结论**，不是兜底；显式写下是为了让这个结论可评审。
SKILL_MAP = {
    "order": "ORDER",
    "product": "PRODUCT",
    "processing": "PRODUCT",
    "processing-order": "PRODUCT",   # 加工单与加工项同族（工具面同在生意管家 PRODUCT 家族）
    "category": "PRODUCT",
    "aftersales": "AFTERSALES",
    "customer": "CUSTOMER",
    "cross": "CROSS",
    "chat": "MULTI_TURN",
    # ── 以下域显式映射到 GENERAL：后端 / 单测契约域，不属任何 LLM skill ──
    "auth": "GENERAL",   # issue #5485 登录/认证域：后端单测契约域，显式映射（不靠缺省兜底）
    "smoke": "GENERAL",  # issue #8992 生产冒烟套件自身的元判据域：非 LLM 行为，显式映射
    "defense": "GENERAL",
    "hr": "GENERAL",
    "settings": "GENERAL",
    "data": "GENERAL",
    "agents": "GENERAL",
    "api": "GENERAL",
    "bmini": "GENERAL",
    "finance": "GENERAL",
    "knowledge": "GENERAL",
    "misc": "GENERAL",
    "onboarding": "GENERAL",
    "ontology": "GENERAL",
    "registry": "GENERAL",
    "token-refresh": "GENERAL",
    "ui": "GENERAL",
    "utils": "GENERAL",
    "migration": "GENERAL",   # issue #8295 客户主数据迁移：后端/单测契约域，不属 LLM skill
    "kf": "GENERAL",          # issue #9171 微信客服通道层：后端单测契约域，不属 LLM skill
}

TIER_MAP = {"smoke": "SMOKE", "normal": "NORMAL", "edge": "EDGE", "adversarial": "ADVERSARIAL"}

# 域 → 人读中文标题（`docs/testing/mibao-verification-cases.md` 的章节名 + 覆盖统计行）。
# ⚠️ **覆盖度契约同 `SKILL_MAP`**（issue #5083）：缺项会让 md 章节标题走
# `DOMAIN_TITLES.get(domain, domain)` 的缺省 ⇒ **直接显示英文域名**（`## ui（51 case）`），
# 读者无法区分「缺映射」与「有意用英文」。判据 = 同文件 D1/D4。
DOMAIN_TITLES = {
    "order": "订单域", "product": "商品域", "processing": "加工项域", "category": "分类域",
    "aftersales": "售后域", "customer": "客户域", "hr": "人事域", "settings": "设置域",
    "data": "数据域", "chat": "对话边界域", "cross": "跨域", "defense": "防御域",
    "processing-order": "加工单域", "agents": "Agent 核心域", "api": "API 层域",
    "bmini": "B 端小程序域", "finance": "财务对账域", "knowledge": "知识问答域",
    "misc": "杂项域", "onboarding": "商家入驻域", "ontology": "领域本体域",
    "registry": "工具注册器域", "token-refresh": "令牌刷新域", "ui": "前端 UI 域",
    "utils": "跨切面工具域", "auth": "登录认证域",
    "migration": "客户主数据迁移域",
    "smoke": "生产冒烟套件域",
    "kf": "微信客服域",
}


def _bootstrap_path():
    here = os.path.dirname(os.path.abspath(__file__))
    for d in (here, os.path.join(here, "..", "qa"), os.path.join(here, "..", "..", ".github")):
        if d not in sys.path:
            sys.path.insert(0, d)


def _yaml():
    _bootstrap_path()
    from yaml_light import load_file
    return load_file


_CASES_YAML_MOD = None


def _cases_yaml():
    """用例源文件的**唯一严格 loader**（与判据腿 `scripts/drift_audit.py` 同一处实现）。

    ⚠️ **这是 #5151 的核心改动**：渲染腿原先只走 `yaml_light`（**宽松**）⇒ 一份标准 YAML 拒绝
    的用例源文件**照旧渲染成功**、生成物新鲜度也照旧绿 = **零信号**（#5147 实测：判据腿那边
    整条抛错、9 条合法豁免差点被 `--regen-baseline` 永久删掉）。现在"合法/非法"的结论只由
    `.github/cases_yaml.py` 的 `strict_error()` 给出，**两条腿共用这一处**（不许各自再写一份）。

    ⚠️ **按自己的文件路径加载，不按名字 `import`**（issue #8872）：`import cases_yaml` 会命中
    `sys.modules` 里**别人**加载的同名模块。实测（main 侧守护腿 run 42579150387 / sha 76fadf1c2）：
    `scripts/batch_merge_lib.py::_load_module()` 把**临时 worktree** 里的判据模块拉进同一进程，
    那个模块在**导入时**把 `<tmp>/wt/.github` 插到 `sys.path` 最前 ⇒ 之后的 `import cases_yaml`
    拿到的是**临时副本** ⇒ 渲染腿的"严格判定"指向别的仓库的文件（断言如实变红，但红的是环境，
    不是用例）。⇒ 加载对象 = **本文件旁边**的 `.github/cases_yaml.py`（与判据腿
    `drift_audit._load_cases_yaml()` 同一手法：`spec_from_file_location`）；已登记的条目**只有**
    指向同一份文件时才复用，否则以本仓实现覆盖它（把被顶替的条目修正回来）。
    """
    global _CASES_YAML_MOD
    if _CASES_YAML_MOD is None:
        path = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                             "cases_yaml.py"))
        mod = sys.modules.get("cases_yaml")
        if mod is None or os.path.realpath(getattr(mod, "__file__", "") or "") != path:
            spec = importlib.util.spec_from_file_location("cases_yaml", path)
            if spec is None or spec.loader is None:      # pragma: no cover —— 路径算错才会发生
                raise RuntimeError(f"加载不了用例严格 loader 的单一真相源：{path}")
            mod = importlib.util.module_from_spec(spec)
            sys.modules["cases_yaml"] = mod              # 加载前登记（注解 / dataclass 解析需要它）
            spec.loader.exec_module(mod)
        _CASES_YAML_MOD = mod
    return _CASES_YAML_MOD


def load_case_dicts(cases_dir):
    """读 cases/*.yml → [case_dict]，每个 dict 附带 _file 域名。

    ⚠️ 每个文件**先过严格判定**（`cases_yaml.require_strict`，#5151）：不合法 ⇒ `CasesYamlError`
    （`main()` 据此非零退出）。**不许**退回宽松解析静默吃下 —— 那正是本单治的形态。
    解析口径本身仍是 `yaml_light`（生成物必须逐字不变；两条腿共用的是"严格判定"，不是"取值"）。
    """
    load_file = _yaml()
    cases_yaml = _cases_yaml()
    cases = []
    for fn in sorted(os.listdir(cases_dir)):
        if not fn.endswith(".yml"):
            continue
        domain = fn[:-4]
        path = os.path.join(cases_dir, fn)
        cases_yaml.require_strict(path)
        data = load_file(path)
        for c in data.get("cases") or []:
            c = dict(c)
            c["_domain"] = domain
            cases.append(c)
    return cases


def filter_by_persona(cases, persona: str):
    """按归属 agent 过滤用例（issue #2855）。

    persona 字段取值：mibao / xiaobu / ""(缺省=双端)。
    - 跑 mibao 时：跳过 persona=="xiaobu" 的用例（C 端专属，B 端必挂）
    - 跑 xiaobu 时：跳过 persona=="mibao" 的用例（B 端专属，C 端必挂）
    - persona 为空/其它：双端都跑（向后兼容）
    """
    persona = (persona or "").strip().lower()
    if persona not in ("mibao", "xiaobu"):
        return list(cases)
    # 跑 mibao 排除 xiaobu 专属；跑 xiaobu 排除 mibao 专属；未标记(both)双端保留
    other = "xiaobu" if persona == "mibao" else "mibao"

    def _p(c):
        v = c.get("persona") if isinstance(c, dict) else getattr(c, "persona", "")
        return (v or "").strip().lower()

    return [c for c in cases if _p(c) != other]


# ── 期望断言 → 旧 eval 的字符串形态 ──

def _as_items(v):
    """声明的值 → 待渲染的项列表（`str` 当**单项**，不当可迭代）。

    实测（issue #3968）：`precondition` 有 **14** 条是散文形态（值本身是 `str`），
    直接 `for x in v` 会把字符串按**字符**拆开 —— 一条散文前置渲染成 3223 行单字符行
    （账本被字符行淹没，而"渲染了"这件事在肉眼上还成立）。
    """
    if isinstance(v, str):
        return [v]
    return list(v or [])


def _one_line(v) -> str:
    """值折成单行：散文声明里的换行会把**一条**声明拆成多行，账本行数随即不可复算。"""
    return " ".join(str(v).split())


def _kf_face_render(spec):
    """kf 判定面期望的规范串（`kf_judge({...json...})`）。

    ⚠️ **为什么这里不 import `tests/agent_eval/kf_judge_face.py` 的实现**（曾这么写过，实测踩红）：
    渲染器会在**只复制了 `.github/` 的树**里跑（`tests/unit_ci_workflows/test_generated_artifacts_*`
    的沙箱、以及 README 说的 `.github` seed 副本）⇒ `tests/` 不在场 ⇒ `ModuleNotFoundError`
    ⇒ 整条渲染腿 fail-closed 挂掉（本 PR 首版实测 5 条判红）。渲染器必须**自包含**。
    ⇒ 规范串的格式在本文件与面模块各有一份，**由判据钉住逐字相等**
    （`tests/unit_ci_workflows/test_kf_judge_face.py::TestExpectationShape`：渲染 ==
    `kf_judge_face.render_expectation(spec)` 且可逆）；漂移即红，不会静默只改一处。
    """
    return "%s(%s)" % ("kf_judge", json.dumps(spec, ensure_ascii=False, sort_keys=True))


def exp_to_str(e):
    if isinstance(e, str):
        return e
    if isinstance(e.get("kf_judge"), dict):
        return _kf_face_render(e.get("kf_judge"))
    tool = e.get("tool", "")
    args = e.get("args") or {}
    if not args:
        return tool
    parts = []
    for k, v in args.items():
        if isinstance(v, list):
            parts.append(f"{k}=[{', '.join(str(x) for x in v)}]")
        else:
            parts.append(f"{k}={v}")
    return f"{tool}({', '.join(parts)})"


def _py_repr(s):
    if not isinstance(s, str):
        return repr(s)
    # 优先用双引号（eval 原文风格），含双引号时用单引号
    if '"' in s and "'" not in s:
        return "'" + s + "'"
    if "'" in s and '"' not in s:
        return '"' + s + '"'
    return repr(s)


SCHEMA_MODULE = "_schema.py"

#: 包内唯一 schema 的源码行（`EvalCase` / `Skill` / `Difficulty`）—— 由 `_schema_text()` 落盘。
_SCHEMA_LINES = [
    "from dataclasses import dataclass, field",
    "from typing import List, Optional",
    "from enum import Enum",
    "", "",
    "class Difficulty(Enum):",
    '    SMOKE = "smoke"       # 冒烟，必须 100% 通过',
    '    NORMAL = "normal"     # 正常流程',
    '    EDGE = "edge"         # 边缘情况',
    '    ADVERSARIAL = "adversarial"  # 对抗性，弱 LLM 可能挂',
    "", "",
    "class Skill(Enum):",
    '    PRODUCT = "product"',
    '    ORDER = "order"',
    '    AFTERSALES = "aftersales"',
    '    CUSTOMER = "customer"',
    '    CROSS = "cross"',
    '    MULTI_TURN = "multi_turn"',
    '    GENERAL = "general"',
    "", "",
    "@dataclass",
    "class EvalCase:",
    "    id: str",
    "    title: str",
    "    skill: Skill",
    "    difficulty: Difficulty",
    "    # 每轮可为 str（纯文本）或 dict（{text, images[]} 带图消息，issue #2794）",
    "    user_inputs: List[str]",
    "    expectations: List[str]",
    '    data_checks: List[str]',
    '    skip_reason: str = ""',
    '    legacy_id: str = ""',
    "    tags: List[str] = field(default_factory=list)",
    # 历史轮次（issue #5482）：同一会话里**先构造** N 轮前置对话（语法同 user_inputs：
    # str / 同一批控制轮 dict）。⚠️ 必须落在**有默认值**的那一段之后 —— 它前面
    # （user_inputs / expectations / data_checks）是无默认值字段，插错位置会让
    # dataclass 直接抛 `non-default argument follows default argument`（实测踩过）。
    "    pre_turns: List = field(default_factory=list)",
    '    persona: str = ""   # 归属 agent: mibao / xiaobu / ""(双端)，issue #2855',
    '    order_before: List[str] = field(default_factory=list)   # 时序断言 "A before B"（跨轮，acceptance-protocol §3.1）',
    '    forbidden_text: List[str] = field(default_factory=list) # final_text 反模式词，命中即失败（§3.4 幻觉式撤回/报错文案）',
    '    forbidden_tools: List = field(default_factory=list) # 全程禁用工具断言（任何轮都不得调用；must_succeed 的镜像，issue #3544 收口批）',
    '    claim_on_failure: List = field(default_factory=list) # 工具没成却宣称成功（issue #9755）：tool 无成功调用时，final_text 不得含 claims',
    '    want_text: List[str] = field(default_factory=list) # final_text 正向关键词，全缺即失败（§3.4 正反关键词双轨）',
    '    required_args: List[dict] = field(default_factory=list) # 必填参数断言（create 缺 specifications/加工项价格即失败，§3.2）',
    '    forbidden_args: List[dict] = field(default_factory=list) # 禁止参数断言（隔离/越权下限：如物流工具不得接受快递单号，issue #3270）',
    '    must_succeed: List[dict] = field(default_factory=list) # 写工具成功断言（至少成功一次；"调了≠成了"，§3.2/issue #3361）',
    "    requires_env: List[str] = field(default_factory=list) # 环境前置声明（本栈缺该前置时该用例的红归「环境」而非产品缺陷，issue #9280）",
    '    must_fail: List[dict] = field(default_factory=list) # 必须失败断言（零成功调用；must_succeed 的镜像，issue #3544 收口批）',
    '    amount_verify: List[dict] = field(default_factory=list) # 金额正确性断言（单价接地/小计/总额，§3.2/issue #3365）',
    '    db_verify: List[dict] = field(default_factory=list) # 落库层验证（创建后查 admin-api 断言价格=确认价，§3.2/issue #3056）',
    '    output_verify: List[dict] = field(default_factory=list) # 产出侧断言（工具计算结果 payload，如算料用布量/spec公式，issue #3367）',
    '    pre_clean: List[dict] = field(default_factory=list) # 评测前数据清理（写类 case 自我污染防线）',
    '    post_clean: List[dict] = field(default_factory=list) # 用例结束后复位共享夹具（写方复位，issue #4075）',
    '    post_session: List[dict] = field(default_factory=list) # 会话关闭后落库断言（user_memories 只在 close 时 flush，issue #3357）',
    '    debug_user: str = ""   # 多身份评测：以哪个 DEBUG 顾客身份跑（如 debug_customer_new，issue #3391）',
    '    debug_permissions: str = ""   # 评测可控权限（B 端）：逗号分隔权限码，非空才下发 X-Debug-Permissions（issue #4108）',
    '    form_prefill: List[dict] = field(default_factory=list) # form 卡预填断言（老客户收货信息自动带出，issue #3397）',
    '    forbidden_card_text: List = field(default_factory=list) # 卡片内容反模式（卡里不得出现「用量/倍数」等把金额翻倍的框架，issue #3402）',
    '    forbidden_interact: List = field(default_factory=list) # 负向**按轮**卡片约束（该轮不得出现 interact 卡 = 用例判别性红路径的形状前提，issue #3789）',
    '    arg_values: List[dict] = field(default_factory=list) # 入参**值级**断言（值相等；证据 = 落盘的 round_trace[*].call_args，issue #3823）',
    '    namespaces: List[str] = field(default_factory=list) # 全局命名空间声明（<kind>:<值>，如 customer_phone:13800138000）；两条用例有交集 → 自动串行（issue #3781 并行污染隔离）',
    '    precondition: List[dict] = field(default_factory=list) # 运行期前置断言（order_count_for_phone：运行期间订单数不得增长；不成立则判「前置不成立」而非行为失败，issue #3781）',
    '    auto_fill: dict = field(default_factory=dict) # **用例级**表单载荷（全场可用）：让客户信息脱离轮次位置（issue #3804）',
    "", ""
]

#: 包内**非域模块**的固定清单：`__init__.py`（按固定顺序汇总）与 ``_schema.py``（唯一 schema）。
#: ⚠️ **未登记即红**：包目录里任何别的 `.py` 都必须是某个域的模块（域 ⇄ 模块**双向相等**）。
#: 判据 = `tests/unit_ci_workflows/test_eval_cases_package_split.py`；新鲜度腿
#: （`scripts/generated_artifacts_freshness.py`）把包里**多出来的模块文件**判红
#: ⇒ 手塞一份进生成物目录会当场红，而不是被下一次重渲染静默忽视。
NON_DOMAIN_MODULES = ("__init__.py", SCHEMA_MODULE)

_MODULE_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def module_name(domain: str) -> str:
    """域 → 模块文件名（`<name>.py`）。**唯一实现**（判据腿 / 新鲜度腿都调这里）。

    `.github/cases/*.yml` 的文件名里有 `-`（`processing-order` / `token-refresh`），
    那不是合法的 Python 标识符字符 ⇒ 换成 `_`。两处各写一份映射必然漂移，故只留这一份。
    """
    stem = str(domain).replace("-", "_")
    if not _MODULE_NAME_RE.match(stem):
        raise ValueError(f"域 {domain!r} 无法映射成合法模块名：{stem!r}")
    return stem + ".py"


def package_files(cases) -> dict[str, str]:
    """`cases` → `{文件名: 文本}`（``_schema.py`` + 每域一个模块 + `__init__.py`）。

    顺序固定（``_schema.py`` → 域按 `<domain>.yml` **文件名字典序** → `__init__.py`），
    `__init__.py` 按同一顺序汇总 ⇒ `ALL_CASES` 的顺序与拆分前（`sorted(os.listdir(cases))`）
    **逐位相同**。⚠️ 必须按**文件名**排，不能按域名排：`-`(45) < `.`(46) ⇒
    `processing-order.yml` 排在 `processing.yml` **之前**，而按域名排会是 `processing` 在前。
    """
    by_domain: dict[str, list] = {}
    for c in cases:
        by_domain.setdefault(c.get("_domain", ""), []).append(c)
    domains = sorted(by_domain, key=lambda d: d + ".yml")
    if not domains:
        raise ValueError("没有任何域 ⇒ 会渲染出空包（不许发生）")
    files: dict[str, str] = {SCHEMA_MODULE: _schema_text()}
    seen: dict[str, str] = {}
    for domain in domains:
        name = module_name(domain)
        if name in seen:
            raise ValueError(f"域 {domain!r} 与 {seen[name]!r} 映射到同一个模块 {name} "
                             "⇒ 后一个会静默覆盖前一个")
        seen[name] = domain
        files[name] = _domain_module_text(domain, by_domain[domain])
    files["__init__.py"] = _init_text(domains)
    return files


def package_text(cases) -> str:
    """包内全部文件的**拼接视图**（人读 / 文本断言用；逐文件判定请用 `package_files`）。"""
    return "\n".join(package_files(cases).values())


def _header_lines(*extra: str) -> list[str]:
    """文件头：**首行仍是 `# GENERATED FILE — DO NOT EDIT`**（既有生成物识别按首行判定）。"""
    return GENERATED_HEADER.rstrip("\n").split("\n") + list(extra) + [""]


def _schema_text() -> str:
    out = _header_lines("# 包内唯一 schema：EvalCase / Skill / Difficulty **只定义这一份**"
                        "（域模块从 `._schema` 导入，不许复制第二份定义）")
    out.extend(_SCHEMA_LINES)
    return "\n".join(out) + "\n"


def _case_literal_lines(c) -> list[str]:
    """一条用例 → `_CASE_<ID> = EvalCase(...)` 的字面量行（未声明字段不落行）。"""
    out: list[str] = []
    cid = c.get("id", "")
    skill = SKILL_MAP.get(c.get("_domain", ""), "GENERAL")
    tier = TIER_MAP.get(c.get("tier", "normal"), "NORMAL")
    out.append(f"# ── {cid} [{tier}] {c.get('title', '')}（源: cases/{c.get('_domain')}.yml）──")
    out.append(f'_CASE_{c.get("id", "?").replace("-", "_")} = EvalCase(')
    out.append(f"    id={_py_repr(cid)},")
    out.append(f"    legacy_id={_py_repr(c.get('legacy_id', ''))},")
    out.append(f"    title={_py_repr(c.get('title', ''))},")
    out.append(f"    skill=Skill.{skill},")
    out.append(f"    difficulty=Difficulty.{tier},")
    out.append(f"    user_inputs={c.get('user_inputs') or []!r},")
    # 历史轮次（issue #5482）：与 `pre_clean` 同口径 —— 只在**声明时**落字面量，
    # 未声明的用例走 dataclass 默认（缺省 = 无历史，行为与旧版逐字一致）。
    # ⚠️ 必须渲染：不渲染 = 用例在 yml 里声明了 `pre_turns` 却被生成物**静默丢掉**
    # （"声明无消费"，本仓库反复踩的形态 —— 与 #3836 给 `pre_clean` 补渲染同因）。
    if c.get("pre_turns"):
        out.append(f"    pre_turns={c.get('pre_turns')!r},")
    exps = [exp_to_str(e) for e in (c.get("expectations") or [])]
    out.append(f"    expectations={exps!r},")
    out.append(f"    data_checks={c.get('data_checks') or []!r},")
    out.append(f"    skip_reason={_py_repr(c.get('skip_reason', ''))},")
    out.append(f"    tags={c.get('tags') or []!r},")
    out.append(f"    persona={_py_repr(c.get('persona', ''))},")
    # 多身份评测（issue #3391）：C 端 case 可声明以哪个 debug 用户身份跑
    out.append(f"    debug_user={_py_repr(c.get('debug_user', ''))},")
    # 评测可控权限（issue #4108）：只在**声明时**落字面量 —— 未声明的用例走 dataclass
    # 默认（`""` = 不下发该头 = 服务端仍给通配权限），生成物里逐字不含该行，
    # "缺省不改变既有行为"这条在 diff 上可读（同 namespaces/auto_fill 的约定）。
    if c.get("debug_permissions"):
        out.append(f"    debug_permissions={_py_repr(c.get('debug_permissions'))},")
    out.append(f"    form_prefill={_py_repr(c.get('form_prefill') or [])},")
    out.append(f"    forbidden_card_text={_py_repr(c.get('forbidden_card_text') or [])},")
    # 负向按轮卡片约束 + 入参值级断言（issue #3789 / #3823）：与 `forbidden_tools` /
    # `required_args` 同口径 —— 只在**声明时**落字面量（未声明走 dataclass 默认，
    # 生成物 diff 上"缺省不改变既有行为"可读）。
    if c.get("forbidden_interact"):
        out.append(f"    forbidden_interact={c.get('forbidden_interact')!r},")
    if c.get("arg_values"):
        out.append(f"    arg_values={c.get('arg_values')!r},")
    if c.get("order_before"):
        out.append(f"    order_before={c.get('order_before')!r},")
    if c.get("forbidden_text"):
        out.append(f"    forbidden_text={c.get('forbidden_text')!r},")
    if c.get("forbidden_tools"):
        out.append(f"    forbidden_tools={c.get('forbidden_tools')!r},")
    if c.get("claim_on_failure"):
        out.append(f"    claim_on_failure={c.get('claim_on_failure')!r},")
    if c.get("want_text"):
        out.append(f"    want_text={c.get('want_text')!r},")
    if c.get("required_args"):
        out.append(f"    required_args={c.get('required_args')!r},")
    if c.get("forbidden_args"):
        out.append(f"    forbidden_args={c.get('forbidden_args')!r},")
    if c.get("must_succeed"):
        out.append(f"    must_succeed={c.get('must_succeed')!r},")
    # 环境前置声明（issue #9280）：只在**声明时**落字面量，未声明的用例走 dataclass 默认
    # （缺省 = 不享受「环境缺失」归类，行为与旧版逐字等价）。必须渲染：不渲染 = 用例在 yml 里
    # 声明了却在生成物里静默丢掉（"声明无消费" = #3836/#3391 的同款假绿）。
    if c.get("requires_env"):
        out.append(f"    requires_env={c.get('requires_env')!r},")
    if c.get("must_fail"):
        out.append(f"    must_fail={c.get('must_fail')!r},")
    if c.get("amount_verify"):
        out.append(f"    amount_verify={c.get('amount_verify')!r},")
    if c.get("db_verify"):
        out.append(f"    db_verify={c.get('db_verify')!r},")
    if c.get("output_verify"):
        out.append(f"    output_verify={c.get('output_verify')!r},")
    if c.get("pre_clean"):
        out.append(f"    pre_clean={c.get('pre_clean')!r},")
    # `post_clean`（issue #4075）：与 `pre_clean` 同口径 —— 只在声明时落字面量，
    # 未声明的用例走 dataclass 默认（缺省 = 不复位，行为与旧版逐字一致）。
    if c.get("post_clean"):
        out.append(f"    post_clean={c.get('post_clean')!r},")
    if c.get("post_session"):
        out.append(f"    post_session={c.get('post_session')!r},")
    # 全局命名空间声明 + 运行期前置断言（issue #3781）：只在声明时落字面量，
    # 未声明的用例走 dataclass 默认（缺省 = 不参与隔离/不设前置，保持既有行为不变）
    if c.get("namespaces"):
        out.append(f"    namespaces={c.get('namespaces')!r},")
    if c.get("precondition"):
        out.append(f"    precondition={c.get('precondition')!r},")
    # 用例级表单载荷（issue #3804）：只在声明时落字面量，未声明的用例走 dataclass 默认
    # （缺省 = 无 case 级载荷，行为与旧版逐字一致）
    if c.get("auto_fill"):
        out.append(f"    auto_fill={c.get('auto_fill')!r},")
    out.append(")")
    out.append("")

    return out


def _domain_module_text(domain: str, cases) -> str:
    """一个域的模块：该域每条用例的 `EvalCase(...)` 字面量 + `CASES` 元组。"""
    out = _header_lines(f"# 域: {domain}（源: cases/{domain}.yml，{len(cases)} 条）")
    out.append("from ._schema import Difficulty, EvalCase, Skill")
    out.append("")
    for c in cases:
        out.extend(_case_literal_lines(c))
    out.append("CASES = (")
    for c in cases:
        out.append(f"    _CASE_{c.get('id', '?').replace('-', '_')},")
    out.append(")")
    return "\n".join(out) + "\n"


def _init_text(domains) -> str:
    """包顶层：按固定顺序汇总各域 `CASES`，并**再导出** schema 与既有查询函数。

    `from eval_cases import ALL_CASES, EvalCase, Skill, Difficulty` 是 `local_runner.py`
    的导入面（逐字不变）；`get_active_cases` / `get_smoke_cases` / `get_adversarial_cases`
    的位置与语义也与拆分前一致。
    """
    mods = [module_name(d)[:-3] for d in domains]
    out = _header_lines(
        "# 包顶层：按固定顺序（= `<domain>.yml` 文件名字典序）汇总各域 CASES ⇒ ALL_CASES 顺序与拆分前逐位相同",
        "",
        "from typing import List",
        "",
        "from ._schema import Difficulty, EvalCase, Skill  # noqa: F401 —— 包顶层再导出（local_runner 的导入面）",
        "",
    )
    for mod in mods:
        out.append(f"from .{mod} import CASES as _{mod}")
    out += ["", "ALL_CASES = ("]
    for mod in mods:
        out.append(f"    *_{mod},")
    out.append(")")
    out.append("")
    out.extend(_init_tail_lines())
    return "\n".join(out) + "\n"


def _init_tail_lines() -> list[str]:
    """包顶层的查询 / 打印函数（与拆分前逐字一致；只被 `_init_text` 消费）。"""
    _out: list[str] = []
    _out.append("def get_active_cases() -> List[EvalCase]:")
    _out.append("    return [c for c in ALL_CASES if not c.skip_reason]")
    _out.append("")
    _out.append("def get_smoke_cases() -> List[EvalCase]:")
    _out.append("    return [c for c in ALL_CASES if c.difficulty == Difficulty.SMOKE and not c.skip_reason]")
    _out.append("")
    _out.append("def get_adversarial_cases() -> List[EvalCase]:")
    _out.append("    return [c for c in ALL_CASES if c.difficulty == Difficulty.ADVERSARIAL and not c.skip_reason]")
    _out.append("")
    _out.append("def print_summary():")
    _out.append("    active = get_active_cases()")
    _out.append('    print(f"评测用例总数: {len(active)} (跳过 {len(ALL_CASES) - len(active)})")')
    _out.append('    print(f"  冒烟: {len(get_smoke_cases())}")')
    _out.append('    print(f"  正常: {len([c for c in active if c.difficulty == Difficulty.NORMAL])}")')
    _out.append('    print(f"  对抗: {len(get_adversarial_cases())}")')
    _out.append('    for skill in Skill:')
    _out.append('        cs = [c for c in active if c.skill == skill]')
    _out.append("        if cs:")
    _out.append('            print(f"\\n## {skill.value}")')
    _out.append("            for c in cs:")
    _out.append('                print(f"  [{c.difficulty.value.upper():4}] {c.id}: {c.title}")')
    _out.append("")
    _out.append('if __name__ == "__main__":')
    _out.append("    print_summary()")
    return _out


def to_md(cases):
    """cases → mibao-verification-cases.md 人读 casebook。"""
    by_domain = {}
    for c in cases:
        by_domain.setdefault(c["_domain"], []).append(c)

    lines = [
        "# 生意管家 B端 全覆盖验证 Case（生成物）",
        "",
        "> ⚠️ 本文件由 `render_cases.py` 从 `cases/*.yml` 生成，禁止手改。",
        "> 单一源：`.github/cases/`（本仓唯一源）。",
        "> 启动服务后按序执行；每轮 Case 独立。tier：🟢 smoke / 🔵 normal / 🔴 adversarial。",
        "",
    ]
    icons = {"smoke": "🟢", "normal": "🔵", "edge": "🟡", "adversarial": "🔴"}

    for domain in sorted(by_domain):
        lines.append(f"## {DOMAIN_TITLES.get(domain, domain)}（{len(by_domain[domain])} case）")
        lines.append("")
        for c in by_domain[domain]:
            icon = icons.get(c.get("tier", "normal"), "⚪")
            lines.append(f"### {c['id']}. {c['title']} {icon}")
            lines.append("```")
            for msg in c.get("user_inputs") or []:
                if isinstance(msg, dict):
                    _t = msg.get("text", "")
                    _imgs = msg.get("images") or []
                    # 语义化标注：这些 dict 轮是"协议轮"（harness 自动作答/换会话），
                    # 不是用户真说了什么——之前一律渲染成「[📷 纯图片 x0]」，
                    # 读文档的人会把自动作答误读成用户发了空图。
                    _tags = []
                    if msg.get("new_session"):
                        # 跨会话轮（issue #3357）：先关当前会话再开新会话（触发记忆 flush）
                        _tags.append("🔁 新会话")
                    if msg.get("auto_respond"):
                        _tags.append("🤖 按上一轮卡片作答")
                    if msg.get("auto_select"):
                        _tags.append("🤖 选第一个选项")
                    if msg.get("auto_fill"):
                        _tags.append("🤖 自动填表")
                    if msg.get("repeat_until"):
                        # repeat_until 轮也是「协议轮」：harness 每轮按"有卡答卡/被问验证码
                        # 就供码/否则发 fallback"作答，直到目标工具成功（issue #3538）。
                        # 此前无 text 且无上述标签 → 渲染成「你: (空)」，casebook 读不出
                        # 这轮在干什么（OR-021/CH-033/PR-016/PR-021 均此形态）。
                        _ru = msg["repeat_until"] or {}
                        _tags.append(
                            f"🔁 按目标工具重复直至成功：{_ru.get('tool_called', '?')}"
                            f"，最多 {_ru.get('max', '?')} 次")
                    if _imgs:
                        _tags.append(f"📷 附 {len(_imgs)} 图")
                    suffix = (" [" + " ".join(_tags) + "]") if _tags else ""
                    lines.append(f"你: {_t}{suffix}" if _t else f"你: {suffix.strip() or '(空)'}")
                else:
                    lines.append(f"你: {msg}")
            # `persona` 此前**完全不渲染**（issue #3968 ①）：用例上写着 `persona: mibao`
            # （单端标注）、`namespaces`（资源互斥清单），账本里却查不到 ⇒ 读 casebook 的人
            # （含 AI）看不到"这条是单端的 / 它和谁争同一资源"，据此讨论跨腿覆盖 = 结论必错。
            # 写法照 #3836 给 `pre_clean` 补渲染的先例（同一处、同一形态），不自创第二套结构。
            # 缺行 = YAML 未声明 = 双端（与 `filter_by_persona` 的缺省语义一致，不额外落字面量）。
            if c.get("persona"):
                _persona = _one_line(c["persona"])
                _leg = {"mibao": "单端 —— 仅生意管家腿跑，米宝腿跳过",
                        "xiaobu": "单端 —— 仅米宝腿跑，生意管家腿跳过"}.get(
                            _persona, "两腿都跑（非 mibao/xiaobu 的取值按缺省处理）")
                lines.append(f"端: {_persona}（{_leg}）")
            # 历史轮次（issue #5482）：与 `pre_clean` / `post_clean` 同因同形 —— 声明了
            # `pre_turns` 却看不见，读账本的人会把"前置构造的轮"读成"本用例被测的轮"
            # （轮次口径直接错位）。前缀用「历史:」，与「你:」（本用例自己的轮）分开。
            # ⚠️ `pre_turns` 的值与 `user_inputs` 同构（str / 控制轮 dict）⇒ 逐条一行，
            # 不能按字符迭代（#3968 的 `precondition` 散文形态踩过这个坑）。
            for _pt in _as_items(c.get("pre_turns")):
                lines.append(f"历史: {_one_line(_pt)}")
            for e in (c.get("expectations") or []):
                lines.append(f"期望: {exp_to_str(e)}")
            for d in (c.get("data_checks") or []):
                lines.append(f"数据: {d}")
            # `pre_clean` 此前**完全不渲染** ⇒ 账本上看不出"写类用例有没有自清理"，
            # 而这正是 #3794/#3800/#3833 反复踩的那一格（"清理防线空转"只能靠人读
            # summary JSON 的 `pre_clean` 字段才发现）。补上 ⇒ 前置动作在账本上可见。
            for pc in (c.get("pre_clean") or []):
                if isinstance(pc, dict):
                    _pc_type = str(pc.get("type") or "")
                    _pc_args = "、".join(f"{k}={v}" for k, v in pc.items() if k != "type")
                    lines.append(f"清理: {_pc_type}({_pc_args})" if _pc_args else f"清理: {_pc_type}")
                else:
                    lines.append(f"清理: {pc}")
            # `post_clean`（issue #4075）与上同因同形：账本上看不出"写方有没有声明复位"
            # ⇒ 那一格又成盲区（#3836 的 `pre_clean` 就是这么补的）。前缀用「复位:」
            # 而不是「清理:」—— 两者语义不同（清理是"扫干净"，复位是"改回种子值"），
            # 用同一个词会让账本读者分不清用例声明的是哪一侧。
            for pc in (c.get("post_clean") or []):
                if isinstance(pc, dict):
                    _pc_type = str(pc.get("type") or "")
                    _pc_args = "、".join(f"{k}={v}" for k, v in pc.items() if k != "type")
                    lines.append(f"复位: {_pc_type}({_pc_args})" if _pc_args else f"复位: {_pc_type}")
                else:
                    lines.append(f"复位: {pc}")
            # `precondition` / `preconditions`（issue #3968 ① 的同类实例，随本包一并补渲染）：
            # 前置断言此前同样不可见 —— 而"本用例只在那条前置成立时才可归因"正是读账本的人
            # 判读红绿的前提（与 #3836 的 `pre_clean` 同病灶：声明的运行期动作在账本上不可见）。
            for pc in _as_items(c.get("precondition")):
                if isinstance(pc, dict):
                    _pc_type = _one_line(pc.get("type") or "")
                    _pc_args = "、".join(f"{k}={_one_line(v)}" for k, v in pc.items() if k != "type")
                    lines.append(f"前置: {_pc_type}({_pc_args})" if _pc_args else f"前置: {_pc_type}")
                else:
                    lines.append(f"前置: {_one_line(pc)}")
            for pc in _as_items(c.get("preconditions")):
                # 散文前置（声明层，`_PRECONDITION_TYPES` 无此类型）与结构化前置分开印：
                # 同前缀会让读者分不清"runner 真会断言的前置"与"人读的前提说明"。
                lines.append(f"前置(散文): {_one_line(pc)}")
            # `namespaces`（全局命名空间声明 `<kind>:<值>`，issue #3781）此前同样不渲染：
            # 读账本的人看不出"这条与谁争同一资源"（两条用例键有交集 ⇒ runner 自动串行）
            # ⇒ 会把串行后的结果读成"覆盖不足"，或反过来（issue #3968 ① 的原始误判就是这个）。
            if c.get("namespaces"):
                lines.append("命名空间(同键互斥·自动串行): "
                             + "、".join(_one_line(n) for n in _as_items(c["namespaces"])))
            for ob in (c.get("order_before") or []):
                lines.append(f"时序: {ob}")
            for ft in (c.get("forbidden_text") or []):
                # dict 形态（issue #3833 的轮次作用域）必须印清楚，否则账本上只剩
                # `禁词: {'round': 2, 'any_of': [...]}` —— 读者看不出"哪一轮被禁"，
                # 而"禁在哪一轮"正是这次收紧的**全部信息量**。
                # 风格与下方 `全程禁用:` / `必须成功:` 一致。
                if isinstance(ft, dict):
                    _ft_scope = f"（第 {ft['round']} 轮）" if ft.get("round") else "（全程）"
                    _ft_words = ft.get("any_of") or ([ft["text"]] if ft.get("text") else [])
                    lines.append(f"禁词{_ft_scope}: {'、'.join(str(x) for x in _ft_words)}")
                else:
                    lines.append(f"禁词: {ft}")
            for fct in _as_items(c.get("forbidden_card_text")):
                # 卡面禁用文案（issue #3968 ① 同类：声明了的断言在账本上不可见 ⇒ 读者
                # 不知道这条还管着"卡里不许出现哪些字"）。
                lines.append(f"禁卡文: {_one_line(fct)}")
            for fi in (c.get("forbidden_interact") or []):
                # 负向按轮卡片约束（issue #3789）：读者必须看得见「哪一轮不许抽卡」——
                # 它是这条用例**判别性红路径的形状前提**（看不见就无从解释它为什么必须纯文本）。
                _fi_round = fi.get("round") if isinstance(fi, dict) else fi
                _fi_type = (fi or {}).get("type") if isinstance(fi, dict) else ""
                lines.append(f"禁卡轮: R{_fi_round}" + (f"({_one_line(_fi_type)})" if _fi_type else ""))
            for av in (c.get("arg_values") or []):
                # 入参值级断言（issue #3823 / 本 PR 接线）：账本上必须能读出"哪个参数必须等于什么"，
                # 否则它与 `required_args`（存在性）在读者眼里同形 —— 而两者的证据强度不同。
                _av_vals = "、".join(f"{k}={_one_line(v)}" for k, v in (av.get("values") or {}).items())
                _av_act = f"({av.get('action')})" if av.get("action") else ""
                lines.append(f"入参值: {av.get('tool')}{_av_act} {_av_vals}")
            for ftl in (c.get("forbidden_tools") or []):
                _ftl_tool = ftl if isinstance(ftl, str) else (ftl or {}).get("tool")
                _ftl_act = "" if isinstance(ftl, str) else ((ftl or {}).get("action") or "")
                lines.append(f"全程禁用: {_ftl_tool}({_ftl_act})" if _ftl_act
                             else f"全程禁用: {_ftl_tool}")
            for wt in (c.get("want_text") or []):
                lines.append(f"必须: {wt}")
            for ra in (c.get("required_args") or []):
                lines.append(f"必填: {ra.get('tool')}({ra.get('action', '')}) 字段 {', '.join(ra.get('fields') or [])}")
            for fa in (c.get("forbidden_args") or []):
                lines.append(f"禁参: {fa.get('tool')}({fa.get('action', '')}) 不得含 {', '.join(fa.get('fields') or [])}")
            for ms in (c.get("must_succeed") or []):
                _ms_tool = ms if isinstance(ms, str) else ms.get("tool")
                _ms_act = "" if isinstance(ms, str) else (ms.get("action") or "")
                # 读的是哪一面（issue #4097）：同一条用例可以**同时**声明 SSE 面条目与落库面
                # 条目 ⇒ 不加标记时账本上会出现两行逐字相同的「必须成功: X」，读者无从分辨
                # （账本是真值源，失真即误判）。缺省 `sse` 不标（存量行一字不变）。
                _ms_src = ("" if isinstance(ms, str) or ms.get("source") != "metadata"
                           else "（落库面 metadata.tool_results）")
                lines.append((f"必须成功: {_ms_tool}({_ms_act})" if _ms_act
                              else f"必须成功: {_ms_tool}") + _ms_src)
            for mf in (c.get("must_fail") or []):
                _mf_tool = mf if isinstance(mf, str) else mf.get("tool")
                _mf_act = "" if isinstance(mf, str) else (mf.get("action") or "")
                _mf_head = f"必须失败: {_mf_tool}({_mf_act})" if _mf_act else f"必须失败: {_mf_tool}"
                # `args` 值级作用域（issue #3689 / #3702）：只印 `工具(action)` 会让人读账本
                # （mibao-verification-cases.md）**看不到到底在匹配什么值** —— 账本失真。
                # 风格与同函数的 `必填: … 字段 …` / `禁参: … 不得含 …` 一致（限定词接在同行）。
                _mf_scope = ", ".join(
                    f"{k}={v}" for k, v in ((mf.get("args") or {}) if isinstance(mf, dict) else {}).items())
                # 具名拒绝理由（issue #9220）：不印出来，账本上「被拒」与「因缺权限被拒」同形 ——
                # 读者会把 HR-009 的判别力读高一级（值级 / 码级证据不得互相顶替，issue #3823）。
                _mf_code = (mf.get("error_code") or "") if isinstance(mf, dict) else ""
                _mf_line = f"{_mf_head} 值级作用域: {_mf_scope}" if _mf_scope else _mf_head
                lines.append(f"{_mf_line} 拒绝码: {_mf_code}" if _mf_code else _mf_line)
            for av in (c.get("amount_verify") or []):
                lines.append(f"金额: {av.get('tool', 'order_create')} 「{av.get('product_name', '')}」 → {'; '.join(av.get('checks') or [])}")
            for dv in (c.get("db_verify") or []):
                # 结构化核对器（无 checks 串，如 after_sales_ticket #3544）也要可读：
                # 否则 casebook 只剩 "fetch None → "，新断言在文档里完全不可见。
                _dv_parts = dv.get("checks")
                if not _dv_parts:
                    _dv_parts = [f"{k}={v}" for k, v in dv.items() if k != "fetch"]
                _dv_head = f" {dv['name']}" if dv.get("name") else ""
                lines.append(f"落库: {dv.get('fetch')}{_dv_head} → {'; '.join(map(str, _dv_parts))}")
            for ov in (c.get("output_verify") or []):
                # 产出侧断言（#3544：PP-006/PR-021 假绿升级用的就是它）此前未渲染 → 补齐；
                # action 一并渲染：多 action 工具的作用域是这条断言的关键信息（漏读会误判）
                _ov_exp = "; ".join(f"{k}=={v}" for k, v in (ov.get("expect") or {}).items())
                _ov_act = f"({ov['action']})" if ov.get("action") else ""
                lines.append(f"产出: {ov.get('tool')}{_ov_act} → {_ov_exp}")
            for ps in (c.get("post_session") or []):
                lines.append(f"会话后: {ps.get('fetch')}({ps.get('agent_type', 'xiaobu')}) → {'; '.join(ps.get('checks') or [])}")
            if c.get("auto_fill"):
                # 用例级载荷（issue #3804）：读 casebook 的人必须知道"顾客信息全场可用"，
                # 否则会以为载荷只挂在某几轮（旧形态的位置依赖正是红/绿由发卡时机决定的根因）
                _af = ", ".join(f"{k}={v}" for k, v in c["auto_fill"].items())
                lines.append(f"载荷(全场可用): {_af}")
            if c.get("skip_reason"):
                lines.append(f"跳过: {c['skip_reason']}")
            lines.append("```")
            if c.get("truths_ref"):
                lines.append(f"真值: {', '.join(c['truths_ref'])}")
            elif c.get("merge_log") and "缺口" in str(c.get("merge_log", "")):
                lines.append("真值: ⚠️ 缺口（见对应模板 ⚠️ 注释）")
            lines.append(f"溯源: {c.get('merge_log', '')} ｜ tags: {', '.join(c.get('tags') or [])}")
            lines.append("")

    # 覆盖统计
    from collections import Counter
    tier_cnt = Counter(c.get("tier", "normal") for c in cases)
    active = [c for c in cases if not c.get("skip_reason")]
    lines.append("---")
    lines.append("")
    lines.append("## 覆盖统计（生成）")
    lines.append("")
    lines.append(f"- 用例总数：{len(cases)}（活跃 {len(active)}，跳过 {len(cases) - len(active)}）")
    lines.append(f"- tier 分布：smoke {tier_cnt.get('smoke', 0)} / normal {tier_cnt.get('normal', 0)} / adversarial {tier_cnt.get('adversarial', 0)}")
    for domain in sorted(by_domain):
        lines.append(f"- {DOMAIN_TITLES.get(domain, domain)}：{len(by_domain[domain])}")
    gaps = [c for c in cases if not c.get("truths_ref")]
    if gaps:
        lines.append("")
        lines.append("### 真值缺口用例（truths_ref 为空，已在模板 ⚠️ 注释标注）")
        for c in gaps:
            lines.append(f"- {c['id']}: {c.get('title', '')}")
    lines.append("")
    return "\n".join(lines) + "\n"


def main(argv=None):
    p = argparse.ArgumentParser(description="case-contract 渲染器（YAML → eval_cases.py + casebook）")
    p.add_argument("--cases", required=True, help="用例库目录（cases/*.yml）")
    p.add_argument("--out-eval", required=True, help="eval_cases 包目录输出路径（目录，非 .py 文件）")
    p.add_argument("--out-md", required=True, help="mibao-verification-cases.md 输出路径")
    args = p.parse_args(argv)

    try:
        cases = load_case_dicts(args.cases)
    except _cases_yaml().CasesYamlError as e:
        # **fail-closed**（#5151）：渲染腿不许"照旧渲染成功" —— 那会让一份语法错误的用例源文件
        # 一路绿灯，而判据腿（严格 loader）整条抛错，报错还指向**错误的病因**（实测：报成
        # 「基线归零未删 9（阻塞）」并建议 `--regen-baseline`，照做会永久删掉 9 条合法豁免）。
        print(f"❌ 用例源文件的严格解析失败（渲染腿 fail-closed，#5151）：\n   {e}",
              file=sys.stderr)
        print("   ⇒ 修好该文件的 YAML 语法后重跑；**不要**绕过严格判定"
              "（宽松解析会让坏文件一路绿灯，再到判据腿上炸成别的问题）。", file=sys.stderr)
        return 1
    if not cases:
        print(f"❌ {args.cases} 下无用例文件", file=sys.stderr)
        return 1

    files = package_files(cases)
    out_dir = args.out_eval
    if out_dir.endswith(".py"):
        print(f"❌ `--out-eval` 的值现在是**包目录**（issue #8188 按域分包），不再接受 `.py` 文件路径："
              f"{out_dir}\n   正确形态：--out-eval tests/agent_eval/eval_cases（无 `.py` 后缀）",
              file=sys.stderr)
        return 2
    os.makedirs(out_dir, exist_ok=True)
    for name, text in files.items():
        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
            f.write(text)
    n_domain = len(files) - len(NON_DOMAIN_MODULES)
    print(f"✓ eval_cases/ → {out_dir}（{len(cases)} 条 / {len(files)} 个文件："
          f"{n_domain} 个域模块 + {len(NON_DOMAIN_MODULES)} 个包文件）")

    # 🔴 包目录里**多出来的** `.py` 不会被本次渲染覆盖（**有意不自动删**：自动删会把
    #    「有人手塞一份进生成物」这件事藏起来）。⇒ 出声；判据 / 新鲜度腿会把它们判红。
    extra = sorted(n for n in os.listdir(out_dir)
                   if n.endswith(".py") and n not in files)
    if extra:
        print(f"⚠️  {out_dir} 里有 {len(extra)} 个**未登记**的模块文件（本次渲染未产出，"
              f"**不会**被自动删除）：{extra}\n"
              f"   ⇒ 手工删掉它们（生成物目录不许手塞）；"
              f"新鲜度腿与包结构判据会把「未登记模块」判红。", file=sys.stderr)

    md = to_md(cases)
    with open(args.out_md, "w", encoding="utf-8") as f:
        f.write(md)
    print(f"✓ casebook → {args.out_md}（{len(cases)} 条）")

    # 自检：把刚写出的包**真的导入一次**（防渲染出语法错误 / 汇总顺序错）
    spec = importlib.util.spec_from_file_location(
        "_generated_eval_cases", os.path.join(out_dir, "__init__.py"),
        submodule_search_locations=[out_dir])
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    # 自检导入**不落 `__pycache__`**：生成物目录是要提交的，落字节码会脏工作区
    prev_bytecode = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(mod)
        assert len(mod.ALL_CASES) == len(cases), "ALL_CASES 数量与源不一致"
        assert [c.id for c in mod.ALL_CASES] == [c.get("id", "") for c in cases], \
            "ALL_CASES 顺序与源不一致（包顶层汇总顺序错了）"
        assert mod.get_smoke_cases() and mod.get_adversarial_cases(), "冒烟/对抗子集为空"
        print(f"✓ 生成物自检通过（ALL_CASES={len(mod.ALL_CASES)}；顺序与 cases/*.yml 逐位一致）")
    finally:
        sys.dont_write_bytecode = prev_bytecode
        sys.modules.pop(spec.name, None)
    return 0


if __name__ == "__main__":
    sys.exit(main())
