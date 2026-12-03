# case_ids: AG-015
"""B 端口径在线捕获（issue #9516；总账 #9515）—— 落 draft / 闸门 / 不阻塞对话。

判据（全部确定性、零 LLM）：
1. 一条纠正消息 ⇒ 恰好 1 条 `draft`（来源会话 / 轮次 / 条件齐备）；
2. 闲聊 / PII / 报价 / C 端（xiaobu）⇒ 0 条；
3. 捕获异常只留日志，绝不冒泡到 SSE 主流程；
4. 写面状态只能是 draft（捕获层没有 activate 路径）；
5. SSE 发送路径真的接上了 `schedule_capture`（删接线即红）。
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from app.playbook import capture as capture_mod

CORRECTION = "不对，我们按整卷算"
REPO_ROOT = Path(__file__).resolve().parents[3]


# ── 假会话（与 tests/test_ingest.py 同形：只记录 SQL / 参数）──────────────────


class Row(dict):
    @property
    def _mapping(self):
        return self


class FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return list(self._rows)


class FakeSession:
    """最小假会话：`session_messages` 计数 + `playbooks` 既有行 + `sessions` 员工映射。"""

    def __init__(self, existing=None, user_turns=2, employees=None):
        self.existing = list(existing or [])
        self.user_turns = user_turns
        self.employees = dict(employees or {})
        self.calls = []
        self.commits = 0

    async def execute(self, sql, params=None):
        text = str(sql)
        self.calls.append((text, dict(params or {})))
        if "session_messages" in text:
            return FakeResult([Row(cnt=self.user_turns)])
        if "FROM sessions" in text:
            wanted = list((params or {}).get("session_ids") or [])
            return FakeResult(
                [Row(session_id=sid, employee_id=self.employees[sid]) for sid in wanted if sid in self.employees]
            )
        if text.strip().upper().startswith("SELECT"):
            return FakeResult(self.existing)
        return FakeResult([])

    async def commit(self):
        self.commits += 1

    def statements(self, prefix):
        return [(sql, params) for sql, params in self.calls if sql.strip().upper().startswith(prefix.upper())]


# ── 判据 2：纠正 ⇒ 恰好 1 条 draft（来源 / 轮次 / 状态）───────────────────────


@pytest.mark.asyncio
async def test_correction_yields_exactly_one_draft_card():
    db = FakeSession(user_turns=2)
    result = await capture_mod.capture_message(db, tenant_id=1, session_id="sess-1", text=CORRECTION)
    assert result["captured"] is True
    assert result["inserted"] == 1
    inserts = db.statements("INSERT")
    assert len(inserts) == 1
    sql, params = inserts[0]
    assert "playbooks" in sql
    assert "'draft'" in " ".join(sql.split())
    assert params["state"] == "draft"
    assert params["tenant_id"] == 1
    assert params["source_session_id"] == "sess-1"
    assert params["source_turn"] == 2
    assert params["correct_text"] == "我们按整卷算"
    # 关键词抽取（ingest 的唯一实现）会把「我们按」剥掉、取最长中文片段 ⇒ 触发词 = 整卷
    assert json.loads(params["trigger_json"])["value"] == "整卷"


def json_compact(raw):
    import json

    return json.dumps(json.loads(raw), ensure_ascii=False, separators=(",", ":"))


# ── 判据 3：噪声 / PII / 报价 / C 端 ⇒ 0 条 ──────────────────────────────────


@pytest.mark.asyncio
async def test_chitchat_writes_nothing():
    db = FakeSession()
    result = await capture_mod.capture_message(db, tenant_id=1, session_id="sess-1", text="你好呀")
    assert result["captured"] is False
    assert db.statements("INSERT") == []


@pytest.mark.asyncio
async def test_pii_message_is_rejected_by_the_existing_gate():
    db = FakeSession()
    result = await capture_mod.capture_message(
        db, tenant_id=1, session_id="sess-1", text="不对，我的手机号是13800138000"
    )
    assert result["captured"] is False
    assert db.statements("INSERT") == []
    assert result["skipped"] == 1


def test_schedule_capture_gates_c_end_and_disabled_flag(monkeypatch):
    import app.playbook.capture as mod

    calls = []
    monkeypatch.setattr(mod, "capture_message_async", _recorder(calls))
    assert mod.schedule_capture(tenant_id=1, session_id="s", text=CORRECTION, agent_type="xiaobu") is False
    monkeypatch.setattr(mod.settings, "PLAYBOOK_CAPTURE_ENABLED", False)
    assert mod.schedule_capture(tenant_id=1, session_id="s", text=CORRECTION, agent_type="mibao") is False
    monkeypatch.setattr(mod.settings, "PLAYBOOK_CAPTURE_ENABLED", True)
    assert mod.schedule_capture(tenant_id=1, session_id="s", text="你好", agent_type="mibao") is False
    assert calls == []


def _recorder(sink):
    async def _fake(**kwargs):
        sink.append(kwargs)

    return _fake


@pytest.mark.asyncio
async def test_schedule_capture_creates_a_task_for_a_real_signal(monkeypatch):
    import app.playbook.capture as mod

    seen = asyncio.Event()

    async def _fake(**kwargs):
        seen.set()

    monkeypatch.setattr(mod, "capture_message_async", _fake)
    assert mod.schedule_capture(tenant_id=1, session_id="s", text=CORRECTION, agent_type="mibao") is True
    await asyncio.wait_for(seen.wait(), timeout=1)


# ── 判据 4：异常绝不冒泡（对话主流程优先）────────────────────────────────────


@pytest.mark.asyncio
async def test_capture_failure_never_bubbles_up(monkeypatch):
    import app.playbook.capture as mod

    async def _boom(*args, **kwargs):
        raise RuntimeError("db down")

    monkeypatch.setattr(mod, "capture_message", _boom)
    # 不抛 = 通过（调用点在 SSE 生成器里；抛出去会把「学习」变成「这轮对话失败」）
    await mod.capture_message_async(tenant_id=1, session_id="s", text=CORRECTION)


# ── 判据 5：draft 不进 prompt（复用读面，不另写一份过滤）─────────────────────


def test_capture_writes_only_draft_state():
    """写面状态只能是 draft：INSERT 语句里硬编码 `'draft'`，参数里没有别的状态入口。"""
    source = (REPO_ROOT / "backend/ai-agent-service/app/playbook/capture.py").read_text(encoding="utf-8")
    assert "STATE_ACTIVE" not in source
    assert "'active'" not in source
    # 真正的状态闸门在 ingest（硬编码 draft）；这里只保证捕获层没有第二条写面
    assert "ingest(" in source


def test_send_path_wires_the_capture():
    """接线守卫（AST）：捕获必须挂在 SSE 路径**已调用**的轮次收口助手上。

    `chat.py` 是被 LOC 棘轮冻结的文件（#9516 首版把钩子直接写进去 ⇒ +14 行，CI 红）
    ⇒ 钩子落在 `chat_profiles.py::_extract_memories_async`（每轮都会调、参数齐全）。
    判据两段：
    ① 助手里有 `schedule_capture` 的 import + Call + 四个关键字；
    ② `chat.py` 真调用了这个助手（否则钩子永远不执行）。

    删掉任一段 ⇒ 本判据红。语义闸门（xiaobu / 关闭 / 闲聊）由上面的单测覆盖。
    """
    import ast

    profiles = ast.parse(
        (REPO_ROOT / "backend/ai-agent-service/app/api/chat_profiles.py").read_text(encoding="utf-8")
    )
    imported = [
        node
        for node in ast.walk(profiles)
        if isinstance(node, ast.ImportFrom)
        and node.module == "app.playbook.capture"
        and any(alias.name == "schedule_capture" for alias in node.names)
    ]
    assert imported, "chat_profiles.py 没有 import schedule_capture（接线被删）"
    calls = [
        node
        for node in ast.walk(profiles)
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "schedule_capture"
    ]
    assert calls, "chat_profiles.py 没有调用 schedule_capture（接线被删）"
    keywords = {kw.arg for call in calls for kw in call.keywords}
    assert {"tenant_id", "session_id", "text", "agent_type"} <= keywords

    chat = ast.parse((REPO_ROOT / "backend/ai-agent-service/app/api/chat.py").read_text(encoding="utf-8"))
    helper_calls = [
        node
        for node in ast.walk(chat)
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "_extract_memories_async"
    ]
    assert helper_calls, "chat.py 没有调用 _extract_memories_async —— 钩子永远不会执行"
