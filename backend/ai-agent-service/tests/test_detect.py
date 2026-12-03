# case_ids: AG-015
"""B 端口径在线捕获（issue #9516；总账 #9515）—— 检测 / 去噪 / 与离线规则 parity。

运行镜像不含 `scripts/`（Dockerfile 只 COPY 本服务目录）⇒ 在线侧必须自带一份规则；
「同源」由本文件的 parity 判据机械守住（改一侧不改另一侧 ⇒ 红）。
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

from app.playbook import detect as detect_mod

REPO_ROOT = Path(__file__).resolve().parents[3]
P1A_PATH = REPO_ROOT / "scripts" / "distill_agent_sessions.py"
CORRECTION = "不对，我们按整卷算"


def _p1a():
    """加载真实的离线抽取器（不发包、不复制规则）。"""
    spec = importlib.util.spec_from_file_location("distill_agent_sessions", P1A_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


# ── 判据 1：检测 + 去噪 ─────────────────────────────────────────────────────


def test_correction_is_detected_and_trigger_word_is_stripped():
    hit = detect_mod.detect(CORRECTION)
    assert hit is not None and hit["category"] == "纠正"
    # 口径正解不该带「不对，」这种噪声（它会原样进全企业 prompt）
    assert detect_mod.normalize_correction(CORRECTION) == "我们按整卷算"


def test_chitchat_is_not_a_signal():
    for text in ("你好呀", "谢谢", "这款窗帘有货吗"):
        assert detect_mod.detect(text) is None, text


def test_rules_are_byte_parity_with_offline_distiller():
    """在线规则 ↔ 离线抽取器：(category, label, pattern) 逐条相等（改一侧即红）。"""
    script = _p1a()
    online = [(category, label, pattern.pattern) for category, label, pattern in detect_mod.RULES]
    offline = [(category, label, pattern.pattern) for category, label, pattern in script.RULES]
    assert online == offline
    # 行为同构：同一批样本两侧的「是否命中」必须一致（不只是常量相等）
    for text in (CORRECTION, "记住，我们家按米算", "除非客户要零裁", "你好", ""):
        assert bool(detect_mod.detect(text)) == bool(script._category_hits(text)), text


