package com.migao.admin.controller;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.CraftCalcClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 算料试算控制器（issue #4421，商家手工下单页）
 *
 * <p>接口：{@code POST /api/admin/orders/craft-calc} —— 按宽/高/开数/档位**试算**用料（**不落库**）。</p>
 *
 * <p><b>单一真值</b>：算料公式的唯一实现在 ai-agent 的 {@code app/tools/curtain_calc.py}；
 * 本控制器只把请求转给 {@link CraftCalcClient} 并搬运结果 ——
 * <b>Java 侧不复制第二份算料逻辑</b>，<b>公式串 {@code formulaText} 亦由后端产出</b>（前端不得自拼）。</p>
 *
 * <p>独立于 {@code OrderController}：试算是下单页的辅助读接口，与订单 CRUD 的生命周期无关
 * （也便于按试算流量单独限流）。</p>
 *
 * <p>权限：{@code order:list}（与订单读域同权限 —— 下单页商家本就持有）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/orders/craft-calc")
@RequiredArgsConstructor
public class CraftCalcController {

    private final CraftCalcClient craftCalcClient;

    /**
     * 算料试算。返回 ai-agent 的算料结果（数值 + 可读公式串）。
     *
     * <p>入参 {@code {width, height?, open_count?, mounting?, craft_tier?, style?, formula?}} 原样透传：
     * 缺省值由 ai-agent 端点给，本层**不补默认值、不重算**（补默认值 = 第二份口径）。
     * {@code formula}（issue #4527）= 用料**计算方法**（{@code pleat} 韩褶公式＝褶数法，默认 ｜
     * {@code fullness} 褶倍数公式＝倍数法）—— 本层只搬运，**不校验、不改写**（口径只属算料引擎）。
     * 缺 {@code width} 或非正 ⇒ 400 且不发起远端调用（fail-closed，不猜窗宽）。</p>
     */
    @RequirePermission("order:list")
    @PostMapping
    public ApiResponse<Map<String, Object>> craftCalc(@RequestBody Map<String, Object> request) {
        Object width = request == null ? null : request.get("width");
        if (width == null) {
            throw new BusinessException("CRAFT_CALC_INVALID_INPUT",
                    "缺少必填入参 width（窗宽，米）", 400,
                    "请传 width（窗宽，米，> 0），例如 {\"width\": 6.6, \"open_count\": 2, \"craft_tier\": \"standard\"}；"
                            + "系统不猜窗宽，也不给 0 米。");
        }
        if (toDouble(width) <= 0) {
            throw new BusinessException("CRAFT_CALC_INVALID_INPUT",
                    "width（窗宽，米）必须大于 0，收到 " + width, 400,
                    "请传正的窗宽（米），例如 6.6。");
        }

        CraftCalcClient.CraftCalcResult result = craftCalcClient.calc(request);

        // ── 响应键名 = **snake_case**（设计文档 `docs/design/order-craft-spec-design.md` §4.5 键名口径）──
        // 算料输出键与 `ProcessingOrderService.CALC_INFO_KEYS` / `routing.py` 的 `METER_KEYS`/`FOLD_KEYS`
        // **同口径**（`fabric_meters` / `pleat_count` / `per_panel_pleats` / `fullness` /
        // `fullness_actual`），且 `craft-display.ts` 也按 snake_case 认这些键。
        // 理由（**这不是风格偏好**）：商家接受试算后，下一步就是把这些值落进 `processing_info`
        // （关联 #4273「下单时未落库算料输出」）—— 若这里返回 camelCase，前端就得写一张
        // camelCase→snake_case 映射表，那就是**第二份键名口径**，正是 §4.5 禁止的形态。
        // ⇒ 前端可**原样**塞进 `processingInfo`，零映射。
        // （请求体保持 snake_case：那是**透传**给 ai-agent 的入参，本来就该 snake_case。）
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("fabric_meters", result.fabricMeters());
        // V280 通用规则结果：基础米数（主加工费口径）/ 加工费米数 / 每条规则的额外用料贡献
        data.put("base_meters", result.baseMeters());
        data.put("processing_meters", result.processingMeters());
        data.put("calc_extras", result.calcExtras());
        data.put("pleat_count", result.pleatCount());
        data.put("per_panel_pleats", result.perPanelPleats());
        data.put("per_fold", result.perFold());
        data.put("fullness", result.fullness());
        data.put("fullness_actual", result.fullnessActual());
        data.put("formula_used", result.formulaUsed());
        // 公式串由 ai-agent 后端产出（与数值同源）—— 本层只搬运，**绝不**自拼
        // （issue #4527：两种用料公式的串形态不同 ⇒ 自拼 = 第二份算料逻辑）
        data.put("formula_text", result.formulaText());
        data.put("source", result.source());
        data.put("craft_tier", result.craftTier());
        data.put("warning", result.warning());
        // 自动推导的工艺配置（issue #5201 = 母单 #5200 子单 A，契约 §四）：**原样搬出**。
        // 键**恒在**：`null` = 本次调用没走三项输入通路（未接线调用方口径逐值不变）。
        // ⚠️ 本层**不复制第二份算料逻辑**：不重算米数、不补默认值、不改判 `cutting_mode` ——
        // 尤其**不得**拿 `plan.meters` 去覆盖 `fabric_meters`（或反之）：两者在引擎里就是**同一个
        // 变量**（唯一进位出口之后回填），此处再算一次 = 契约判据 10 要红的形态。
        data.put("plan", result.plan());
        log.info("算料试算: width={} openCount={} tier={} => {}米/{}折",
                width, request.get("open_count"), request.get("craft_tier"),
                result.fabricMeters(), result.pleatCount());
        return ApiResponse.success(data);
    }

    private static double toDouble(Object value) {
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException e) {
            throw new BusinessException("CRAFT_CALC_INVALID_INPUT",
                    "width（窗宽，米）必须是数字，收到 " + value, 400,
                    "请传数字窗宽（米），例如 6.6。");
        }
    }
}
