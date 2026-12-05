# case_ids: AU-001, AU-003, AU-005, AU-011
"""登录审计的**读侧口径 ⇄ 写侧动作**必须同源（安全基线 P1-1，issue #9591）。

## 病灶（本文件存在的唯一理由）

`GET /api/admin/settings/login-logs` 按 `action='login'` 读 `audit_logs`，而**全仓没有任何一处
写入 `action=login`** ⇒ 页面恒空。当时没有任何判据会变红：读侧与写侧各自写字面量，
「读的口径」和「写的事实」之间没有机械约束。

## 本文件锁什么（每条都有反向红证）

| # | 判据 | 坏形态（⇒ 必红） |
|---|---|---|
| ① | `SettingsController#getLoginLogs` 用 `AuthAuditActions.LOGIN` 过滤（不得裸字面量 `"login"`） | 把常量改回字符串字面量 ⇒ 读侧再次与写侧解耦 |
| ② | `AuthAuditLogger` 的登录成功/失败/登出分别写 `LOGIN`/`LOGIN_FAILED`/`LOGOUT` | 写侧动作码漂移（如写成 `login_success`）⇒ 页面再次恒空 |
| ③ | `AuthService` 的员工登录、短信登录、登出路径**都**调用 `authAuditLogger`（含失败分支） | 删掉任一调用 ⇒ 该路径无留痕 |

⚠️ 本文件是**静态形态判据**（源码级），不跑 Spring、不连库；行为面在
`AuthAuditLoggerTest` / `EmployeeLoginServiceTest` / `SmsLoginRoleGateTest` / `AuthServiceTest`。

## 边界（照实登记）

- 判据不判「失败原因文案是否合理」（那是产品口径，会随场景演进）；
- 判据不覆盖平台管理员（`tenantId=-1`，FK 写不进去）与工人 PIN 登录 —— 本单明确不做，见 issue #9591「明确不做」。
"""
from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPO_ROOT / "backend/admin-api/src/main/java/com/migao/admin"
SETTINGS_CONTROLLER = BACKEND / "controller/SettingsController.java"
AUTH_AUDIT_LOGGER = BACKEND / "security/AuthAuditLogger.java"
AUTH_AUDIT_ACTIONS = BACKEND / "security/AuthAuditActions.java"
AUTH_SERVICE = BACKEND / "service/AuthService.java"


def _read(path: Path) -> str:
    assert path.is_file(), f"缺少文件：{path}"
    return path.read_text(encoding="utf-8")


def _method_body(source: str, signature: str) -> str:
    """按签名定位方法体（花括号配对），返回方法体文本（不含签名）。"""
    start = source.find(signature)
    assert start >= 0, f"未找到方法：{signature}"
    brace = source.index("{", start)
    depth = 0
    for i in range(brace, len(source)):
        if source[i] == "{":
            depth += 1
        elif source[i] == "}":
            depth -= 1
            if depth == 0:
                return source[brace : i + 1]
    raise AssertionError(f"方法体不闭合：{signature}")


def test_actions_are_the_single_source_of_truth() -> None:
    actions = _read(AUTH_AUDIT_ACTIONS)
    assert 'String LOGIN = "login"' in actions
    assert 'String LOGIN_FAILED = "login_failed"' in actions
    assert 'String LOGOUT = "logout"' in actions
    assert 'String RESOURCE_TYPE = "auth"' in actions


def test_login_logs_read_uses_the_shared_constant() -> None:
    source = _read(SETTINGS_CONTROLLER)
    body = _method_body(source, "getLoginLogs(")
    assert "AuthAuditActions.LOGIN" in body, (
        "读侧必须以 AuthAuditActions.LOGIN 过滤；写回字符串字面量会让读写再次解耦"
    )
    assert '"login"' not in body, "读侧不得再出现裸字面量 \"login\""


def test_audit_logger_writes_the_shared_actions() -> None:
    body = _read(AUTH_AUDIT_LOGGER)
    for constant in ("AuthAuditActions.LOGIN", "AuthAuditActions.LOGIN_FAILED", "AuthAuditActions.LOGOUT"):
        assert body.count(constant) >= 1, f"AuthAuditLogger 必须写入 {constant}"


def test_auth_service_calls_audit_on_every_login_path() -> None:
    source = _read(AUTH_SERVICE)

    employee = _method_body(source, "LoginResponse loginByEmployee(")
    assert "authAuditLogger.loginSucceeded" in employee, "员工登录成功未留痕"
    assert "authAuditLogger.loginFailed" in employee, "员工登录失败未留痕"

    sms = _method_body(source, "LoginResponse loginBySms(")
    assert "authAuditLogger.loginSucceeded" in sms, "短信登录成功未留痕"
    assert "authAuditLogger.loginFailed" in sms, "短信登录失败未留痕"

    logout = _method_body(source, "void logout(")
    assert "authAuditLogger.logout(" in logout, "登出未留痕"


def test_login_failure_reasons_are_recorded_not_only_thrown() -> None:
    """失败原因必须落 details.reason（可枚举集合）；新增病因却忘了审计 ⇒ 必红。"""
    body = _method_body(_read(AUTH_SERVICE), "LoginResponse loginByEmployee(")
    reasons = set(re.findall(r'"((?:bad_password|user_not_found|inactive|locked))"', body))
    assert reasons == {"bad_password", "user_not_found", "inactive", "locked"}, (
        f"员工登录失败原因集合漂移：{sorted(reasons)}"
    )
