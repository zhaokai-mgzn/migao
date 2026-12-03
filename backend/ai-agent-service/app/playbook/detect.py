"""确定性「纠正 / 口径」信号检测（issue #9516，总账 #9515）。

## 为什么在线侧自带一份规则，而不是 import 离线脚本

离线抽取器 `scripts/distill_agent_sessions.py` 是**仓根脚本**，运行镜像 `backend/ai-agent-service`
的 Dockerfile 只 `COPY . .` 本目录 ⇒ 生产容器里**没有** `scripts/`。所以在线侧必须有自己的一份。

「同源」不靠自觉：`tests/test_playbook_capture.py::test_rules_are_byte_parity_with_offline_distiller`
逐条比对 (category, label, pattern)，**改一侧不改另一侧当场红**。这是本仓「两份实现 + 对账判据」的既有形态
（同 Java/Python 的条件语言对账）。

## 边界

- 纯标准库、零 LLM、零 IO；
- 只回答「这句话像不像在教口径」，**不**决定要不要落卡（落卡闸门在 `ingest`：PII / 报价 / 关键词）；
- 例外类（「除非…」）**不产卡**（`ingest.CARD_CATEGORIES` 只有纠正 / 口径；例外需要父卡做反例）。
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

#: 分类优先级：一条消息至多一条候选。纠正信号最强（说明上一轮答错了）。
CATEGORY_ORDER = ("纠正", "口径", "例外")

#: 抽取规则。每条 = (category, label, compiled regex)。与离线脚本逐条相等（parity 判据）。
RULES: Tuple[Tuple[str, str, "re.Pattern[str]"], ...] = (
    ("纠正", "不对", re.compile(r"不对(?!起)")),
    ("纠正", "不是这样", re.compile(r"(?<!是)不是这样")),
    ("纠正", "错了", re.compile(r"错了")),
    ("纠正", "应该是", re.compile(r"应该是")),
    ("纠正", "不是", re.compile(r"(?<!是)不是(?!这样)")),
    ("口径", "我们按", re.compile(r"我们按")),
    ("口径", "我们家", re.compile(r"我们家")),
    ("口径", "记住", re.compile(r"记住")),
    ("口径", "以后都", re.compile(r"以后都")),
    ("口径", "统一按", re.compile(r"统一按")),
    ("口径", "一律", re.compile(r"一律")),
    ("例外", "除非", re.compile(r"除非")),
    ("例外", "特殊情况", re.compile(r"特殊情况")),
    ("例外", "如果…就", re.compile(r"如果[^。！？\n]{0,40}?就")),
)

#: 启发式排序分（与离线脚本同值；不是概率）。
#: 用**位置**而不是中文 key 映射表 —— R5 守卫禁止新增「中文 key 的映射表」
#: （`tests/unit_ci_workflows/test_tool_input_contract_guards.py`：基线只许缩短）。
BASE_CONFIDENCE_BY_ORDER = (0.8, 0.7, 0.6)

#: 句首纠正标记（去掉它们，口径正文才是「规则」而不是「抱怨」）。
#: 只剥**句首**：句中出现的「不对」可能是规则内容的一部分，不能动。
_LEADING_CORRECTION = re.compile(r"^\s*(?:不是这样|不对(?!起)|应该是|错了|不是)[\s，,、：:；;]*")

#: 去噪后至少要有这么多字，否则它只是「不对」这种没有内容的纠正 ⇒ 不产卡。
MIN_RULE_CHARS = 4


def _hits(text: str) -> List[Tuple[str, str]]:
    """→ 按优先级去重后的命中列表 `[(category, label)]`（每类至多一条）。"""
    hits: List[Tuple[str, str]] = []
    seen: set = set()
    for category in CATEGORY_ORDER:
        for rule_category, label, pattern in RULES:
            if rule_category != category or category in seen:
                continue
            if pattern.search(text) is not None:
                hits.append((category, label))
                seen.add(category)
    return hits


def detect(text: Any) -> Optional[Dict[str, Any]]:
    """→ `{"category", "label", "confidence", "reason"}`；无命中 ⇒ None。"""
    if not isinstance(text, str) or not text.strip():
        return None
    hits = _hits(text)
    if not hits:
        return None
    category, label = hits[0]
    return {
        "category": category,
        "label": label,
        "confidence": BASE_CONFIDENCE_BY_ORDER[CATEGORY_ORDER.index(category)],
        "reason": f"{category}:{label}",
    }


def normalize_correction(text: str) -> str:
    """剥掉句首纠正标记 + 折叠空白；少于 `MIN_RULE_CHARS` ⇒ 空串（调用方不产卡）。"""
    if not isinstance(text, str):
        return ""
    cleaned = re.sub(r"\s+", " ", _LEADING_CORRECTION.sub("", text)).strip()
    return cleaned if len(cleaned) >= MIN_RULE_CHARS else ""


def normalize_statement(text: str) -> str:
    """口径类不做句首剥离（「我们按整卷算」本身就是规则），只折叠空白。"""
    if not isinstance(text, str):
        return ""
    cleaned = re.sub(r"\s+", " ", text).strip()
    return cleaned if len(cleaned) >= MIN_RULE_CHARS else ""
