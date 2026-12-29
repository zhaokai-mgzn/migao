package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/**
 * 扫码解析 + 工序推断（切片 ①，issue #4698；设计 {@code docs/design/set-code-and-scan-loop.md} §2.3 / §2.6 / §3）。
 *
 * <p><b>本切片是只读面</b>：只到「解析出**一件**（商品行 + 件类型）+ 推断出该报哪一道工序 + 返回一屏所需数据」，
 * <b>不写库</b>（报工主闭环 = 切片 ②）。因此本类的全部方法都**不**带 {@code @Transactional}、
 * **不**落任何痕。</p>
 *
 * <h2>① 解析顺序（设计 §2.6，五形态）</h2>
 * <ol>
 *   <li><b>新 token</b>（{@code processing_set_part_tokens.token}，件 = 商品行 + 件类型；V273 / issue #10643）
 *       ⇒ 返回 {@code order_item_id}（套号/部位仅展示），<b>件由码给出、工人不选</b>；</li>
 *   <li>旧 {@code processing_orders.qr_token} → ③ {@code processing_order_no} → ④ {@code order_no}
 *       → ⑤ 内部 {@code order_id} —— 后四形态是 {@link ProductionService#resolveOrder} 的
 *       <b>既有冻结契约，一字不动</b>（issue #4005 / #4222），本类**只调用、不复制**；</li>
 * </ol>
 * 旧码命中 ⇒ <b>降级形态</b>：{@code granularity="order"} + {@code needs_selection:["piece"]}
 * + 可选清单（{@code piece_selections} 一件一行；旧 {@code selections} 兼容保留）。🔴 <b>绝不默认取第 1 件</b> ——
 * 默认 = 静默把进度记到错的件上，正是要治的病（设计 §2.6）。降级形态的 {@code set_no} / {@code set_index} /
 * {@code position} / {@code operation} 一律 {@code null}（**不猜**）。
 *
 * <h2>② 推断算法（设计 §3.2）</h2>
 * <pre>
 * ① 部位级：扫到的那个部位的未完成工序 ⇒ 唯一待做 / 多道候选（issue #9851 起不再 min(seq)）
 * ② 套级回落：本部位干完了，但整樘窗还有套级活（打卷/装袋/发货）⇒ 候选 + rerouted=true
 * ③ 本套无活可做 ⇒ completed=true（不报错）
 * </pre>
 * <b>为什么必须有 ②</b>：套级工序只落在樘窗组的主布行（F11）⇒ 工人做完纱帘、拿纱帘的码再扫时，
 * 只按 ① 会得到「无工序可做」，而整樘窗其实还没做完 ⇒ 闭环断在这里。
 *
 * <h2>③ 硬约束：工序必须确定（设计 §3.3，用户裁定②-2）</h2>
 * 「不拦生产顺序」管<b>准入</b>，「工序必须确定」管<b>记账的确定性</b>（工资不能记到猜的那道）。
 * 本类兑现前半句的**唯一**实现方式：<b>绝不产出非唯一确定的工序</b> ——
 * 推断出多道（{@code seq} 重复的脏数据）且未显式给 {@code operation_id} ⇒
 * {@code OPERATION_AMBIGUOUS}（422，不返回任何工序），<b>不静默取第一道</b>。
 * 切片 ② 的记账入口在此之上加「未确定 ⇒ 拒绝写 {@code production_work_logs}」。
 *
 * <p><b>与设计的偏离（照实登记）</b>：</p>
 * <ul>
 *   <li>{@code PENDING} 的判据用<b>既有</b> {@link ProductionService#isDone}（{@code done_qty ≥ qty}），
 *       而不是设计 §3.2 字面的 {@code status <> 'done'} —— 报工允许**部分数量**
 *       （{@code assertWithinPlannedQty} 只拒绝超上限），而 {@code advanceDoneQtyIfUnchanged}
 *       一旦推进就把 {@code status} 置 {@code 'done'} ⇒ 照字面实现会让「报了 6/11 米」的工序
 *       从默认建议里消失、**永远做不完**（与 §3.4「默认数量 = 应做数量」的续报语义冲突）。
 *       取既有口径同时满足「不新造第二份口径」。</li>
 *   <li>§3.1 的 {@code display_name} 不落：显示名 = {@code logical_name} + {@code position}，
 *       由**既有**前端 helper 拼接（本类只给两个源键）—— 在 Java 侧再拼一份就是第二份口径
 *       （#4621 / #4630 的同族纪律）。</li>
 *   <li>{@code stalled}（§3.1）**已于切片 ③（issue #4776）落码**：判据本体在
 *       {@link ProductionStuckPointService}（A 模式只判「没开工」那一种；「卡了多久」取前道
 *       {@code done_at}）—— 本类只把该键**加**进响应（既有键一字不动）。</li>
 * </ul>
 *
 * <p><b>issue #5247 的搬移登记（结构性判据的落点）</b>：本类的 {@code set_overview} 聚合、
 * 部位整形（{@code positionEntry} / {@code positionView} / {@code productNameOf}）、
 * 套内/单内工序查询（{@code listSetOperations} / {@code listOrderOperations}）、{@code completedAt}
 * 与 {@code requireProcessingOrder} **原样搬到</b> {@link ProcessingSetReadService}（全仓唯一一份聚合），
 * 本类改为反向依赖它 ⇒「工人扫码面」与「商家/agent 套件读面」的两处 {@code set_overview}
 * **结构性同源**（改一处 ⇒ 两侧同变；红证见 {@code ProcessingSetReadServiceTest}）。
 * 本单**不改**本类任何对外键/值 —— 既有扫码响应一字未动。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionScanService {
    /**
     * 成品出库视图（V197 / issue #7762）：扫唛后随视图下发的标签 + 授权结果。
     *
     * <p>**字段注入而非构造器**：本仓有 6 处单测直接 {@code new ProductionScanService(...)} 装配解析器，
     * 且它们与本单无关 —— 加一个构造器参数会让这 6 个文件一次性编译失败（与 {@code businessClock}
     * 同款处理）。{@code required = false} ⇒ 手工装配的切片测试里为 null，解析结果与改前逐字相同。</p>
     */
    @Autowired(required = false)
    private FinishedGoodsService finishedGoodsService;

    /**
     * 业务时钟（#10465）：交付日期剩余天数 / 超期状态按业务日（Asia/Shanghai）计算，
     * 不信设备时钟。字段注入不扩构造签名（多处单测直接 new）；缺省实例同口径。
     */
    @Autowired(required = false)
    private com.migao.admin.time.BusinessClock businessClock = new com.migao.admin.time.BusinessClock();


    /** 解析粒度：新码（套 × 部位）—— 部位由码给出，工人不选。 */
    public static final String GRANULARITY_SET_POSITION = "set_position";

    /** 解析粒度：旧码降级（加工单级）—— 必须选套 + 选部位（设计 §2.6）。 */
    public static final String GRANULARITY_ORDER = "order";

    /** 选定来源：本部位/本套**只剩这一道**待做工序（issue #9851：不是按顺序推断）。 */
    public static final String DETERMINED_BY_ONLY = "only";

    /** 推断来源：工人一键改（显式指定）。 */
    public static final String DETERMINED_BY_PICKED = "picked";

    /**
     * 选定来源：按**工人档案绑定的工序**自动选中（issue #7749）。
     *
     * <p>与 {@link #DETERMINED_BY_ONLY} 并列的第三种来源：系统不是「按顺序推断」，而是
     * 「这位工人只做这一道」⇒ 工人屏不出选择器。本件没有这道 / 已做完 ⇒ 不给工序（见
     * {@code worker_operation_state}），**不**回落 —— 回落到别人的活会把计件记错人。</p>
     */
    public static final String DETERMINED_BY_WORKER = "worker";

    /**
     * 选定来源：**专属件码**本身唯一确定目标（V260 / issue #10438）。
     *
     * <p>余料带回 / 绑带的专属唛印的是「哪一件」，而不是「哪一道工序」：扫绑定绑带的专属唛，
     * 本套 `绑带` 工序就是它要报的那一道（若工序路线里有）；没有路线工序时仍可完成件级归档。
     * 这个来源表示「标签唯一确定」，前端可以据此自动报工（`autoReportable` 接受它）。</p>
     */
    public static final String DETERMINED_BY_PIECE = "piece";

    /** 件级虚拟工序 id 前缀（V260 / issue #10438；报工只取件入库，不落计件流水）。 */
    static final String VIRTUAL_PIECE_OPERATION_PREFIX = "piece:";

    /** 套级工序的作用域取值（{@code production_operations.scope}，V67 / issue #4384 A1）。 */
    private static final String SCOPE_SET = "set";

    /** 旧码降级形态必须由工人选择的对象：一件（商品行 + 件类型）—— V273 / issue #10643 起不再选「套号 × 部位」。 */
    private static final List<String> DEGRADED_NEEDS_SELECTION = List.of("piece");

    /** 订单被修改过（改单自动作废旧加工单）时，扫码一屏的提示文案（issue #10418）。 */
    public static final String ORDER_MODIFIED_NOTICE =
            "订单已被修改过：这张旧码已自动对应到修改后的加工单，请按下面显示的工序继续报工";

    /**
     * 扫码详情面「部位明细键」（母单 #5161 / P0-C 起，母单 #6901 扩到全量生产信息）：
     * 一屏要看到商品身份 / 尺寸 / 加工 / 算料 / 派工 / 部位备注。
     *
     * <p>🔴 <b>只加不改</b>：这些键是**追加**到 {@code set_overview.positions[]} 与
     * {@code selections[].positions[]} 的既有三键（{@code order_item_id} / {@code position_kind} /
     * {@code position_name}）之后的；既有键与它们的值**一字不动**（`remark` 见 issue #5685）。</p>
     *
     * <p>🔴 <b>键清单与键名翻译只有一份</b>：见 {@link PositionDetailFields}（母单 #6901）。
     * 本类此前把 9 键与 camelCase→snake_case 的翻译写在这里，而机台面（
     * {@code WorkerCuttingHeightService}）与工序读面（{@code ProductionService#buildPositions}）
     * 各拼各的 ⇒ 三面形状漂移且**不会变红**。现在三面都调那一份。</p>
     *
     * <p><b>两个名字上的取舍（照实登记，供评审裁定）</b>：</p>
     * <ul>
     *   <li><b>用料键 = {@code fabric_meters}</b>（不是 `material_meters`）—— 它是**算料引擎输出的
     *       快照键名**，与 {@code ProductionService#getOperations} 的 {@code positions[]} **同源同名**；
     *       改名 = 同一份引擎数据两个名字（本仓明令禁止的第二份口径）。</li>
     *   <li><b>部位备注复用既有 {@code remark}</b>（issue #5685 已登记在契约账本），
     *       本单**不新增** {@code position_remark} 别名 —— 同一件事实（订单行
     *       {@code processing_info.remark}）不得有两个键名；新增别名会让两个名字各自漂移。</li>
     *   <li>其余键（{@code curtain_type} / {@code open_count} / {@code cutting_mode} /
     *       {@code is_shaped} …）取**派单侧指定的 snake_case 形态**；{@code craft} / {@code width} /
     *       {@code height} / {@code fullness} 与快照键**逐字同名**。</li>
     * </ul>
     */
    private static final List<String> POSITION_DETAIL_KEYS = PositionDetailFields.DETAIL_KEYS;

    /**
     * URL 里承载码值的键（**与前端 counterpart {@code frontend/bmini-app/report-h5/src/scan-input.mjs} 的
     * {@code CODE_KEYS} 同一份口径**：只认这三个，其它 query 参数一律不当码值）。
     */
    private static final List<String> SCAN_CODE_KEYS = List.of("t", "token", "code");

    /** 「像 URL」= 含协议前缀（与前端 `parseScanInput` 的判据同形）。 */
    private static final Pattern URL_PREFIX = Pattern.compile("^[a-zA-Z][a-zA-Z0-9+.\\-]*://");

    private final ProcessingSetPartTokenMapper setPartTokenMapper;
    private final ProcessingOrderSetMapper orderSetMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    /** 工序库（判「部位级 / 套级」的**唯一**来源：实例行不带 scope，逐字取库、不硬编码工序名）。 */
    private final ProductionOperationQueryService operationQueryService;
    /**
     * 复用**冻结的四形态订单解析**（issue #4005 / #4222）：旧码路径必须是同一份实现 ——
     * 在扫描侧再写一份就是第二份口径（两处迟早不同），故只调用 {@link ProductionService#resolveOrder}。
     */
    private final ProductionService productionService;

    /**
     * 「卡在哪」的判据（切片 ③，issue #4776；设计 §6）：一屏输出里的 {@code stalled} 键由它算。
     *
     * <p>判据**只有一份**（{@link ProductionStuckPointService}）—— 在扫描侧再写一遍
     * 「没开工 / 上道完成时刻 / 等超阈值」就是第二份口径（两处迟早不同）。</p>
     */
    private final ProductionStuckPointService stuckPointService;

    /**
     * 套件读面（issue #5247 的 admin-api 半边）：本类的 {@code set_overview} 聚合、部位整形、
     * 套内/单内工序查询、{@code completedAt} 与加工单归属校验**全部**由它提供
     * （那是**唯一一份**实现 —— 原本长在本类里，本单**原样搬走**并由本类反向依赖）。
     *
     * <p>🔴 <b>不得在本类再写第二份</b>：「这一套还有哪几道没做」若有两份实现，工人屏与商家/agent
     * 读面迟早不同 —— 而工人据此领活、系统据此计件（设计 §4.1 单一口径）。</p>
     */
    private final ProcessingSetReadService processingSetReadService;

    /**
     * 订单行规格快照的**唯一取数**需要订单本体（{@link ProductionService#orderSpecByItemId} 按
     * {@code order_items.order_id} 查行）—— 本类在两条路径上都已从加工单拿到 {@code order_id}
     * （{@code po.getOrderId()}），这里只补一次按主键取单。
     */
    private final OrderMapper orderMapper;

    // ============================================================ 解析入口

    /**
     * 扫码解析 + 工序推断（只读）。
     *
     * @param token       码内容 / 手输号 / **整条印刷 URL**（issue #4946 归一，见
     *                    {@link #normalizeScanKey}）：短码 / 新 token 优先，未命中回落既有四形态
     *                    （qr_token → processing_order_no → order_no → order_id）
     * @param operationId 可选：工人「一键改」指定的工序（必须属于本次扫码的部位/套，否则 422）
     * @param tenantId    当前租户
     * @return 一屏所需数据（见类 javadoc）；旧码 ⇒ 降级形态 + {@code needs_selection}
     */
    public Map<String, Object> resolve(String token, String operationId, Long tenantId) {
        return resolve(token, operationId, null, null, tenantId);
    }

    /**
     * 扫码解析（**契约扩展**，issue #4794）：旧码「选完套 + 部位」之后的收口。
     *
     * <p>旧码（{@code processing_orders.qr_token} 等四形态）只到**加工单级** ⇒ 没有部位级 token
     * ⇒ 选完套/部位后**没有可再解析的键**（设计 {@code docs/design/worker-h5-scan-and-report.md}
     * §9.3 D1）。本重载**只加不改**：给 {@code setId} + {@code orderItemId} ⇒ 服务端据此按
     * <b>同一份</b>推断口径重新解析出部位级视图；不给（或只给一半）⇒ 与改前**逐字一致**的
     * 降级形态（{@code needs_selection}）。</p>
     *
     * <p><b>为什么不新增端点、也不让降级形态直接升一档</b>：</p>
     * <ul>
     *   <li>「解析」本就是同一个只读面（读面加两个**可选**入参 = 契约扩展；新增端点 = 第二套响应形状）；</li>
     *   <li>降级形态**必须**保留 {@code granularity="order"}：它是「系统明确知道它不知道是哪套」的
     *       机器可读信号（前端据此强制选择，绝不默认取第 1 套）—— 升档 = 把该信号删掉；</li>
     *   <li>新码路径**不读**这两个入参（码已给出套 × 部位）⇒ 对已有新码**零影响**。</li>
     * </ul>
     *
     * <p>🔴 <b>幂等 / 鉴权</b>：仍是只读（无写库、无 {@code @Transactional}）；身份由调用方从
     * {@code X-Worker-Session-Id} 解（本类不碰身份）；所选（套, 部位）必须属于**本次扫码那张单**
     * —— 否则 422 {@code SCAN_SELECTION_NOT_IN_ORDER}（fail-closed，不按别人的单记账）。</p>
     *
     * @param setId       可选：工人从降级清单 {@code selections[].set_id} 里选的套
     * @param orderItemId 可选：工人从 {@code selections[].positions[].order_item_id} 里选的部位
     */
    public Map<String, Object> resolve(String token, String operationId, String setId, String orderItemId,
                                       Long tenantId) {
        return resolve(token, operationId, setId, orderItemId, tenantId, null);
    }

    /**
     * 同上 + **工人档案绑定的工序集合**（issue #9822；单值口径 #7749 的扩展）。
     *
     * <p>三态（唯一判据在本方法调用的 {@link #setPositionView}）：</p>
     * <ul>
     *   <li><b>空集合</b> ⇒ 与改前**逐字相同**（系统推断下一道 + 工序选择器）；</li>
     *   <li><b>恰好 1 道</b> ⇒ 与改前单值行为**逐字相同**（{@code determined_by="worker"} 自动选中；
     *       本件没有 / 已做完 ⇒ {@code operation=null} + {@code worker_operation_state}，<b>不</b>回落）；</li>
     *   <li><b>≥2 道</b> ⇒ **不自动猜**：只在这位工人自己的集合里选；多道都有活 ⇒
     *       {@code worker_operation_state="select"} + {@code alternatives} 只含他绑定的那几道；
     *       显式 {@code operation_id} 不在集合内 ⇒ 422（{@code OPERATION_NOT_BOUND_TO_WORKER}）。</li>
     * </ul>
     *
     * @param workerOperations 逻辑工序名集合（{@code users.worker_operations}）；由调用方从工人 session
     *                         的身份解出，**不**从请求体读
     */
    public Map<String, Object> resolve(String token, String operationId, String setId, String orderItemId,
                                       Long tenantId, List<String> workerOperations) {
        return resolve(token, operationId, setId, orderItemId, tenantId, workerOperations, null);
    }

    /**
     * 同上 + **当前工人 id**（V197 / issue #7762）：新码命中时随视图下发 {@code finished_outbound}
     * （成品出库卡片 + 授权结果）。工人身份由控制器从 session 解出后传入，**不从请求体读**。
     */
    public Map<String, Object> resolve(String token, String operationId, String setId, String orderItemId,
                                       Long tenantId, List<String> workerOperations, String workerId) {
        if (!StringUtils.hasText(token)) {
            throw BusinessException.validationError("扫码内容不能为空");
        }
        String key = normalizeScanKey(token);
        // ① 新码优先（带套带部位）；未命中**只回落**，不并行写（设计 §2.6 双读一致性）
        ProcessingSetPartToken partToken = findPartToken(key, tenantId);
        if (partToken != null) {
            // 🔴 新码**不读** setId/orderItemId：套 × 部位由码给出 ⇒ 契约扩展对已有新码零影响
            return setPositionView(partToken, operationId, tenantId, workerOperations, workerId);
        }
        // ①′ 专属件码（V260 / issue #10438）：余料带回 / 绑带的独立唛。
        ProcessingSetPartToken optionToken = findOptionToken(key, tenantId);
        if (optionToken != null) {
            return optionPositionView(optionToken, operationId, tenantId, workerOperations, workerId);
        }
        // ①″ 短码（V99，设计 §1.4）：印刷品写 `/s/<短码>` ⇒ **同一行记录的第二种表示**。
        //    只查一次（成品/专属共用一码空间），再按 piece_kind 分流 —— 分两次查会成 N+1 且已撤销码两次命中。
        ProcessingSetPartToken shortCodeToken = findTokenByShortCode(key, tenantId);
        if (shortCodeToken != null) {
            return shortCodeToken.isOptionPiece()
                    ? optionPositionView(shortCodeToken, operationId, tenantId, workerOperations, workerId)
                    : setPositionView(shortCodeToken, operationId, tenantId, workerOperations, workerId);
        }
        // ② 旧码收口（issue #4794）：选完「一件」⇒ 件级视图（工序仍由系统推断）。
        //    V273 / issue #10643：件身份 = 商品行 —— 只带 order_item_id 即可；set_id 仅旧客户端兼容保留。
        if (StringUtils.hasText(orderItemId)) {
            return legacySelectionView(key, setId == null ? null : setId.trim(), orderItemId.trim(),
                    operationId, tenantId, workerOperations);
        }
        // ②~⑤ 既有四形态（一字不动）；全不命中 ⇒ 404「订单不存在」（既有行为）
        // 🔴 免选（2026-11-01 用户裁定「能定位就免选」、V273 收敛为「只有一件」）：整单只有一件时，
        // 选与不选没有第二个可能 ⇒ 直接给件级视图（走工人手选的那同一条 legacySelectionView，
        // 推断口径不分叉）；真的多件才回降级形态让工人选。
        Map<String, Object> degraded = degradedView(key, tenantId);
        String[] only = solePieceOf(degraded);
        if (only != null) {
            return legacySelectionView(key, only[0], only[1], operationId, tenantId, workerOperations);
        }
        return degraded;
    }

    /** 新码命中：`token` 未撤销 + 同租户（fail-closed，`deleted = 0` 正向相等）。 */
    private ProcessingSetPartToken findPartToken(String token, Long tenantId) {
        ProcessingSetPartToken row = setPartTokenMapper.selectOne(
                new LambdaQueryWrapper<ProcessingSetPartToken>()
                        .eq(ProcessingSetPartToken::getToken, token)
                        .eq(ProcessingSetPartToken::getTenantId, tenantId)
                        .eq(ProcessingSetPartToken::getPieceKind, ProcessingSetPartToken.KIND_PART)
                        .eq(ProcessingSetPartToken::getDeleted, 0)
                        .last("LIMIT 1"));
        return row == null || row.isOptionPiece() ? null : row;
    }

    /** 专属件码（V260 / issue #10438）：token 命中 + 同租户 + 未撤销。 */
    private ProcessingSetPartToken findOptionToken(String token, Long tenantId) {
        ProcessingSetPartToken row = setPartTokenMapper.selectOne(
                new LambdaQueryWrapper<ProcessingSetPartToken>()
                        .eq(ProcessingSetPartToken::getToken, token)
                        .eq(ProcessingSetPartToken::getTenantId, tenantId)
                        .eq(ProcessingSetPartToken::getPieceKind, ProcessingSetPartToken.KIND_OPTION)
                        .eq(ProcessingSetPartToken::getDeleted, 0)
                        .last("LIMIT 1"));
        return row == null || !row.isOptionPiece() ? null : row;
    }

    /**
     * 短码 ⇒ 承载行（V99 / issue #4946；设计 {@code docs/design/worker-h5-scan-and-report.md} §1.4）。
     *
     * <p><b>归一化只有一份</b>：直接调既有 {@link WorkerShortLinkService#normalize}（Crockford Base32
     * 的字符集 / 长度 / 别名规则都在那里）—— 在扫描侧再写一份就是第二份口径（两处迟早不同）。</p>
     *
     * <p><b>跨租户查询 + fail-closed</b>：`selectByShortCode` 本身**绕过多租户拦截器**（短码全局唯一，
     * `/s/{短码}` 无租户上下文 ⇒ 由短码解出租户）。扫描面**有**租户上下文 ⇒ 这里必须自己兜住三条：
     * 租户不符（别人的码）／已撤销（`token IS NULL`，设计 §1.3.1：撤销 = 解析不到）／形态不合法
     * —— 一律视同**未命中**，回落既有四形态（**绝不**按别人的单记账）。</p>
     */
    private ProcessingSetPartToken findTokenByShortCode(String key, Long tenantId) {
        String code = WorkerShortLinkService.normalize(key);
        if (code.isEmpty()) {
            return null;
        }
        ProcessingSetPartToken row = setPartTokenMapper.selectByShortCode(code);
        if (row == null || !tenantId.equals(row.getTenantId()) || !StringUtils.hasText(row.getToken())) {
            return null;
        }
        return row;
    }

    /**
     * 把「扫码结果 / 手输内容」归一成**码值**（issue #4946；设计
     * {@code docs/design/worker-h5-scan-and-report.md} §1.4 逐字：接受 ① 短码 ② 裸 token
     * ③ 加工单号 ④ 订单号）。
     *
     * <p><b>为什么归一必须在服务端</b>：印刷品上的码是**整条 HTTPS URL**（{@code https://app.migaozn.com/s/<短码>}），
     * 而工人小程序（{@code frontend/bmini-app/src/pages/production/index/index.tsx} 的 {@code handleScan}）
     * 把 {@code Taro.scanCode} 的**原文**直传本端点 ⇒ 不归一 ⇒ 小程序扫印刷码解析不出
     * （纸面能力形同虚设）。服务端 owns the decision；前端 h5 那份 helper 只是同一份口径的镜像。</p>
     *
     * <p>逐条与 counterpart {@code frontend/bmini-app/report-h5/src/scan-input.mjs::parseScanInput} 对齐：
     * ① 不像 URL（无协议前缀、也不以 {@code /} 开头）⇒ **原样**当码值（裸 token / 加工单号 / 订单号
     * 本身就是合法码值，= 手输兜底路径）；② 像 URL ⇒ 先取 query 的 {@code t} → {@code token} → {@code code}
     * （**键序**优先，与 {@code searchParams.get} 同口径）；③ 再取 hash 里的同组键（部分短链实现把参数放 hash）；
     * ④ 都没有 ⇒ 取**最后一段非空路径段**；它若正是路径名（{@code /w/} 或 {@code /s/}）⇒ 空串
     * （没有码值，不硬编）。</p>
     *
     * <p>⚠️ 本方法**只取码值、不判形态**：短码 / 旧 token / 单号分别由 {@link #findPartToken}、
     * {@link #findPartTokenByShortCode}、{@link ProductionService#resolveOrder} 判 —— 在这里再判一次
     * 形态就是第二份口径。</p>
     *
     * @param raw 扫码结果（任意 HTTPS URL）或手输内容（短码 / 裸 token / 加工单号 / 订单号）
     * @return 码值；无法取出（空 / 像 URL 但取不到码）⇒ 空串（调用方按未命中处理）
     */
    static String normalizeScanKey(String raw) {
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty() || (!URL_PREFIX.matcher(text).find() && !text.startsWith("/"))) {
            return text;
        }
        URI uri;
        try {
            uri = URI.create(text);
        } catch (IllegalArgumentException notUrl) {
            return text; // 像 URL 但解析不了 ⇒ 原样当码值（不吞输入）
        }
        String fromQuery = codeParam(uri.getRawQuery());
        if (fromQuery != null) {
            return fromQuery;
        }
        String fromHash = codeParam(uri.getRawFragment());
        if (fromHash != null) {
            return fromHash;
        }
        String last = "";
        String path = uri.getRawPath();
        if (path != null) {
            for (String segment : path.split("/")) {
                if (!segment.isEmpty()) {
                    last = segment;
                }
            }
        }
        return "w".equals(last) || "s".equals(last) ? "" : last;
    }

    /** 从 {@code k=v&…} 取出码值：键序 {@code t → token → code}（与前端同）；无 ⇒ {@code null}。 */
    private static String codeParam(String encodedParams) {
        if (encodedParams == null || encodedParams.isEmpty()) {
            return null;
        }
        List<String[]> pairs = new ArrayList<>();
        for (String pair : encodedParams.split("&")) {
            int eq = pair.indexOf('=');
            pairs.add(eq < 0
                    ? new String[]{pair, ""}
                    : new String[]{pair.substring(0, eq), pair.substring(eq + 1)});
        }
        for (String key : SCAN_CODE_KEYS) {
            for (String[] pair : pairs) {
                if (!key.equals(decode(pair[0]))) {
                    continue;
                }
                String value = decode(pair[1]).trim();
                if (!value.isEmpty()) {
                    return value;
                }
                break; // 该键的**首个**参数为空 ⇒ 换下一个键（与 `searchParams.get` 同口径）
            }
        }
        return null;
    }

    /** 百分号解码（query/hash 条形态；`+` 按表单口径解成空格 —— 与前端 `URLSearchParams` 同）。 */
    private static String decode(String raw) {
        try {
            return URLDecoder.decode(raw, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException malformed) {
            return raw; // 非法转义 ⇒ 用原文（不吞输入）
        }
    }

    // ============================================================ 新码：套 × 部位 + 推断

    private Map<String, Object> setPositionView(ProcessingSetPartToken partToken, String operationId,
                                                Long tenantId, List<String> workerOperations, String workerId) {
        ProcessingOrderSet set = requireSet(partToken, tenantId);
        ProcessingOrder po = processingSetReadService.requireProcessingOrder(set.getProcessingOrderId(), tenantId);
        String orderItemId = partToken.getOrderItemId();
        String positionKind = partToken.getPositionKind();
        boolean orderModified = false;
        if (isProductionStopped(po)) {
            throw productionStopped();
        }
        if (OrderStatusTransitions.CANCELLED.equals(po.getStatus())) {
            // issue #10418：改单（#10387）会把原初始化态加工单自动作废并重新生成 ⇒ 旧纸上的部位码
            // 不能再指向旧加工单（提交时按活跃加工单校验会 404）。这里按「订单套数（商品行序号）」映射到
            // 当前活跃加工单的同一套；旧码继续有效，只额外提示订单已被修改过。
            ProcessingOrder active = processingOrderMapper.selectActiveByOrderId(po.getOrderId(), tenantId);
            if (active == null) {
                throw new BusinessException("SCAN_ORDER_MODIFIED",
                        "订单已被修改或取消：这张码对应的加工单已作废，暂时不能报工",
                        409,
                        "请让管理员确认订单状态；订单重新生成加工单后再扫同一张码；若订单已取消，旧码作废属正常");
            }
            if (!active.getId().equals(po.getId())) {
                // #10300：「订单中没有部位概念，每商品行自成一套」⇒ 旧码按**订单套数（商品行在订单中的次序）**
                // 对齐到新加工单的同一套。
                String newItemId = sameOrderSetItemId(po, active, orderItemId, tenantId);
                if (newItemId == null) {
                    throw orderModifiedPartGone("这一套（商品行）");
                }
                ProcessingOrderSet newSet = activeSetOfItem(active, newItemId, tenantId);
                if (newSet == null) {
                    throw orderModifiedPartGone("这一套（商品行）");
                }
                String newPositionKind = processingSetReadService
                        .listSetOperations(active.getId(), newSet.getId(), tenantId).stream()
                        .filter(op -> newItemId.equals(op.getOrderItemId()))
                        .map(ProcessingPositionOperation::getPositionKind)
                        .filter(StringUtils::hasText)
                        .findFirst().orElse(positionKind);
                po = active;
                set = newSet;
                orderItemId = newItemId;
                positionKind = newPositionKind;
                orderModified = true;
            }
        }
        Map<String, Object> view = setPositionView(po, set, orderItemId, positionKind,
                operationId, tenantId, workerOperations, null);
        view.put("piece_kind", ProcessingSetPartToken.KIND_PART);
        view.put("option_name", null);
        if (orderModified) {
            view.put("order_modified", Boolean.TRUE);
            view.put("order_modified_notice", ORDER_MODIFIED_NOTICE);
        }
        // V197 / issue #7762：一张唛 = 一个仓位 ⇒ 随扫码视图直接下发「成品出库」块
        // （标签逐行 + allowed/reason/bin_code）；页面不再多发一次读请求。
        if (finishedGoodsService != null) {
            // issue #10418：旧码映射到新加工单后，成品卡按新加工单那一件的部位码读（旧 token 查不到新单）。
            String effectiveToken = partToken.getToken();
            if (orderModified && setPartTokenMapper != null) {
                ProcessingSetPartToken mapped = setPartTokenMapper.selectByOrderItemPart(tenantId, orderItemId);
                if (mapped != null && StringUtils.hasText(mapped.getToken())) {
                    effectiveToken = mapped.getToken();
                }
            }
            view.put("finished_outbound", finishedGoodsService.washLabelView(
                    tenantId, effectiveToken, workerId));
            // issue #7845：这张唛**已经入库**（打包工序报工那一下）⇒ 把「入库单 + 仓位 + 标签 +
            // 质检结论」摆回屏上（刷新、回退、重复扫同一张码都不丢卡片）。未入库 ⇒ null（不编造）。
            // 🔴 issue #10139：成品入库卡 / 打印入库标签**只给打包工序工人**（绑定含打包，或本加工单做过
            // 打包报工）。下料等其它工人扫到同件时不下发 —— 本套工序总览照旧全量可见（不按工序收窄）。
            boolean packWorker = finishedGoodsService.isPackWorker(
                    tenantId, po.getId(), workerId, workerOperations);
            view.put("finished_inbound", packWorker
                    ? finishedGoodsService.completedInboundView(tenantId, effectiveToken)
                    : null);
        }
        return view;
    }

    /** 订单被修改后，旧码对应的套/部位在新活跃加工单里找不到 ⇒ 明确说清并指路重打（不是 404 黑话）。 */
    private static BusinessException orderModifiedPartGone(String what) {
        return new BusinessException("SCAN_ORDER_MODIFIED_PART_GONE",
                "订单已被修改过，这张码对应的" + what + "在修改后的加工单里已不存在 ⇒ 这张旧码不能继续报工",
                422,
                "请让管理员在订单详情重新打印任务卡 / 水洗唛后再扫码");
    }

    /**
     * 订单被修改后，旧码那一套在订单中的次序（商品行序号）在新加工单快照里对应的新商品行 id。
     * 每商品行自成一套（#10300）⇒ 同一「第 N 套」= 快照里的第 N 行。
     */
    private static String sameOrderSetItemId(ProcessingOrder oldPo, ProcessingOrder active, String oldItemId,
                                             Long tenantId) {
        if (!StringUtils.hasText(oldItemId)) {
            return null;
        }
        List<Map<String, Object>> oldSnapshot = snapshotRows(oldPo);
        List<Map<String, Object>> newSnapshot = snapshotRows(active);
        for (int i = 0; i < oldSnapshot.size(); i++) {
            if (!oldItemId.equals(strOf(oldSnapshot.get(i).get("itemId")))) {
                continue;
            }
            if (i >= newSnapshot.size()) {
                return null;
            }
            return strOf(newSnapshot.get(i).get("itemId"));
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> snapshotRows(ProcessingOrder po) {
        if (po == null || !(po.getItemsSnapshot() instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                rows.add((Map<String, Object>) map);
            }
        }
        return rows;
    }

    private static String strOf(Object raw) {
        return raw == null ? null : String.valueOf(raw);
    }

    /** 新活跃加工单里，承载该商品行（套）的套行（同租户 + 未删 + 未作废）。 */
    private ProcessingOrderSet activeSetOfItem(ProcessingOrder active, String itemId, Long tenantId) {
        List<ProcessingOrderSet> rows = orderSetMapper.selectList(new LambdaQueryWrapper<ProcessingOrderSet>()
                .eq(ProcessingOrderSet::getTenantId, tenantId)
                .eq(ProcessingOrderSet::getProcessingOrderId, active.getId())
                .eq(ProcessingOrderSet::getDeleted, 0)
                .isNull(ProcessingOrderSet::getVoidedAt));
        if (rows != null) {
            for (ProcessingOrderSet row : rows) {
                List<String> ids = row.getPositionItemIds();
                if (ids != null && ids.contains(itemId)) {
                    return row;
                }
            }
        }
        // 存量套行 position_item_ids 可能缺省：按工序实例上的 order_item_id 反查所属套。
        List<ProcessingPositionOperation> ops = processingSetReadService.listOrderOperations(active.getId(), tenantId);
        return ops.stream()
                .filter(op -> itemId.equals(op.getOrderItemId()) && StringUtils.hasText(op.getSetId()))
                .map(op -> orderSetMapper.selectById(op.getSetId()))
                .filter(setRow -> setRow != null && tenantId.equals(setRow.getTenantId())
                        && Integer.valueOf(0).equals(setRow.getDeleted())
                        && active.getId().equals(setRow.getProcessingOrderId()))
                .findFirst().orElse(null);
    }

    /**
     * 专属件码的扫码视图（V260 / issue #10438）：余料带回 / 绑带的独立唛。
     *
     * <p>与部位码**共用同一份**推断/整形（{@link #setPositionView} 的 {@code optionName} 支），
     * 区别只有三点：① 候选工序只取本套里与选项同名的工序（绑带→绑带-布/纱）；
     * ② 没有路线工序时也下发一个「件级虚拟工序」（{@code piece:<optionName>}），让工人照常扫码报工
     *    （不计件，报工后只取件入库）；③ 入库卡不要求「打包工序工人」——扫专属唛的本人就是
     *    要把这件成品送进成品仓的人。</p>
     */
    private Map<String, Object> optionPositionView(ProcessingSetPartToken optionToken, String operationId,
                                                   Long tenantId, List<String> workerOperations, String workerId) {
        ProcessingOrderSet set = requireSet(optionToken, tenantId);
        ProcessingOrder po = processingSetReadService.requireProcessingOrder(set.getProcessingOrderId(), tenantId);
        Map<String, Object> view = setPositionView(po, set, optionToken.getOrderItemId(),
                optionToken.getPositionKind(), operationId, tenantId, workerOperations,
                optionToken.getOptionName());
        view.put("piece_kind", ProcessingSetPartToken.KIND_OPTION);
        view.put("option_name", optionToken.getOptionName());
        view.put("piece_token_id", optionToken.getId());
        if (finishedGoodsService != null) {
            Map<String, Object> inbound = finishedGoodsService.completedInboundView(
                    tenantId, optionToken.getToken());
            boolean shipped = false;
            if (inbound == null) {
                // issue #10690：已发货件 ⇒ 只读「已出库」块（shipped=true），不得再下发虚拟件工序。
                inbound = finishedGoodsService.shippedInboundView(tenantId, optionToken.getToken());
                shipped = inbound != null;
            }
            view.put("finished_inbound", inbound);
            if (inbound != null) {
                Object op = view.get("operation");
                boolean virtualOp = op instanceof Map<?, ?> map
                        && isVirtualPieceOperation(String.valueOf(map.get("operation_id")));
                if (shipped && virtualOp) {
                    // 已发货：虚拟「件级工序」不再展示（避免自动重报/再次入库）；
                    // 无真实待做工序 ⇒ completed，避免屏上出现「工序还没确定」的误导。
                    view.put("operation", null);
                    view.put("alternatives", List.of());
                    view.put("completed", Boolean.TRUE);
                } else if (!shipped && op instanceof Map<?, ?> map
                        && ProductionScanService.DETERMINED_BY_PIECE.equals(map.get("determined_by"))) {
                    // 已在库（in_stock）：既有语义不变 —— 虚拟/件级工序不再展示，入库卡照旧回显。
                    view.put("operation", null);
                    view.put("alternatives", List.of());
                }
                // 已发货但仍有真实待做路线工序（issue #10071）⇒ 保留该工序报工能力，
                // 仅这些报工不得再次入库（后端 receiveByScanReport 兜底 + complete 侧跳过）。
            }
        }
        return view;
    }

    /**
     * 部位级视图（新码与「旧码 + 选择」**共用同一份**推断/整形实现）。
     *
     * <p>套 × 部位的**来源**不同（新码由码给出 / 旧码由工人选择 + 服务端校验），但「推断哪一道、
     * 一键改的归属校验、套级回落、进度、卡点」必须逐字同源 —— 否则两条路径迟早给出不同的工序。</p>
     */
    private Map<String, Object> setPositionView(ProcessingOrder po, ProcessingOrderSet set,
                                                String orderItemId, String positionKind,
                                                String operationId, Long tenantId, List<String> workerOperations) {
        return setPositionView(po, set, orderItemId, positionKind, operationId, tenantId,
                workerOperations, null);
    }

    /**
     * 部位级视图（`optionName != null` = 专属件码，V260 / issue #10438）。
     *
     * <p>专属件与成品帘**共用**这一份响应形状与工序确定性判据；不同的是候选池是「本套同名工序」
     * （绑带 → 绑带-布/纱）、无同名工序时下发件级虚拟工序（报工后只取件入库，不计件）。</p>
     */
    private Map<String, Object> setPositionView(ProcessingOrder po, ProcessingOrderSet set,
                                                String orderItemId, String positionKind,
                                                String operationId, Long tenantId, List<String> workerOperations,
                                                String optionName) {
        List<ProcessingPositionOperation> setOperations =
                processingSetReadService.listSetOperations(po.getId(), set.getId(), tenantId);
        Map<String, Map<String, Object>> catalog = operationQueryService.operationsByName(tenantId);
        boolean optionPiece = StringUtils.hasText(optionName);

        // ── ① 部位级：扫到的那个部位的未完成工序 ──────────────────────────────
        List<ProcessingPositionOperation> candidates;
        boolean rerouted = false;
        if (optionPiece) {
            // 专属件：只认同名工序（余料带回没有同名工序 ⇒ 空 ⇒ 走件级虚拟工序）
            List<ProcessingPositionOperation> optionOperations = setOperations.stream()
                    .filter(op -> optionName.equals(logicalNameOf(op)))
                    .filter(op -> orderItemId.equals(op.getOrderItemId())
                            || SCOPE_SET.equals(scopeOf(op, catalog)))
                    .toList();
            candidates = pending(optionOperations, op -> true);
        } else {
            candidates = pending(setOperations, op -> orderItemId.equals(op.getOrderItemId()));
            // ── ② 套级回落：本部位干完 ⇒ 整樘窗的套级活（打卷/装袋/发货）──────────
            if (candidates.isEmpty()) {
                candidates = pending(setOperations, op -> SCOPE_SET.equals(scopeOf(op, catalog)));
                rerouted = !candidates.isEmpty();
            }
        }
        List<ProcessingPositionOperation> sorted = sortedById(candidates);

        ProcessingPositionOperation chosen = null;
        String determinedBy = null;
        // 绑定工序集合（issue #9822）：null / 空 = **不设工序** ⇒ 与改前逐字相同（推断 + 选择器）。
        List<String> bound = workerOperations == null ? List.of() : workerOperations;
        // 多道绑定（issue #9822）：候选从「本次扫码部位」扩到**本套范围内他绑定的全部待做工序**
        // （修复 2026-12-22 用户报的「绑了两道后不让选自己绑定的工序」）。计件归属仍只认他的绑定集合。
        List<ProcessingPositionOperation> minePending;
        if (bound.isEmpty()) {
            minePending = List.of();
        } else if (optionPiece) {
            minePending = bound.contains(optionName) ? sorted : List.of();
        } else {
            minePending = pending(setOperations, op -> bound.contains(logicalNameOf(op)));
        }
        boolean optionAllowed = !optionPiece || bound.isEmpty()
                || (optionName != null && bound.contains(optionName));
        boolean optionBlocked = optionPiece && !sorted.isEmpty() && !optionAllowed;
        // 绑定工序的状态（issue #7749 / #9822）：null = 未绑定 / 已选中 / 等多道可选；否则
        // done（本件他的工序都做完了）/ absent（本件根本没有他的工序）/
        // select（≥2 道都有活 ⇒ 服务端不猜，候选下发由工人屏上选）。
        String workerOperationState = null;
        boolean virtualPiece = false;
        if (!sorted.isEmpty()) {
            if (StringUtils.hasText(operationId) && !isVirtualPieceOperation(operationId)) {
                // 一键改（§3.3）：显式指定 ⇒ 必须属于本次扫码的部位/套，否则 422（不记账）
                ProcessingPositionOperation picked = sorted.stream()
                        .filter(op -> operationId.trim().equals(op.getId()))
                        .findFirst()
                        .orElse(null);
                if (picked == null && !bound.isEmpty() && !optionPiece) {
                    // 绑定多道：允许选到本套其它部位/套级里**自己绑定**的那道（不跨单、不跨集合）
                    picked = setOperations.stream()
                            .filter(op -> operationId.trim().equals(op.getId()))
                            .filter(op -> !productionService.isDone(op))
                            .findFirst()
                            .orElse(null);
                }
                if (picked == null) {
                    throw new BusinessException("OPERATION_NOT_IN_SCAN_TARGET",
                            "工序 " + operationId.trim() + " 不属于本次扫码的部位（"
                                    + orderItemId + "），不得跨部位报工",
                            422,
                            "请重新扫码，或在返回的 alternatives 里选择本部位/本套的待做工序");
                }
                chosen = picked;
                // 🔴 多道工序（issue #9822）：显式指定的那道还必须在这位工人**自己的集合**里 ——
                // 越界 = 明确拒绝；**不得**静默改报别的工序（计件会记错人）。
                if (!bound.isEmpty() && !bound.contains(logicalNameOf(chosen))) {
                    throw new BusinessException("OPERATION_NOT_BOUND_TO_WORKER",
                            "工序「" + logicalNameOf(chosen) + "」不在你绑定的工序里（你的工序："
                                    + com.migao.admin.worker.WorkerOperations.describe(bound)
                                    + "）⇒ 拒绝记账",
                            422,
                            "请在你自己的工序里选（屏上只列你绑定的那几道）；如确实该你做这道，"
                                    + "请让管理员在「工人档案」里把这道加工你的工序");
                }
                determinedBy = DETERMINED_BY_PICKED;
            } else if (optionPiece) {
                // 专属唛天然确定「哪一件」：唯一同名工序且本人可做 ⇒ 自动选中；
                // 多道都有活 / 未绑定 ⇒ 仍由工人选，不猜。
                if (!optionAllowed) {
                    workerOperationState = "absent";
                } else if (minePending.size() == 1) {
                    chosen = minePending.get(0);
                    determinedBy = DETERMINED_BY_PIECE;
                } else if (!bound.isEmpty() && minePending.size() > 1) {
                    workerOperationState = "select";
                } else if (bound.isEmpty() && sorted.size() == 1) {
                    chosen = sorted.get(0);
                    determinedBy = DETERMINED_BY_PIECE;
                }
            } else if (!bound.isEmpty()) {
                // 🔴 绑定工人（issue #7749 / #9822）：只认档案上那几道。**不**回落到 min(seq) ——
                // 那是「下一道」，不是「这位工人的活」；回落到别人的工序会把计件/进度记到错的人头上。
                if (minePending.size() == 1) {
                    chosen = minePending.get(0);
                    determinedBy = DETERMINED_BY_WORKER;
                } else if (minePending.size() > 1) {
                    // ≥2 道都有活 ⇒ **不自动猜**（猜错就是记错人）：候选下发，由工人屏上选。
                    workerOperationState = "select";
                }
            } else if (sorted.size() == 1) {
                // 只剩一道待做 ⇒ 选中它不需要「顺序」判断
                chosen = sorted.get(0);
                determinedBy = DETERMINED_BY_ONLY;
            }
            // 多道待做且未绑定 ⇒ 不猜（issue #9851）：operation=null + alternatives 全部候选，
            // 由工人显式选一道；工序未确定时不得记账（防呆⑤）。
        }
        if (optionPiece && chosen == null && sorted.isEmpty() && !optionBlocked) {
            // 没有同名待做工序（余料带回无工序 / 绑带工序已报完）⇒ 件级虚拟工序：
            // 扫专属唛仍可「报工」，报工动作只把这一件送进成品仓 + 取入库标签（不计件）。
            virtualPiece = true;
        } else if (optionPiece && optionBlocked) {
            workerOperationState = "absent";
        }
        if (!bound.isEmpty() && chosen == null && workerOperationState == null && !virtualPiece) {
            // 本套有没有他的工序 ⇒ 决定说「已完成」还是「本套没有这几道」。
            // 绑定多道时范围 = 本套（与候选池同一份 setOperations，不另查库）。
            boolean present = setOperations.stream()
                    .anyMatch(op -> bound.contains(logicalNameOf(op)));
            workerOperationState = present ? "done" : "absent";
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("granularity", GRANULARITY_SET_POSITION);
        result.put("order_id", po.getOrderId());
        result.put("processing_order_no", po.getProcessingOrderNo());
        // 订单信息（issue #10162）：报工详情页此前只剩工序列表 —— 补回订单号 / 客户（租户与软删同口径守卫）
        Order order = po.getOrderId() == null ? null : orderMapper.selectById(po.getOrderId());
        if (order != null && (!tenantId.equals(order.getTenantId())
                || Integer.valueOf(1).equals(order.getDeleted()))) {
            order = null;
        }
        putOrderInfo(result, order);
        result.put("set_no", set.getSetNo());
        result.put("set_index", set.getSetIndex());
        result.put("position",
                processingSetReadService.positionView(orderItemId, positionKind, setOperations, tenantId));
        // ⑤ 本套工序总览（issue #4967 交付物 2，**只加一个键**，既有键一字不动）：
        //    工人扫一次就要看到「这一套还有哪几道没做」⇒ 本套 → 部位 → 工序明细，
        //    全部来自**同一份** `setOperations`（与上面的推断/进度/卡点同源）
        //    ⇒ 页面不再另写一份聚合（第二份口径）。🔴 实现自 issue #5247 起在
        //    `ProcessingSetReadService`（全仓唯一一份），与商家/agent 套件读面**同一份**。
        //    issue #10022（2026-12-17 用户改判）：本套工序**全量**展示（工人要看整套）；
        //    精裁输出仍只给裁剪（见 workerSetOverview）。#7965 的展示收窄已反转。
        result.put("set_overview", workerSetOverview(po, processingSetReadService
                .setOverview(set, setOperations, po, tenantId), tenantId, bound));
        result.put("operation", chosen == null
                ? (virtualPiece ? virtualPieceOperationView(optionName) : null)
                : operationView(chosen, determinedBy, rerouted));
        // 裁剪报工确认批次（issue #7647，**只加三个键**）：`batch_required` / `batch_no`（派工预填）/
        // `batch_candidates`。判定与记账面**同一个** `CuttingBatchCandidateReader#cuttingBatchItem`（不在解析面
        // 按工序名重写一套）；非「裁剪」/ 零批次入库的 SKU ⇒ false / null / []（键恒在）。
        result.putAll(productionService.cuttingBatchView(po, orderItemId, chosen, tenantId));
        // 绑定的工序（issue #7749 / #9822）：**只加不改**，既有键一字不动。
        //   `worker_operations` 恒在（数组，未绑定 = 空数组）—— 新客户端读它；
        //   `worker_operation` 仅在**恰好 1 道**时给值（旧客户端读它；多道时 null ⇒ 它们退回
        //   「扫码后自己选」，但服务端仍会拒越界工序 ⇒ 记错人的风险不在客户端）。
        result.put("worker_operation", bound.size() == 1 ? bound.get(0) : null);
        result.put("worker_operations", bound);
        result.put("worker_operation_state", workerOperationState);
        // 绑定工人只列**他自己那几道**（本件没有 / 已做完 ⇒ 空）：列别人的活会怂恿他报错工序。
        result.put("alternatives", virtualPiece
                ? List.of()
                : (bound.isEmpty()
                        ? alternativeViews(sorted, chosen)
                        : alternativeViews(minePending, chosen)));
        result.put("set_progress", productionService.progressOf(setOperations));
        // ④ 卡点判据（切片 ③，issue #4776；设计 §3.1 逐字：「"stalled": { "kind": null }} // §6：
        //    非空 = 这道卡住了，附判据与阈值来源」）。**只加一个键**，既有键一字不动。
        //    A 模式只判「没开工」那一种；「卡了多久」取**前道 done_at**，绝不用 updated_at
        //    （§6.1 逐字点名它会被任何更新污染 ⇒ 会静默给出错数）。
        result.put("stalled", stuckPointService.stalledView(setOperations, chosen));
        // ③ 本套无活可做 ⇒ 「本套已完成」（含完成时刻），不报错（设计 §3.2）
        // 「本（部位/套）待做清单空了」= 完成。绑定工人没有匹配项时 sorted 仍可能非空
        // ⇒ 不能再用 `chosen == null` 当完成（那会把「你的工序不在这件」谎报成「本套都报完了」）。
        // 未绑定路径下 chosen != null ⇔ sorted 非空 ⇒ 与改前逐字等价。
        result.put("completed", optionPiece ? Boolean.FALSE : sorted.isEmpty());
        result.put("completed_at", processingSetReadService.completedAt(setOperations));
        result.put("needs_selection", List.of());
        return result;
    }

    /**
     * 订单信息（issue #10162；#10465 补交付状态）：报工详情页展示用；缺值键恒在且为 null（不编造）。
     * {@code delivery_state}：unset / normal / near（剩 1–3 天）/ today（0 天）/ overdue（负数）/ closed
     * （已发货 / 已完成 / 已取消 / 已作废，页面不提示交期）。
     */
    private void putOrderInfo(Map<String, Object> result, Order order) {
        result.put("order_no", order == null ? null : order.getOrderNo());
        result.put("customer_name", order == null ? null : order.getCustomerName());
        result.putAll(deliveryInfo(order, businessClock.today()));
    }

    /** 交付信息三键（#10465；包内可见供判据直测）：日期 / 剩余天数（负=超期）/ 状态。 */
    static Map<String, Object> deliveryInfo(Order order, java.time.LocalDate today) {
        java.time.LocalDate deliveryDate = order == null ? null : order.getRequiredDeliveryDate();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("delivery_date", deliveryDate == null ? null : deliveryDate.toString());
        out.put("delivery_days_left", deliveryDate == null
                ? null : java.time.temporal.ChronoUnit.DAYS.between(today, deliveryDate));
        out.put("delivery_state", deliveryState(order, today));
        return out;
    }

    /** 交付状态（包内可见供判据直测）：只按业务日与状态计算，不读设备时区。 */
    static String deliveryState(Order order, java.time.LocalDate today) {
        if (order == null) {
            return "unset";
        }
        String status = order.getStatus();
        if (order.getVoidedAt() != null
                || OrderStatusTransitions.SHIPPED.equals(status)
                || OrderStatusTransitions.COMPLETED.equals(status)
                || OrderStatusTransitions.CANCELLED.equals(status)) {
            return "closed";
        }
        java.time.LocalDate deliveryDate = order.getRequiredDeliveryDate();
        if (deliveryDate == null) {
            return "unset";
        }
        long daysLeft = java.time.temporal.ChronoUnit.DAYS.between(today, deliveryDate);
        if (daysLeft < 0) {
            return "overdue";
        }
        if (daysLeft == 0) {
            return "today";
        }
        if (daysLeft <= 3) {
            return "near";
        }
        return "normal";
    }

    /** 套归属校验：必须同租户 + 未软删 + 与 token 的加工单一致（三任一条不成立 ⇒ 404，fail-closed）。 */
    private ProcessingOrderSet requireSet(ProcessingSetPartToken partToken, Long tenantId) {
        ProcessingOrderSet set = orderSetMapper.selectById(partToken.getSetId());
        if (set == null || !tenantId.equals(set.getTenantId())
                || !Integer.valueOf(0).equals(set.getDeleted())
                || set.getVoidedAt() != null
                || !partToken.getProcessingOrderId().equals(set.getProcessingOrderId())) {
            throw BusinessException.notFound("套", "该码指向的套不存在或已作废，请重新打印任务卡");
        }
        return set;
    }

    /**
     * 降级清单里**唯一**那一件（没有第二个可能）⇒ `[setId, orderItemId]`；
     * 多件 / 形状不对 ⇒ `null`（保持降级形态，交给工人选）。
     *
     * <p>判据只读 {@code piece_selections}（与工人肉眼看到的是**同一份**清单）—— 不在服务端另算一遍
     * 「应该有几件」，否则两处迟早不同。</p>
     */
    private static String[] solePieceOf(Map<String, Object> degraded) {
        Object raw = degraded.get("piece_selections");
        if (!(raw instanceof List<?> pieces) || pieces.size() != 1) {
            return null;
        }
        Object first = pieces.get(0);
        if (!(first instanceof Map<?, ?> piece)) {
            return null;
        }
        Object setId = piece.get("set_id");
        Object orderItemId = piece.get("order_item_id");
        if (orderItemId == null) {
            return null;
        }
        return new String[]{setId == null ? null : String.valueOf(setId), String.valueOf(orderItemId)};
    }

    // ============================================================ 旧码：降级形态（强制选部位）

    /**
     * 旧码降级形态（设计 §2.6；V273 / issue #10643 起改为「选一件」）：
     * {@code granularity="order"} + {@code needs_selection:["piece"]} + 可选清单。
     *
     * <p>🔴 <b>绝不默认取第 1 件</b>：{@code set_no} / {@code set_index} / {@code position} /
     * {@code operation} / {@code set_progress} 一律 {@code null}（**不知道就是不知道**），
     * 候选只出现在 {@code piece_selections}（与兼容的旧 {@code selections}）里 —— 由工人选一次。</p>
     */
    private Map<String, Object> degradedView(String key, Long tenantId) {
        // 既有四形态（qr_token → processing_order_no → order_no → order_id），一字不动
        Order order = productionService.resolveOrder(key, tenantId);
        ProcessingOrder scannedPo = cancelledProcessingOrderByCode(key, order.getId(), tenantId);
        if (scannedPo != null && isProductionStopped(scannedPo)) {
            throw productionStopped();
        }
        ProcessingOrder po = processingOrderMapper.selectActiveByOrderId(order.getId(), tenantId);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("granularity", GRANULARITY_ORDER);
        result.put("order_id", order.getId());
        result.put("processing_order_no", po == null ? null : po.getProcessingOrderNo());
        putOrderInfo(result, order);
        if (po != null && scannedPo != null) {
            result.put("order_modified", Boolean.TRUE);
            result.put("order_modified_notice", ORDER_MODIFIED_NOTICE);
        }
        result.put("set_no", null);
        result.put("set_index", null);
        result.put("position", null);
        result.put("operation", null);
        result.put("alternatives", List.of());
        result.put("set_progress", null);
        // null = **未知**（降级形态判不出是哪一套 ⇒ 判不出完没完），不是 false
        result.put("completed", null);
        result.put("completed_at", null);
        result.put("needs_selection", DEGRADED_NEEDS_SELECTION);
        // V273 / issue #10643：工人选「一件」的清单（新客户端只读它）；旧 selections 保留兼容老页面
        result.put("piece_selections", po == null ? List.of() : pieceSelectionView(po, tenantId));
        result.put("selections", po == null ? List.of() : selectionView(po, tenantId));
        // 裁剪批次三键（issue #7647）：旧码降级形态判不出是哪一套 / 哪一道 ⇒ 一律「不需要批次」
        // （键恒在，页面按缺键就缺渲染；工人选完套+部位再解析时才会带上真实判定）
        result.put("batch_required", Boolean.FALSE);
        result.put("batch_no", null);
        result.put("batch_candidates", List.of());
        return result;
    }

    /**
     * 旧码收口（issue #4794）：工人从降级清单里选的**一件** ⇒ **件级视图**。
     *
     * <p>V273 / issue #10643：件身份 = 商品行（{@code order_item_id}）—— {@code setId} 仅为旧客户端
     * 兼容保留、不再作为定位/校验条件（套号只作展示快照）。选完之后的推断/整形与**新码逐字同源**
     * （{@link #setPositionView}）—— 在旧码侧再写一份推断就是第二份口径（两处迟早不同）。</p>
     *
     * <p>🔴 <b>fail-closed</b>：所选的一件必须属于**本次扫码那张单**，且必须是该单
     * <b>活跃工序实例</b>里的商品行（与 {@code piece_selections} 清单**同一份**判据）—— 否则 422，
     * 绝不「按别处的单/不存在的件」静默记账。</p>
     */
    private Map<String, Object> legacySelectionView(String key, String setId, String orderItemId,
                                                    String operationId, Long tenantId,
                                                    List<String> workerOperations) {
        Order order = productionService.resolveOrder(key, tenantId);
        ProcessingOrder scannedPo = cancelledProcessingOrderByCode(key, order.getId(), tenantId);
        if (scannedPo != null && isProductionStopped(scannedPo)) {
            throw productionStopped();
        }
        ProcessingOrder po = processingOrderMapper.selectActiveByOrderId(order.getId(), tenantId);
        if (po == null) {
            throw new BusinessException("SCAN_SELECTION_NOT_IN_ORDER",
                    "该单没有活跃加工单，选不出一件 ⇒ 拒绝记账", 422,
                    "请重新打印新的任务卡（新码直接指向一件，无需选择）");
        }
        // 件所属的套只作展示承载（定位 = 商品行；找不到承载套 ⇒ 422 不猜）
        ProcessingOrderSet set = activeSetOfItem(po, orderItemId, tenantId);
        if (set == null) {
            throw new BusinessException("SCAN_SELECTION_NOT_IN_ORDER",
                    "所选的这一件（" + orderItemId + "）不属于本次扫码的加工单 ⇒ 拒绝记账", 422,
                    "请重新扫码，并从本单返回的 piece_selections 清单里选择一件");
        }
        List<ProcessingPositionOperation> setOperations = processingSetReadService.listSetOperations(po.getId(), set.getId(), tenantId);
        if (setOperations.stream().noneMatch(op -> orderItemId.equals(op.getOrderItemId()))) {
            throw new BusinessException("SCAN_SELECTION_NOT_IN_ORDER",
                    "所选的这一件（" + orderItemId + "）没有可报工的工序 ⇒ 拒绝记账", 422,
                    "请重新选择这一件（清单只列本单**真能报工**的件）");
        }
        String positionKind = setOperations.stream()
                .filter(op -> orderItemId.equals(op.getOrderItemId()))
                .map(ProcessingPositionOperation::getPositionKind)
                .filter(StringUtils::hasText)
                .findFirst()
                .orElse(null);
        Map<String, Object> view = setPositionView(po, set, orderItemId, positionKind,
                operationId, tenantId, workerOperations);
        if (scannedPo != null) {
            view.put("order_modified", Boolean.TRUE);
            view.put("order_modified_notice", ORDER_MODIFIED_NOTICE);
        }
        return view;
    }

    /** 这张旧码（加工单级 qr_token / 加工单号 / 短码）命中的已作废加工单（订单被改过）。 */
    private ProcessingOrder cancelledProcessingOrderByCode(String key, String orderId, Long tenantId) {
        if (!StringUtils.hasText(key) || !StringUtils.hasText(orderId) || processingOrderMapper == null) {
            return null;
        }
        List<ProcessingOrder> cancelled = processingOrderMapper.selectList(
                new LambdaQueryWrapper<ProcessingOrder>()
                        .eq(ProcessingOrder::getOrderId, orderId)
                        .eq(ProcessingOrder::getTenantId, tenantId)
                        .eq(ProcessingOrder::getDeleted, 0)
                        .eq(ProcessingOrder::getStatus, OrderStatusTransitions.CANCELLED));
        if (cancelled == null) {
            return null;
        }
        return cancelled.stream().filter(po ->
                key.equals(po.getQrToken()) || key.equals(po.getProcessingOrderNo())
                        || key.equals(po.getShortCode())).findFirst().orElse(null);
    }

    /** 加工单是否被操作员确认「截停生产流程」（改单后）。 */
    private static boolean isProductionStopped(ProcessingOrder po) {
        return po != null
                && OrderStatusTransitions.CANCELLED.equals(po.getStatus())
                && po.getCancelledReason() != null
                && po.getCancelledReason().contains("截停");
    }

    /** 明确可读的拒绝（不是 404 黑话）：前端直接展示 error.message。 */
    private static BusinessException productionStopped() {
        return new BusinessException("PRODUCTION_STOPPED",
                "订单已修改并已截停生产流程，这张二维码不能继续报工；请联系管理员重新安排生产或重新打印新任务卡",
                409,
                "请让管理员在订单详情重新派单 / 打印新的二维码后再扫码");
    }

    /**
     * 旧客户端兼容清单 = 该单的**套 → 候选**（设计 §2.6）。V273 / issue #10643 起新客户端读
     * {@link #pieceSelectionView}（扁平的一件一行）；本结构原样保留只为老页面不白屏。
     *
     * <p>候选取自该单**活跃工序实例**的 {@code order_item_id}（= 真能报工的件；未实例化的套给空清单，
     * 因为对它无可报之事），按 {@code set_index} 升序、套内按既有读面同序（部位名 → seq）。</p>
     *
     * <p>🔴 <b>母单 #5161 / P0-C</b>：每个部位行**追加**明细键（见 {@link #POSITION_DETAIL_KEYS}）——
     * 与 {@code set_overview.positions[]} **同一份**取数（{@code orderSpecByItemId}），
     * 同一展厅屏不出现两套部位形状。</p>
     */
    private List<Map<String, Object>> selectionView(ProcessingOrder po, Long tenantId) {
        List<ProcessingOrderSet> sets = orderSetMapper.selectList(
                new LambdaQueryWrapper<ProcessingOrderSet>()
                        .eq(ProcessingOrderSet::getProcessingOrderId, po.getId())
                        .eq(ProcessingOrderSet::getTenantId, tenantId)
                        .eq(ProcessingOrderSet::getDeleted, 0)
                        .isNull(ProcessingOrderSet::getVoidedAt)
                        .orderByAsc(ProcessingOrderSet::getSetIndex));
        List<ProcessingPositionOperation> operations = processingSetReadService.listOrderOperations(po.getId(), tenantId);
        Map<String, Map<String, Object>> specByItemId = specByItemIdOf(po, tenantId);

        List<Map<String, Object>> views = new ArrayList<>();
        for (ProcessingOrderSet set : sets == null ? List.<ProcessingOrderSet>of() : sets) {
            Set<String> seen = new LinkedHashSet<>();
            List<Map<String, Object>> positions = new ArrayList<>();
            for (ProcessingPositionOperation op : operations) {
                if (!set.getId().equals(op.getSetId()) || op.getOrderItemId() == null
                        || !seen.add(op.getOrderItemId())) {
                    continue;
                }
                positions.add(withPositionDetail(ProcessingSetReadService.positionEntry(
                        op.getOrderItemId(), op.getPositionKind(), op.getPositionName()),
                        specByItemId == null ? null : specByItemId.get(op.getOrderItemId())));
            }
            Map<String, Object> view = new LinkedHashMap<>();
            view.put("set_id", set.getId());
            view.put("set_no", set.getSetNo());
            view.put("set_index", set.getSetIndex());
            view.put("positions", positions);
            views.add(view);
        }
        return views;
    }

    /**
     * 旧码降级清单（V273 / issue #10643）：**一件一行**（{@code order_item_id} + 件类型），
     * 套号/套序/部位只随行带出作展示。新客户端只读本清单；不再要求「先选套再选部位」。
     */
    private List<Map<String, Object>> pieceSelectionView(ProcessingOrder po, Long tenantId) {
        List<Map<String, Object>> pieces = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Map<String, Object> setView : selectionView(po, tenantId)) {
            Object raw = setView.get("positions");
            if (!(raw instanceof List<?> positions)) {
                continue;
            }
            for (Object entry : positions) {
                if (!(entry instanceof Map<?, ?> position)) {
                    continue;
                }
                String itemId = strOf(position.get("order_item_id"));
                if (itemId == null || !seen.add(itemId)) {
                    continue;
                }
                Map<String, Object> piece = new LinkedHashMap<>();
                piece.put("order_item_id", itemId);
                // 套号/套序/部位 = 展示快照（不参与定位）
                piece.put("set_id", setView.get("set_id"));
                piece.put("set_no", setView.get("set_no"));
                piece.put("set_index", setView.get("set_index"));
                piece.put("piece_kind", ProcessingSetPartToken.KIND_PART);
                for (Map.Entry<?, ?> field : position.entrySet()) {
                    piece.putIfAbsent(String.valueOf(field.getKey()), field.getValue());
                }
                pieces.add(piece);
            }
        }
        return pieces;
    }

    // ============================================================ 部位明细键（母单 #5161 / P0-C）

    /**
     * 把订单行规格快照按 {@code order_items.id} 索引 —— **复用** {@link ProductionService#orderSpecByItemId}
     * （规格可见面的唯一取数实现），本类不另建第二份。
     *
     * <p>取不到订单（脏数据）⇒ 空索引 ⇒ 明细键**键恒在且为 null**（不猜、不崩）。</p>
     *
     * <p>🔴 派工指定批次（issue #7233）：与 {@code ProductionService#getOperations} 走**同一份**盖章实现
     * （{@link ProductionService#stampBatchAssignments}）+ 同一份台账取数（{@code #batchAssignmentsOf}）。
     * 这里另查一次台账就是第二份口径；不盖章 ⇒ 工人「本部位生产信息」里**永远没有批号** ——
     * 裁床不知道去哪一批拿料（用户 2026-10-18 逐字「没有批次号工人裁剪哪块布？」）。</p>
     */
    private Map<String, Map<String, Object>> specByItemIdOf(ProcessingOrder po, Long tenantId) {
        if (po == null || po.getOrderId() == null) {
            return Map.of();
        }
        Order order = orderMapper.selectById(po.getOrderId());
        if (order == null) {
            return Map.of();
        }
        Map<String, Map<String, Object>> specByItemId = productionService.orderSpecByItemId(order, tenantId);
        productionService.stampBatchAssignments(specByItemId, po, tenantId);
        return specByItemId;
    }

    /**
     * 给 {@code set_overview} **追加**部位明细键（**只加不改**：既有键与值一字不动）。
     *
     * <p>合并发生在**扫码读面**这一层、不在 {@code ProcessingSetReadService.setOverview} 里：
     * 后者的调用方还有商家/agent 套件读面（issue #5247 的单一聚合）。母单 #5161 / P0-C 的要求面是
     * **工人扫码详情**；把明细键塞进共用聚合会顺手改掉商家端响应形状（另一条契约面）。
     * ⚠️ 代价（如实登记）：商家端 {@code GET /api/admin/processing-order-sets/{id}} 的
     * {@code set_overview.positions[]} **不含**这 9 键 ⇒ 两个读面的部位形状**不再逐字相同**。</p>
     */
    private Map<String, Object> scanDetailOverview(ProcessingOrder po, Map<String, Object> overview,
                                                   Long tenantId) {
        if (overview.get("positions") instanceof List<?> raw) {
            overview.put("positions", withPositionDetail(raw, specByItemIdOf(po, tenantId)));
        }
        return overview;
    }

    /**
     * 工人扫码屏的「本套工序 / 精裁输出」—— 工序**全量**展示，精裁输出只给裁床。
     *
     * <p>🔴 2026-12-17（issue #10022，用户逐字「另外这个报工页面需要把所有工序都展示出来」）：
     * {@code positions[].operations[]} **不再**按工人绑定工序收窄 —— 工人要看得到整套还有哪几道；
     * 「我的报工」标记由端侧按随响应下发的 {@code worker_operations} 打（issue #10258 文案）。
     * 这**反转**了 2026-10-28 的 #7965（「绑定工人只摆他那道」），以用户新裁定为准。</p>
     *
     * <p>{@code cut_plan}（给裁床的「裁多长 × 几片」）仍只在**绑的就是裁剪**时下发（#7965 这一段
     * 未反转）：它是裁床的操作面，不是工序清单。判据复用
     * {@link ProductionService#OPERATION_CUTTING}（与批次三键同一个常量）。</p>
     *
     * <p>🔴 展示全量 ≠ 放开别人的活：**能不能报**仍由 {@code setPositionView} 按
     * {@code workerOperations} 收窄的 {@code operation} / {@code alternatives} / {@code next_*} 决定
     * （写路径一字未动，见 {@code ProductionScanServiceTest} 的写面判据）。</p>
     *
     * <p>过滤只发生**扫码读面这一层**（与 {@link #scanDetailOverview} 同一分层理由）：商家 / agent
     * 套件读面走 {@link ProcessingSetReadService#setOverview} 的原始输出，形状与内容一字不动。</p>
     */
    private Map<String, Object> workerSetOverview(ProcessingOrder po, Map<String, Object> overview,
                                                  Long tenantId, List<String> workerOperations) {
        Map<String, Object> view = scanDetailOverview(po, overview, tenantId);
        if (workerOperations != null && !workerOperations.isEmpty()
                && !workerOperations.contains(ProductionService.OPERATION_CUTTING)) {
            view.put("cut_plan", List.of());
        }
        return view;
    }

    /** {@link #scanDetailOverview} 的列表版（就地用 {@code positions} 的值建新表，不改入参）。 */
    private static List<Map<String, Object>> withPositionDetail(List<?> positions,
                                                                Map<String, Map<String, Object>> specByItemId) {
        List<Map<String, Object>> views = new ArrayList<>();
        for (Object raw : positions) {
            if (raw instanceof Map<?, ?> item) {
                @SuppressWarnings("unchecked")
                Map<String, Object> view = (Map<String, Object>) item;
                Object orderItemId = view.get("order_item_id");
                views.add(withPositionDetail(view, orderItemId == null
                        ? null : specByItemId.get(String.valueOf(orderItemId))));
            }
        }
        return views;
    }

    /**
     * 一个部位行的**明细键**（母单 #5161 / P0-C 的 9 键 ⊂ 母单 #6901 的全量生产信息键）。
     *
     * <p>键清单与「快照键 → 下发键」的翻译**只有一份**：{@link PositionDetailFields}（母单 #6901 抽出）。
     * 本方法只负责「把这份键集铺到一个部位行上」——{@code putIfAbsent} 语义（缺值 ⇒ 键恒在且为
     * {@code null}；**不覆盖**行上已有的任何键值、也不重算任何数）。</p>
     *
     * <p>逐键来源与缺值口径见 {@link PositionDetailFields} 的类 javadoc（单一真值源，本处不复制第二份表）。</p>
     */
    private static Map<String, Object> withPositionDetail(Map<String, Object> entry,
                                                          Map<String, Object> snapshot) {
        Map<String, Object> view = new LinkedHashMap<>(entry);
        // 先按全键铺 null（键恒在），再按**在场的值**覆盖 —— 与既有 9 键逐字同款，只加不改。
        PositionDetailFields.fillDetailKeys(view, null);
        if (snapshot != null) {
            for (String key : POSITION_DETAIL_KEYS) {
                putIfPresent(view, key, PositionDetailFields.valueOf(snapshot, key));
            }
        }
        return view;
    }

    /**
     * 数字键的**类型**归一（值不动，只保证 wire 上是数字）。
     *
     * <p>快照值有两种来源：{@code order_items} 的列（{@link BigDecimal}）与 `processing_info` 里
     * 引擎落的值（**可能是字符串**，如 {@code "12.35"}）。展示面若把两种形态原样透出，
     * 同一屏上「用料 12.35」与「用料 "12.35"」会因消费方而异（数字 vs 文本）——
     * ⇒ 数字键统一走本方法；**解析不了 ⇒ 原样返回**（不吞值、不猜 0；口径同
     * {@code OrderLineCraftFields.decimalOrNull} 的宽松判定，但**不打印 WARN**：规格列可空是常态）。
     */
    private static Object dec(Object raw) {
        if (raw == null || raw instanceof BigDecimal) {
            return raw;
        }
        if (raw instanceof Number number) {
            return new BigDecimal(number.toString());
        }
        try {
            return new BigDecimal(String.valueOf(raw).trim());
        } catch (NumberFormatException notANumber) {
            return raw;
        }
    }

    /**
     * 源键**在场**才覆盖（{@code 0} / {@code false} 是**在场**的取值，必须原样留下 —— 不折成 {@code null}）；
     * 源键缺席 ⇒ 保留前面写入的 {@code null}（键恒在、不省键）。
     */
    private static void putIfPresent(Map<String, Object> view, String key, Object value) {
        if (value != null) {
            view.put(key, value);
        }
    }

    // ============================================================ 整形

            /**
     * 一屏上的「这次报哪一道」。
     *
     * <p>{@code unit_price} 为 {@code null} = <b>未定价</b>（≠ 0 元，V90 / issue #4696）——
     * 读面**不折 0**；{@code rerouted=true} = 本部位已干完、系统换到了**套级工序**（§3.2 ②），
     * 此时额外给 {@code carrier}（该套级工序的承载部位）⇒ 工人知道去哪做，**不静默换工序**。</p>
     */
    private static Map<String, Object> operationView(ProcessingPositionOperation op, String determinedBy,
                                                     boolean rerouted) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("operation_id", op.getId());
        view.put("logical_name",
                ProductionOperationQueryService.logicalOperationName(op.getOperationName()));
        view.put("position", ProductionOperationQueryService.displayPosition(
                op.getOperationName(), op.getPositionKind()));
        view.put("group_name", op.getGroupName());
        view.put("unit", ProductionOperationQueryService.displayUnit(op.getUnit()));
        view.put("qty", nz(op.getQty()));
        view.put("qty_source", op.getQtySource());
        view.put("unit_price", op.getUnitPrice());
        view.put("status", op.getStatus());
        view.put("determined_by", determinedBy);
        view.put("rerouted", rerouted);
        if (rerouted) {
            view.put("carrier", ProcessingSetReadService.positionEntry(op.getOrderItemId(), op.getPositionKind(),
                    op.getPositionName()));
        }
        return view;
    }

    /** 件级虚拟工序（V260 / issue #10438）：专属件没有路线工序时，扫唛仍可报工并取件入库。 */
    private static Map<String, Object> virtualPieceOperationView(String optionName) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("operation_id", VIRTUAL_PIECE_OPERATION_PREFIX + optionName);
        view.put("logical_name", optionName);
        view.put("position", optionName);
        view.put("group_name", "其他");
        view.put("unit", "套");
        view.put("qty", BigDecimal.ONE);
        view.put("qty_source", null);
        view.put("unit_price", BigDecimal.ZERO);
        view.put("status", "pending");
        view.put("determined_by", DETERMINED_BY_PIECE);
        view.put("rerouted", false);
        return view;
    }

    /** 本次显式指定的 operation_id 是不是件级虚拟工序（不是 DB 里的工序实例）。 */
    static boolean isVirtualPieceOperation(String operationId) {
        return operationId != null && operationId.startsWith(VIRTUAL_PIECE_OPERATION_PREFIX);
    }

    /**
     * 一键改的候选 = 与默认项**同一层级**的其他待做工序（部位级命中 ⇒ 同部位；套级回落 ⇒ 同套级）。
     *
     * <p>多道工序（issue #9822）：传进来的池已经是**这位工人自己那几道**（{@code minePending}），
     * 所以这里不需要另加过滤 —— 同一份 {@code alternativeView} 整形，越界项根本进不了池。</p>
     */
    private static List<Map<String, Object>> alternativeViews(List<ProcessingPositionOperation> sorted,
                                                             ProcessingPositionOperation chosen) {
        List<Map<String, Object>> views = new ArrayList<>();
        for (ProcessingPositionOperation op : sorted) {
            if (chosen != null && chosen.getId().equals(op.getId())) {
                continue;
            }
            views.add(alternativeView(op));
        }
        return views;
    }

    /** 单个「可选工序」的 wire 形态（{@code alternatives[]} 的唯一整形处）。 */
    private static Map<String, Object> alternativeView(ProcessingPositionOperation op) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("operation_id", op.getId());
        view.put("logical_name",
                ProductionOperationQueryService.logicalOperationName(op.getOperationName()));
        view.put("position", ProductionOperationQueryService.displayPosition(
                op.getOperationName(), op.getPositionKind()));
        view.put("qty", nz(op.getQty()));
        view.put("unit", ProductionOperationQueryService.displayUnit(op.getUnit()));
        return view;
    }

    // ============================================================ 查询 / 纯函数

    private List<ProcessingPositionOperation> pending(List<ProcessingPositionOperation> operations,
                                                      Predicate<ProcessingPositionOperation> match) {
        return operations.stream()
                .filter(match)
                .filter(op -> !productionService.isDone(op))
                .toList();
    }

    /** 工序集合的稳定展示序（issue #9851：顺序无业务语义，只按 id 保证结果可复现）。 */
    private static List<ProcessingPositionOperation> sortedById(List<ProcessingPositionOperation> operations) {
        List<ProcessingPositionOperation> sorted = new ArrayList<>(operations);
        sorted.sort(Comparator.comparing(op -> op.getId() == null ? "" : op.getId()));
        return sorted;
    }

    /** 工序实例的逻辑名（与读面**同一份**翻译，issue #7749；不在扫描侧另写一份映射）。 */
    private static String logicalNameOf(ProcessingPositionOperation op) {
        return ProductionOperationQueryService.logicalOperationName(op.getOperationName());
    }

    /** 套级工序的判据 = **工序库**的 `scope`（逐字取库，不硬编码工序名）；库中缺该工序 ⇒ 不是套级。 */
    private static String scopeOf(ProcessingPositionOperation op,
                                  Map<String, Map<String, Object>> catalog) {
        Map<String, Object> meta = catalog.get(op.getOperationName());
        Object scope = meta == null ? null : meta.get("scope");
        return scope == null ? null : String.valueOf(scope);
    }

        private static BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
