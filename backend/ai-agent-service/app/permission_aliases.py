"""RBAC v2（issue #10023）权限码的旧码兼容表 —— **零第三方依赖**的中性模块。

为什么单独成文件：`app/context/menu_navigator.py`（CI helper 最小环境里会被导入）与
`app/tools/base.py`（依赖 pydantic）都要用同一份别名表 —— 直接 import base 会把 pydantic
拖进最小环境（CI helper job 无 pydantic ⇒ 全部 menu_navigator 判据 ModuleNotFoundError）。
"""
from __future__ import annotations

from typing import Any

#: 新码 → 旧码（存量员工权限快照是旧码，不重写）
LEGACY_PERMISSION_ALIASES: dict = {
    "after_sales:manage": ("order:refund",),
    "after_sales:view": ("after_sales:manage",),
    "agent:session": ("agent:session:view", "agent:session:manage",),
    "agent:session:view": ("agent:session", "agent:session:manage",),
    "customer:create": ("customer:manage",),
    "customer:manage": ("customer:create",),
    "customer:view": ("customer:manage",),
    "employee:create": ("employee:manage",),
    "employee:list": ("employee:view", "employee:manage",),
    "employee:manage": ("employee:create",),
    "employee:view": ("employee:list", "employee:manage",),
    "finance:create": ("finance:manage",),
    "finance:manage": ("finance:create",),
    "finance:view": ("finance:manage",),
    "inbound:create": ("inbound:manage",),
    "inbound:manage": ("inbound:create",),
    "inbound:view": ("inbound:manage",),
    "order:create": ("order:manage",),
    "order:manage": ("order:create", "order:update", "order:refund",),
    "order:refund": ("order:manage",),
    "order:update": ("order:manage",),
    "order:view": ("order:list", "order:detail", "order:manage",),
    "processing:manage": ("processing:update",),
    "processing:update": ("processing:manage",),
    "processing:view": ("processing:manage",),
    "product:category": ("product:manage",),
    "product:category:view": ("product:view", "product:list", "product:manage",),
    "product:create": ("product:manage",),
    "product:list": ("product:view", "product:category:view", "product:manage",),
    "product:manage": ("product:create", "product:category",),
    "product:view": ("product:list", "product:category:view", "product:manage",),
    "production:execute": ("production:manage",),
    "production:manage": ("production:execute",),
    "production:view": ("production:manage",),
}


def permission_granted(permissions: Any, code: str) -> bool:
    """是否持有 `code`（含 `*` 通配与旧码别名）—— 工具层所有权限判定共用这一份。"""
    perms = set(permissions or [])
    if "*" in perms or code in perms:
        return True
    return any(alias in perms for alias in LEGACY_PERMISSION_ALIASES.get(code, ()))
