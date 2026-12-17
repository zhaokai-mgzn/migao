package com.migao.admin.exception;

import com.migao.admin.dto.ApiResponse;
import lombok.Getter;

import java.util.List;

/**
 * 业务异常类
 * 用于封装业务逻辑错误，包含错误码和错误消息
 */
@Getter
public class BusinessException extends RuntimeException {

    /**
     * 错误码
     */
    private final String code;

    /**
     * HTTP 状态码
     */
    private final int httpStatus;

    /**
     * LLM 友好的修复建议（Agent 端点使用）。
     * 当异常被 GlobalExceptionHandler 处理后，suggestion 会透传到 ApiResponse.suggestion。
     */
    @Getter
    private String suggestion;

    /**
     * **逐条**理由（issue #4308）：复用既有信封字段 {@code error.details:[{field,message}]}，
     * 由 {@link com.migao.admin.config.GlobalExceptionHandler} 透传。默认 null（既有调用方语义不变）。
     */
    private List<ApiResponse.ErrorDetail> details;

    /**
     * 构造业务异常
     *
     * @param code       错误码
     * @param message    错误消息
     */
    public BusinessException(String code, String message) {
        super(message);
        this.code = code;
        this.httpStatus = 400;
    }

    /**
     * 构造业务异常
     *
     * @param code       错误码
     * @param message    错误消息
     * @param httpStatus HTTP 状态码
     */
    public BusinessException(String code, String message, int httpStatus) {
        super(message);
        this.code = code;
        this.httpStatus = httpStatus;
    }

    /**
     * 构造业务异常（含 suggestion + HTTP 状态码）
     */
    public BusinessException(String code, String message, int httpStatus, String suggestion) {
        super(message);
        this.code = code;
        this.httpStatus = httpStatus;
        this.suggestion = suggestion;
    }

    /**
     * 构造业务异常
     *
     * @param code       错误码
     * @param message    错误消息
     * @param cause      原始异常
     */
    public BusinessException(String code, String message, Throwable cause) {
        super(message, cause);
        this.code = code;
        this.httpStatus = 400;
    }

    // ========== 预定义的业务异常工厂方法 ==========

    /**
     * 参数校验错误
     */
    public static BusinessException validationError(String message) {
        return new BusinessException("VALIDATION_ERROR", message, 422);
    }

    /**
     * 参数校验错误 + **逐条理由**（issue #4308：写面护栏失败要能「逐条展示」）。
     *
     * <p>复用**既有**信封字段 {@code error.details:[{field,message}]}（{@code ApiResponse.ErrorInfo}
     * 自始就有 {@code details}），不新造字段 —— 前端已按该形状渲染逐条理由。
     * {@code message} 仍是一句话摘要（人读/日志），逐条细节走 {@code details}。</p>
     *
     * @param message    一句话摘要
     * @param details    逐条理由（{@code field} = 违规维度，如 {@code operations} / {@code operations[2]}）
     * @param suggestion 可行动建议
     */
    public static BusinessException validationError(String message,
                                                    List<ApiResponse.ErrorDetail> details,
                                                    String suggestion) {
        BusinessException e = new BusinessException("VALIDATION_ERROR", message, 422, suggestion);
        e.details = details;
        return e;
    }

    /**
     * 参数校验错误 + 逐条理由 + **显式指定 HTTP 状态**（issue #6222：分页入参闸要 400 而非 422）。
     *
     * <p>为什么需要它：{@link #validationError(String, List, String)} 的预置状态码是 <b>422</b>，
     * 而分页入参（{@code size=-5} / 非整数）在本仓的既有同族里是 <b>400</b>
     * （{@code WorkerInboundControllerTest} 的「负数数量 ⇒ 400」、{@code MissingServletRequestParameterException}
     * 的 400）—— 本工厂只让状态码可指定，<b>不</b>动既有 422 那一份的两个重载。</p>
     */
    public static BusinessException validationError(String message,
                                                    List<ApiResponse.ErrorDetail> details,
                                                    String suggestion,
                                                    int httpStatus) {
        BusinessException e = new BusinessException("VALIDATION_ERROR", message, httpStatus, suggestion);
        e.details = details;
        return e;
    }

    /**
     * 资源不存在
     */
    public static BusinessException notFound(String resource) {
        return new BusinessException("NOT_FOUND", resource + "不存在", 404);
    }

    /** 资源不存在（含 LLM 修复建议） */
    public static BusinessException notFound(String resource, String suggestion) {
        return new BusinessException("NOT_FOUND", resource + "不存在", 404, suggestion);
    }

    /** 冲突（唯一键撞车等）：409 + 可行动建议。 */
    public static BusinessException conflict(String message, String suggestion) {
        return new BusinessException("CONFLICT", message, 409, suggestion);
    }

    /** 一条护栏理由（{@code field} = 违规维度）。 */
    public static ApiResponse.ErrorDetail detail(String field, String message) {
        return new ApiResponse.ErrorDetail(field, message);
    }

    /**
     * 认证失败
     */
    public static BusinessException authFailed(String message) {
        return new BusinessException("AUTH_FAILED", message, 401);
    }

    /**
     * 权限不足
     */
    /** 权限不足 + 可行动出口（issue #10027：破坏性动作审批只能由管理员裁决）。 */
    public static BusinessException permissionDenied(String message, String suggestion) {
        return new BusinessException("PERMISSION_DENIED", message, 403, suggestion);
    }

    public static BusinessException permissionDenied() {
        return new BusinessException("PERMISSION_DENIED", "权限不足", 403);
    }

    /**
     * 租户无效
     */
    public static BusinessException tenantInvalid() {
        return new BusinessException("TENANT_INVALID", "租户无效", 401);
    }

    /**
     * 越权授予：写进去的权限码超出操作者自身权限（issue #4104，用户 2026-09-26 裁定
     * 「授予的权限码必须 ⊆ 操作者自身权限」）。
     *
     * <p>403 + <b>独立错误码</b>（不复用 {@code PERMISSION_DENIED}）：后者的语义是
     * 「调用本端点缺某个码」，本码的语义是「你想写进去的码你自己没有」——
     * 两者的可行动出口不同（一个是去要权限，一个是别授予自己没有的权限），
     * 故分开，调用方与 LLM 都能分辨该改什么。</p>
     */
    public static BusinessException permissionEscalationDenied(String message, String suggestion) {
        return new BusinessException("PERMISSION_ESCALATION_DENIED", message, 403, suggestion);
    }

    /**
     * 越权管理：被操作的账号权限高于操作者本人（issue #4104 第 2 节的目标侧半，
     * 用户 2026-09-26 裁定「不得管理权限高于自己的账号」）。
     *
     * <p>403 + **独立错误码**（与 {@code PERMISSION_ESCALATION_DENIED} 分开）：前者是
     * 「你想授予的码你自己没有」，本码是「你想管理的账号权限比你高」——
     * 出口不同（一个是别授予，一个是找更高权限的管理员来做），调用方与 LLM 都该分辨得出。</p>
     */
    public static BusinessException permissionOutrankDenied(String message, String suggestion) {
        return new BusinessException("PERMISSION_OUTRANK_DENIED", message, 403, suggestion);
    }
}
