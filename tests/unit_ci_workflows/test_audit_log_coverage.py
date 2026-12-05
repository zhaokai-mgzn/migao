# case_ids: API-001, CU-006
"""写端点必须显式声明审计：新增未标注即红，台账只许缩短（安全基线 P1-2，issue #9598）。

## 病灶

审计此前靠 Service 手写 `recordLog`：248+ 个写端点只有 5 处调用，而**新加一个写接口时没有任何东西
会提醒你漏了审计**。本文件把「要不要留痕」变成机械可查：`@AuditLog` 是声明，这里是判据。

## 本文件锁什么（每条都有反向红证）

| # | 判据 | 坏形态（⇒ 必红） |
|---|---|---|
| ① | 新增未标注写端点 ⇒ 红（**不许**塞进台账了事） | 加一个 `@PostMapping` 不标 `@AuditLog` |
| ② | 台账必须**同步缩短**：已标 `@AuditLog` 却仍在台账里 ⇒ 红 | 补了注解但忘了 `--write` |
| ③ | 台账条数上限**写死**（现取 247） | 把上限往上调 = 在 diff 里看得见 |
| ④ | 首批 10 个端点确实已标注 | 删任一 `@AuditLog` |

⚠️ 台账是**生成物**：`python3 scripts/audit_coverage_baseline.py --write`。
校验入口同脚本的 `--check`（本文件复用它的扫描器，**不复制第二份解析逻辑**）。

## 边界（照实登记）

- 判据只判「有没有声明」，不判 action / resourceType 取得对不对（那是评审口径）；
- 判据不覆盖 ai-agent 侧的写工具审计（那是另一条链路）。
"""
from __future__ import annotations

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import audit_coverage_baseline as acb  # noqa: E402

# 🔴 只许缩短：补了 @AuditLog 就把这个数改小（改大 = 在 diff 里看得见）
BASELINE_LIMIT = 193

# 首批打标的端点（本 PR 证明机制在真实端点上通）
FIRST_BATCH = {
    "AdminUserController#createUser",
    "AdminUserController#updateUser",
    "AdminUserController#deleteUser",
    "AdminUserController#resetPassword",
    "AdminUserController#toggleUserStatus",
    "AdminWorkerController#createWorker",
    "AdminWorkerController#updateWorkerPosition",
    "AdminWorkerController#updateWorkerOperation",
    "AdminWorkerController#updateWorkerPages",
    "AdminWorkerController#resetPin",
    "OrderController#createOrder",
    "OrderController#updateOrderContent",
    "OrderController#updateOrderStatus",
    "OrderController#confirmPayment",
    "OrderController#cancelOrder",
    "OrderController#addRemark",
    "OrderController#refundOrder",
    "OrderController#updateFollowStatus",
    "OrderController#updateUrgency",
    "OrderController#deleteOrder",
    "OrderController#updateLogistics",
    "PricingController#upsertProtocol",
    "PricingController#upsertVipLevel",
    "PricingController#upsertTier",
    "PricingController#removeBook",
    "FinanceController#createTransaction",
    "FinanceController#allocateReceipt",
    "PieceworkSettlementController#generate",
    "PieceworkSettlementController#voidSettlement",
    "SupplierPaymentController#create",
    "SupplierPaymentController#voidPayment",
    "CustomerController#assignOwner",
    "CustomerController#updateCustomer",
    "CustomerController#updateCredit",
    "CustomerController#deleteCustomer",
    "CustomerController#addTagToCustomer",
    "CustomerController#removeTagFromCustomer",
    "CustomerController#createCustomerTag",
    "CustomerController#updateCustomerTag",
    "CustomerController#deleteCustomerTag",
    "UploadController#uploadFile",
    "UploadController#uploadFiles",
    "UploadController#deleteFile",
    "UploadController#uploadImage",
    "UploadController#uploadImages",
    "UploadController#deleteImage",
    "SettingsController#updateSettings",
    "SettingsController#updateAiConfig",
    "SettingsController#changePassword",
    "SettingsController#upsertPaymentQrcode",
    "ProductController#createProduct",
    "ProductController#updateProduct",
    "ProductController#deleteProduct",
    "ProductController#updateProductStatus",
    "ProductController#updateProductRecommended",
    "ProductController#batchOnShelf",
    "ProductController#batchOffShelf",
    "ProductController#batchDelete",
    "ProductController#importProducts",
    "KnowledgeCardController#create",
    "KnowledgeCardController#update",
    "KnowledgeCardController#delete",
    "KnowledgeCardController#publish",
    "KnowledgeCardController#archive",
}


def _snapshot() -> tuple[dict[str, bool], set[str], set[str]]:
    endpoints = acb.scan_endpoints()
    uncovered = {key for key, covered in endpoints.items() if not covered}
    baseline = set(acb.load_baseline())
    return endpoints, uncovered, baseline


def test_new_write_endpoint_must_be_annotated() -> None:
    _, uncovered, baseline = _snapshot()
    new_offenders = sorted(uncovered - baseline)
    assert not new_offenders, (
        "新增写端点必须标 @AuditLog（不要把它们塞进台账）：\n  "
        + "\n  ".join(new_offenders)
    )


def test_baseline_must_shrink_when_annotated() -> None:
    _, uncovered, baseline = _snapshot()
    stale = sorted(baseline - uncovered)
    assert not stale, (
        "这些端点已补 @AuditLog，台账必须同步缩短"
        "（python3 scripts/audit_coverage_baseline.py --write）：\n  "
        + "\n  ".join(stale)
    )


def test_baseline_count_must_not_grow() -> None:
    _, _, baseline = _snapshot()
    assert len(baseline) <= BASELINE_LIMIT, (
        f"未标注台账从 {BASELINE_LIMIT} 涨到 {len(baseline)} —— 只许缩短；"
        "确实是新端点就先标 @AuditLog"
    )


def test_first_batch_is_annotated() -> None:
    _, uncovered, _ = _snapshot()
    missing = sorted(FIRST_BATCH & uncovered)
    assert not missing, f"首批端点丢了 @AuditLog：{missing}"


def test_scanner_recognizes_fully_qualified_annotation() -> None:
    """注解可能写全限定名（`SettingsController` 里与实体 `AuditLog` 同名，只能写全限定）。

    红证：把扫描正则退回只认 `@AuditLog(` ⇒ 该文件 4 个端点被判「未标注」，
    `test_new_write_endpoint_must_be_annotated` 与 `test_first_batch_is_annotated` 同时红（PR #9624 实测）。
    """
    assert acb.ANNOTATION_RE.search('@AuditLog(action = "x")')
    assert acb.ANNOTATION_RE.search('@com.migao.admin.audit.AuditLog(action = "x")')
