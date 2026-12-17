"""RBAC v2（issue #10023）权限码的旧码兼容表 —— **零第三方依赖**的中性模块。

为什么单独成文件：`app/context/menu_navigator.py`（CI helper 最小环境里会被导入）与
`app/tools/base.py`（依赖 pydantic）都要用同一份别名表 —— 直接 import base 会把 pydantic
拖进最小环境（CI helper job 无 pydantic ⇒ 全部 menu_navigator 判据 ModuleNotFoundError）。
"""
from __future__ import annotations

from typing import Any

#: 新码 → 旧码（存量员工权限快照是旧码，不重写）
LEGACY_PERMISSION_ALIASES: dict[str, tuple[str, ...]] = {
    "order:view": ("order:list", "order:detail", "order:manage"),
    "order:manage": ("order:create", "order:update", "order:refund"),
    # 反向：细粒度动作码（如 order_manage 的 refund 复检）对持两态写码的新账号也放行
    "order:create": ("order:manage",),
    "order:update": ("order:manage",),
    "order:refund": ("order:manage",),
}


def permission_granted(permissions: Any, code: str) -> bool:
    """是否持有 `code`（含 `*` 通配与旧码别名）—— 工具层所有权限判定共用这一份。"""
    perms = set(permissions or [])
    if "*" in perms or code in perms:
        return True
    return any(alias in perms for alias in LEGACY_PERMISSION_ALIASES.get(code, ()))
