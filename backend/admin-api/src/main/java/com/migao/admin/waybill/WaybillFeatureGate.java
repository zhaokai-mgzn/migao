package com.migao.admin.waybill;

import com.migao.admin.exception.BusinessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 物流取号的**产品开关**（issue #9573 P1a；用户 2026-12-04 裁定）。
 *
 * <p>🔴 <b>产品状态 = 「已开发、暂不开放」</b>：这个功能做完了，但这一期<b>先隐藏</b> ——
 * 不是下架、不是删代码、也不是把承运商能力位改回 false。隐藏**只**由这一个开关承载：
 * 开放时 = 改 {@code migao.waybill.feature-enabled}（或 env {@code WAYBILL_FEATURE_ENABLED=true}）
 * + 前端入口，**一行实现都不用动**。</p>
 *
 * <p>开关为 false 时：</p>
 * <ul>
 *   <li>{@code GET /carriers} 仍可读（能力位照常下发），但响应带 {@code featureEnabled=false}
 *       —— 前端据此隐藏取号 / 批量 / 设置入口；</li>
 *   <li>所有取号写面（取号、批量、授权、账号、验证、承运商配置）在**任何依赖调用 / 外呼之前**
 *       返回 404 + {@value #CODE_FEATURE_DISABLED}（「功能暂未开放」而不是「服务不可用」）；</li>
 *   <li>🔴 <b>发货手填路径完全不变</b>：{@code ProductionController#ship} 不因本开关放行或阻断任何东西
 *       —— 取号始终是可选的，隐藏取号不该让商家发不出货。</li>
 * </ul>
 *
 * <p>默认 false（{@code application.yml} 的 {@code ${WAYBILL_FEATURE_ENABLED:false}}）：
 * 配置默认值被改成 true 会被 {@code WaybillFeatureGateTest} 的配置守卫判红。</p>
 */
@Component
public class WaybillFeatureGate {

    /** 错误码：功能暂未开放（前端据此走「隐藏」而不是「重试 / 报错」）。 */
    public static final String CODE_FEATURE_DISABLED = "WAYBILL_FEATURE_DISABLED";

    private final boolean enabled;

    public WaybillFeatureGate(@Value("${migao.waybill.feature-enabled:false}") boolean enabled) {
        this.enabled = enabled;
    }

    /** 开关是否打开（读面用它下发 {@code featureEnabled}）。 */
    public boolean isEnabled() {
        return enabled;
    }

    /**
     * 写面统一前置：关闭 ⇒ <b>404 + 可行动文案</b>（在任何依赖 / 外呼之前调用）。
     *
     * <p>用 404 而不是 403：这个功能对外**不存在**（已开发、未开放），403 会让人以为
     * 「我权限不够，找管理员开一下」—— 而管理员也开不了（要平台开关）。</p>
     */
    public void requireEnabled() {
        if (!enabled) {
            throw new BusinessException(CODE_FEATURE_DISABLED,
                    "物流取号功能暂未开放",
                    404,
                    "该功能已开发完成、本期暂不对外开放。发货可继续用手填单号（发货页的「快递单号」）；"
                            + "开放后由平台打开开关即可使用，无需你操作。");
        }
    }
}
