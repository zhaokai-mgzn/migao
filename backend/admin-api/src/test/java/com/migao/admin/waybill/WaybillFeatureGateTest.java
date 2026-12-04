// case_ids: MC-400
package com.migao.admin.waybill;

import com.migao.admin.exception.BusinessException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 物流取号**产品开关**判据（issue #9573 P1a；用户 2026-12-04 裁定「已开发、暂不开放」）。
 *
 * <ol>
 *   <li>开关 false ⇒ {@code requireEnabled()} 抛 404 + {@value WaybillFeatureGate#CODE_FEATURE_DISABLED}
 *       （「暂未开放」而不是「不可用」）；</li>
 *   <li>开关 true ⇒ 放行（开放时只改开关，不动实现）；</li>
 *   <li>🔴 <b>配置默认值必须是 false</b>：直接读 {@code application.yml} 断言
 *       {@code ${WAYBILL_FEATURE_ENABLED:false}} —— 有人把默认改成 true ⇒ 本判据红
 *       （否则功能会「悄悄上线」，而没有任何东西会报）。</li>
 * </ol>
 */
@DisplayName("WaybillFeatureGate 物流取号产品开关（已开发、暂不开放）")
class WaybillFeatureGateTest {

    @Test
    @DisplayName("默认关闭：requireEnabled 抛 404 + WAYBILL_FEATURE_DISABLED + 可行动文案")
    void disabledGateRejectsWithActionable404() {
        WaybillFeatureGate gate = new WaybillFeatureGate(false);

        assertThat(gate.isEnabled()).isFalse();
        assertThatThrownBy(gate::requireEnabled)
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", WaybillFeatureGate.CODE_FEATURE_DISABLED)
                .hasFieldOrPropertyWithValue("httpStatus", 404)
                .hasMessageContaining("暂未开放")
                .satisfies(e -> assertThat(((BusinessException) e).getSuggestion())
                        .as("要告诉商家：用手填单号照常发货，开放不需要他操作")
                        .contains("手填单号"));
    }

    @Test
    @DisplayName("打开开关：requireEnabled 放行（开放 = 只改开关）")
    void enabledGatePasses() {
        WaybillFeatureGate gate = new WaybillFeatureGate(true);

        assertThat(gate.isEnabled()).isTrue();
        assertThatCode(gate::requireEnabled).doesNotThrowAnyException();
    }

    @Test
    @DisplayName("配置守卫：application.yml 的默认值必须仍是 false（改成 true ⇒ 红）")
    void configurationDefaultStaysDisabled() throws Exception {
        String yml = Files.readString(Path.of("src/main/resources/application.yml"));

        assertThat(yml)
                .as("migao.waybill.feature-enabled 的默认值被改了 —— 「暂不开放」会悄悄变成上线")
                .contains("waybill:");
        assertThat(yml).contains("feature-enabled: ${WAYBILL_FEATURE_ENABLED:false}");
    }
}
