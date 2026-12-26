package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.ProductionCraft;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOperationPosition;
import com.migao.admin.entity.ProductionRouteRule;
import com.migao.admin.entity.ProductionRouteSignal;
import com.migao.admin.entity.ProductionRouteTemplate;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import com.migao.admin.mapper.ProductionOperationPositionMapper;
import com.migao.admin.mapper.ProductionRouteRuleMapper;
import com.migao.admin.mapper.ProductionRouteSignalMapper;
import com.migao.admin.mapper.ProductionRouteTemplateMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 工序库 / 工艺路线**只读**消费者（issue #4116 P0-2）。
 *
 * <p>背景（取证事实）：{@code production_operations} / {@code production_routings} 自 V49 建表起
 * **零消费者、零种子** ⇒ 商家无配置入口、库里无数据、§3 工艺路线在 DB 层不可查不可展示。
 * 本类补上「可查询/可展示」这一半：读**工序库目录 + 工艺路线**并按展示口径整形。
 * 工序数与路线数**不在此写死**：它们随迁移漂移（V56 加过工序、V58 加过路线），
 * 写死即制造「注释与实际不符且不会变红」的假声明（issue #4259 ②）。</p>
 *
 * <h2>工序来源已切到新结构（P2b，issue #4459 = 母单 #4423）</h2>
 * <p>旧模型是 9 条「{@code (部位 × 工艺)} 展开快照」（{@code production_routings.operations} 里
 * 每道工序名把部位编码进名字：{@code 精裁-布}/{@code 布三边}…）。新模型 =
 * <b>1 条具名主线</b>（{@code production_route_templates.mainline}，逻辑工序名）+
 * <b>规则表</b>（{@code production_route_rules}：工艺/选项触发 insert/remove/factor）+
 * <b>部位价目与适用性</b>（{@code production_operation_positions}）。
 * 本类读**新**结构，旧两表 {@code production_option_routings} / {@code production_option_factors}
 * 的读取点**已全部收口**（V73 把它们的活跃行软删；表先不 DROP）。</p>
 *
 * <p><b>规则应用语义不在此实现</b>：它落在 {@link ProcessingOrderService} 的
 * {@code buildRoute}，与真值源 {@code routing.py::build_route_v2} 逐字同口径。
 * 本类只做「读库 + 稳定排序」—— 排序必须确定（{@code (priority, id)}），
 * 否则同一张单两次生成会得到不同工序序列与计件工资。</p>
 *
 * <p><b>只读边界（本类明确不做）</b>：本类**只有** SELECT，端点也只有 GET。工序库的写面
 * （改单价/停用/排序）在 {@link ProductionOperationCommandService}，路线的写面在
 * {@link ProductionRoutingCommandService} —— 读写分开，写面不在本类里开口子。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionOperationQueryService {

    /**
     * 「有工序、有价、**有意不消费**（等客户确认）」的工序集合（issue #4308 P4；真值源 =
     * {@code backend/ai-agent-service/app/production/routing.py::PENDING_CUSTOMER_CONFIRMATION_OPERATIONS}）。
     *
     * <p><b>这不是缺陷清单，是提问清单</b>：issue #4261 逐项登记了为什么必须问客户
     * （裁剪vs精裁是否两道 / 质检是否每单必做 / 腰靠垫归属 / 罗马帘整套工序 / 纱帘熨烫定型）——
     * 猜出来的工序与单价会**直接算成工人工资**，故一律不猜。</p>
     *
     * <p>⚠️ <b>与 routing.py 同源由测试守</b>（Java 无法 import Python）：
     * {@code ProductionRouteSignalMigrationTest} 逐字解析 {@code routing.py} 的
     * {@code frozenset} 并与本常量**双向比对**（少一道/多一道都红）。改一处不改另一处即红 ——
     * 抄一份字面量而不守，就是第二份口径。</p>
     */
    public static final Set<String> PENDING_CUSTOMER_CONFIRMATION_OPERATIONS =
            Set.of("裁剪-布", "裁剪-纱", "质检", "腰靠垫");

    /**
     * 旧工序名 → 逻辑工序名（35 条，与真值源 {@code routing.py::OPERATION_LOGICAL_NAMES} 逐字同源）。
     *
     * <p>为什么需要它：{@code production_operations.name} 仍是**旧名**（把部位编码进名字：
     * {@code 精裁-布}/{@code 布三边}），而新结构（主线 / 规则表 / 部位价目）用**逻辑名**
     * （{@code 精裁}/{@code 三边}）。两侧要互相翻译，翻译表**只此一份**。</p>
     */
    private static final Map<String, String> OPERATION_LOGICAL_NAMES = withSheerVariants(logicalNamePairs());

    /**
     * **引擎数量目录的 Java 侧增量**（issue #6117）—— 见 {@link #ENGINE_QTY_OPERATIONS}。
     *
     * <p>逐条写出（不用「去后缀」推导）。⚠️ 本常量是「Java 表 = 引擎目录」的**唯一差额**，
     * 由 {@code tests/unit_ci_workflows/test_production_catalog_seed.py} 的
     * {@code test_java_engine_qty_catalog_matches_python_catalog} 双向钉住。</p>
     */
    private static final List<String> ENGINE_QTY_OPERATIONS_EXTRA = List.of("配料", "打包", "出库");

    /**
     * 🔴 <b>引擎数量目录（= 算料引擎 {@code routing.py::OPERATION_CATALOG} 的键集）的 Java 侧单一份</b>
     * （issue #6117）—— 回答「这道工序**有没有**数量口径」。没有 ⇒ 派工应做数量走兜底 1
     * （{@code qty_source=fallback}），商家面前必须**可见**（本单治的就是它的静默），
     * **口径本身一字不改**（用户 2026-10-03 裁定「保留兜底 1，但写面告警 + 读面标记」）。
     *
     * <p><b>为什么不能另造第二份清单</b>：{@link #OPERATION_LOGICAL_NAMES} 的**键集**本就是引擎目录
     * 的键集减 {@link #ENGINE_QTY_OPERATIONS_EXTRA 三道}——实测：{@code OPERATION_CATALOG} 42 键 =
     * 该表 39 键 + {@code 配料} / {@code 打包} / {@code 出库}，且该表键集与 {@code OPERATION_CATALOG}
     * 键集**无差**（issue #7523 追加「出库」：整卷布料单的出库工序，单位 卷）。
     * 而该表已由 {@code ProductionOperationQueryServiceTest#logicalNameTableMatchesTruthSource}
     * **逐条双向**对着 {@code routing.py::_LOGICAL_NAME_PAIRS} 钉住（Java 无法 import Python ⇒
     * 逐字解析真值源文本是唯一可失败的同源判据）。故此处只增加「差额 + 判定」，
     * 不复制 39 条字面量；差额本身由 Python 侧
     * {@code test_production_catalog_seed.py::test_java_engine_qty_catalog_matches_python_catalog}
     * 对着 {@code OPERATION_CATALOG} 双向钉住 ⇒ **两语言任一侧漂移都有一处会红**。</p>
     */
    public static final Set<String> ENGINE_QTY_OPERATIONS = engineQtyOperations();

    private static Set<String> engineQtyOperations() {
        Set<String> out = new LinkedHashSet<>(OPERATION_LOGICAL_NAMES.keySet());
        out.addAll(ENGINE_QTY_OPERATIONS_EXTRA);
        return Set.copyOf(out);
    }

    /**
     * 引擎按**单位**选数量口径的单位集（= ai-agent `routing.py::KNOWN_QTY_UNITS`，issue #10175）。
     *
     * <p>目录外工序显式带这些单位 ⇒ 单位本身就是数量口径（米→用料米数 / 折→褶数 / 孔→孔数 /
     * 幅→套数（#10347：1 套成品帘 = 1）/ 套→套数 / 卷→卷数）⇒ 不再算「缺口径」。「个 / 件」与未登记单位不在本表内：
     * 引擎不产出该量 ⇒ 仍按 1 计并告警。与 Python 侧逐字一致由
     * {@code test_production_catalog_seed.py::test_java_known_qty_units_match_engine_known_units} 钉住。</p>
     */
    public static final List<String> KNOWN_QTY_UNITS = List.of("米", "折", "幅", "孔", "套", "卷");

    /**
     * 存量单位归一（issue #10351）：成品帘的旧单位 `折 / 孔` 在显示与计件口径上统一为 `幅`。
     * 面料单的 `卷` 属于卷数口径（issue #10402），必须原样保留——卷 ≠ 幅。
     * 读面与写面共用本方法；未知 / 空值原样返回（不猜）。
     */
    public static String displayUnit(String unit) {
        if (unit == null) {
            return null;
        }
        String text = unit.trim();
        return ("折".equals(text) || "孔".equals(text)) ? "幅" : text;
    }

    /**
     * 引擎数量目录的**读面字段名**（issue #6117）：读面（工序库目录 / 工艺项）与写面
     * （新增/更新工序的响应）**同一个键**—— 沿用既有读面形态，不新造第二套（用户裁定第 2 条）。
     * 值语义：{@code true} = 该工序**没有**可用的数量口径（目录外且单位不在
     * {@link #KNOWN_QTY_UNITS}）⇒ 派工应做数量按 1 计（issue #10175）。
     */
    public static final String QTY_RULE_MISSING_KEY = "qty_rule_missing";

    /**
     * 写面告警的可读文案（issue #6117；仅在该工序不在算料目录内时出现，其余情况为 {@code null}）。
     */
    public static final String QTY_RULE_MISSING_HINT =
            "该工序不在算料目录内，派工应做数量将按 1 计";

    /**
     * 该工序名**有没有**数量口径（issue #6117）—— 「动工单时送给算料引擎的那个名」是否为
     * {@link #ENGINE_QTY_OPERATIONS} 的成员。
     *
     * <p>两侧共用本方法（读面 {@link #operationView} / 写面
     * {@code ProductionOperationCommandService#create}）⇒ 判定只有一份，不会两边分叉。</p>
     */
    public static boolean hasQtyRule(String operationName) {
        return operationName != null && ENGINE_QTY_OPERATIONS.contains(operationName);
    }

    /**
     * 该工序是否**缺**数量口径：{@code true} ⇒ 派工应做数量按 1 计（{@code qty_source=fallback}）。
     *
     * <p>判定顺序：</p>
     * <ol>
     *   <li>名字在引擎目录（变体名）或是**逻辑工序名**（如 {@code 韩褶}）⇒ 有口径（issue #6117）；</li>
     *   <li>目录外工序（商家自建，如下料 / 外帘配料）但库内单位属于 {@link #KNOWN_QTY_UNITS} ⇒
     *       **单位即口径**（issue #10175：下料=米 ⇒ 取用料米数；不再因为名字不在目录就按 1 计件）；</li>
     *   <li>其余（无单位 / 个 / 件 / 未知单位）⇒ 缺 ⇒ {@code true}。</li>
     * </ol>
     * <p>读面 {@link #operationView} 与写面共用本方法（判定只有一份）。</p>
     */
    public static boolean qtyRuleMissing(String operationName, String unit) {
        if (operationName == null) {
            return true;
        }
        if (hasQtyRule(operationName) || OPERATION_LOGICAL_NAMES.containsValue(operationName)) {
            return false;
        }
        if (unit == null) {
            return true;
        }
        return !KNOWN_QTY_UNITS.contains(displayUnit(unit));
    }

    /**
     * {@link #OPERATION_LOGICAL_NAMES} 的合成入口：{@link #logicalNamePairs()}（**35 条**，被
     * {@code ProductionOperationQueryServiceTest#logicalNameTableMatchesTruthSource} 逐条冻结）
     * + **4 条纱帘变体**（issue #4937）。
     *
     * <p>🔴 <b>为什么必须新增这 4 条</b>：{@code 熨烫 / 定型 / 复烫 / 车被} 原来被
     * {@code applicable} 过滤挡在纱帘路线之外 ⇒ 库里从来没建过它们的纱帘变体；
     * 本包把那条过滤整块删除 ⇒ 这 4 道会进纱帘路线，{@code normalizeOperationName} 若认不出
     * 「{@code 熨烫-纱}」这种名字，实例化侧就会把它当成**商家自建工序**（原样返回）
     * ⇒ 位次判据与缺工序判据同时失真。</p>
     *
     * <p>⚠️ <b>为什么另起一段而不是往 {@link #logicalNamePairs()} 里加</b>：那 35 条被
     * {@code ProductionOperationQueryServiceTest#logicalNameTableMatchesTruthSource} 与
     * {@code V97} 的守卫逐条冻结 ⇒ 与 {@code variantNames()} / {@code headVariants()} 同款，
     * 新增条目只能落在冻结段之外的这一处。</p>
     */
    private static Map<String, String> withSheerVariants(Map<String, String> names) {
        Map<String, String> out = new LinkedHashMap<>(names);
        out.put("熨烫-纱", "熨烫");
        out.put("定型-纱", "定型");
        out.put("复烫-纱", "复烫");
        out.put("车被-纱", "车被");
        return Map.copyOf(out);
    }

    /**
     * 逻辑工序名 → **该部位的变体名**（{@code production_operations.name} 的旧名）—— **显式逆索引**。
     *
     * <p>新结构用逻辑名（{@code 精裁} / {@code 三边} / {@code 车被}），而
     * {@code production_operations} 仍是旧名（{@code 精裁-布} / {@code 布三边} / {@code 布帘车被}）
     * ⇒ 读库取元数据（单位/单价/必完/开始标记/作用域）前必须把逻辑名映射回**该租户库里的变体名**。</p>
     *
     * <p>🔴 <b>为什么必须是显式表，而不是「逻辑名 + 部位后缀」的字符串规则</b>（P2b 实测：0/9）：
     * {@code 三边} 的布帘变体是 {@code 布三边}（**无 {@code -} 分隔**）、
     * {@code 车被} 的布帘变体是 {@code 布帘车被}（**前缀而非后缀**）——
     * 规则推导对这两道分别得到 {@code 三边-布} / {@code 车被-布}，库里都没有
     * ⇒ {@code variantNameOf} 返回 {@code null} ⇒ **该部位的每一条路线**都在实例化时 fail-closed
     * （真值源里 {@code 布帘×韩褶} 的 11 道会解析成 9 道 + 2 个 null）。</p>
     *
     * <p>与真值源 {@code routing.py::OPERATION_LOGICAL_NAMES} 同款口径：**逐条显式写出，
     * 不用字符串规则推导**。键 = 逻辑名，值 = 部位 → 变体名；漂移护栏 =
     * {@code ProductionOperationQueryServiceTest} 逐字解析 {@code routing.py} 的
     * {@code _LOGICAL_NAME_PAIRS} 并与本表**双向比对**。</p>
     *
     * <p><b>不含**部位无关**的工序</b>（{@code 外帘打卷} / {@code 外帘装袋} / {@code 外帘发货} /
     * {@code 质检} / {@code 抱枕} / {@code 腰靠垫}）—— 三种部位同名，由
     * {@link #variantNameOf} 的裸名兜底覆盖，写进来只是把同一件事写三遍。</p>
     *
     * <p>🔴 <b>两张 builder 合成（issue #4777）</b>：{@link #variantNames()} = 35 条旧名对的
     * **反向索引**（30 条，含 #4707 的 {@code 裁剪 × 布料} 回落）；{@link #headVariants(Map)}
     * = **21 条帘头条目**（逐条显式写出）。为什么帘头**另起一段**而不是并进
     * {@link #variantNames()}：后者被 {@code V97} 的守卫
     * （{@code test_v97_variant_map_matches_production_code}）**逐条冻结**为 30 条字面量
     * （它是已发布迁移的判据口径），而 {@code V97} 是**已发布迁移**（红线：不得改）
     * ⇒ 帘头条目只能落在 {@code variant(...)} 之后的另一段里。两段**都在本文件内**、
     * 都**逐条显式写出** ⇒ 不构成第二份口径。</p>
     */
    private static final Map<String, Map<String, String>> VARIANT_NAMES = variantNamesWithCurtainHead();

    /**
     * **基线三部位**（布帘/纱帘/帘头；迁移 V71 的闭词表）—— 部位值域的**单一出处**。
     *
     * <p>issue #4614：路线写面（新建路线的默认适用帘种）与工序写面（新增工序的默认适用部位）
     * 用的是**同一个值域**；各写一份必然漂移，而漂移的形态是「前端勾得出的部位、后端收不下」
     * （或反过来）⇒ 商家在界面上选得动、提交却 422。故此处只留一份，两处引用。</p>
     *
     * <p>⚠️ 它只是**基线**，不是完整值域：矩阵里出现的第 4 个部位（如 {@code 布料}，V79）
     * 同样合法（见 {@code ProductionOperationCommandService.rejectUnknownPositions}）。</p>
     */
    public static final List<String> BASELINE_POSITIONS = List.of("布帘", "纱帘", "帘头");

    /**
     * 去部位化（issue #4883）后，同一逻辑工序**唯一**价的取行来源 —— 用户裁定「取布帘价」。
     *
     * <p>只用于 {@link #collapseToLogical} 的选行与 {@link #variantNameOf} 的变体名回落，
     * <b>不是</b>新的值域：{@code BASELINE_POSITIONS} 仍是部位处的值域出处。</p>
     */
    public static final String COLLAPSE_PRICE_SOURCE_POSITION = "布帘";

    /**
     * 矩阵塌缩（V102）后幸存行的 {@code position} —— **中性值，不是部位**（部位维已退场）。
     *
     * <p>出处 = `backend/admin-api/src/main/resources/db/migration-archive/V102__retire_applicability_flag.sql`
     * （与 `backend/admin-api/src/main/resources/db/init/schema.sql` 的矩阵终态字面量逐字一致）。读面必须**认出**它：塌缩行的变体元数据
     * （{@code group} / {@code unit} / {@code variant_operation_id}）只能按
     * {@link #COLLAPSE_PRICE_SOURCE_POSITION 取价同一行}解析 —— 按中性值查变体必然落空，
     * 于是库里只有变体名的工序会静默变 null（issue #5008：商家面「未分组」+ 行尾 `—`）。</p>
     *
     * <p>它**不进** {@link #POSITION_LIMIT_VOCABULARY}（理由见那里）：这个值永不可能等于任何实例化部位。</p>
     */
    public static final String COLLAPSE_NEUTRAL_POSITION = "通用";

    /**
     * **规则级「部位限定」的闭词表**（issue #4962）：{@link #BASELINE_POSITIONS 基线三部位}
     * **∪ 第 4 个部位**（{@code 布料}，布料单专用 —— 与 {@code ProcessingOrderService.FABRIC_POSITION}
     * 逐字同源，**不另抄一个字面量**）。
     *
     * <p>用户裁定（2026-09-21 逐字）：「如果有一些工序只能布帘有或者纱帘有，可以在适用条件上设置」
     * ⇒ 「适用条件」加回**部位维**（{@code production_route_rules.position}）。该维此前被
     * issue #4937 / O2 整块退场，本单只恢复它一处（其余退场面照旧）。</p>
     *
     * <p>为什么是**闭词表**而不是「矩阵里有什么就收什么」：退场期间 `V104` 把矩阵存活行的
     * {@code position} 塌缩成了中性值 {@code 通用} ⇒ 按矩阵取值域会收下一个**永不可能等于任何
     * 实例化部位**的「部位」，那就是「规则已落库但永不生效」的黑洞（本仓明令要显式失败的形态）。
     * 实例化侧真正会传的部位只有这 4 个（{@code buildRoute} 的 {@code position} 参数）。</p>
     */
    public static final List<String> POSITION_LIMIT_VOCABULARY = positionLimitVocabulary();

    /**
     * **条件规则写面**的部位取值域（issue #10397）：{@link #POSITION_LIMIT_VOCABULARY} 去掉
     * {@code 布料}。面料单自 #10390 起为独立路线、不消费任何条件规则 ⇒ 规则里写
     * {@code position=布料}（触发维或规则级限定）永不生效；路线模板 / 工序格的
     * {@code positions} 仍可用 {@code 布料}（布料工序路线还要用），故只收窄规则写面。
     */
    public static final List<String> RULE_POSITION_VOCABULARY = POSITION_LIMIT_VOCABULARY.stream()
            .filter(position -> !ProcessingOrderService.FABRIC_POSITION.equals(position))
            .toList();

    private static List<String> positionLimitVocabulary() {
        List<String> out = new ArrayList<>(BASELINE_POSITIONS);
        if (!out.contains(ProcessingOrderService.FABRIC_POSITION)) {
            out.add(ProcessingOrderService.FABRIC_POSITION);
        }
        return List.copyOf(out);
    }

    private final ProductionOperationMapper productionOperationMapper;
    /** 具名主线（新结构的「基准工序序列」载体，V71 / V72）。 */
    private final ProductionRouteTemplateMapper productionRouteTemplateMapper;
    /** 规则表（工艺/选项触发增删 + 计件系数覆盖），V71 / V72 —— 退场后**唯一**的规则真值源。 */
    private final ProductionRouteRuleMapper productionRouteRuleMapper;
    /** 部位价目 + 适用性矩阵（V71 / V72）。 */
    private final ProductionOperationPositionMapper productionOperationPositionMapper;
    /** 工艺词表 + 商户级默认工艺（V72）：缺 {@code craft} 时的兜底来源，**不写死常量**。 */
    private final ProductionCraftMapper productionCraftMapper;
    /** 信号 → 路线键映射（issue #4308，V60；派生路线键的**唯一**数据源，不再是 Java 常量）。 */
    private final ProductionRouteSignalMapper productionRouteSignalMapper;

    /** P2a 条件真值源（V252，#10206）；空 = 既有直接 new 的单元测试装配走旧规则表。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProductionRouteConditionService productionRouteConditionService;

    /** P2b 路线模板结构化真值源（V253，#10207）；空 = 既有直接 new 单测走旧 JSONB。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProductionRouteTemplateLinksService productionRouteTemplateStructureService;

    /**
     * 工序库目录：按分组 → 排序位的稳定顺序返回全部活跃工序。
     *
     * @return {total, groups:[{group, operations:[...]}]}；工序项含
     *         {id, name, library_name, group, position, scope, unit, unit_price, is_must_finish, is_start_marker, source}
     *         （{@code scope} = 部位级 {@code position} / 套级 {@code set}，V67，issue #4384 A1）。
     *         ⚠️ {@code name} = **逻辑工序名**（读时归一，issue #4642）；{@code library_name} = 库口径原名，
     *         **web 界面不得渲染**（见 {@link #operationView}）
     */
    public Map<String, Object> catalog(Long tenantId) {
        return catalog(tenantId, false);
    }

    /**
     * 工序库目录（可选包含停用行）。
     *
     * <p><b>为什么有 {@code includeDisabled}</b>（issue #9825）：工序停用后，价目行
     * （{@code production_operation_positions}）仍留在读面里 ⇒ 商家表格上仍看得见这一行，
     * 但目录只回活跃行 ⇒ 界面拿不到它的 {@code status}，看起来与停用前一模一样，抽屉还会
     * 误报「工序库里查不到」。商家面需要显式标出「已停用」并继续能启用 / 删除 ⇒ 该页的读面
     * 显式请求 {@code include_disabled=true}；**默认仍是只读活跃行**，其余消费者（工人端 /
     * Agent / 路线存在性判据）行为一字不变。</p>
     *
     * @param includeDisabled {@code true} ⇒ 同时返回 {@code status=disabled} 的行（每项带
     *                        {@code status} 键）；{@code false} ⇒ 既有口径（只读活跃行）
     */
    public Map<String, Object> catalog(Long tenantId, boolean includeDisabled) {
        List<ProductionOperation> rows = catalogOperations(tenantId, includeDisabled);

        Map<String, List<Map<String, Object>>> grouped = new LinkedHashMap<>();
        for (ProductionOperation op : rows) {
            String group = op.getGroupName() == null ? "其他" : op.getGroupName();
            grouped.computeIfAbsent(group, key -> new ArrayList<>()).add(operationView(op));
        }
        List<Map<String, Object>> groups = new ArrayList<>();
        grouped.forEach((group, items) -> {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("group", group);
            entry.put("operations", items);
            groups.add(entry);
        });

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("total", rows.size());
        result.put("groups", groups);
        return result;
    }

    /**
     * **逻辑工序目录**（issue #7749）：把工序库按逻辑名归并，供「工人档案绑定工序」的下拉选项使用。
     *
     * <p>用户 2026-10-25 选定粒度 =「按逻辑工序（如「韩褶」，布帘/纱帘通用）」：库里同一道活按部位
     * 拆成多行（{@code 韩褶-布} / {@code 韩褶-纱}），工人绑的是**岗位**而不是某一行 ⇒ 这里按
     * {@link #logicalOperationName} 归并，value = 逻辑名。</p>
     *
     * <p>只读、只含活跃工序；归并用的翻译表与读面**同一份**（不新增第二份映射）。</p>
     *
     * @return {total（逻辑工序数）, operations:[{name（逻辑名，写入 users.worker_operation 的值）,
     *         group（车间工位分组，取该组第一行的分组）, variants（库里被归并的行数）}]}
     */
    public Map<String, Object> logicalOperations(Long tenantId) {
        Map<String, Map<String, Object>> byName = new LinkedHashMap<>();
        for (ProductionOperation op : activeOperations(tenantId)) {
            String logical = logicalOperationName(op.getName());
            if (logical == null || logical.isBlank()) {
                continue;
            }
            Map<String, Object> entry = byName.get(logical);
            if (entry == null) {
                entry = new LinkedHashMap<>();
                entry.put("name", logical);
                entry.put("group", op.getGroupName() == null ? "其他" : op.getGroupName());
                entry.put("variants", 0);
                byName.put(logical, entry);
            }
            entry.put("variants", (Integer) entry.get("variants") + 1);
        }
        List<Map<String, Object>> operations = new ArrayList<>(byName.values());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("total", operations.size());
        result.put("operations", operations);
        return result;
    }

    /**
     * 本租户工序库里**有没有**这道逻辑工序（写侧校验的唯一判据，issue #7749）。
     *
     * <p>与 {@link #logicalOperations} **同一份**归并口径 ⇒ 工人档案能绑的，恰好是下拉里列出的。</p>
     */
    public boolean hasLogicalOperation(Long tenantId, String logicalName) {
        if (logicalName == null || logicalName.isBlank()) {
            return false;
        }
        String wanted = logicalName.trim();
        for (ProductionOperation op : activeOperations(tenantId)) {
            if (wanted.equals(logicalOperationName(op.getName()))) {
                return true;
            }
        }
        return false;
    }

    /**
     * 工艺路线模板：**具名主线 + 适用帘种 + 默认标记**（新结构的展示口径）。
     *
     * @return {total, routings:[{id, name, is_default, positions, mainline, status}]}
     */
    public Map<String, Object> routings(Long tenantId) {
        List<Map<String, Object>> items = new ArrayList<>();
        for (ProductionRouteTemplate template : routeTemplates(tenantId)) {
            items.add(templateView(template));
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("total", items.size());
        result.put("routings", items);
        return result;
    }

    /**
     * 路线单项展示形态（{@code GET /routings} 列表项 / 写面响应**共用同一份**，两处各拼一份必然漂移）。
     *
     * <p><b>{@code mainline} 读时归一（issue #4632）</b>：逐项走**既有**
     * {@link #normalizeOperationName}，把**存量**变体名（旧前端时代存进去的 {@code 精裁-布}）
     * 归一为逻辑工序名 —— 否则「工艺路线」tab 的主线 chip 直接渲染这个数组，界面上就还是旧名
     * （写面 #4618 只管住新写入的，管不住库里已有的）。三条边界：</p>
     * <ul>
     *   <li><b>只归一能归一的</b>：未登记的自定义工序名（{@code 测试22}）归一后等于自身 ⇒ 原样返回；</li>
     *   <li><b>不写库</b>：纯读时派生（与 S1「读时派生、不写回填」同一范式）—— 库里仍是原值，
     *       可回溯「当时存的是什么」；本类只有 SELECT（见 {@code queryServiceIsReadOnly}）；</li>
     *   <li><b>顺序与重复不变</b>：逐项 map、不去重、不排序（主线序列是计件/完工判定的输入，
     *       判重是**写面**护栏的事）。</li>
     * </ul>
     */
    public Map<String, Object> templateView(ProductionRouteTemplate template) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("id", template.getId());
        entry.put("name", template.getName());
        entry.put("is_default", Boolean.TRUE.equals(template.getIsDefault()));
        entry.put("positions", stringList(template.getPositions()));
        entry.put("mainline", normalizedMainline(template.getMainline()));
        entry.put("status", template.getStatus());
        return entry;
    }

    /**
     * 主线序列的**读时归一**（issue #4632）：逐项走 {@link #normalizeOperationName}，**顺序与重复一字不变**。
     *
     * <p>实现**只有这一处**（写面 {@code ProductionRoutingCommandService} 落库前调的是同一个
     * {@link #normalizeOperationName}）—— 另抄一份表就是第二份口径，漂移的那一份不会变红。</p>
     */
    private List<String> normalizedMainline(Object raw) {
        List<String> out = new ArrayList<>();
        for (String name : stringList(raw)) {
            out.add(normalizeOperationName(name));
        }
        return out;
    }

    /**
     * 信号映射列表（issue #4308 交付物 3 的读面）：{@code {total, signals:[{id, signal,
     * curtain_type, craft, priority, status}]}}。
     *
     * <p>写面（POST/PUT/DELETE）在 {@link ProductionRoutingCommandService} —— 与工序库
     * 「读写分开」同口径（本类只有 SELECT）。</p>
     */
    public Map<String, Object> routeSignalList(Long tenantId) {
        List<Map<String, Object>> items = new ArrayList<>();
        for (ProductionRouteSignal signal : routeSignals(tenantId)) {
            items.add(signalView(signal));
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("total", items.size());
        result.put("signals", items);
        return result;
    }

    /** 信号映射单项展示形态（列表项 / 写面响应共用同一份）。 */
    public Map<String, Object> signalView(ProductionRouteSignal signal) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("id", signal.getId());
        view.put("signal", signal.getSignal());
        view.put("curtain_type", signal.getCurtainType());
        view.put("craft", signal.getCraft());
        view.put("priority", signal.getPriority());
        view.put("status", signal.getStatus());
        return view;
    }

    /**
     * 库中现有的**路线模板名**（失败提示要**可行动**就必须能说出「库里有的是什么」，
     * 而不是只说「没找到」）。默认模板带 {@code （默认）} 后缀标注。
     */
    public List<String> routingKeys(Long tenantId) {
        List<String> names = new ArrayList<>();
        for (ProductionRouteTemplate template : routeTemplates(tenantId)) {
            names.add(Boolean.TRUE.equals(template.getIsDefault())
                    ? template.getName() + "（默认）" : template.getName());
        }
        return names;
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 新结构读面（P2b，issue #4459）—— 实例化的**唯一**工序来源
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * **实例化用**：该部位的具名路线模板（新结构的「基准工序序列」）。
     *
     * <p>命中口径 = 模板的 {@code positions} 含该部位；**没有**部位专属模板 ⇒ 返回 {@code null}
     * （「兜底到默认模板」是**调用方**的策略，不是库的语义 —— 与旧 {@code findRouting} 同款分工）。</p>
     *
     * <p>多命中时取 {@code (is_default DESC, created_at ASC, id ASC)} 第一条（读取侧已按此排序）：
     * 默认模板优先 ⇒ **先建者优先** ⇒ id 稳定。派生必须确定，否则同一张单两次生成会得到不同工序序列。</p>
     *
     * <p>🔴 **issue #4563（P1·涉钱）**：第二键曾是 `id`。而新建路线的 id 是 UUID（十六进制字符
     * **恒小于**种子 id 的 `rt-` 前缀）⇒ 商家新建一条 `positions` 含 `布料` 的路线就会**静默顶掉**
     * V79 种子的「布料工序路线」；叠加适用性过滤（窗帘各道对 `布料` 标 `applicable=FALSE`，
     * 只有 `配料`/`打包` 为 TRUE）⇒ **布料单只剩「打包」（丢「配料」）**，若新路线还是空壳
     * ⇒ **零工序加工单**（工人扫不了码、且没有任何东西变红）。工序 = 计件工资的输入 ⇒ 属**涉钱**。</p>
     */
    public ProductionRouteTemplate routeTemplateFor(Long tenantId, String position) {
        if (position == null) {
            return null;
        }
        for (ProductionRouteTemplate template : routeTemplates(tenantId)) {
            if (stringList(template.getPositions()).contains(position)) {
                return template;
            }
        }
        return null;
    }

    /**
     * 该租户的**默认路线模板**（回落链的终点，T1/T2 的目标）。
     *
     * <p>与 {@link #routeTemplateFor} 的分工：那个按部位选，这个按 {@code is_default} 选。
     * 每租户活跃模板中**恰好一条**默认（部分唯一索引 {@code uk_production_route_templates_tenant_default}
     * 保证 ≤1）⇒ 取第一条即确定。</p>
     *
     * <p>返回 {@code null} = 该租户**没有**默认路线 ⇒ 调用方 T3 fail-closed
     * （**不回退**任何常量或加工项目录）。</p>
     */
    public ProductionRouteTemplate defaultRouteTemplate(Long tenantId) {
        for (ProductionRouteTemplate template : routeTemplates(tenantId)) {
            if (Boolean.TRUE.equals(template.getIsDefault())) {
                return template;
            }
        }
        return null;
    }

    /**
     * 该租户的**商户级默认工艺**（缺 {@code craft} 时的兜底来源）。
     *
     * <p>规格订正（母单 #4423 评论「🔴 规格订正」）：重构后路线模板**没有工艺维**
     * ⇒ 缺 {@code craft} 不能「从默认路线取对应维」⇒ 必须引入商户级默认工艺。
     * <b>不得</b>写死常量 {@code 韩褶}（商户只做打孔时会插错工序 + 算错计件系数 = 错发工资）。</p>
     *
     * @return 默认工艺名；该租户没有默认工艺 ⇒ {@code null}（调用方按缺维处理，不猜）
     */
    public String defaultCraft(Long tenantId) {
        for (ProductionCraft craft : activeCrafts(tenantId)) {
            if (Boolean.TRUE.equals(craft.getIsDefault())) {
                return craft.getName();
            }
        }
        return null;
    }

    /**
     * 部位价目 + 适用性矩阵（**原始行**读面）：{@code (逻辑工序, 部位) → 单价 / 是否做}。
     *
     * <p>只返回**活跃**行（{@code status=active} + 未软删 + 同租户），按
     * {@code (logical_name, position)} 稳定排序 —— 取用侧按键查，顺序不影响结果，
     * 但确定序让「同一张单两次生成」的中间态可比对。</p>
     *
     * <p>⚠️ 去部位化（issue #4883）后，取用侧**不应**直接按 {@code position} 过滤取价 ——
     * 价目一律走 {@link #collapseToLogical}（一道逻辑工序一个价）。本方法保留原始行，
     * 供写面（寻址 {@code id}）与「按部位回写」等仍需矩阵行的场景使用。</p>
     */
    public List<ProductionOperationPosition> operationPositions(Long tenantId) {
        List<ProductionOperationPosition> rows = productionOperationPositionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationPosition>()
                        .eq(ProductionOperationPosition::getTenantId, tenantId)
                        .eq(ProductionOperationPosition::getDeleted, 0)
                        .eq(ProductionOperationPosition::getStatus, "active")
                        .orderByAsc(ProductionOperationPosition::getLogicalName)
                        .orderByAsc(ProductionOperationPosition::getPosition));
        return rows == null ? List.of() : rows;
    }

    /**
     * 部位价目矩阵 → **一道逻辑工序一行、一个价**（去部位化，issue #4883）。
     *
     * <p>矩阵的键曾是 {@code (逻辑工序, 部位)}；用户裁定「部位不再参与取价，取布帘价」
     * ⇒ 取用侧必须先把同一 {@code logical_name} 的多行**收敛为一行**。收敛顺序
     * （**完全确定**，不依赖 DB 返回序 —— 漂移会让同一张单两次生成得到不同工资）：</p>
     * <ol>
     *   <li>{@code applicable = TRUE} 的行优先：{@code FALSE} = 当年「该部位明确不做」，
     *       其 {@code unit_price} 一律 {@code NULL} ⇒ 优先它会把**有价**的工序（如
     *       {@code 帘头制作}：布帘格 FALSE+NULL、帘头格 TRUE+¥2.00）判成「未定价」；</li>
     *   <li>其中 {@link #COLLAPSE_PRICE_SOURCE_POSITION 布帘} 列优先（用户裁定「取布帘价」）；</li>
     *   <li>再按 {@code position} 字典序、{@code id} 升序（同部位重复行同样确定）。</li>
     * </ol>
     *
     * <p>🔴 <b>价只「选行」、绝不「回落」</b>（issue #4696，P1）：收敛行的 {@code unit_price}
     * 是 {@code NULL} ⇒ 就是**未定价**，<b>不得</b>回落 {@code production_operations.unit_price}
     * （那是 {@code NOT NULL DEFAULT 0} ⇒ 回落把「未定价」变成「真 0 元」，工人白干且无人知道）。</p>
     *
     * <p><b>为什么在代码里收敛、而不是加一条迁移把这些行软删</b>：V71 的矩阵种子是
     * {@code routing.py} ↔ {@code V71} ↔ {@code backend/admin-api/src/main/resources/db/init/schema.sql} <b>三源收敛</b>的冻结产物，
     * 且 <b>bootstrap 路径不跑迁移链</b>（{@code backend/admin-api/src/main/resources/db/init/schema.sql} 是终态种子）——
     * 在迁移里删种子行会让 bootstrap 与迁移链终态**分叉**，而那正是既有守卫要防的形态。
     * ⇒ 收敛发生在**三个取用侧共用的这一处**（读面 / 实例化 / 补价），物理行保持不动。</p>
     *
     * @return 每个 {@code logical_name} 一行，按 {@code logical_name} 升序（与
     *         {@code GET /operation-positions} 的既有「按逻辑工序名稳定排序」同口径）
     */
    public static List<ProductionOperationPosition> collapseToLogical(List<ProductionOperationPosition> rows) {
        Map<String, ProductionOperationPosition> survivors = new LinkedHashMap<>();
        if (rows != null) {
            for (ProductionOperationPosition row : rows) {
                if (row == null || row.getLogicalName() == null) {
                    continue;
                }
                ProductionOperationPosition current = survivors.get(row.getLogicalName());
                if (current == null || beatsForCollapse(row, current)) {
                    survivors.put(row.getLogicalName(), row);
                }
            }
        }
        List<String> names = new ArrayList<>(survivors.keySet());
        names.sort(String::compareTo);
        List<ProductionOperationPosition> out = new ArrayList<>();
        for (String name : names) {
            out.add(survivors.get(name));
        }
        return out;
    }

    /** {@link #collapseToLogical} 的选行比较：{@code candidate} 是否应取代 {@code current}。 */
    private static boolean beatsForCollapse(ProductionOperationPosition candidate,
                                            ProductionOperationPosition current) {
        int byApplicable = Boolean.compare(Boolean.TRUE.equals(candidate.getApplicable()),
                Boolean.TRUE.equals(current.getApplicable()));
        if (byApplicable != 0) {
            return byApplicable > 0;
        }
        int bySourcePosition = Boolean.compare(
                COLLAPSE_PRICE_SOURCE_POSITION.equals(candidate.getPosition()),
                COLLAPSE_PRICE_SOURCE_POSITION.equals(current.getPosition()));
        if (bySourcePosition != 0) {
            return bySourcePosition > 0;
        }
        int byPosition = blankSafe(candidate.getPosition()).compareTo(blankSafe(current.getPosition()));
        if (byPosition != 0) {
            return byPosition < 0;
        }
        return blankSafe(candidate.getId()).compareTo(blankSafe(current.getId())) < 0;
    }

    private static String blankSafe(String value) {
        return value == null ? "" : value;
    }

    /**
     * 规则表（**实例化用**读面）：工艺变体 / 特殊选项 / 计件系数档。
     *
     * <p>只返回**活跃**行（{@code status=active} + 未软删 + 同租户）；规则无优先级（issue #9851），
     * 按 id 排序只为结果可复现。</p>
     */
    public List<ProductionRouteRule> routeRules(Long tenantId) {
        if (productionRouteConditionService != null) {
            return productionRouteConditionService.legacyRules(tenantId);
        }
        List<ProductionRouteRule> rows = productionRouteRuleMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteRule>()
                        .eq(ProductionRouteRule::getTenantId, tenantId)
                        .eq(ProductionRouteRule::getDeleted, 0)
                        .eq(ProductionRouteRule::getStatus, "active")
                        .orderByAsc(ProductionRouteRule::getId));
        return rows == null ? List.of() : rows;
    }

    /**
     * 旧工序名 → 逻辑工序名（{@code routing.py::OPERATION_LOGICAL_NAMES} 的 Java 侧同一份表）。
     *
     * <p>未登记的工序名**原样返回**（不抛）：{@code production_operations} 是商家可自定义的，
     * 自建工序不在 35 条表里是正常态；把它当错误会让「商家加一道自定义工序」变成 500。</p>
     */
    public String normalizeOperationName(String name) {
        return logicalOperationName(name);
    }

    /**
     * 同上，**静态入口**（issue #4621）：读面派生「工序显示名」时，**未注入本服务**的读面
     * （{@code ProductionService} 的工序实例 / 报工流水读面）也要用**同一份表** ——
     * 在那里另抄一份映射、或另写一处推导，就是第二份口径（漂移的那一份不会变红）。
     *
     * <p>语义与 {@link #normalizeOperationName} **逐字相同**（同一个 {@link #OPERATION_LOGICAL_NAMES}）：
     * 未登记的工序名**原样返回**（商家自建工序不在 35 条表里是正常态）。</p>
     */
    public static String logicalOperationName(String name) {
        return name == null ? null : OPERATION_LOGICAL_NAMES.getOrDefault(name, name);
    }

    /**
     * 工序实例的**显示用部位**（issue #4621，读时派生、**不写库**）。
     *
     * <p>web 界面的工序显示名口径 = 逻辑名（{@link #logicalOperationName}），该实例**带部位**时
     * 拼成 {@code 逻辑名 · 部位}（如 {@code 三边 · 布帘}）。本方法回答「要不要拼、拼哪个部位」：</p>
     * <ul>
     *   <li>变体名与逻辑名**不同**（{@code 精裁-布} ≠ {@code 精裁}）⇒ 名字里**编了部位**
     *       ⇒ 返回 {@code position}（{@code 布帘}）；</li>
     *   <li>两者**相同**（{@code 外帘装袋} == {@code 外帘装袋}）⇒ 该工序**与部位无关**
     *       （真值源里 7 道裸名工序：帘头制作 / 外帘打卷 / 外帘装袋 / 外帘发货 / 质检 / 抱枕 /
     *       腰靠垫）⇒ 返回 {@code null}（界面只显示逻辑名，不拼部位）。</li>
     * </ul>
     *
     * <p>判据直接用**既有映射**（{@link #logicalOperationName}）判定，**不新增第二份表**；
     * 也不能拿 {@code production_operations.position} 列当判据 —— 那列对 {@code 外帘装袋} 是
     * {@code 外帘}（套级/通用工序的部位列），拿它会拼出「外帘装袋 · 外帘」这种自相矛盾的名字。</p>
     *
     * @param operationName 实例上的工序名（变体名 / 报工快照名）
     * @param position      该实例所属部位（路线部位 / 实例的 {@code position_kind}）
     * @return 显示用部位；部位无关 / 任一侧缺失 ⇒ {@code null}
     */
    public static String displayPosition(String operationName, String position) {
        if (operationName == null || position == null || position.isBlank()) {
            return null;
        }
        return operationName.equals(logicalOperationName(operationName)) ? null : position;
    }

    /**
     * 逻辑工序名 + 部位 → **该租户库里的变体名**（{@link #VARIANT_NAMES} 的显式逆索引）。
     *
     * <p>查找三步（顺序敏感）：</p>
     * <ol>
     *   <li>{@code (逻辑名, 部位)} 在逆索引里且**该变体真在库中** ⇒ 返回它。
     *       ⚠️ 帘头格走的是逆索引里的**显式**帘头条目（{@link #headVariants(Map)}，
     *       issue #4777）—— <b>改前</b>这里是一条**隐式规则**
     *       （「部位 = 帘头 ⇒ 取 {@code VARIANT_NAMES[逻辑名][布帘]}」），
     *       与「逻辑名 + 部位后缀」的字符串规则同一类东西，而本文件开头写明
     *       「**必须是显式表，不许规则推导**」⇒ 本单把它换成显式表（**解析结果逐格不变**，
     *       覆盖域由 {@code MainlineOperationReferenceTest} 双向钉住）；</li>
     *   <li>裸逻辑名在库中 ⇒ 返回裸名（{@code 外帘打卷} 这类**部位无关**的工序）；</li>
     *   <li>否则 {@code null}（**不猜**，由调用方 fail-closed 指名报缺）。</li>
     * </ol>
     *
     * <p>⚠️ <b>返回的变体名一律来自真值源表或裸逻辑名，且必须真在库中</b> ——
     * 任何「拼出来」的名字都会在库里落空，进而让实例化 fail-closed 或让工序错配。</p>
     *
     * <p>🔴 <b>不变式（issue #4777 的守卫）：矩阵里凡 {@code applicable = TRUE} 的格，
     * 本方法必须解析得到一条库行</b> —— 解析不到 ⇒ {@code ProcessingOrderService.buildRoute}
     * 把它记进 {@code missing_operations} ⇒ 该部位的单 **fail-closed 422**（商家配的价进不了单）。
     * 守卫 = {@code MainlineOperationReferenceTest#everyApplicableMatrixCellResolvesToALibraryRow}
     * （逐格，含帘头格）+ Python 侧
     * {@code tests/unit_ci_workflows/test_v91_baseline_operations_backfill.py}
     * 的 {@code test_canonical_matrix_applicable_cells_all_resolve_at_runtime}（同一判据的静态面）。</p>
     *
     * @param catalogByName 该租户工序库按名索引（{@link #operationsByName}）；
     *                      调用方一次取回、循环内复用（避免 N+1）
     * @return 变体名；库中没有该变体 ⇒ {@code null}（**不猜**，由调用方 fail-closed 指名报缺）
     */
    public String variantNameOf(String logicalName, String position,
                                Map<String, Map<String, Object>> catalogByName) {
        if (logicalName == null || catalogByName == null) {
            return null;
        }
        Map<String, String> byPosition = VARIANT_NAMES.get(logicalName);
        if (byPosition != null) {
            String variant = byPosition.get(position);
            if (variant != null && catalogByName.containsKey(variant)) {
                return variant;
            }
        }
        // 部位无关的工序（帘头制作 / 外帘打卷 / 外帘装袋 / 外帘发货 / 质检 / 抱枕 / 腰靠垫）
        return catalogByName.containsKey(logicalName) ? logicalName : null;
    }

    /**
     * **兼容名解析（P1b/P2 过渡，issue #10251）**：逻辑工序 + 部位 → 执行侧快照名。
     *
     * <p>新模型（issue #10172）里**一道逻辑工序一个身份**、没有部位变体；{@code production_operations}
     * 只是执行侧兼容镜像。旧 {@link #variantNameOf} 仍按「逻辑名 × 部位」严格取变体，供依赖该语义的
     * 存量判据使用；**写面与实例化侧**用本方法：先取该部位变体，取不到时只要该逻辑工序在库里
     * **有任一库行**（定义在旧表的兼容镜像），就取一个确定性的代表行（优先取价同源的布帘变体）。</p>
     *
     * <p>为什么是「有任一库行即可」：P1b（#10181）后工序单价页只剩工序定义（无部位可补），
     * 而旧变体表对「接高」这类工序只有 {@code 接高-布} 一行 ⇒ 旧严格判据会把「不限部位」的
     * 正常条件（如加工项=接高 → 插 接高）误拦成 422，且错误文案指向页面上已不存在的「补部位变体」。
     * 部位在现阶段只决定**命中**（规则级 {@code position}），不再决定「这道工序有没有库行」。
     * 完全没有任何库行的工序仍返回 {@code null}（库是兼容镜像的唯一存在性来源）。</p>
     *
     * <p>确定性：先取显式逆索引里 {@link #COLLAPSE_PRICE_SOURCE_POSITION 布帘} 变体，再按逆索引
     * 插入序取第一个在库的变体，最后按归一表在库名里 C 序取第一个（不依赖 DB / Map 遍历顺序）。</p>
     */
    public String compatibleVariantNameOf(String logicalName, String position,
                                          Map<String, Map<String, Object>> catalogByName) {
        String strict = variantNameOf(logicalName, position, catalogByName);
        if (strict != null || logicalName == null || catalogByName == null) {
            return strict;
        }
        Map<String, String> byPosition = VARIANT_NAMES.get(logicalName);
        if (byPosition != null) {
            String cloth = byPosition.get(COLLAPSE_PRICE_SOURCE_POSITION);
            if (cloth != null && catalogByName.containsKey(cloth)) {
                return cloth;
            }
            for (String variant : byPosition.values()) {
                if (variant != null && catalogByName.containsKey(variant)) {
                    return variant;
                }
            }
        }
        // 未登记的自定义逻辑名（不在逆索引里）：按既有归一表在库名里找确定性代表
        return catalogByName.keySet().stream()
                .filter(name -> logicalName.equals(normalizeOperationName(name)))
                .sorted()
                .findFirst()
                .orElse(null);
    }

    /**
     * **矩阵行 → 变体名**（读面 / 删工序的命中格判据共用这一份，issue #5008 / #4672）。
     *
     * <p>🔴 V102 把矩阵按 {@code (租户, 逻辑工序)} 塌缩成一行，幸存行的 {@code position}
     * 是中性值 {@link #COLLAPSE_NEUTRAL_POSITION 通用}（不是部位）⇒ 直接按它查变体**必然落空**。
     * 此时回落到**取价同一行**（{@link #COLLAPSE_PRICE_SOURCE_POSITION 布帘} 列）——
     * 与 {@link #collapseToLogical} 的选行同一把尺。</p>
     *
     * <p>为什么必须是共享方法：读面（{@code ProductionRoutingReadService}）与写面
     * （{@code ProductionOperationCommandService#matchingCells}）如果各写一份回落，
     * 漂移的那一份不会变红 —— 而删工序的「摘格 / 级联软删」正是靠它命中格。</p>
     *
     * <p>⚠️ 回落**只**认中性值：真实部位（如 {@code 纱帘}）查不到变体仍返回 {@code null}
     * （不猜；见 {@code ProductionRoutingReadServiceTest#operationPositionsNeutralFallbackDoesNotLeakIntoRealPositions}）。</p>
     */
    public String variantNameForCell(ProductionOperationPosition row,
                                     Map<String, Map<String, Object>> catalogByName) {
        if (row == null) {
            return null;
        }
        String variant = variantNameOf(row.getLogicalName(), row.getPosition(), catalogByName);
        if (variant != null || !COLLAPSE_NEUTRAL_POSITION.equals(row.getPosition())) {
            return variant;
        }
        return variantNameOf(row.getLogicalName(), COLLAPSE_PRICE_SOURCE_POSITION, catalogByName);
    }

    /**
     * 工序元数据按名索引（**条件工序**与主线工序共用同一份读取口径）。
     *
     * <p>返回的是**旧名**索引（{@code production_operations.name} 仍是旧名）——
     * 调用方先用 {@link #normalizeOperationName} 拿逻辑名、再用 {@link #variantNameOf}
     * 换回变体名，**不在此另存一份映射表**（那就是第二份口径）。</p>
     */
    public Map<String, Map<String, Object>> operationsByName(Long tenantId) {
        Map<String, Map<String, Object>> views = new LinkedHashMap<>();
        catalogByName(tenantId).forEach((name, op) -> views.put(name, operationMetaView(op)));
        return views;
    }

    /**
     * 路线主线的**逻辑工序名**序列（JSONB 列归一化；与 {@link #templateView} 同一份口径）。
     *
     * <p>public 的理由（issue #4587 ③）：删工序的护栏要按主线逐个工序名比对 ——
     * 归一化必须与读面同一份，在写面自己解一遍 JSONB 就是第二份口径。</p>
     */
    public List<String> mainlineOf(ProductionRouteTemplate template) {
        return template == null ? List.of() : stringList(template.getMainline());
    }

    /**
     * 信号 → 路线键映射（V60，issue #4308，**派生用**读面）。
     *
     * <p>与迁移前 {@code ProcessingOrderService} 里两个 {@code String[][]} 常量的分工完全相同，
     * 只是数据源从「研发改的常量」换成「商家可配的库行」：命中方式仍是文本 {@code contains}，
     * {@code priority} 仍是**用途内**扫描序（帘种行与工艺行各自排序，理由见 V60 迁移注释）。</p>
     *
     * <p>只返回**活跃**行（{@code status=active} + 未软删 + 同租户），按
     * {@code (priority, id)} 稳定排序 —— 派生必须是确定性的，否则同一张单两次生成会得到不同的
     * 路线键（进而不同的工序序列与计件工资）。</p>
     */
    public List<ProductionRouteSignal> routeSignals(Long tenantId) {
        List<ProductionRouteSignal> rows = productionRouteSignalMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteSignal>()
                        .eq(ProductionRouteSignal::getTenantId, tenantId)
                        .eq(ProductionRouteSignal::getDeleted, 0)
                        .eq(ProductionRouteSignal::getStatus, "active")
                        .orderByAsc(ProductionRouteSignal::getPriority)
                        .orderByAsc(ProductionRouteSignal::getId));
        return rows == null ? List.of() : rows;
    }

    /**
     * **缺口可查**（issue #4308 交付物 5 / P4）：把「只活在代码注释里的缺口」变成商家能看见的数据。
     *
     * <p>清单（issue #6104 起为三只）：</p>
     * <ol>
     *   <li>{@code unrouted_operations} —— **没有任何活跃消费方**的工序。消费方 =
     *       **活跃主线 ∪ 活跃适用条件的 {@code operation}**，两侧都按
     *       {@link #normalizeOperationName} 归一后比对（主线 / 规则存**逻辑名** {@code 韩褶}、
     *       工序库存**变体名** {@code 韩褶-布} —— 不归一就是拿两种口径相比）。其中
     *       {@code pending_confirmation=true} 的那几道**不是缺陷**：issue #4261 逐项登记了
     *       「为什么必须问客户」（裁剪vs精裁是否两道 / 质检是否每单必做 / 腰靠垫归属 /
     *       罗马帘整套工序 / 纱帘熨烫定型），**不要让商家/前端把它们读成「系统漏了」**。</li>
     *   <li>{@code unreachable_operations} —— **已被路线/适用条件引用、但任何加工单都取不到**的
     *       工序（{@code reason="unreachable"}）。「挂了路线」≠「可达」：判定按
     *       **部位 × 路线 → 变体名**做（与实例化侧同一份 {@link #variantNameOf}），
     *       例：{@code 裁剪} 挂在「布料工序路线」（{@code positions=["布料"]}）上，而该部位解析出的
     *       变体是 {@code 裁剪-布} ⇒ {@code 裁剪-纱} 一辈子派不到。旧实现把它算成「已挂路线」
     *       ⇒ **静默漏报**；现在单独成清单，**不得**再静默丢掉。</li>
     *   <li>{@code signal_keys_without_route} —— **库里没有路线的信号组合**：逐个活跃信号行算出
     *       「只命中它时会派生的键」（另一维取默认），报出库中无该路线的那些。
     *       例：商家自建信号「罗马帘」⇒ {@code 罗马帘×韩褶} 无路线（#4261 ①，本单**不发明**该路线）。</li>
     * </ol>
     *
     * <p>🔴 <b>建议不得有害</b>：对**已被规则消费**的工序绝不建议「加进某条路线」——
     * 那会把**条件工序**变成**无条件工序**（{@code 韩褶} / {@code 花边} 从此每张单都出现
     * = 直接改计件工资，见 {@link #gapNote}）。</p>
     *
     * <p><b>P2b 口径（issue #4459 §2②，按最小改动定）</b>：{@code signal_keys_without_route}
     * **不纳入**「工艺无规则」缺口 —— 它回答的是「这个键有没有路线」，而新结构里
     * 「某工艺没有规则行」**不构成缺陷**（主线本身就是该工艺的基准序列，规则只描述变体）。
     * 并进来会让 5 个工艺之外的一切都报缺口，商家看到一屏「缺口」而实际全部可用
     * ⇒ 真缺口（库里连模板都没有）被淹没。</p>
     */
    public Map<String, Object> routingGaps(Long tenantId) {
        List<ProductionRouteTemplate> templates = routeTemplates(tenantId);
        List<ProductionRouteRule> rules = routeRules(tenantId);

        // 「被消费」= **活跃主线 ∪ 活跃适用条件的 operation**（issue #6104）。两侧都走**既有**
        // 归一函数：主线 / 规则里存的是**逻辑名**（韩褶 / 花边），工序库存的是**变体名**
        // （韩褶-布 / 花边-布）—— 不归一就是拿两种口径相比（旧实现因此把 20 道**正被规则消费**
        // 的工序误报成缺口，并建议商家把它加进路线 = 把条件工序变成每单必出的无条件工序）。
        Set<String> consumed = new LinkedHashSet<>();
        for (ProductionRouteTemplate template : templates) {
            consumed.addAll(normalizedMainline(template.getMainline()));
        }
        for (ProductionRouteRule rule : rules) {
            if (rule.getOperation() != null) {
                consumed.add(normalizeOperationName(rule.getOperation()));
            }
        }

        Map<String, Map<String, Object>> catalog = operationsByName(tenantId);

        List<Map<String, Object>> unrouted = new ArrayList<>();
        List<Map<String, Object>> unreachable = new ArrayList<>();
        int pending = 0;
        for (ProductionOperation op : activeOperations(tenantId)) {
            String logical = normalizeOperationName(op.getName());
            boolean isPending = PENDING_CUSTOMER_CONFIRMATION_OPERATIONS.contains(op.getName());
            boolean isConsumed = consumed.contains(logical);
            // 「挂了路线」≠「任何单都取得到」：被消费的还要过**可达性**（部位 × 路线 → 变体名）
            if (isConsumed && reachableAtSomePosition(logical, op.getName(), templates, rules, catalog)) {
                continue;
            }
            Map<String, Object> entry = new LinkedHashMap<>();
            // 读时归一（issue #4642，与 operationView 同口径）：缺口清单是**同一条泄漏路径**
            // —— 当前 FE 无渲染方，但让库口径变体名留在 web 可见响应里就是下一次漏回界的入口。
            entry.put("name", logical);
            entry.put("library_name", op.getName());
            entry.put("group_name", op.getGroupName());
            entry.put("unit", displayUnit(op.getUnit()));
            entry.put("unit_price", nz(op.getUnitPrice()));
            entry.put("pending_confirmation", isPending);
            // 两类的出口不同：`no_consumer` = 没人消费它（可行动：挂进路线或停用）；
            // `unreachable` = 已被引用但取不到（挂进路线无用，只有改部位/停用可行动）。
            entry.put("reason", isConsumed ? "unreachable" : "no_consumer");
            entry.put("note", gapNote(isPending, isConsumed));
            if (isConsumed) {
                unreachable.add(entry);
            } else {
                if (isPending) {
                    pending++;
                }
                unrouted.add(entry);
            }
        }

        List<Map<String, Object>> signalGaps = new ArrayList<>();
        for (ProductionRouteSignal signal : routeSignals(tenantId)) {
            String curtainType = signal.getCurtainType() == null
                    ? ProcessingOrderService.DEFAULT_CURTAIN_TYPE : signal.getCurtainType();
            String craft = signal.getCraft() == null
                    ? ProcessingOrderService.DEFAULT_CRAFT : signal.getCraft();
            // 判据 = 该部位能否取到路线模板（默认模板兜底也算「有路线」）；
            // 库里连模板都没有才算「这个信号组合没有路线」。
            if (routeTemplateFor(tenantId, curtainType) != null
                    || defaultRouteTemplate(tenantId) != null) {
                continue;
            }
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("curtain_type", curtainType);
            entry.put("craft", craft);
            entry.put("route_key", curtainType + "×" + craft);
            entry.put("signal", signal.getSignal());
            signalGaps.add(entry);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("unrouted_operations", unrouted);
        result.put("unrouted_operation_total", unrouted.size());
        result.put("pending_confirmation_total", pending);
        result.put("unreachable_operations", unreachable);
        result.put("unreachable_operation_total", unreachable.size());
        result.put("signal_keys_without_route", signalGaps);
        return result;
    }

    /**
     * 「已挂路线/适用条件、但任何加工单都取不到」的说明（issue #6104）。
     *
     * <p>⚠️ 措辞里**不得**出现「加进某条路线」：这类工序是**按部位派生**的
     * （{@code 裁剪 @布料 → 裁剪-布}），把它挂进主线只会让它在**每个**部位都出现
     * —— 那是与缺陷相反的坏建议。</p>
     */
    private static final String UNREACHABLE_NOTE =
            "该工序已被活跃路线或适用条件引用，但按「部位 × 路线」解析不出这个变体 ⇒ 任何加工单都取不到它；"
                    + "请核对该工序适用的部位，或经「工艺路线」页把它停用";

    /**
     * 缺口条目的人话说明（issue #6104）——**建议不得有害**（理由见 {@link #UNREACHABLE_NOTE}）。
     *
     * @param isPending  在 {@link #PENDING_CUSTOMER_CONFIRMATION_OPERATIONS} 里（有意挂起，不是漏了）
     * @param isConsumed 已被活跃主线/适用条件消费（⇒ 只可能是「不可达」这一档）
     */
    private static String gapNote(boolean isPending, boolean isConsumed) {
        if (isPending) {
            String note = "有意挂起、等客户输入（issue #4261 提问清单），不是系统漏了；"
                    + "客户回复前不要替它编工序/单价";
            // 挂起 + 不可达（如 裁剪-纱）两件事都要说：只报「挂起」会把漏报藏回去
            return isConsumed ? note + "；" + UNREACHABLE_NOTE : note;
        }
        return isConsumed ? UNREACHABLE_NOTE
                : "该工序有价但没有任何活跃路线或适用条件消费它；"
                        + "可经「工艺路线」页把它加进某条路线，或停用它";
    }

    /**
     * **可达性**判据（issue #6104）：该变体能不能被**某个部位**的**某条活跃路线**解析出来。
     *
     * <p>判定与实例化侧**同一份口径**（{@link #variantNameOf} + 规则级部位限定，逐字对齐
     * {@code ProcessingOrderService.insertConditionalOperations}）：某部位这条路线会产出该逻辑工序
     * （在主线里，或某条 {@code insert} 规则会插它且不限部位/限该部位），且该部位解析出的变体名
     * **就是它自己**。缺了这一层，「已挂路线」就把 {@code 裁剪-纱} 这类**任何单都取不到**的工序
     * 算成「没问题」⇒ 清单既不回答「能不能派工到」。</p>
     */
    private boolean reachableAtSomePosition(String logical, String variantName,
                                            List<ProductionRouteTemplate> templates,
                                            List<ProductionRouteRule> rules,
                                            Map<String, Map<String, Object>> catalog) {
        for (ProductionRouteTemplate template : templates) {
            List<String> mainline = normalizedMainline(template.getMainline());
            for (String position : stringList(template.getPositions())) {
                if (!producedAt(logical, mainline, rules, position)) {
                    continue;
                }
                if (variantName.equals(compatibleVariantNameOf(logical, position, catalog))) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * 该部位的这条路线**会不会产出**该逻辑工序：主线含它（逐项归一），或某条 {@code insert} 规则
     * 会插它且该规则**不限部位 / 限的正是该部位**（与 {@code ProductionRouteRule#getPosition} 的
     * 实例化语义逐字同款）。
     */
    private static boolean producedAt(String logical, List<String> mainline,
                                      List<ProductionRouteRule> rules, String position) {
        if (mainline.contains(logical)) {
            return true;
        }
        for (ProductionRouteRule rule : rules) {
            if (!"insert".equals(rule.getAction()) || rule.getOperation() == null) {
                continue;
            }
            if (!logical.equals(logicalOperationName(rule.getOperation()))) {
                continue;
            }
            if (rule.getPosition() == null || rule.getPosition().equals(position)) {
                return true;
            }
        }
        return false;
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 内部读取口径
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 活跃路线模板（tenant + deleted=0 + status=active；**默认优先 → 先建者优先 → id 稳定**）。

     * <p>⚠️ 排序**第三键不是装饰**（issue #4563）：`id` 是 UUID（`ASSIGN_UUID`）而种子 id 形如
     * `rt-v79-01` ⇒ **UUID 的十六进制字符恒小于 `r`** ⇒ 只按 `id` 排会把**新建的**排在前面、
     * 静默顶掉种子路线。用 `created_at` 作第二键 = 「**先建者优先**」，新建的**不会**顶掉既有。</p>
     *
     * <p>public 的理由（issue #4587 ③）：删工序的护栏要判「它还在不在某条**活跃主线**里」
     * —— 那条判据必须读**同一份**活跃口径（{@code deleted=0 AND status='active'}），
     * 在写面另拼一次查询就是第二份口径。</p>
     */
    public List<ProductionRouteTemplate> routeTemplates(Long tenantId) {
        if (productionRouteTemplateStructureService != null) {
            return productionRouteTemplateStructureService.activeTemplates(tenantId);
        }
        List<ProductionRouteTemplate> rows = productionRouteTemplateMapper.selectList(
                new LambdaQueryWrapper<ProductionRouteTemplate>()
                        .eq(ProductionRouteTemplate::getTenantId, tenantId)
                        .eq(ProductionRouteTemplate::getDeleted, 0)
                        .eq(ProductionRouteTemplate::getStatus, "active")
                        .orderByDesc(ProductionRouteTemplate::getIsDefault)
                        // 🔴 issue #4563（P1·涉钱）：**先建者优先** —— 见 `routeTemplateFor` 的说明。
                        // 缺了它，tie-break 只剩 `id ASC`，而新建路线的 id 是 UUID（十六进制字符
                        // **恒小于**种子 `rt-…`）⇒ 任何新建的、`positions` 含同部位的路线都会
                        // **静默顶掉**既有路线（布料单会丢「配料」，空壳路线更会出**零工序加工单**）。
                        .orderByAsc(ProductionRouteTemplate::getCreatedAt)
                        .orderByAsc(ProductionRouteTemplate::getId));
        return rows == null ? List.of() : rows;
    }

    /**
     * 活跃**工艺词表**的名字（去重保序）—— 条件工序规则 {@code trigger_kind='craft'} 的
     * **受控取值域**（issue #4616）。
     *
     * <p>为什么必须由后端给：{@code production_crafts} 此前**没有任何读端点**，而规则写面要校验
     * 「触发值存在于对应词表」、前端要「按类型从对应词表取、不手输」⇒ 两侧都需要这一份。
     * 前端自己从规则表现存 trigger_value 反推 = 第二份会漂的词表（新建的工艺永远进不了下拉）。</p>
     *
     * @return 活跃工艺名（该租户零活跃工艺 ⇒ 空列表，**不发明**默认值）
     */
    public List<String> activeCraftNames(Long tenantId) {
        List<String> names = new ArrayList<>();
        for (ProductionCraft craft : activeCrafts(tenantId)) {
            if (craft.getName() != null && !names.contains(craft.getName())) {
                names.add(craft.getName());
            }
        }
        return names;
    }

    /** 活跃工艺词表行（tenant + deleted=0 + status=active；默认优先、其余按名稳定）。 */
    private List<ProductionCraft> activeCrafts(Long tenantId) {
        List<ProductionCraft> rows = productionCraftMapper.selectList(
                new LambdaQueryWrapper<ProductionCraft>()
                        .eq(ProductionCraft::getTenantId, tenantId)
                        .eq(ProductionCraft::getDeleted, 0)
                        .eq(ProductionCraft::getStatus, "active")
                        .orderByDesc(ProductionCraft::getIsDefault)
                        .orderByAsc(ProductionCraft::getName));
        return rows == null ? List.of() : rows;
    }

    /**
     * 工序目录的行来源：默认只读活跃；{@code includeDisabled} 时把停用行一并读出
     * （issue #9825，供商家面显式展示「已停用」）。
     *
     * <p>仍按 tenant + deleted=0 过滤，且只取 {@code active/disabled} 两个合法词表值 ——
     * 不停用/软删/租户隔离三条判据不因为「多看一态」而放宽。</p>
     */
    private List<ProductionOperation> catalogOperations(Long tenantId, boolean includeDisabled) {
        LambdaQueryWrapper<ProductionOperation> query = new LambdaQueryWrapper<ProductionOperation>()
                .eq(ProductionOperation::getTenantId, tenantId)
                .eq(ProductionOperation::getDeleted, 0);
        if (includeDisabled) {
            query.in(ProductionOperation::getStatus, "active", "disabled");
        } else {
            query.eq(ProductionOperation::getStatus, "active");
        }
        query.orderByAsc(ProductionOperation::getSortOrder)
                .orderByAsc(ProductionOperation::getName);
        List<ProductionOperation> rows = productionOperationMapper.selectList(query);
        return rows == null ? List.of() : rows;
    }

    /**
     * 活跃工序（tenant + deleted=0 + status=active，按分组/排序位稳定返回）。
     */
    private List<ProductionOperation> activeOperations(Long tenantId) {
        List<ProductionOperation> rows = productionOperationMapper.selectList(
                new LambdaQueryWrapper<ProductionOperation>()
                        .eq(ProductionOperation::getTenantId, tenantId)
                        .eq(ProductionOperation::getDeleted, 0)
                        .eq(ProductionOperation::getStatus, "active")
                        .orderByAsc(ProductionOperation::getSortOrder)
                        .orderByAsc(ProductionOperation::getName));
        return rows == null ? List.of() : rows;
    }

    /** 工序库行按名索引（不含 status 过滤：路线引用了停用/历史工序时要能**指名报缺**，而不是当它不存在）。 */
    private Map<String, ProductionOperation> catalogByName(Long tenantId) {
        Map<String, ProductionOperation> byName = new LinkedHashMap<>();
        List<ProductionOperation> rows = productionOperationMapper.selectList(
                new LambdaQueryWrapper<ProductionOperation>()
                        .eq(ProductionOperation::getTenantId, tenantId)
                        .eq(ProductionOperation::getDeleted, 0));
        if (rows != null) {
            for (ProductionOperation op : rows) {
                byName.put(op.getName(), op);
            }
        }
        return byName;
    }

    /**
     * 工序项展示形态（目录项 / 写面 PUT 的响应**共用同一份**——两处各自拼一份必然漂移，
     * 而前端拿同一个 TS 类型渲染两者）。
     *
     * <p><b>{@code name} 读时归一（issue #4642）</b>：返回**逻辑工序名**（走**既有**
     * {@link #normalizeOperationName}，不新造第二份表）—— 否则 web 面（工序库目录、孤儿接入弹窗）
     * 直接渲染 {@code op.name} 就把**库口径变体名**（{@code 精裁-布} / {@code 布三边}）送上商家屏。
     * 三条边界：</p>
     * <ul>
     *   <li><b>只归一能归一的</b>：未登记的自定义工序名（{@code 测试22}）归一后等于自身 ⇒ 原样返回；</li>
     *   <li><b>不写库</b>：纯读时派生 —— {@code production_operations.name} 那一列一字未动
     *       （本单不含数据迁移，可回溯「当时存的是什么」）；</li>
     *   <li><b>库口径另给显式键</b>：{@code library_name} 承载**原始库名**（见下）。</li>
     * </ul>
     *
     * <p>⚠️ <b>{@code library_name} = 库口径原名，web 界面不得渲染该键</b>（issue #4642 消费面核查）：
     * 它的值域是**工人端快照名口径**（{@code 精裁-布}），渲染它等于把变体名送回商家屏。
     * 它存在只为「按库名寻址/对账」的调用方（写面回显「我落的到底是哪一行」）；商家面显示名一律取
     * {@code name}（逻辑名）+ {@code position}（部位）。</p>
     */
    public Map<String, Object> operationView(ProductionOperation op) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("id", op.getId());
        view.put("name", normalizeOperationName(op.getName()));
        // 库口径原名（**web 不得渲染**，见 javadoc）：库里那一列仍是旧名（精裁-布），
        // 而 name 已是逻辑名（精裁）⇒ 需要「原始库名」的调用方从这里取，不从这里取显示名。
        view.put("library_name", op.getName());
        view.put("group", op.getGroupName());
        view.put("position", op.getPosition());
        // 作用域（V67，issue #4384 A1）：部位级 / 套级（每樘窗一次）。**逐字取库**（与 unit/unit_price 同级）——
        // 前端靠它渲染可改的下拉，实例化侧（A2）靠它判「每樘窗只做一次」。写死常量即第二份口径。
        view.put("scope", op.getScope());
        view.put("unit", displayUnit(op.getUnit()));
        view.put("unit_price", nz(op.getUnitPrice()));
        // 🔴 历史载体，**恒 false**（#4961）：`is_must_finish` 已退场（完工口径 = 全部活跃工序实例完成），
        // 键保留只为不破冻结契约（工序目录/工艺项读面的既有消费者按固定键集取值）。
        view.put("is_must_finish", false);
        view.put("is_start_marker", Boolean.TRUE.equals(op.getIsStartMarker()));
        // provenance（V62，issue #4361）：单价是占位值/行业推算值这件事必须**在界面上可见**
        // （用户裁定：「照铺，但 provenance 必须可见，不许静默」）。NULL = 来源未知，不冒充已知。
        view.put("source", op.getSource());
        // 停用标识（issue #9825）：目录默认只回活跃行；`include_disabled=true` 时停用行也回来，
        // 前端据此在表格 / 抽屉里显式标出「已停用」—— 没有这个键，停用行与活跃行在界面上无法区分。
        view.put("status", op.getStatus());
        // 🔴 数量口径缺口的**读面标记**（issue #6117）：该工序没有可用的数量口径（目录外且单位
        // 不属米/折/幅/孔/套/卷）⇒ 派工应做数量走 **兜底 1**（`qty_source=fallback`）。
        // issue #10175：目录外工序只要带了支持数量口径的库内单位（如下料=米），单位即口径 ⇒
        // 不标缺口径（派工按单位取数，不再按 1 计件）。
        // 判定 = `qtyRuleMissing(name, unit)`（与写面告警**同一个方法**）。
        view.put(QTY_RULE_MISSING_KEY, qtyRuleMissing(op.getName(), op.getUnit()));
        return view;
    }

    /**
     * 工序的库口径元数据（主线工序与**条件工序**共用同一份整形 —— 两处各拼一份必然漂移，
     * 而它们最终落在同一张实例表的同名列上）。
     */
    private Map<String, Object> operationMetaView(ProductionOperation op) {
        Map<String, Object> view = new LinkedHashMap<>();
        // id：矩阵读面要用它当 `variant_operation_id`（issue #4587 ①「该格实际落到工人端那道工序」）
        view.put("id", op == null ? null : op.getId());
        view.put("group", op == null ? null : op.getGroupName());
        view.put("unit", op == null ? null : displayUnit(op.getUnit()));
        view.put("unit_price", op == null ? null : nz(op.getUnitPrice()));
        // 🔴 历史载体，**恒 false**（#4961）：概念退场，键保留（路线步骤/实例化 payload 的键集契约）。
        view.put("is_must_finish", false);
        view.put("is_start_marker", op != null && Boolean.TRUE.equals(op.getIsStartMarker()));
        // 作用域（V67，issue #4384 A1）：实例化侧据此带出「部位级 / 套级」。
        // 库中缺该工序（op == null）⇒ null，**不猜默认值** —— 猜出来的 scope 会让 A2 静默去重。
        view.put("scope", op == null ? null : op.getScope());
        // provenance 与目录读面**同一份口径**（两处各拼一份必然漂移，而前端拿同一个 TS 类型渲染）
        view.put("source", op == null ? null : op.getSource());
        return view;
    }

    /**
     * JSONB 列归一化为 {@code List<String>}（{@code JacksonTypeHandler} 反序列化后可能是
     * {@code List<?>}，少数路径回落到 JSON 文本）⇒ 两种形态都收敛，不让调用方各自解析一遍。
     */
    private static List<String> stringList(Object raw) {
        List<String> names = new ArrayList<>();
        if (raw instanceof List<?> list) {
            for (Object item : list) {
                if (item != null) {
                    names.add(String.valueOf(item));
                }
            }
        }
        return names;
    }

    private static BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    /**
     * 旧工序名 → 逻辑工序名（**逐条写出，不用「去后缀」字符串规则推导**）。
     *
     * <p>与真值源 {@code routing.py::_LOGICAL_NAME_PAIRS} 逐字同源：{@code 布三边}/{@code 纱三边}
     * （无 {@code -} 分隔）、{@code 布帘车被}（{@code 布帘} 前缀）这类名字用规则推导会漏。
     * 漂移护栏 = {@code ProductionOperationQueryServiceTest#logicalNameTableMatchesTruthSource}
     * 逐字解析 {@code routing.py} 的 {@code _LOGICAL_NAME_PAIRS} 并与本表**双向比对**。</p>
     */
    private static Map<String, String> logicalNamePairs() {
        Map<String, String> names = new LinkedHashMap<>();
        names.put("精裁-布", "精裁");
        names.put("精裁-纱", "精裁");
        names.put("裁剪-布", "裁剪");
        names.put("裁剪-纱", "裁剪");
        names.put("布三边", "三边");
        names.put("纱三边", "三边");
        names.put("韩褶-布", "韩褶");
        names.put("韩褶-纱", "韩褶");
        names.put("上车布-布", "上车布");
        names.put("上车布-纱", "上车布");
        names.put("打孔-布", "打孔");
        names.put("打孔-纱", "打孔");
        names.put("拼1次-布", "拼1次");
        names.put("拼2次-布", "拼2次");
        names.put("拼3次-布", "拼3次");
        names.put("花边-布", "花边");
        names.put("铅坠-布", "铅坠");
        names.put("接高-布", "接高");
        names.put("帘头制作", "帘头制作");
        names.put("熨烫-布", "熨烫");
        names.put("定型-布", "定型");
        names.put("复烫-布", "复烫");
        names.put("布帘车被", "车被");
        names.put("外帘打卷", "外帘打卷");
        names.put("外帘装袋", "外帘装袋");
        names.put("质检", "质检");
        names.put("外帘发货", "外帘发货");
        names.put("绑带-布", "绑带");
        names.put("抱枕", "抱枕");
        names.put("腰靠垫", "腰靠垫");
        names.put("绑带-纱", "绑带");
        names.put("logo条-布", "logo条");
        names.put("立边-布", "立边");
        names.put("扣环-布", "扣环");
        names.put("防翘扣-布", "防翘扣");
        return Map.copyOf(names);
    }

    /**
     * {@link #VARIANT_NAMES} 的构造：**35 条旧名 ↔ 逻辑名对的反向索引**（真值源
     * {@code routing.py::_LOGICAL_NAME_PAIRS}，逐条一一对应），另加 **1 条部位回落**
     * （{@code 裁剪 × 布料} → {@code 裁剪-布}，issue #4707：布料主线 V88 后引用 `裁剪`）。
     *
     * <p>逐条显式写出（**不推导**）：{@code 布三边}（无 {@code -} 分隔）、{@code 布帘车被}
     * （{@code 布帘} 前缀）用规则推导会漏 —— 实测「逻辑名 + 部位后缀」对这两道得到的
     * {@code 三边-布}/{@code 车被-布} 库里都不存在。</p>
     */
    private static Map<String, Map<String, String>> variantNames() {
        Map<String, Map<String, String>> names = new LinkedHashMap<>();
        // ── 布帘变体（21 条）──
        variant(names, "精裁", "布帘", "精裁-布");
        variant(names, "裁剪", "布帘", "裁剪-布");
        variant(names, "三边", "布帘", "布三边");
        variant(names, "韩褶", "布帘", "韩褶-布");
        variant(names, "上车布", "布帘", "上车布-布");
        variant(names, "打孔", "布帘", "打孔-布");
        variant(names, "拼1次", "布帘", "拼1次-布");
        variant(names, "拼2次", "布帘", "拼2次-布");
        variant(names, "拼3次", "布帘", "拼3次-布");
        variant(names, "花边", "布帘", "花边-布");
        variant(names, "铅坠", "布帘", "铅坠-布");
        variant(names, "接高", "布帘", "接高-布");
        variant(names, "熨烫", "布帘", "熨烫-布");
        variant(names, "定型", "布帘", "定型-布");
        variant(names, "复烫", "布帘", "复烫-布");
        variant(names, "车被", "布帘", "布帘车被");
        variant(names, "绑带", "布帘", "绑带-布");
        variant(names, "logo条", "布帘", "logo条-布");
        variant(names, "立边", "布帘", "立边-布");
        variant(names, "扣环", "布帘", "扣环-布");
        variant(names, "防翘扣", "布帘", "防翘扣-布");
        // ── 纱帘变体（7 条）──
        variant(names, "精裁", "纱帘", "精裁-纱");
        variant(names, "裁剪", "纱帘", "裁剪-纱");
        variant(names, "三边", "纱帘", "纱三边");
        variant(names, "韩褶", "纱帘", "韩褶-纱");
        variant(names, "上车布", "纱帘", "上车布-纱");
        variant(names, "打孔", "纱帘", "打孔-纱");
        variant(names, "绑带", "纱帘", "绑带-纱");
        // ── 帘头专属（库里真有这一行；其余工序的帘头格走 `headVariants` 的显式条目）──
        variant(names, "帘头制作", "帘头", "帘头制作");
        // ── 布料（第 4 部位，issue #4707）──
        // `V88`（#4676）把布料主线从 `["配料","打包"]` 改成 **`["裁剪","打包"]`**，并显式种下
        // **保命格** `裁剪 × 布料`（`applicable = TRUE`，`V88` ④）。但保命格只过了 `buildRoute`
        // 的**第一道闸**（`applicableByLogical` 查得到键）；**第二道闸** `variantNameOf` 仍要
        // 「逻辑名 × 部位 → 该租户库里的变体名」——而 `裁剪` 的变体表里**只有 布帘 / 纱帘**
        // ⇒ 返回 `null` ⇒ `裁剪` 进 `missing_operations` ⇒ **纯布料单 fail-closed 422**。
        // ⚠️ 这与「工序库为空」**正交**：**健康租户（1 号）也 422**（真库红证见 PR body）。
        // 修复 = 把 `裁剪 × 布料` 显式指到 `裁剪-布`（唯一承载「裁剪」元数据的库行：
        // 分组=裁剪 / 单位=米 / scope=position）—— 与 `headVariants` 的帘头条目**同款显式回落**，
        // 逐条写出**不推导**（既有纪律：`布三边`/`布帘车被` 用规则推导会漏）。
        // ⚠️ 价**不**从这里取：矩阵格 `裁剪 × 布料` 的价（NULL = 未定价，V90）优先，
        //    本表只回答「是哪条库行」。
        variant(names, "裁剪", "布料", "裁剪-布");
        // ⚠️ 返回**可变**表（issue #4777）：{@link #variantNamesWithCurtainHead()} 要在它之上
        //    再叠加 {@link #headVariants(Map)} 的 21 条帘头条目，最后才 `Map.copyOf` 冻结。
        //    ⚠️ 本方法的 `variant(...)` 调用集被 V97 的守卫**逐条冻结**为 30 条 —— 不得增删。
        return names;
    }

    /**
     * {@link #VARIANT_NAMES} 的合成入口：{@link #variantNames()}（30 条，被 V97 守卫冻结）
     * + {@link #headVariants(Map)}（21 条帘头）。
     */
    private static Map<String, Map<String, String>> variantNamesWithCurtainHead() {
        Map<String, Map<String, String>> names = variantNames();
        headVariants(names);
        sheerVariants(names);
        return Map.copyOf(names);
    }

    /** 逆索引写入（同一逻辑名多部位 ⇒ 累加到同一个内层表）。 */
    private static void variant(Map<String, Map<String, String>> names,
                                String logicalName, String position, String variantName) {
        names.computeIfAbsent(logicalName, key -> new LinkedHashMap<>())
                .put(position, variantName);
    }

    /**
     * **帘头变体（21 条，逐条显式写出、不推导）** —— issue #4777。
     *
     * <p>帘头**没有自己的变体行**（库里从来没有 {@code -帘} 变体），历史上复用**布帘**那一列。
     * 旧实现把这件事写成 {@link #variantNameOf} 里的一条**隐式规则**
     * （「部位 = 帘头 ⇒ 取 {@code VARIANT_NAMES[逻辑名][布帘]}」）—— 与
     * 「逻辑名 + 部位后缀」的字符串规则**同一类东西**，而本文件开头就写明
     * 「**必须是显式表，不许规则推导**」（{@code 布三边} / {@code 布帘车被} 用规则推导会漏）。
     * 本单把它换成显式表：{@code 帘头 × 精裁 → 精裁-布} 这类条目**逐条写出来**，
     * 于是「删一条帘头条目 ⇒ 该帘头格解析不到 ⇒ 帘头单 fail-closed」这件事
     * **第一次可被守卫抓住**（改前由隐式规则兜着，删哪条都不会红）。</p>
     *
     * <p>🔴 <b>覆盖域 = {@code VARIANT_NAMES} 里**有布帘条目**的全部逻辑名（21 个）</b>，
     * <b>不是</b>只列「帘头 {@code applicable = TRUE}」的那 14 个：矩阵格
     * {@code applicable = FALSE}（「该部位明确不做」）在**读面**（{@code GET /operation-positions}
     * 的 {@code variant_operation_id} / {@code unit} / {@code group} / {@code scope} /
     * {@code is_must_finish}）照样要解析出「落到工人端哪道工序」⇒ 少列一条 = 读面那 5 个键
     * **静默变 null**（口径变更，不是本单要做的事）。
     * 覆盖域由 {@code MainlineOperationReferenceTest#headVariantsCoverExactlyTheClothColumn}
     * 双向钉住（少一条 / 多一条 / 值不同都红）。</p>
     *
     * <p>为什么**另起一段**而不是并进 {@link #variantNames()}：后者的
     * {@code variant(...)} 调用集被 {@code V97} 的守卫
     * （{@code test_v97_variant_map_matches_production_code}）**逐条冻结**为 30 条，
     * 而 {@code V97} 是**已发布迁移**（红线：不得改、不得重生成指纹）⇒ 帘头条目只能落在
     * 上面这个 {@code variant(...)} 写入器**之后**的另一段里
     * （该守卫的解析半径 = {@code variantNames()} 方法体到 {@code private static void variant(} 为止）。</p>
     *
     * <p>帘头路线的出处：{@code 帘头×平幔} 路线（V54 / V71）逐字引用
     * {@code 精裁-布} / {@code 布三边} / {@code 定型-布} —— 故帘头条目的值 = 该逻辑名的**布帘**变体。</p>
     */
    private static void headVariants(Map<String, Map<String, String>> names) {
        variant(names, "精裁", "帘头", "精裁-布");
        variant(names, "裁剪", "帘头", "裁剪-布");
        variant(names, "三边", "帘头", "布三边");
        variant(names, "韩褶", "帘头", "韩褶-布");
        variant(names, "上车布", "帘头", "上车布-布");
        variant(names, "打孔", "帘头", "打孔-布");
        variant(names, "拼1次", "帘头", "拼1次-布");
        variant(names, "拼2次", "帘头", "拼2次-布");
        variant(names, "拼3次", "帘头", "拼3次-布");
        variant(names, "花边", "帘头", "花边-布");
        variant(names, "铅坠", "帘头", "铅坠-布");
        variant(names, "接高", "帘头", "接高-布");
        variant(names, "熨烫", "帘头", "熨烫-布");
        variant(names, "定型", "帘头", "定型-布");
        variant(names, "复烫", "帘头", "复烫-布");
        variant(names, "车被", "帘头", "布帘车被");
        variant(names, "绑带", "帘头", "绑带-布");
        variant(names, "logo条", "帘头", "logo条-布");
        variant(names, "立边", "帘头", "立边-布");
        variant(names, "扣环", "帘头", "扣环-布");
        variant(names, "防翘扣", "帘头", "防翘扣-布");
    }

    /**
     * **纱帘变体（4 条，逐条显式写出）** —— issue #4937（去部位化彻底版）。
     *
     * <p>🔴 <b>为什么必须新增这 4 条</b>：{@code 熨烫 / 定型 / 复烫 / 车被} 原来被
     * {@code processing_operation_positions.applicable} 的过滤挡在**纱帘**路线之外
     * （{@code 熨烫 × 纱帘} 在 V71 种子里是 {@code FALSE}）⇒ 库里从来没建过它们的纱帘变体。
     * 本包把那条过滤**整块删除**（用户裁定「部位不再参与任何取价、取路、筛选、配置」，
     * 母单 #4936）⇒ 这 4 道会进入纱帘路线的实例化路径，而 {@link #variantNameOf} 解析不到
     * ⇒ {@code null} ⇒ **整张纱帘单 fail-closed（一张也建不出来）**。
     * ⇒ 补齐变体行（{@code backend/admin-api/src/main/resources/db/init/schema.sql} 的 {@code op-v54-31..34}，单价逐字取对应
     * {@code -布} 变体 —— **不发明单价**）。</p>
     *
     * <p>⚠️ <b>为什么另起一段而不是并进 {@link #variantNames()}</b>：后者被 {@code V97} 的守卫
     * （{@code test_v97_variant_map_matches_production_code}）**逐条冻结**为 30 条字面量，
     * 而 {@code V97} 是**已发布迁移**（红线：不得改）⇒ 与 {@link #headVariants(Map)} 同款，
     * 新增条目只能落在该守卫解析半径之外的这一段里。</p>
     */
    private static void sheerVariants(Map<String, Map<String, String>> names) {
        variant(names, "熨烫", "纱帘", "熨烫-纱");
        variant(names, "定型", "纱帘", "定型-纱");
        variant(names, "复烫", "纱帘", "复烫-纱");
        variant(names, "车被", "纱帘", "车被-纱");
    }
}
