# case_ids: DF-007, OR-001
"""RBAC v2（issue #10023）旧码兼容表 —— 中性模块（零第三方依赖）的单测。"""

from app.permission_aliases import LEGACY_PERMISSION_ALIASES, permission_granted


def test_wildcard_and_exact():
    assert permission_granted(["*"], "order:manage") is True
    assert permission_granted(["order:view"], "order:view") is True
    assert permission_granted(["product:list"], "order:view") is False
    assert permission_granted([], "order:view") is False
    assert permission_granted(None, "order:view") is False


def test_new_code_accepts_legacy_codes():
    # order:view 认旧读码
    assert permission_granted(["order:list"], "order:view") is True
    assert permission_granted(["order:detail"], "order:view") is True
    # order:manage 认旧写码
    assert permission_granted(["order:create"], "order:manage") is True
    assert permission_granted(["order:update"], "order:manage") is True
    assert permission_granted(["order:refund"], "order:manage") is True
    # 别的模块不互相放行
    assert permission_granted(["product:list"], "order:manage") is False


def test_action_level_legacy_accepts_manage():
    # 退款 action 级复检仍要 order:refund；新账号只有 order:manage 时经别名放行
    assert permission_granted(["order:manage"], "order:refund") is True
    assert permission_granted(["order:manage"], "order:update") is True
    assert permission_granted(["order:manage"], "order:create") is True
    # 旧码不得互相冒充（create-only 不能退款）
    assert permission_granted(["order:create"], "order:refund") is False


def test_alias_table_shape():
    assert LEGACY_PERMISSION_ALIASES["order:view"] == ("order:list", "order:detail", "order:manage")
    assert set(LEGACY_PERMISSION_ALIASES["order:manage"]) == {
        "order:create", "order:update", "order:refund"
    }
