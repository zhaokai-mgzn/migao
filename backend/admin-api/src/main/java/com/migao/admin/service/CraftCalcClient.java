package com.migao.admin.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.CraftCalcConfig;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.CraftCalcConfigMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 算料试算客户端（issue #4421 Java 接线）
 * 调 ai-agent 内部端点 {@code POST /api/internal/production/craft-calc}（Service Token 认证）。
 *
 * <p>真值源：{@code docs/curtain-fabric-quote-rules.md} §8（韩褶褶数法）/ §8.1（两种用料计算方法）/ §9（工艺档位）/
 * §11（算例）。用料口径 = 用户 2026-09-19 裁定：**逐片**（每片宽 = 成品宽 ÷ 开数，总用料 = 每片用料 × 开数），
 * 用料米数**向上进位到 0.1**；公式**由工艺推导**（韩褶 ⇒ 韩褶公式＝褶数法；打孔 ⇒ 褶倍数公式＝倍数法，默认 2 倍），
 * `formula` 入参为显式覆盖。**每折吃布随款式/拼次变化**（单色 0.25 / 拼色·拼1次 0.65 / 拼色·拼2次 1.2 米，纸质速查表表头）。
 * 算料口径的唯一实现是 ai-agent 的 {@code app/tools/curtain_calc.py} ——
 * <b>Java 侧不复制第二份算料逻辑</b>（同 {@link ProductionOperationQtyClient} 口径），
 * 本类只做「问 + 取」。<b>公式串 {@code formula_text} 亦由 ai-agent 后端产出</b>，
 * 本类只搬运 —— Java / TS 侧自拼公式 = 第二份算料逻辑。</p>
 *
 * <p><b>租户级配置注入（issue #4528 = 包 E）</b>：算料请求随带本租户的
 * {@code craft_calc_configs} 配置（{@code config} 键）；<b>本租户没有配置行 ⇒ 不传</b>
 * （算料引擎用它的默认值 ⇒ 未配置租户的结果与包 D 合并后**逐值一致**）。
 * 默认值/公式的唯一实现仍在 {@code curtain_calc.py} —— 本类只做「问 + 取 + 带上配置」。</p>
 *
 * <p><b>降级策略 = fail-closed</b>（同 {@code ProductionOperationQtyClient}）：
 * 服务不可达 / 未配置 token / 外壳 {@code success != true} / 响应缺 {@code fabric_meters}
 * 或 {@code formula_text} ⇒ 抛 {@link BusinessException}（422 + 可行动 suggestion）。
 * <b>绝不静默给 0 米或空公式</b> —— 那会让商家按 0 下单。</p>
 */
@Slf4j
@Component
public class CraftCalcClient {

    private static final String CALC_PATH = "/api/internal/production/craft-calc";
    /** 自动特征**判定**端点（issue #4976 包 2）：与试算分开 —— 理由见 {@link #autoFeatures}。 */
    private static final String AUTO_FEATURES_PATH = "/api/internal/production/auto-features";
    /** 门幅规则**只读**端点（issue #5043 包 2b）：与试算分开 —— 理由见 {@link #doorWidthPlan}。 */
    private static final String DOOR_WIDTH_PLAN_PATH = "/api/internal/production/door-width-plan";
    /** 引擎**默认**配置（issue #4528）：缺配置行的租户由它给值（Java 侧不抄第二份默认值）。 */
    private static final String DEFAULTS_PATH = "/api/internal/production/craft-calc-config";
    private static final int CONNECT_TIMEOUT_MS = 3_000;
    private static final int READ_TIMEOUT_MS = 10_000;

    /** fail-closed 错误码（可见位置同 {@link ProductionOperationQtyClient#ERR_OPERATION_QTY_UNAVAILABLE}）。 */
    public static final String ERR_CRAFT_CALC_UNAVAILABLE = "CRAFT_CALC_UNAVAILABLE";

    /**
     * **参数校验类**拒绝的错误码（issue #5287 ④，与 ai-agent 的 400/422 同码）。
     *
     * <p>🔴 为什么要与 {@link #ERR_CRAFT_CALC_UNAVAILABLE} **分开**（不是措辞洁癖）：
     * 实测（`acceptance/2026-09-23/order-auto-derivation/report.md` §13.2 的 `S2` 帧）里，
     * 「人工接高 + 拼次 ≥ 1」被引擎以 <b>400</b> 拒（真因 = 商家自己的参数组合：
     * 「加工类型「定高买宽」是买宽订单、零拼接 ⇒ 拼次只能是 0（收到 2）」），
     * 而 Java 侧的兜底 catch 把它包成了 <b>422 / `CRAFT_CALC_UNAVAILABLE`</b> + 文案
     * 「算料服务（ai-agent）不可用」<b>⇒ 把病因指错</b>：商家会去查服务，而问题在自己的参数上。</p>
     *
     * <p>⚠️ 边界：**真正的服务不可用**（不可达 / 超时 / 未配置 token / 5xx / 外壳
     * {@code success != true}）**仍然**用 {@link #ERR_CRAFT_CALC_UNAVAILABLE} —— 那是它的本义。</p>
     */
    public static final String ERR_CRAFT_CALC_INVALID_INPUT = "CRAFT_CALC_INVALID_INPUT";

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final RestTemplate restTemplate;
    private final CraftCalcConfigMapper craftCalcConfigMapper;

    /** V280：选中项规则解析（可选注入，测试/无租户上下文时为 null ⇒ 保持旧口径）。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private OrderAddonRuleResolver addonRuleResolver;

    @Value("${ai-agent.base-url:http://localhost:8000}")
    private String baseUrl;

    @Value("${ai-agent.service-token:}")
    private String serviceToken;

    /**
     * 生产构造器（Spring 装配）。
     *
     * <p>⚠️ {@code @Autowired} 是**有意显式**的：本类有**两个**构造器（生产用 + 测试注入
     * RestTemplate 用）且**没有无参构造器** —— Spring 对「多构造器且无一标注」不作保证，
     * 标注即把「用哪一个」写死（同族 {@link ProductionOperationQtyClient} 走的是
     * 「public 无参 + 包私有测试构造器」形态；本类要注入 mapper，无法沿用）。</p>
     *
     * <p>🔴 **照实登记的守卫盲区（本包发现，未修）**：{@code AdminApiApplicationTest} **兜不住**
     * 这类装配错误 —— 它 {@code catch (Exception e)} 之后只断言
     * {@code !(e instanceof ClassNotFoundException)} ⇒ 启动期 {@code BeanInstantiationException}
     * 会被**静默吞掉**、用例照绿（实测：去掉本注解再跑该用例仍绿）。故本注解不能只靠那条用例兜底。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    public CraftCalcClient(CraftCalcConfigMapper craftCalcConfigMapper) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(CONNECT_TIMEOUT_MS);
        factory.setReadTimeout(READ_TIMEOUT_MS);
        this.restTemplate = new RestTemplate(factory);
        this.craftCalcConfigMapper = craftCalcConfigMapper;
    }

    /** 仅供测试注入 MockRestTemplate / MockMapper */
    CraftCalcClient(RestTemplate restTemplate, CraftCalcConfigMapper craftCalcConfigMapper) {
        this.restTemplate = restTemplate;
        this.craftCalcConfigMapper = craftCalcConfigMapper;
    }

    /**
     * 试算用料（不落库）。
     *
     * @param request 请求体（{@code {width, height?, open_count?, mounting?, craft_tier?, style?, formula?, craft?}}）。
     *                <b>原样透传</b>：缺省值由 ai-agent 端点给，本类不替调用方编造（防第二份默认口径）
     * @return 算料结果（数值 + 后端产出的可读公式串）
     */
    public CraftCalcResult calc(Map<String, Object> request) {
        if (request == null || request.get("width") == null) {
            throw unavailable(endpoint(), "缺少必填入参 width（窗宽，米）", null);
        }
        String url = endpoint(CALC_PATH);
        if (!StringUtils.hasText(serviceToken)) {
            throw unavailable(url, "未配置 ai-agent.service-token", null);
        }
        Map<String, Object> payload = withTenantContext(request);
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set("X-Service-Token", serviceToken);

            ResponseEntity<String> response = restTemplate.exchange(
                    url, HttpMethod.POST, new HttpEntity<>(payload, headers), String.class);

            JsonNode root = objectMapper.readTree(response.getBody());
            if (root == null || !root.path("success").asBoolean(false)) {
                log.error("算料试算端点返回失败: url={}, status={}, body={}",
                        url, response.getStatusCode(), response.getBody());
                throw unavailable(url, "算料试算端点返回 success != true", null);
            }
            JsonNode data = root.path("data");
            if (data.path("fabric_meters").isMissingNode() || data.path("fabric_meters").isNull()) {
                log.error("算料试算端点响应缺 data.fabric_meters，拒绝把 0 当用料: url={}, body={}",
                        url, response.getBody());
                throw unavailable(url, "算料试算端点响应缺少 data.fabric_meters（拒绝把 0 当用料）", null);
            }
            if (!StringUtils.hasText(data.path("formula_text").asText(null))) {
                log.error("算料试算端点响应缺 data.formula_text，拒绝自拼公式: url={}, body={}",
                        url, response.getBody());
                throw unavailable(url, "算料试算端点响应缺少 data.formula_text（公式串必须由后端产出，Java 侧不自拼）", null);
            }
            return new CraftCalcResult(
                    data.path("fabric_meters").decimalValue(),
                    data.path("pleat_count").asInt(),
                    data.path("per_panel_pleats").asInt(),
                    data.path("per_fold").decimalValue(),
                    data.path("fullness").decimalValue(),
                    data.path("fullness_actual").isMissingNode() || data.path("fullness_actual").isNull()
                            ? null : data.path("fullness_actual").decimalValue(),
                    data.path("formula_used").asText(null),
                    data.path("formula_text").asText(null),
                    data.path("source").asText(null),
                    data.path("craft_tier").asText(null),
                    data.path("warning").asText(""),
                    // 自动推导的工艺配置（issue #5201 = 母单 #5200 子单 A）：**原样搬运**。
                    // 键**缺席或为 null** ⇒ `null`（= 本次调用没走三项输入通路）；
                    // 非空 ⇒ 契约 §四 的完整对象（含 `candidates` 数组）。
                    // ⚠️ 本类**不读它的内部键、不补默认值、不重算** —— Java 侧复制第二份算料逻辑
                    // 就是判据 10（`plan.meters == data.fabric_meters` 单点）要红的形态。
                    data.path("plan").isObject()
                            ? objectMapper.convertValue(data.path("plan"),
                                    new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {
                                    })
                            : null,
                    data.path("base_meters").isNumber()
                            ? data.path("base_meters").decimalValue() : null,
                    data.path("processing_meters").isNumber()
                            ? data.path("processing_meters").decimalValue() : null,
                    data.path("calc_extras").isArray()
                            ? objectMapper.convertValue(data.path("calc_extras"),
                                    new com.fasterxml.jackson.core.type.TypeReference<List<Map<String, Object>>>() {
                                    })
                            : java.util.List.of());
        } catch (BusinessException e) {
            throw e; // fail-closed 原样上抛（不吞、不降级）
        } catch (HttpStatusCodeException e) {
            // ── 引擎**自己**拒绝了这组参数（400 / 422，issue #5287 ④）──────────────────────────
            // 与「服务不可用」是**两类**：真因在商家的参数组合上 ⇒ 必须用自己的错误码，
            // 否则商家照文案去查服务（而服务是好的），错误信息把自己指到了错的地方。
            // 判定只读**引擎给的状态码**（400 = 引擎口径拒答 / 422 = 形态校验）——
            // **不在 Java 侧复制「哪些参数组合合法」的判断**（那是第二份引擎判定）。
            if (e.getStatusCode().value() == 400 || e.getStatusCode().value() == 422) {
                throw invalidInput(url, engineErrorDetail(e), e);
            }
            log.error("算料试算端点不可达: url={}, status={}, err={}",
                    url, e.getStatusCode(), e.getMessage());
            throw unavailable(url, e.getMessage(), e);
        } catch (Exception e) {
            log.error("算料试算端点不可达: url={}, err={}", url, e.getMessage());
            throw unavailable(url, e.getMessage(), e);
        }
    }

    /**
     * 自动特征**判定**（issue #4976 包 2）：把引擎的判定结论**原样搬运**给调用方。
     *
     * <p><b>为什么与 {@link #calc} 分开</b>（不是重复端点）：算料试算对
     * <b>四爪钩 / 穿杆 / 平幔</b> 没有口径（下单页根本不发试算请求），而自动特征是
     * <b>每一行</b>都要判的 —— 判定若只挂在试算响应上，那些行会<b>丢特征</b> ⇒
     * 加工费组合键少一项 ⇒ <b>匹配不到组合价</b>。判定只吃「几何 + SKU 门幅 + 加工类型 + 租户配置」，
     * 与用料公式无关，所以本就该独立成面。</p>
     *
     * <p><b>原样搬运</b>：返回引擎 {@code data} 的键值（{@code auto_features} / {@code door_width} /
     * {@code fullness_used} / {@code notice}），Java 侧<b>不重排、不补默认值、不复制判据</b>。</p>
     *
     * <p><b>fail-closed</b>：缺 {@code data.auto_features} ⇒ 422 ——
     * 「端点没说」与「判了但没命中」必须可区分（前者静默读成后者 = 组合键少一项却无人知道）。</p>
     */
    public Map<String, Object> autoFeatures(Map<String, Object> request) {
        String url = endpoint(AUTO_FEATURES_PATH);
        if (!StringUtils.hasText(serviceToken)) {
            throw unavailable(url, "未配置 ai-agent.service-token", null);
        }
        Map<String, Object> payload = withTenantConfig(request);
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set("X-Service-Token", serviceToken);

            ResponseEntity<String> response = restTemplate.exchange(
                    url, HttpMethod.POST, new HttpEntity<>(payload, headers), String.class);

            JsonNode root = objectMapper.readTree(response.getBody());
            if (root == null || !root.path("success").asBoolean(false)) {
                log.error("自动特征端点返回失败: url={}, status={}, body={}",
                        url, response.getStatusCode(), response.getBody());
                throw unavailable(url, "自动特征端点返回 success != true", null);
            }
            JsonNode data = root.path("data");
            if (!data.path("auto_features").isArray()) {
                log.error("自动特征端点响应缺 data.auto_features，拒绝把「端点没说」当成「没判」: url={}, body={}",
                        url, response.getBody());
                throw unavailable(url, "自动特征端点响应缺少 data.auto_features（空列表 = 不判，键必须存在）", null);
            }
            @SuppressWarnings("unchecked")
            Map<String, Object> result = objectMapper.convertValue(data, Map.class);
            return result;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            log.error("自动特征端点调用失败: url={}, error={}", url, e.getMessage());
            throw unavailable(url, "调用自动特征端点失败: " + e.getMessage(), e);
        }
    }

    /**
     * 门幅规则（issue #5043 包 2b）—— 前端 {@code door-width-plan.ts} 的口径搬到服务端后的**读面**。
     *
     * <p><b>为什么独立于 {@code /orders/craft-calc}</b>：下单页的规则要在<b>发试算请求之前</b>用
     * （{@code pickAutoSkuForColor} 靠它决定选哪个 SKU/门幅），而试算请求<b>本身</b>要带门幅
     * ⇒ <b>鸡生蛋</b>。且 <b>四爪钩 / 穿杆 / 平幔</b> 不发试算请求（用户 2026-09-21 裁定：
     * 这三类工艺<b>不影响用料和门幅</b>）⇒ 规则面不能挂在试算上。</p>
     *
     * <p><b>单一真值</b>：规则解与幅数只在 ai-agent 的
     * {@code backend/ai-agent-service/app/tools/curtain_calc.py::build_quote(..., fabric_widths=...)}
     * → {@code resolve_fabric_plan}；裁决只在 {@code judge_door_width_choice} ——
     * 本方法与控制器只<b>搬运</b>，Java 侧不复制规则。租户配置由 {@link #withTenantConfig} 注入
     * （规则要读它的 {@code hem_margin}）。</p>
     */
    public Map<String, Object> doorWidthPlan(Map<String, Object> request) {
        String url = endpoint(DOOR_WIDTH_PLAN_PATH);
        if (!StringUtils.hasText(serviceToken)) {
            throw unavailable(url, "未配置 ai-agent.service-token", null);
        }
        Map<String, Object> payload = withTenantContext(request);
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set("X-Service-Token", serviceToken);

            ResponseEntity<String> response = restTemplate.exchange(
                    url, HttpMethod.POST, new HttpEntity<>(payload, headers), String.class);

            JsonNode root = objectMapper.readTree(response.getBody());
            if (root == null || !root.path("success").asBoolean(false)) {
                log.error("门幅规则端点返回失败: url={}, status={}, body={}",
                        url, response.getStatusCode(), response.getBody());
                throw unavailable(url, "门幅规则端点返回 success != true", null);
            }
            JsonNode data = root.path("data");
            if (!data.path("state").isTextual()) {
                log.error("门幅规则端点响应缺 data.state，拒绝把「端点没说」当成「不可判定」: url={}, body={}",
                        url, response.getBody());
                throw unavailable(url, "门幅规则端点响应缺少 data.state（single_panel / needs_splice / undecidable）", null);
            }
            @SuppressWarnings("unchecked")
            Map<String, Object> result = objectMapper.convertValue(data, Map.class);
            return result;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            log.error("门幅规则端点调用失败: url={}, error={}", url, e.getMessage());
            throw unavailable(url, "调用门幅规则端点失败: " + e.getMessage(), e);
        }
    }

    private String endpoint() {
        return endpoint(CALC_PATH);
    }

    private String endpoint(String path) {
        return (StringUtils.hasText(baseUrl) ? baseUrl : "http://localhost:8000")
                .trim().replaceAll("/+$", "") + path;
    }

    /**
     * 算料请求 + **本租户配置**（issue #4528 = 包 E）。
     *
     * <p>三条口径：</p>
     * <ol>
     *   <li><b>缺行 ⇒ 不加 {@code config} 键</b>：算料引擎用它的默认值 ⇒ 未配置租户的算料结果
     *       与包 D 合并后**逐值一致**（把默认值从 Java 侧发过去 = 第二份会漂的默认值）；</li>
     *   <li><b>不改调用方的 map</b>：返回新 map（请求对象可能是上游复用的，就地改会污染它）；</li>
     *   <li><b>无租户上下文 ⇒ 不查不注入</b>（内部/无租户调用保持 #4528 之前的行为，
     *       不猜一个租户去读别人的配置）。</li>
     * </ol>
     */
    /** 算料请求 + 租户配置 + 选中项规则（V280）。 */
    private Map<String, Object> withTenantContext(Map<String, Object> request) {
        Map<String, Object> payload = withTenantConfig(request);
        if (addonRuleResolver == null || payload.containsKey("calc_rules")) {
            return payload;
        }
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            return payload;
        }
        java.util.List<Map<String, Object>> rules = addonRuleResolver.resolveCalcRules(tenantId, request);
        if (rules.isEmpty()) {
            return payload;
        }
        Map<String, Object> next = new LinkedHashMap<>(payload);
        next.put("calc_rules", rules);
        return next;
    }

    private Map<String, Object> withTenantConfig(Map<String, Object> request) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            return request;
        }
        CraftCalcConfig row = craftCalcConfigMapper.selectActiveByTenant(tenantId);
        if (row == null) {
            return request;
        }
        Map<String, Object> payload = new LinkedHashMap<>(request);
        payload.put("config", row.toConfigMap());
        return payload;
    }

    /**
     * 算料引擎的**默认配置**（issue #4528）—— 缺配置行的租户读面用它 + {@code source='default'}。
     *
     * <p>为什么不在这里写一份默认常量：默认值就是算料口径的一部分，唯一实现在
     * {@code curtain_calc.DEFAULT_CRAFT_CALC_CONFIG}；Java 侧再抄一份 = <b>第二份会漂的默认值</b>
     * （引擎改默认、这里没跟 ⇒ 页面显示的「系统默认值」与实际算料口径不一致）。</p>
     *
     * @throws BusinessException 422（fail-closed）：不可达 / 未配置 token / 外壳失败 / 缺 {@code data.config}
     */
    public Map<String, Object> defaultConfig() {
        String url = endpoint(DEFAULTS_PATH);
        if (!StringUtils.hasText(serviceToken)) {
            throw unavailable(url, "未配置 ai-agent.service-token", null);
        }
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set("X-Service-Token", serviceToken);
            ResponseEntity<String> response = restTemplate.exchange(
                    url, HttpMethod.GET, new HttpEntity<>(headers), String.class);
            JsonNode root = objectMapper.readTree(response.getBody());
            if (root == null || !root.path("success").asBoolean(false)) {
                log.error("算料默认配置端点返回失败: url={}, body={}", url, response.getBody());
                throw unavailable(url, "算料默认配置端点返回 success != true", null);
            }
            JsonNode config = root.path("data").path("config");
            if (!config.isObject() || config.isEmpty()) {
                log.error("算料默认配置端点响应缺 data.config，拒绝凭空造默认值: url={}, body={}",
                        url, response.getBody());
                throw unavailable(url, "算料默认配置端点响应缺少 data.config（拒绝凭空造一份默认值）", null);
            }
            return objectMapper.convertValue(config, new com.fasterxml.jackson.core.type.TypeReference<>() {
            });
        } catch (BusinessException e) {
            throw e; // fail-closed 原样上抛（不吞、不降级）
        } catch (Exception e) {
            log.error("算料默认配置端点不可达: url={}, err={}", url, e.getMessage());
            throw unavailable(url, e.getMessage(), e);
        }
    }

    /**
     * 引擎的**参数校验类**拒绝（issue #5287 ④）—— 与 {@link #unavailable} 是**两类**，不得混用：
     * 真因在商家自己的参数组合（如「定高买宽 + 拼次 2」），报「算料服务不可用」会把商家引去查服务。
     *
     * <p>{@code httpStatus = 400}（与 ai-agent 端点同码）：这是**调用方的入参**问题，不是服务端故障。</p>
     */
    private BusinessException invalidInput(String url, String reason, Exception cause) {
        BusinessException e = new BusinessException(ERR_CRAFT_CALC_INVALID_INPUT,
                "算料参数不合法，本次试算已中止（不给 0 米）：" + reason,
                400,
                "请按上面的原因改**参数组合**后重新试算（例如「定高买宽」是买宽订单、零拼接 ⇒ 拼次只能为 0）；"
                        + "算料服务本身是好的，不需要重启 ai-agent（当前服务地址 " + url + "）。"
                        + "用料米数必须来自算料引擎（真值源 §8 褶数法），系统不会用 0 或前端自拼的公式顶替。");
        if (cause != null) {
            e.initCause(cause);
        }
        return e;
    }

    /**
     * 从引擎的 4xx 响应体里取**它自己给的原因**（`detail.error.message`；取不到 ⇒ 原样给响应体）。
     *
     * <p>⚠️ **不编原因**：这是「把引擎的话搬给商家」的搬运动作，不是第二份判定（判据 4 的精神 ——
     * 前端/Java 都不许自己判「这个组合合不合法」）。</p>
     */
    private String engineErrorDetail(HttpStatusCodeException e) {
        try {
            JsonNode error = objectMapper.readTree(e.getResponseBodyAsString()).path("detail").path("error");
            String message = error.path("message").asText("");
            if (StringUtils.hasText(message)) {
                return message;
            }
        } catch (Exception ignored) {
            // 响应体不是本端点的信封（如 FastAPI 形态校验的 detail 数组）⇒ 退回原样响应体
        }
        return e.getResponseBodyAsString();
    }

    private BusinessException unavailable(String url, String reason, Exception cause) {
        BusinessException e = new BusinessException(ERR_CRAFT_CALC_UNAVAILABLE,
                "算料服务（ai-agent）不可用，无法试算用料米数，已中止本次试算（不给 0 米）：" + reason,
                422,
                "请确认 ai-agent-service 已启动、且 ai-agent.base-url / ai-agent.service-token 配置正确"
                        + "（当前服务地址 " + url + "）；确认后重新试算。"
                        + "用料米数必须来自算料引擎（真值源 §8 褶数法），系统不会用 0 或前端自拼的公式顶替。");
        if (cause != null) {
            e.initCause(cause);
        }
        return e;
    }

    /**
     * 试算结果。
     *
     * @param fabricMeters 用料米数（褶数法：`每折吃布 × 褶数 + 余量`）
     * @param pleatCount 褶数（按开数取整后的总褶数）
     * @param perPanelPleats 每片褶数
     * @param perFold 每折吃布（米）：**恒为单色系数**（拼色不改每折吃布 —— issue #7560）；
     *                拼色的「0.65 / 1.2 米」是**配布定长**，不是每折系数
     * @param fullness **理论**倍数（档位名义值，standard 2.0 / economy 1.8）
     * @param fullnessActual **实际**倍数（用料 ÷ 窗宽；与理论倍数语义不同，展示取实际值）
     * @param formulaUsed 算式（{@code fixed_height_pleats} / {@code fixed_width_pleats}）
     * @param formulaText 可读公式串（**ai-agent 后端产出**，前端直接展示，不得自拼）
     * @param source 取值来源（{@code formula} / 人工指定 / 客户自报）
     * @param craftTier 工艺档位
     * @param warning 非阻塞告警（如转定宽买高）
     * @param plan 自动推导的工艺配置（issue #5201 = 母单 #5200 子单 A；契约 §四）。
     *             {@code null} = 本次调用没走三项输入通路（未接线调用方口径逐值不变）；
     *             非空 = 引擎给的完整对象，**原样搬运**（本类不读内部键、不补默认值、不重算）。
     */
    public record CraftCalcResult(BigDecimal fabricMeters,
                                  int pleatCount,
                                  int perPanelPleats,
                                  BigDecimal perFold,
                                  BigDecimal fullness,
                                  BigDecimal fullnessActual,
                                  String formulaUsed,
                                  String formulaText,
                                  String source,
                                  String craftTier,
                                  String warning,
                                  Map<String, Object> plan,
                                  BigDecimal baseMeters,
                                  BigDecimal processingMeters,
                                  List<Map<String, Object>> calcExtras) {
        /** 兼容旧构造（测试/旧响应无规则字段）：base/processing 回落 fabric_meters，extras 为空。 */
        public CraftCalcResult(BigDecimal fabricMeters, int pleatCount, int perPanelPleats,
                               BigDecimal perFold, BigDecimal fullness, BigDecimal fullnessActual,
                               String formulaUsed, String formulaText, String source,
                               String craftTier, String warning, Map<String, Object> plan) {
            this(fabricMeters, pleatCount, perPanelPleats, perFold, fullness, fullnessActual,
                    formulaUsed, formulaText, source, craftTier, warning, plan,
                    fabricMeters, fabricMeters, java.util.List.of());
        }
    }
}
