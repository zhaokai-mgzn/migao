package com.migao.admin.waybill;

import com.migao.admin.exception.BusinessException;
import lombok.Getter;

/**
 * 「这次取号现在做不了」—— <b>422 + 可行动文案</b>（issue #8698；P1a 扩 readiness 原因）。
 *
 * <p>它承载口径文档 §8「失败分类」里的**未配置 / 未就绪**两类：不是「服务不可用」这种笼统话术
 * （那种文案会让商家反复点 = 重复计费），而是**明确告诉他下一步做什么** ——
 * 手填单号 / 去设置页签授权 / 录账号 / 换承运商。</p>
 *
 * <p>🔴 本异常是 {@link WaybillProvider} 的 default 方法**唯一**的「未实现」出口：
 * 抛它，不返回 {@code null} / 空对象（理由见 {@link WaybillProvider} 类注释）。</p>
 *
 * <p>P1a 的两个新出口：</p>
 * <ul>
 *   <li>{@link #notReady(String)} —— 租户/承运商不就绪，{@code reason} 带
 *       {@code TenantWaybillReadinessService} 的原因枚举（批量结果据此给具名 reason）；</li>
 *   <li>{@link #carrierUnsupported(String)} —— 该承运商没有 provider 或 provider 不能取号
 *       （错误码 {@value #CODE_CARRIER_UNSUPPORTED}，verify 端点与取号共用）。</li>
 * </ul>
 */
@Getter
public class WaybillUnsupportedException extends BusinessException {

    /** 错误码：承运商未接入该能力（前端据此渲染「手填」而不是「重试」）。 */
    public static final String CODE = "WAYBILL_UNSUPPORTED";

    /** 错误码：承运商在 P1a 还不支持自动取号（无 provider / provider.canCreate=false）。 */
    public static final String CODE_CARRIER_UNSUPPORTED = "WAYBILL_CARRIER_UNSUPPORTED";

    /** 错误码：租户/承运商未就绪（授权 / 开关 / 已验证账号）。 */
    public static final String CODE_NOT_READY = "WAYBILL_NOT_READY";

    /**
     * 具名原因（就绪门禁的枚举值 / 承运商 code 等）；不是就绪类异常时为 {@code null}。
     *
     * <p>批量结果与前端都靠它给「下一步做什么」，而不是解析中文文案。</p>
     */
    private final String reason;

    private WaybillUnsupportedException(String code, String reason, String message, String suggestion) {
        super(code, message, 422, suggestion);
        this.reason = reason;
    }

    /** provider 侧的「未实现」出口（{@link WaybillProvider} 的三个 default 方法共用）。 */
    public static WaybillUnsupportedException of(String carrierCode, String ability) {
        return new WaybillUnsupportedException(CODE, null,
                "承运商「" + displayOf(carrierCode) + "」尚未接入" + ability,
                "请改用手填单号（发货页的「快递单号」输入框）；或在「企业基础设置 → 物流取号」切换到已接入的承运商。");
    }

    /** 租户当前承运商没有取号能力时，在服务层兜底抛出（= manual 兜底的口径）。 */
    public static WaybillUnsupportedException manualFallback(String carrierDisplayName) {
        return new WaybillUnsupportedException(CODE, null,
                "承运商「" + carrierDisplayName + "」未接入取号，本次按手填单号处理",
                "请在手填「快递单号」后点「确认发货」；如需自动取号，请在「企业基础设置 → 物流取号」完成授权并接入承运商。");
    }

    /**
     * **未就绪**出口：把就绪门禁的原因变成可行动文案。
     *
     * @param reason {@code TenantWaybillReadinessService} 的原因枚举（NOT_AUTHORIZED / DISABLED /
     *               NO_VERIFIED_ACCOUNT / CARRIER_NOT_VERIFIED）
     */
    public static WaybillUnsupportedException notReady(String reason) {
        String normalized = reason == null || reason.isBlank() ? "NOT_READY" : reason.trim();
        return new WaybillUnsupportedException(CODE_NOT_READY, normalized,
                "物流取号未就绪（原因：" + normalized + "）：" + humanReason(normalized),
                suggestionOf(normalized));
    }

    /** 该承运商在 P1a 还不支持自动取号（verify 端点与取号路径共用同一句可行动文案）。 */
    public static WaybillUnsupportedException carrierUnsupported(String carrierCode) {
        return new WaybillUnsupportedException(CODE_CARRIER_UNSUPPORTED, carrierCode,
                "承运商「" + displayOf(carrierCode) + "」暂不支持自动取号",
                "请改用手填单号发货；或联系平台开通该承运商的取号能力（P1b 接入真实第三方后可用）。");
    }

    private static String humanReason(String reason) {
        return switch (reason) {
            case "NOT_AUTHORIZED" -> "本店尚未签署物流取号授权";
            case "DISABLED" -> "物流取号开关已关闭";
            case "NO_VERIFIED_ACCOUNT" -> "还没有验证通过的面单账号";
            case "CARRIER_NOT_VERIFIED" -> "该承运商的面单账号尚未验证通过";
            default -> "就绪条件未满足";
        };
    }

    private static String suggestionOf(String reason) {
        return switch (reason) {
            case "NOT_AUTHORIZED" ->
                    "请到「企业基础设置 → 物流取号」阅读并同意授权条款后再取号；急用可先手填单号发货。";
            case "DISABLED" ->
                    "请在「企业基础设置 → 物流取号」打开开关；或先手填单号发货。";
            case "NO_VERIFIED_ACCOUNT" ->
                    "请在「企业基础设置 → 物流取号」录入面单账号并点「验证」，验证通过后即可自动取号。";
            case "CARRIER_NOT_VERIFIED" ->
                    "请在「企业基础设置 → 物流取号」为这家承运商录入账号并验证，或改用已验证的承运商。";
            default -> "请到「企业基础设置 → 物流取号」检查授权与账号状态；急用可先手填单号发货。";
        };
    }

    /** carrier code → 人话（未知 code 原样回显，不编一个名字）。 */
    private static String displayOf(String carrierCode) {
        Carrier registered = CarrierCatalogue.find(carrierCode);
        return registered != null ? registered.displayName() : String.valueOf(carrierCode);
    }
}
