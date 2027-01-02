"""
前置校验工具 — 在调用 admin-api 写操作前验证参数完整性

将 422 错误转化为 LLM 可理解的结构化提示。
不调用任何外部 API，纯本地校验。
"""
from typing import Any, Dict, List, Optional
from loguru import logger

from app.constants.order_status import AGENT_ORDER_STATUSES
from app.tools.base import BaseTool, ToolContext, ToolResult, permission_denied
from app.tools.registry import get_tool_scope


# ── 各工具的参数校验规则 ──

_VALIDATION_RULES: Dict[str, Dict[str, Any]] = {
    "product_manage": {
        "create": {
            "required": ["name", "price", "category_id"],
            "name": {"type": str, "min_len": 1, "label": "商品名称"},
            "price": {"type": (int, float), "min": 0, "label": "价格"},
            # 类型放宽到 (int, float)：库存列 = NUMERIC(12,1)（issue #5063 / #5150）⇒ 1 位小数是
            # **合法**输入；旧规则 `int` 会把 `60.5` 判成「类型错误」并拦在写之前（工具层的精度
            # 判定根本没机会跑）。小数位上限**不**在这里判：精度拒绝的唯一落点是
            # `product_manage._create_product` / `_update_product`
            # （此处只做「结构上能否被消费」的闸门，与 `BaseTool` 的宽松口径一致）。
            "stock_quantity": {"type": (int, float), "min": 0, "label": "库存数量"},
            "category_id": {"type": str, "label": "分类ID"},
            "description": {"type": str, "label": "描述"},
            "status": {"type": str, "label": "商品状态(on_sale/off_sale)"},
        },
        "update": {
            "required": ["product_id"],
            "product_id": {"type": str, "min_len": 1, "label": "商品ID"},
        },
        # issue #4011 A4：此前无规则 ⇒ skipped 假绿（上下架是**面向顾客可见性**的写操作）。
        # required/枚举按工具实现 `_toggle_status` 与 `VALID_PRODUCT_STATUSES`：on_sale/off_sale
        # （draft/under_review 是后台人工流程，Agent 无权限，issue #3686）。
        "toggle_status": {
            "required": ["product_id", "status"],
            "status": {"type": str, "enum": ["on_sale", "off_sale"], "label": "商品状态"},
        },
    },
    "order_create": {
        "create": {
            "required": ["customer_name", "customer_phone", "items"],
            "customer_name": {"type": str, "min_len": 1, "label": "客户姓名"},
            "customer_phone": {"type": str, "min_len": 1, "label": "客户电话（11位手机号）"},
            "items": {"type": list, "min_len": 1, "label": "商品明细"},
            "customer_address": {"type": str, "label": "收货地址"},
            "remark": {"type": str, "label": "备注"},
        },
    },
    # ⚠️ 2026-12-08 用户裁定「顾客下单后不能取消，取消走售后转人工」⇒ `customer_order_cancel`
    # 不再绑任何 C 端 skill（模型不可达）⇒ 同步移除它的校验规则：
    # 留着会形成「validate_input 能校验一个本 skill 执行不了的写工具」的死角（A5 判据红）。
    # 工具类与注册表条目保留（B 端/历史不受影响），但**没有 skill 绑定** ⇒ 不需要预校验面。
    "order_manage": {
        # 三个此前无规则的 action（issue #3566 核查）：闸门走「该操作无预定义规则」分支，
# 改前**直接放行**（连 order_id 都不校验——其中 confirm_payment 是**资金动作**）；
# issue #4011 A4 起该分支已改为 fail-closed，规则仍必须补齐（否则模型拿不到闸门保护）。
        # 真实契约在 Service 分支里（`OrderService.java:1585-1629`），工具统一 PATCH
        # `/api/admin/agent/orders/{id}`（`order_manage.py:128`）。
        "update_status": {
            "required": ["order_id", "status"],
            "order_id": {"type": str, "min_len": 1, "label": "订单ID或订单号"},
            # 状态集 = `OrderService.java:79-86` STATUS_TRANSITIONS（key ∪ 目标值），
            # 非法值/非法流转由 Service 拒（`:507-521`），闸门先拦非法取值
            "status": {
                "type": str,
                "min_len": 1,
                "label": "订单新状态（pending/confirmed/producing/shipped/completed/cancelled）",
                "enum": list(AGENT_ORDER_STATUSES),
            },
        },
        "update_logistics": {
            "required": ["order_id", "logistics_company", "tracking_number"],
            "order_id": {"type": str, "min_len": 1, "label": "订单ID或订单号"},
            "logistics_company": {"type": str, "min_len": 1, "label": "快递公司"},
            "tracking_number": {"type": str, "min_len": 1, "label": "运单号"},
            # 物流类型（issue #8080）：可选字段，但**给了就必须是登记值** —— 闸门比工具 schema 硬
            # （schema 只约束模型，闸门拦的是「模型被诱导写了中文/别名」那种越界取值，避免脏值落库）。
            # 不传 = 本次没说这件事（服务端不覆盖），故**不在 required 里**。
            "logistics_type": {
                "type": str,
                "label": "物流类型（express 快递 / logistics 物流专线）",
                "enum": ["express", "logistics"],
            },
        },
        "confirm_payment": {
            "required": ["order_id"],
            "order_id": {"type": str, "min_len": 1, "label": "订单ID或订单号"},
        },
        "cancel": {
            "required": ["order_id"],
            "order_id": {"type": str, "min_len": 1, "label": "订单ID或订单号"},
            "cancel_reason": {"type": str, "label": "取消原因（可选）"},
        },
        "refund": {
            "required": ["order_id"],
            "order_id": {"type": str, "min_len": 1, "label": "订单ID或订单号"},
            # 退款额可选（缺省全额，`OrderService.java:1123`），但显式传 0 必被拒
            # （`:1125-1135`：负数拒、累计封顶后 <=0 → 「已全额退款，无需重复退款」）
            "refund_amount": {
                "type": (int, float),
                "min": 0.01,
                "label": "退款金额（元，可选；不传=全额退款）",
            },
            "refund_reason": {"type": str, "label": "退款原因（可选）"},
        },
    },
    # 加工单工具的闸门规则按 issue #4196 恢复（#3917 下线期间删除：工具不可达 ⇒ 规则永不命中
    # = 死键）。工具已重新注册 ⇒ 必须有规则（F6 不变式 test_validation_rules_invariants.py
    # ::test_every_write_action_is_deterministically_gated：已登记可写 ⇒ 必须有规则）。
    "processing_order_generate": {
        "generate": {
            "required": ["order_ids"],
            "order_ids": {"type": list, "label": "订单ID/订单号列表（批量，≤100）"},
        },
    },
    "processing_order_update": {
        "issue": {
            "required": ["id"],
            "id": {"type": str, "min_len": 1, "label": "加工单号/订单号/UUID"},
            "processor": {"type": str, "label": "加工方（可选）"},
            "expected_delivery_date": {"type": str, "label": "交期 yyyy-MM-dd（可选，手工填写）"},
        },
        "start": {
            "required": ["id"],
            "id": {"type": str, "min_len": 1, "label": "加工单号/订单号/UUID"},
        },
        "complete": {
            "required": ["id"],
            "id": {"type": str, "min_len": 1, "label": "加工单号/订单号/UUID"},
        },
        "cancel": {
            "required": ["id", "reason"],
            "id": {"type": str, "min_len": 1, "label": "加工单号/订单号/UUID"},
            "reason": {"type": str, "min_len": 1, "label": "取消原因（必填，联动订单回退）"},
        },
    },
    "inventory_manage": {
        "adjust": {
            "required": ["product_id", "adjustment", "reason"],
            "product_id": {"type": str, "min_len": 1, "label": "商品ID"},
            # nonzero：adjustment=0 被 Service 拒（`ProductService.java:1716-1718`
            # 「调整量 adjustment 不能为空或 0」）→ 闸门必须同样拦下（issue #3566 核查）
            # 类型放宽到 (int, float)：库存列 = NUMERIC(12,1)（issue #5063）⇒ 1 位小数是**合法**输入；
            # 旧规则 `int` 会把 `60.5` 判成「类型错误」并拦在写之前（工具层的精度判定根本没机会跑）。
            # 小数位上限**不**在这里判：精度拒绝的唯一落点是 `inventory_manage._adjust_inventory`
            # （此处只做「结构上能否被消费」的闸门，与 `BaseTool` 的宽松口径一致）。
            "adjustment": {"type": (int, float), "nonzero": True, "label": "调整数量（正数增加，负数减少，不能为0）"},
            "reason": {"type": str, "min_len": 1, "label": "调整原因"},
        },
    },
    "after_sales_manage": {
        "create": {
            "required": ["ticket_type", "order_id", "reason"],
            "ticket_type": {"type": str, "min_len": 1, "label": "工单类型(退款/换货/维修/投诉/其他; 传值 refund/exchange/repair/complaint/other)"},
            "order_id": {"type": str, "min_len": 1, "label": "关联订单ID"},
            "reason": {"type": str, "min_len": 1, "label": "原因说明"},
            "description": {"type": str, "label": "详细描述"},
            "images": {"type": list, "label": "凭证图片URL列表"},
            "priority": {"type": str, "label": "优先级(普通/紧急/严重; 传值 normal/urgent/critical)"},
            "refund_amount": {"type": (int, float), "min": 0, "label": "退款金额"},
        },
        # issue #4011 A4（本次全量审计补出的同族缺口，issue 正文未列）：
        # `update_status` 是工单状态变更（对顾客可见的写），此前同样无规则 ⇒ skipped 假绿。
        # required/枚举按工具实现 `_update_status` 与 `VALID_TICKET_STATUSES`
        # （`after_sales_manage.py`：pending/processing/resolved/rejected/closed）。
        "update_status": {
            "required": ["ticket_id", "status"],
            "status": {"type": str, "enum": ["pending", "processing", "resolved",
                                             "rejected", "closed"],
                       "label": "工单状态"},
        },
    },
    "aftersale_create": {
        "create": {
            "required": ["order_id", "ticket_type", "reason"],
            "order_id": {"type": str, "min_len": 1, "label": "订单ID"},
            "ticket_type": {
                "type": str,
                "min_len": 1,
                "label": "工单类型",
                "enum": ["refund", "exchange", "repair", "complaint", "other"],
            },
            "reason": {"type": str, "min_len": 1, "label": "原因说明"},
            "description": {"type": str, "label": "详细描述"},
            "images": {"type": list, "label": "凭证图片URL列表"},
            "priority": {
                "type": str,
                "label": "优先级",
                "enum": ["normal", "urgent", "critical"],
            },
            "refund_amount": {"type": (int, float), "min": 0, "label": "退款金额"},
        },
    },
    "employee_manage": {
        "create": {
            "required": ["name", "phone"],
            "name": {"type": str, "min_len": 1, "label": "员工姓名"},
            "phone": {"type": str, "min_len": 1, "label": "手机号"},
        },
        # issue #4011 A4：下面 4 个 action 此前无规则 ⇒ 闸门返回 skipped 假绿。
        # required 只列**工具实现硬拦**的字段（`employee_manage.py`）：`_update_user`/
        # `_delete_user`/`_reset_password` 硬拦 user_id（“至少一个可改字段”与 new_password
        # 缺省随机生成都由工具自己兜底）；`_toggle_status` 硬拦 user_id + status。
        # 可选字段不声明字段级规则 = 不误拦合法取值（最简：只有会真拦的东西才写）。
        "update": {"required": ["user_id"]},
        "delete": {"required": ["user_id"]},
        "reset_password": {"required": ["user_id"]},
        "toggle_status": {
            "required": ["user_id", "status"],
            # 枚举值取工具白名单，非法值由工具/服务端拒（这里只提前拦）
            "status": {"type": str, "enum": ["active", "disabled"], "label": "员工状态"},
        },
    },
    # CU-004 回归防线：validate_input 对 customer_manage(update) 此前无规则 → 返回
    # 「未知工具/无需校验」，LLM 据此幻觉「手机号修改不支持」——但 admin-api
    # updateCustomer 明确支持 phone。补规则消除空转信号。
    "customer_manage": {
        "update": {
            "required": ["customer_id", "data"],
            "customer_id": {"type": str, "min_len": 1, "label": "客户 UUID"},
            "data": {"type": dict, "label": "更新数据（可写字段：wechatNickname/phone/gender/region*/vipLevel/customerStatus/agentNotes/tags/customFields）"},
        },
        "add_tag": {
            "required": ["customer_id", "tag_id"],
            "customer_id": {"type": str, "min_len": 1, "label": "客户 UUID"},
            "tag_id": {"type": str, "min_len": 1, "label": "标签 ID"},
        },
        # issue #4011 A4：4 个 tag 写操作此前无规则 ⇒ skipped 假绿。
        # required 按工具实现硬拦的字段（`customer_manage.py` `_*_tag`）：add/remove 要
        # customer_id+tag_id，create 要 name，update 要 tag_id（name/color 至少一项由工具
        # 自己兜底报错），delete 要 tag_id。
        "remove_tag": {"required": ["customer_id", "tag_id"]},
        "create_tag": {"required": ["name"]},
        "update_tag": {"required": ["tag_id"]},
        "delete_tag": {"required": ["tag_id"]},
    },
    # HR-005 回归防线：role_manage 写操作此前无规则 → validate_input 返回「未知工具」，
    # LLM 据此退化到文本预览确认（不走 interact confirm 卡），角色创建流程不稳定。
    # 补规则让角色创建/更新/删除走标准校验+确认链（对齐 role_manage.py 硬必填）。
    # Round 45 WRITE 工具覆盖审计：finance_api/notification_manage/
    # processing_item_manage/product_update/session_manage/settings_manage/
    # sku_update 写操作此前无规则 → validate_input 返回「未知工具」→ agent 按
    # 安全规则拒绝执行。补规则让所有写工具走标准校验+确认链。
    # [RETIRED #4025 F8] `finance_api` 整个规则键已删除：该工具随 B 端只读化（#5247）收窄为
    # `get_summary`/`get_transactions`/`get_reconciliation` 三个只读 action，`create_transaction`
    # 已不在 `VALID_ACTIONS` 里 ⇒ 它下面的规则永不命中（死配置）。只读工具不需要规则块
    # （F6 只对写工具提出要求）⇒ 整个键一并移除 —— 是**清掉了**，不是「漏了」。
    # ── issue #4011 A4：缺口补齐的通用口径（本次补的规则分散在各自的工具块里）──
    # 缺口形态：工具已注册、该 action 无规则 ⇒ 旧实现返回 `success=True, data={"skipped": True}`
    # （假绿）⇒ 模型读到“校验通过”继续执行，还会把 `pending_validated_input` 落账、下一轮被
    # 注入“直接调用写工具…不要再发确认卡”的执行提示。补的规则：
    #   employee_manage（update/delete/reset_password/toggle_status）、
    #   product_manage（toggle_status）、customer_manage（4 个 tag 写）、
    #   processing_item_manage（toggle_item_status + 3 个 category 写）。
    # 同时把「无规则」分支改为 fail-closed（见 `execute()` 里的「该操作无校验规则」分支）。
    # ⚠️ required 一律按**工具实现的真实必填**声明（不是照抄契约 DTO）：声明比实现更严
    # = 合法调用被闸门拦（#3566 的 `settings_manage.update_settings` 就是这么坏掉的）。
    # issue #6486 包 2：定时提醒（用户「预约」）的 A 档可逆写。
    # `required` 一律按**工具实现的真实必填**声明（不是照抄契约 DTO）—— 声明比实现更严
    # = 合法调用被闸门拦（#3566 的 `settings_manage.update_settings` 就是这么坏掉的）。
    # `scheduled_task_manage.py` 的 `_create` 本地就拦这五件套、`_cancel` 拦 `task_id`
    # ⇒ 这里如实对齐（零业务参数的 action 才写 `{"required": []}`，本工具没有这种）。
    "scheduled_task_manage": {
        "create": {
            "required": ["fire_at", "task_type", "criterion", "action_label", "action_url"],
            "fire_at": {"type": str, "min_len": 1, "label": "触发时刻"},
            "task_type": {"type": str, "min_len": 1, "label": "任务类型"},
            "criterion": {"type": str, "min_len": 1, "label": "为什么提醒"},
            "action_label": {"type": str, "min_len": 1, "label": "处置入口文案"},
            "action_url": {"type": str, "min_len": 1, "label": "处置入口地址"},
        },
        "cancel": {
            "required": ["task_id"],
            "task_id": {"type": str, "min_len": 1, "label": "待办 ID"},
        },
    },
    "notification_manage": {
        # issue #4047：`read_all`（全部标为已读，admin-api `PUT /read-all`）是**已声明可写的
        # action**（`notification_manage.py` 的 VALID_ACTIONS 含它；`read_only_actions` 只声明了
        # list/unread_count），但此前**没有规则** ⇒ 闸门落进「无规则」fail-closed 分支：
        # **合法写路径被拦**（模型读到「校验没有执行」）。这与 #3566 把
        # `settings_manage.update_settings` 拦死是同一种坏法 —— 名字像读、实际是写，
        # 一旦"看起来不需要校验"就不登记，闸门就只能整条拒掉。
        # 分派只传 context（`notification_manage.py` 第 244-245 行 `self._read_all(context)`）
        # ⇒ **零业务参数**，故 `required: []` 就是它的完整真值：不是"漏了必填"，
        # 而是"没有必填可漏"（与 `settings_manage.update_settings`/`update_ai_config` 同形）。
        # 为什么显式声明而不是"不登记、靠运行时 fail-closed 兜底"：两者在 `base_skill` 的
        # 确认-执行链上**后果相反** —— `{required: []}` 是**真跑过**校验（返回 validated=True，
        # 链继续）；"没有规则"是**没跑**（返回 fail-closed，链断）。前者是「无参即合法」的
        # 诚实声明，后者是「闸门漏一格」—— 已登记可写的 action 不该有这种格子
        # （不变式见 `tests/test_validation_rules_invariants.py` 的 F6）。
        "read_all": {
            "required": [],
        },
        "mark_read": {
            "required": ["notification_id"],
            "notification_id": {"type": str, "min_len": 1, "label": "通知 ID"},
        },
        # 🔴 issue #7040（2026-10-16 用户裁定「能力边界 终版」）：
        # `delete` / `create` 两个 action 的规则块**已删除** —— 它们**不接线**
        # （删除 ⊂ 严禁；创建 + 对外发送 ⊂ 不支持）⇒ 工具 `VALID_ACTIONS` 里已无这两个 action，
        # 规则块留着就是**死键**（F8 台账里同批销账）。留下的两个是同批**接回**的变更 action：
        # `mark_read`（需 notification_id）/ `read_all`（零参数）。
    },
    "processing_item_manage": {
        # 契约对齐（issue #3566 / #4882）：`ProcessingItemCreateRequest` 必填集已收缩为
        # name(@NotBlank,@Size max=20) / categoryId(@NotBlank) —— 单价与计价方式字段
        # （连同 0.10~999.99 区间与计价方式枚举）随 #4882 整体删除。
        # 闸门只能校验**工具对外参数名**（`processing_item_manage.py`），不得再要求已删字段
        # （留着就是拿不存在的键去判缺参 ⇒ 合法「新增加工项」被闸门 100% 拦下）。
        "create_processing_item": {
            "required": ["name", "category_id"],
            "name": {"type": str, "min_len": 1, "max_len": 20, "label": "加工项名称"},
            "category_id": {"type": str, "min_len": 1, "label": "分类 ID"},
            "description": {"type": str, "label": "描述"},
            "craft_hint": {"type": str, "max_len": 16, "label": "工艺声明（≤16 字）"},
        },
        # `ProcessingItemUpdateRequest` 是全量替换语义（@NotBlank name/categoryId），
        # 工具 `_update_item()` 走「GET 详情 → 覆盖 → PUT 全量」，故 required 只锁 item_id
        # （其余必填由工具按详情回带 + 可行动提示兜底）。
        # 单价/计价方式字段已随 issue #4882 删除 ⇒ 规则里不得再出现（留着会拒掉合法调用）。
        "update_item": {
            "required": ["item_id"],
            "item_id": {"type": str, "min_len": 1, "label": "加工项 ID"},
            "name": {"type": str, "min_len": 1, "max_len": 20, "label": "加工项名称"},
            "category_id": {"type": str, "min_len": 1, "label": "分类 ID"},
            "craft_hint": {"type": str, "max_len": 16, "label": "工艺声明（≤16 字）"},
            "status": {"type": str, "enum": ["active", "inactive"], "label": "加工项状态"},
        },
        # 🔴 issue #8618：`delete_item` / `delete_category` / `toggle_item_status` 三个 action
        # 已随「只能改，不能删」的裁定从工具 `VALID_ACTIONS` 退场 ⇒ 规则块同批删除
        # （留着就是死键：闸门永远命中不到一个不存在的 action）。停用/启用并入
        # `update_item(status=…)`，规则见上一条。
        # issue #4011 A4：下面 2 个 action 此前无规则 ⇒ 闸门返回 skipped 假绿。
        # required 按工具实现（`processing_item_manage.py`）：`_create_category` 要 name；
        # `_update_category` 要 category_id + name。
        "create_category": {"required": ["name"]},
        "update_category": {"required": ["category_id", "name"]},
    },
    "product_update": {
        "update": {
            "required": ["product_id"],
            "product_id": {"type": str, "min_len": 1, "label": "商品 ID"},
        },
    },
    # ── issue #5314：批量更新（两段确认 + 撤销）────────────────────────────────────
    # 不变式（tests/test_validation_rules_invariants.py 的 F6）：**已登记可写的 action 必须有规则**
    # —— 「没有规则」不等于"无需校验"：它会让闸门落进 fail-closed 分支，把**合法调用**拦死
    # （#3566 的 `settings_manage.update_settings` 就是这么坏掉的）。
    "product_batch_update": {
        # 预演：真正的必填在工具本体（fail-closed）+ 确认门禁，这里是最外层的第一道
        "preview": {
            "required": ["batch_type", "items"],
            "batch_type": {"type": str, "min_len": 1,
                           "label": "批量类型（product_price / inventory_stock）"},
            "items": {"type": list, "min_len": 1,
                      "label": "要改的条目（每项 resourceId/field/oldValue/newValue）"},
        },
        # 执行 / 撤销：业务参数只有**批次号**，而它只能来自 preview 的返回
        # （「没给商家看过逐条预览就执行」由此在结构上不可达）
        "execute": {
            "required": ["batch_id"],
            "batch_id": {"type": str, "min_len": 1, "label": "批次号（preview 返回）"},
        },
        "revert": {
            "required": ["batch_id"],
            "batch_id": {"type": str, "min_len": 1, "label": "批次号（preview 返回）"},
        },
    },
    "session_manage": {
        "assign": {
            "required": ["session_id", "employee_id"],
            "session_id": {"type": str, "min_len": 1, "label": "会话 ID"},
            "employee_id": {"type": str, "min_len": 1, "label": "客服 ID"},
        },
        "end": {
            "required": ["session_id"],
            "session_id": {"type": str, "min_len": 1, "label": "会话 ID"},
        },
    },
    # issue #11079：AI 记忆自助（清空本人偏好记忆）—— 参数只有 action（无业务参数），
    # 与 settings_manage.update_settings 同形：`required: []`，Identity 由 ToolContext 决定。
    "memory_manage": {
        "clear": {"required": []},
    },
    "settings_manage": {
        # [RETIRED #4025 F8] `change_password` 规则块已删除：该写 action 随 #5302 从
        # `VALID_ACTIONS` 删除 ⇒ 规则永不命中（死配置）。⚠️ 同键下另两个 action
        # （`update_settings`/`update_ai_config`）的规则块**仍是**死配置，仍登记在单一台账
        # `RETIRED_RULE_KEYS_B_END_READONLY` 里 —— 那是同一张台账的余下格子，不在本包射程。
        "update_settings": {
            # 字段名错修复（issue #3566 核查）：旧规则必填 `data`，但工具没有 data 参数
            # （`settings_manage.py:69-77` 真实参数 name/industry）→ 合法写路径被闸门
            # 100% 拦住。此处按工具实参声明；「至少传一个字段」由工具自己兜底
            # （`settings_manage.py:214` 空 json_data → 明确报错）。
            "required": [],
            "name": {"type": str, "min_len": 1, "label": "商户名称"},
            "industry": {"type": str, "min_len": 1, "label": "所属行业"},
        },
        "update_ai_config": {
            # 同上：真实参数 greeting_template/business_hours/ai_config（`settings_manage.py:78-90`）
            "required": [],
            "greeting_template": {"type": str, "min_len": 1, "label": "AI 问候语模板"},
            "business_hours": {"type": str, "min_len": 1, "label": "营业时间描述"},
            "ai_config": {"type": dict, "label": "AI 配置字段（字典）"},
        },
    },
    # issue #7514：算料口径变更（A 档可逆写）—— 规则键 = 工具的隐含动作名 `update`
    # （与 `product_update` / `sku_update` 同款；判据 = tests/test_validation_rules_invariants.py 的 F6）。
    "craft_calc_config_update": {
        "update": {
            "required": ["changes", "before"],
            "changes": {"type": dict, "min_len": 1, "label": "要改的算料参数（键 → 新值）"},
            "before": {"type": dict, "min_len": 1, "label": "同一批键的改前值（逐键核对用）"},
        },
    },
    "sku_update": {
        "update": {
            # 工具 schema 硬必填 product_id+price（`sku_update.py:46`）→ 旧规则漏 price
            "required": ["product_id", "price"],
            "product_id": {"type": str, "min_len": 1, "label": "商品 ID"},
            "price": {"type": (int, float), "min": 0, "label": "新价格（元）"},
        },
    },
    # CT-002 回归防线：category_manage 写操作此前无规则 → validate_input 返回
    # 「未知工具」→ agent 按安全规则拒绝创建（PROMPT-rules：校验失败禁止执行写工具）。
    # 补规则让分类创建/更新/删除走标准校验+确认链（对齐 category_manage.py 契约：
    # create 只需 name，无需父分类；update/delete 需 category_id）。
    "category_manage": {
        "create": {
            "required": ["name"],
            "name": {"type": str, "min_len": 1, "label": "分类名称"},
        },
        "update": {
            "required": ["category_id", "name"],
            "category_id": {"type": str, "min_len": 1, "label": "分类 ID"},
            "name": {"type": str, "min_len": 1, "label": "分类名称"},
        },
        "delete": {
            "required": ["category_id"],
            "category_id": {"type": str, "min_len": 1, "label": "分类 ID"},
        },
    },
    "role_manage": {
        "create": {
            "required": ["name", "code"],
            "name": {"type": str, "min_len": 1, "label": "角色名称"},
            "code": {"type": str, "min_len": 1, "label": "角色编码"},
            "permission_ids": {"type": list, "label": "权限 ID 列表"},
            "description": {"type": str, "label": "角色描述"},
        },
        "update": {
            "required": ["role_id"],
            "role_id": {"type": str, "min_len": 1, "label": "角色 ID"},
        },
        "delete": {
            "required": ["role_id"],
            "role_id": {"type": str, "min_len": 1, "label": "角色 ID"},
        },
    },
}

# 管理类操作的通用必填校验
_MANAGE_UPDATE_REQUIRED = ["product_id"]


def _format_param_value(val: Any, max_items: int = 20) -> str:
    """格式化参数值用于回显摘要，数组截断避免 token 爆炸"""
    if isinstance(val, list):
        if len(val) == 0:
            return "`[]` (空)"
        items = [str(v) for v in val[:max_items]]
        suffix = f" ... (+{len(val) - max_items})" if len(val) > max_items else ""
        return f"`[{', '.join(items)}{suffix}]` ({len(val)} 项)"
    if isinstance(val, dict):
        keys = list(val.keys())[:10]
        return f"`{{{', '.join(keys)}}}`"
    if isinstance(val, str):
        return f"`{val}`"
    if val is None:
        return "`(空)`"
    return f"`{val}`"


class ValidateInputTool(BaseTool):
    """前置校验工具

    在调用 admin-api 写操作前，本地验证参数完整性。
    返回结构化缺失字段列表，让 LLM 能理解并纠正。
    """

    name = "validate_input"
    description = (
        "【触发】调用 order_create 等**本域可达的写工具**前，先调用本工具校验参数完整性。"
        "【参数】需要 target_tool + target_action + params（要传给目标工具的完整参数）。校验通过返回 success=true。"
        "【反例】查询类工具（product_search / product_detail / order_query）不需要校验，不要传它们；"
        "也不要跳过校验直接调写操作。"
        "【标注】READONLY — 纯本地校验，不调用外部API"
    )
    # ⚠️ 角色层**不适用**（`["*"]`）—— 本工具是**双端 + 全岗位**的前置校验器，
    # 不是一份会漂移的角色清单（issue #4147 G1(b)）。三条理由：
    # ① 双端都要用：米宝的 `customer_aftersales`/`customer_order` 绑定它，而 `base_skill`
    #    的「确认-执行链」依赖它**成功**才持久化「已校验待执行」状态
    #    （`if tool_name == "validate_input" and result_dict.get("success"):` → 落 pending）；
    #    此前不含 customer → 顾客调用一律 `权限不足` → C 端售后 confirm 永远换不来执行
    #    （CI 实证 run 34620594324：`failed=validate_input!权限不足` → 兜底 human_handoff）。
    # ② 商户侧角色码是**开放集合**：admin-api「角色管理」可创建任意岗位码，`_to_agent_role`
    #    明确保留原角色码 ⇒ 任何手写清单（曾为 admin/agent/tenant_admin/customer）都必然把
    #    operator / product_manager / customer_service / sales / finance / 自定义岗位判成
    #    「权限不足」（#4106 F4 的同款假拒绝，只是换了个工具）。
    # ③ 安全性：本工具不读库、不写库、不访问外部服务，只校验调用方自己传来的参数；
    #    真正的权限门禁在各自写工具的 required_permissions（admin-api 权限码，见
    #    `app/tools/base.py::check_permission`）上，放开这里不构成越权。
    # `require_auth` 仍为 True：这一支的语义是「角色不设限」，不是「无需认证」。
    allowed_roles = ["*"]

    # 无权限码：纯本地校验工具（不读库/不写库/不调外部服务）且**双端 + 全岗位**都要用 ——
    # 真正的授权在目标写工具自己的 required_permissions 上，故取空列表 + 角色层 `["*"]`。
    required_permissions = []
    read_only = True   # 只读（BaseTool 默认值，显式声明以便权限面自检）

    parameters = {
        "type": "object",
        "properties": {
            "target_tool": {
                "type": "string",
                "description": "要校验的目标写工具，如 order_create",
            },
            "target_action": {
                "type": "string",
                "description": "目标工具的操作类型，如 create、update",
            },
            "params": {
                "type": "object",
                "description": "要传递给目标工具的参数（JSON 对象）",
            },
        },
        "required": ["target_tool", "target_action", "params"],
    }

    async def execute(
        self,
        context: ToolContext,
        target_tool: str,
        target_action: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> ToolResult:
        if not self.check_permission(context):
            # 走共享构造点（issue #4147 G2）：拒绝必须带不可重试码，否则消费点读不到码
            # ⇒ 幂等工具仍会被拿去做「参数改写重放」。同时这里补上 message ——
            # 改前该拒绝是 `message=None`（G1(a) 的 TypeError 源头：`.get("message", …)`
            # 对「键存在、值为 None」不生效）。
            return permission_denied(
                suggestion="请改用当前账号有权限的操作，或请用户联系管理员开通权限后再校验",
            )

        if not params:
            return ToolResult(
                success=False,
                error="缺少参数",
                message="请提供要校验的参数",
                suggestion="缺少待校验参数 params，请把要校验的字段与取值放进 params 后重试",
            )

        tool_rules = _VALIDATION_RULES.get(target_tool)
        if tool_rules is None:
            # 未知工具 → 拒绝校验，防止绕过
            return ToolResult(
                success=False,
                error="未知的工具",
                message=f"未知的工具或操作: {target_tool}/{target_action}，无法进行输入校验。请联系管理员确认工具是否已注册。",
                suggestion=(
                    "不要依赖本工具放行：核对 target_tool 拼写，或先确认该工具是否已注册；"
                    "只读工具不需要调用 validate_input"
                ),
            )

        rules = tool_rules.get(target_action)
        if not rules:
            # 工具已注册但该 action 无校验规则 —— **不得假绿**（issue #4011 A4）。
            #
            # 改前这里是 `ToolResult(success=True, data={"validated": True, "skipped": True})`：
            # 模型读到“校验通过”继续执行；更糟的是 `base_skill` 按
            # `tool_name == "validate_input" and result.success` 落 `pending_validated_input`
            # ⇒ 下一轮被注入执行提示「直接调用 {tool}(action=...) 执行写操作，不要再发
            # interact(confirm) 确认卡」——**一道没跑过的闸门换来了逐字执行的授权**。
            #
            # 诚实语义：`success=True` 只允许表示**真跑了校验并通过**（下方 `validated=True`
            # 且无 skipped）。没跑就是没跑 —— 失败 + 可行动建议（R5：fail-closed 分支必带
            # suggestion，否则 `_self_correct_retry` 无从启动）。
            #
            # 为什么直接判死而不做“白名单跳过”：白名单会把「有规则的工具漏了某个写 action」
            # 永久合法化（正是本次 A4 的病灶）。缺规则就是缺规则 —— 补规则才是出口。
            return ToolResult(
                success=False,
                error="该操作无校验规则",
                message=(
                    f"无法校验 {target_tool}/{target_action}：该操作没有预定义校验规则，"
                    "校验**没有执行**（不要把它当成“校验通过”）。"
                    "写操作请先确认参数完整（必填字段逐个自检）再提交；"
                    "查询/只读操作不需要调用本工具。"
                ),
                suggestion=(
                    f"不要依赖本工具放行：直接自检 {target_tool}(action='{target_action}') 的必填参数，"
                    "或改用已登记规则的 action；参数齐备后再调用写工具执行"
                ),
            )

        issues: List[str] = []
        missing: List[str] = []

        # ── A5（issue #4017）：校验域 vs **执行域**比对 ────────────────────────────
        # 病灶：`_VALIDATION_RULES` 是**全局**表（域无关，任意已注册工具名都照常校验），而 skill
        # 回合里模型只能调用 `create_skill_registry(tool_names)` 里那些工具（域相关，域外名一律
        # `Tool not found`）。两侧从不比对 ⇒ 域外目标也返回 success=True → 落
        # `pending_validated_input` → 发确认卡 → 点卡后 `Tool not found` → 空头承诺、订单永不
        # 落库（#3976 sess_202d55d49a254a10；实测 126 处死角）。
        #
        # 事实源：`get_tool_scope()` —— 由 `create_skill_registry`（唯一造 skill 工具子集的工厂）
        # 登记，**就是**被 `bind_tools` 交给模型的那份工具集 ⇒ 不是"第二套域判定"，是同一个事实。
        #
        # 适用域声明：生效 = skill 回合内校验**域外**目标（拒绝 + suggestion）、scope 为空集
        # （空域 ⇒ 任何目标都执行不了 ⇒ fail-closed 全拒）；**不生效** = 域内目标（R2 负例）、
        # scope=None（非 skill 回合：直调全局注册表/单测直调 ⇒ 域即全局表，由上方已注册检查兜底）、
        # 只读目标与表外工具名（走既有「未知的工具」分支）。放在查表**之后**正是为保住后者。
        _scope = get_tool_scope()
        if _scope is not None and target_tool not in _scope:
            logger.warning(
                f"[validate_input] 跨 skill 域目标被拒: {target_tool}/{target_action} "
                f"| 当前执行域 {len(_scope)} 个工具，不含该工具"
            )
            return ToolResult(
                success=False,
                data={"cross_skill_target": target_tool, "scope_size": len(_scope)},
                error="cross_skill_target",
                message=(
                    f"`{target_tool}` **不属于当前流程可执行的工具**，校验未执行 —— "
                    f"本流程执行它必然 `Tool not found`（参数再正确也不会落库）。"
                ),
                # R5（issue #4011）：fail-closed 分支必须带 suggestion —— `_self_correct_retry`
                # 靠它启动自我纠正；只给失败不给下一步 = 模型原地重试同一组参数/继续发确认卡。
                suggestion=(
                    f"不要调用 {target_tool}，也不要为它发确认卡（点了也执行不了）。请改为："
                    f"① 若该操作属于另一个业务模块，向用户说明需在对应流程中办理并给出可执行的下一步；"
                    f"② 若当前流程本就应该完成它，请把会话切到具备该工具的流程后再执行；"
                    f"③ 确实办不了时如实告知用户「该功能暂时不可用」，并给出可执行的替代路径。"
                ),
            )

        # 1. 必填字段检查
        for field in rules.get("required", []):
            val = params.get(field)
            if val is None or (isinstance(val, str) and not val.strip()):
                label = rules.get(field, {}).get("label", field)
                missing.append(label)
                issues.append(f"缺少必填字段: {label} ({field})")

        # 2. 类型和范围检查
        for field, rule in rules.items():
            if field == "required":
                continue
            val = params.get(field)
            if val is None:
                continue

            expected_type = rule.get("type")
            if expected_type:
                if isinstance(expected_type, tuple):
                    type_ok = isinstance(val, expected_type)
                else:
                    type_ok = isinstance(val, expected_type)
                if not type_ok:
                    label = rule.get("label", field)
                    type_name = getattr(expected_type, "__name__", str(expected_type))
                    issues.append(f"类型错误: {label} ({field}) 应为 {type_name}")

            min_val = rule.get("min")
            if min_val is not None and isinstance(val, (int, float)) and val < min_val:
                label = rule.get("label", field)
                issues.append(f"数值过小: {label} ({field}) 最小值为 {min_val}")

            max_val = rule.get("max")
            if max_val is not None and isinstance(val, (int, float)) and val > max_val:
                label = rule.get("label", field)
                issues.append(f"数值过大: {label} ({field}) 最大值为 {max_val}")

            if rule.get("nonzero") and isinstance(val, (int, float)) and val == 0:
                label = rule.get("label", field)
                issues.append(f"数值非法: {label} ({field}) 不能为 0")

            min_len = rule.get("min_len")
            if min_len is not None and isinstance(val, (str, list)) and len(val) < min_len:
                label = rule.get("label", field)
                issues.append(f"长度不足: {label} ({field}) 最少需要 {min_len} 个")

            max_len = rule.get("max_len")
            if max_len is not None and isinstance(val, (str, list)) and len(val) > max_len:
                label = rule.get("label", field)
                issues.append(f"长度超限: {label} ({field}) 最多 {max_len} 个字符")

            # 枚举值检查（如工单类型/售卖方式等受限枚举）
            enum_vals = rule.get("enum")
            if enum_vals and val not in enum_vals:
                label = rule.get("label", field)
                issues.append(
                    f"取值非法: {label} ({field}) 应为 {enum_vals} 之一，实际为 {val!r}"
                )

        # 3. update 操作检查 product_id（仅商品类工具；customer_manage 等用规则表
        #    声明的 customer_id，不得误套 product_id——CU-004 回归）
        if target_action == "update" and target_tool in ("product_manage", "product_update"):
            pid = params.get("product_id") or params.get("id")
            if not pid:
                issues.append("缺少 product_id（更新操作必须指定商品ID）")

        # 4. 手机号格式检查（对抗编程：order_create 中防止 LLM 编造号码）
        if target_tool == "order_create":
            phone = params.get("customer_phone")
            if phone and isinstance(phone, str):
                phone = phone.strip()
                if not (len(phone) == 11 and phone.startswith("1") and phone.isdigit()):
                    issues.append(
                        f"手机号 \"{phone}\" 格式不正确。"
                        f"请输入 11 位中国大陆手机号（1 开头）。"
                    )

        # 5. 建品参数确定性兜底（issue #3052，2026-09-08 Round2 实拍）：
        #    prompt 指令会被 LLM 方差漏掉 → validate_input 必须成为确定性闸门
        #    - specifications 键必须存在（用户明确拒绝规格时传空对象 {}）
        #    （原「选了加工项 → processing_item_configs 必须存在」与「加工项ID格式检查」两道
        #     已随 issue #4371「商品↔加工项解耦」整体删除：product_manage(create) 不再有
        #     加工项参数，加工项是店铺级目录，下单时随 processing_info.processingItems 走，
        #     其闸门是下面第 6 条的加工费一致性兜底。）
        if target_tool == "product_manage" and target_action == "create":
            if "specifications" not in params:
                issues.append(
                    "缺少 specifications（窗帘默认规格：{\"克重\":\"200-300g\",\"材质\":\"涤纶\",\"功能\":\"遮光\","
                    "\"工艺\":\"色织\",\"风格\":\"现代简约\",\"图案\":\"纯色\"}；"
                    "用户明确表示不需要规格时传空对象 {}）"
                )

        # 6. （issue #4882 删除）原「下单加工费一致性兜底」（issue #3521）：判据是
        #    `processingFee == Σ(processingItems[i].unitPrice × quantity)`。
        #    加工项单价随 #4882 从 DTO / 明细里整体删除 ⇒ 明细里再没有可相乘的单价，
        #    该判据**已无从计算**（继续留着只会空转成假绿/或误判 detail_ok=False 静默跳过）。
        #    故整条删除；加工费与订单金额的核对改由服务端口径 + `amount_verify` 承担。

        if issues:
            return ToolResult(
                success=False,
                data={"issues": issues, "missing_fields": missing},
                error="参数校验失败",
                message=f"参数校验失败，请补充以下信息后重试:\n" + "\n".join(f"  - {i}" for i in issues),
                # R5（issue #4011）：fail-closed 分支必须带 suggestion —— `_self_correct_retry`
                # 靠它启动自我纠正；只给失败不给下一步 = 模型原地重试同一组参数。
                suggestion=(
                    "按上面逐条补齐/改正参数后**重新调用 validate_input**；"
                    f"全部通过（validated=true）后再调用 {target_tool}(action='{target_action}')"
                ),
            )

        logger.info(f"[validate_input] {target_tool}.{target_action} passed validation")

        # 校验通过后回显完整参数摘要，让 LLM 在调用前自我检查是否遗漏
        summary_lines = ["## ✅ 校验通过 — 即将发送的参数", ""]
        summary_lines.append("| 参数 | 值 |")
        summary_lines.append("|------|-----|")
        for key, val in params.items():
            if key == "action":
                continue
            display = _format_param_value(val)
            summary_lines.append(f"| {key} | {display} |")
        summary_lines.append("")
        summary_lines.append("> ⚠️ 请逐项核对以上参数是否与你向用户确认的内容一致。")
        summary_lines.append("> 如有遗漏（如少了某个售卖方式/颜色/门幅），请立即修正参数后重新校验。")
        summary_lines.append(f"> 确认无误后，立即调用 {target_tool}(action='{target_action}', ...) 执行。")
        summary = "\n".join(summary_lines)

        return ToolResult(
            success=True,
            data={"validated": True, "params": params},
            message=summary,
        )
