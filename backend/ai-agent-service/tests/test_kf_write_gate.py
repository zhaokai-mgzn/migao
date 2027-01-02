# case_ids: KF-020
"""KF（微信客服）通道写工具准入闸（issue #9706）。

C 端 skill 只绑三个写工具，但工具层原来没有「通道」维度：`ToolContext` 不带 `identity_type`
⇒ 任何被误绑进 C 端 skill 的写工具都能执行。本判据锁四件事：

1. KF + 非白名单写工具 ⇒ 拒绝（纵深防御，不靠 skill 自觉）；
2. KF + 白名单写工具（order_create / aftersale_create）⇒ 放行；
3. KF + 只读工具 ⇒ 放行（查询不受限）；
4. 非 KF 通道 ⇒ 行为不变；`identity_type` 从 AgentContext / AgentState 透传到 ToolContext。
"""
from app.graph.skills.base_skill import build_tool_context
from app.tools.base import (
    KF_WRITE_ALLOWLIST,
    BaseTool,
    ToolContext,
)


class _FakeWriteTool(BaseTool):
    name = "product_update"
    description = "测试用：非 C 端写工具"
    read_only = False
    allowed_roles = ["*"]

    async def execute(self, context, **kwargs):  # pragma: no cover - 本判据不执行
        return None


class _OrderCreateTool(BaseTool):
    name = "order_create"
    description = "测试用：C 端建单（白名单）"
    read_only = False
    allowed_roles = ["customer"]

    async def execute(self, context, **kwargs):  # pragma: no cover
        return None


class _ReadOnlyTool(BaseTool):
    name = "product_update"
    description = "测试用：只读工具（名字与写工具相同，靠 read_only 区分）"
    read_only = True
    allowed_roles = ["*"]

    async def execute(self, context, **kwargs):  # pragma: no cover
        return None


def _ctx(identity_type: str) -> ToolContext:
    return ToolContext(tenant_id=1, user_id="u-1", role="customer", identity_type=identity_type)


def test_kf_blocks_non_allowlisted_write():
    assert _FakeWriteTool().check_permission(_ctx("wechat_kf")) is False


def test_kf_allows_allowlisted_write():
    assert _OrderCreateTool().check_permission(_ctx("wechat_kf")) is True


def test_kf_allows_readonly_tool():
    assert _ReadOnlyTool().check_permission(_ctx("wechat_kf")) is True


def test_non_kf_write_unaffected():
    assert _FakeWriteTool().check_permission(_ctx("wechat_mini")) is True


def test_allowlist_is_exactly_the_c_end_writes():
    # 2026-12-08 用户裁定「顾客下单后不能取消，取消走售后转人工」⇒ 取消工具退出 KF 白名单。
    assert KF_WRITE_ALLOWLIST == {
        "order_create",
        "aftersale_create",
        # 2027-01-02（issue #11079）：客户侧 AI 记忆管理页撤掉 ⇒ 个保法删除权的对话式出口
        # （清空本人 + 当前端记忆）必须在 KF 通道可用。
        "memory_manage",
    }


def test_build_tool_context_carries_identity_type():
    state = {
        "tenant_id": 1,
        "user_id": 1,
        "session_id": "s-1",
        "role": "customer",
        "permissions": [],
        "identity_type": "wechat_kf",
    }
    assert build_tool_context(state).identity_type == "wechat_kf"


def test_agent_context_to_tool_context_carries_identity_type():
    from app.agents.customer_service_agent import AgentContext

    ctx = AgentContext(user_id="u-1", tenant_id=1, session_id="s-1", identity_type="wechat_kf")
    assert ctx.to_tool_context().identity_type == "wechat_kf"
