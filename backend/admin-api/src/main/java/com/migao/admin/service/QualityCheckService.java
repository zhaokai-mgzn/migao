package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.QualityCheck;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.QualityCheckMapper;
import com.migao.admin.time.BusinessClock;
import com.migao.admin.worker.WorkerIdentity;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.TemporalAdjusters;
import java.time.temporal.WeekFields;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * 质检记录（**成品帘级**）—— issue #5652 的第一刀。
 *
 * <p>🔴 <b>口径（用户 2026-10-16 逐字裁定，本类不得偏离）</b>：
 * ① <b>颗粒度 =「是按成品帘来检查的」</b>—— 一条记录 = <b>一件成品帘</b>
 * （{@code orderItemId} 级）：不逐工序、不逐工序完工检；
 * ② <b>录入者 =「B 独立质检员」</b>—— 判定由质检员录入（权限面 = 端点上的
 * {@code @RequirePermission}，本类不重复判权限）；报工人<b>只报数量</b>；
 * ③ <b>判定 ≠ 合格 ⇒ 原因必填</b>—— 缺原因 = 422 具名报错，<b>绝不静默存</b>。</p>
 *
 * <p>🔴 <b>两套口径并存、互不覆盖</b>（本单红线）：报工（{@code ProductionWorkLog}）是
 * <b>数量事实</b>，本类是<b>质检判定</b>。本类<b>不</b>读写任何报工行、<b>不</b>重算
 * {@code qty}/{@code qualifiedQty}；质检也<b>不</b>参与计件（返工/报废不计件是报工侧
 * {@code workType} 的既有口径，本单一个字都没碰）—— 本类只落**一张新表**。</p>
 *
 * <p>租户隔离：写入落 {@code tenantId}（由调用方从 {@code TenantContext} 取），读取由
 * {@code TenantLineInnerInterceptor} 注入租户谓词；跨租户的成品帘 ⇒ <b>404</b>
 * （与「不存在」逐字同一形态，不泄露存在性）。</p>
 */
@Service
@RequiredArgsConstructor
public class QualityCheckService {

    /** 表名（读面按 id 反查时用；不新造第二份字符串常量在别处）。 */
    public static final String TABLE = "quality_inspections";

    /** 工人端质检写入端点标识（幂等键诊断列；与 Controller 路径逐字一致）。 */
    public static final String ENDPOINT_CREATE = "POST /api/worker/quality/inspections";

    /**
     * 质检三态（<b>成品帘判定</b>）：{@code pass} 合格 / {@code rework} 返工 / {@code scrap} 报废。
     *
     * <p>取值形态<b>复用</b>报工侧既有习惯（小写 ASCII 单词），但语义面<b>各自独立</b> ——
     * 报工的 {@code work_type} 说的是「这一笔报的是什么货」，本判定说的是「这一件成品帘判了什么」。
     * 两处<b>不</b>互相引用、<b>不</b>互相改写（用户裁定的「两套口径并存」）。</p>
     */
    public static final Set<String> RESULTS = Set.of("pass", "rework", "scrap");

    /** 检验人身份类别（V163，issue #7162）：生意管家员工 / 工人端。 */
    public static final String INSPECTOR_EMPLOYEE = "employee";
    public static final String INSPECTOR_WORKER = "worker";
    private static final Set<String> INSPECTOR_KINDS = Set.of(INSPECTOR_EMPLOYEE, INSPECTOR_WORKER);

    /**
     * 返工判定（issue #7919）：**返工报工自动落的那一条**质检记录的判定值。
     *
     * <p>它是 {@link #RESULTS} 里的一个值，单独取常量只为让「返工报工 ⇒ 记为返工」这件事在代码里
     * 有一个可检索的名字（不在别处拼字面量）。</p>
     */

    /**
     * 返工报工自动落质检记录时的原因前缀（issue #7919）：{@code 返工报工：<工序逻辑名>}。
     *
     * <p>这张表要求「判定 ≠ 合格 ⇒ 原因必填」，而自动路径的原因**不是工人手填的**（报工三态里
     * 只有「返工」这一个选择）⇒ 由本前缀 + 工序逻辑名合成一句人话，让质检单上看得懂「为什么有这条」。</p>
     */

    /**
     * 判定 ≠ 合格时**必须从原因字典里选一项**（issue #7197 ①）：自由补充不能代替字典项。
     *
     * <p>文案要点（每条都是判据的一部分）：① 说出是哪一档判定；② **列全**可选项 ——
     * 录入者当场就知道该点哪一个，不用去问人；③ 说清「补充说明」是什么角色（不能顶替）。</p>
     */
    private static final String REASON_CODE_REQUIRED =
            "质检判定为「%s」时必须从「不合格原因字典」里选一项（%s）——「原因补充」只用于补充说明，不能代替字典项";

    /** 参与质检的加工单状态（与 {@link #create} 的「活跃加工单」同一集合 —— 已取消的单不质检）。 */
    private static final List<String> TARGET_PROCESSING_STATUSES =
            List.of("generated", "issued", "in_processing", "completed");

    /** 待检清单分页（服务端封顶：一次不许拉爆整租户）。 */
    private static final int TARGETS_DEFAULT_SIZE = 20;
    private static final int TARGETS_MAX_SIZE = 100;

    private final QualityCheckMapper qualityInspectionMapper;

    /**
     * 单据联动工序（issue #7165）：**字段注入**而非构造参数 —— 本类构造签名被单测显式装配，
     * 加参数会把它们全改一遍（{@code OrderService} 的 {@code poolChangeNotifier} 同款先例）。
     * {@code null} = 未装配（单测切片）⇒ 跳过联动，不影响记录落库。
     */
    @Autowired(required = false)
    private DocumentOperationLinkage documentOperationLinkage;
    private final OrderItemMapper orderItemMapper;
    private final ProcessingOrderMapper processingOrderMapper;
    /** 加工单 → 所属销售订单号（待检清单要显示「这张加工单是哪个订单的」，issue #7160）。 */
    private final OrderMapper orderMapper;
    /** 加工单快照解析：`items_snapshot` 可能是 JSON 字符串形态（自定义 `@Select` 不经 typeHandler）。 */
    private final ObjectMapper objectMapper;

    /**
     * 套（樘）读面（issue #7945）：件 = **套号 × 部位**（= 一张水洗唛码）。
     *
     * <p>字段注入（同 {@code documentOperationLinkage} 的理由：构造签名被单测显式装配，加参数会把它们全改一遍）。
     * {@code null} = 未装配（单测切片）⇒ 退化为「该单没有套」的存量行为（件键只剩 order_item_id）。</p>
     */
    @Autowired(required = false)
    private com.migao.admin.mapper.ProcessingOrderSetMapper processingOrderSetMapper;

    /**
     * 业务时钟（issue #3802 单点口径）：时间窗、「本月」缺省、趋势兜底一律走它 ——
     * **不**读 JVM 默认时区，也**不**自己拼 {@code Asia/Shanghai}。
     *
     * <p>字段注入的理由与上面的 {@code documentOperationLinkage} 同款（构造签名被单测显式装配）；
     * 单测切片不装 Spring 容器 ⇒ 用 {@link #DEFAULT_CLOCK} 兜底（口径仍是同一个 {@link BusinessClock}，
     * 不会出现第二套「今天」）。</p>
     */
    @Autowired(required = false)
    private BusinessClock businessClock;

    /** 未装 Spring 容器时的业务时钟（同口径，仅供单测/切片兜底）。 */
    private static final BusinessClock DEFAULT_CLOCK = new BusinessClock();

    /**
     * 写请求幂等（issue #10328）：字段注入与 {@link #documentOperationLinkage} 同款
     * （构造签名被既有单测显式装配）。{@code null} = 单测切片 ⇒ 跳过幂等，行为与改前一致。
     */
    @Autowired(required = false)
    private ClientRequestIdService clientRequestIdService;

    private BusinessClock clock() {
        return businessClock != null ? businessClock : DEFAULT_CLOCK;
    }

    /**
     * 工人端质检写入口（issue #10328）：先按 {@code (租户, 工人, 端点, 幂等键)} 做 claim/replay，
     * 再校验件级待复检门禁并落库；重复请求回放首次结果，不新增质检单、不重复联动计件。
     *
     * <p>🔴 claim 必须先于待复检门禁：首次「记返工」成功后，这一件的最新判定就是 rework；
     * 若重试先走门禁会被 409 挡住，而幂等要的是回放首次成功结果。</p>
     *
     * <p>整笔在同一事务内：校验 / 落库 / 写快照任一失败都会整体回滚（并显式 discard），
     * 同键可安全重试；不会出现「质检单已落库但占位被释放」导致重复落单的窗口。</p>
     */
    @org.springframework.transaction.annotation.Transactional(rollbackFor = Exception.class)
    public Map<String, Object> createForWorker(Long tenantId, String orderItemId, String result, String reason,
                                               String reasonCode, String inspectorId, String inspectorName,
                                               String inspectorKind, OffsetDateTime inspectedAt, WorkerIdentity actor,
                                               String setNoArg, boolean recheck, String clientRequestId) {
        String scopedKey = scopedKey(inspectorId, clientRequestId);
        if (clientRequestIdService != null
                && !clientRequestIdService.claim(tenantId, scopedKey, ENDPOINT_CREATE)) {
            return clientRequestIdService.replay(tenantId, scopedKey, Map.class)
                    .orElseThrow(() -> new BusinessException("REQUEST_IN_PROGRESS",
                            "同一 X-Client-Request-Id 的质检请求正在处理中，本次未重复质检",
                            409,
                            "请勿重复提交；请稍后刷新本件质检记录确认结果（换新幂等键重试会重复落质检单）"));
        }
        Map<String, Object> created;
        try {
            requireNoPendingRework(tenantId, orderItemId, setNoArg, result, recheck);
            created = create(tenantId, orderItemId, result, reason, reasonCode, inspectorId, inspectorName,
                    inspectorKind, inspectedAt, actor, setNoArg);
        } catch (RuntimeException e) {
            if (clientRequestIdService != null) {
                clientRequestIdService.discard(tenantId, scopedKey);
            }
            throw e;
        }
        if (clientRequestIdService != null) {
            clientRequestIdService.complete(tenantId, scopedKey, created);
        }
        return created;
    }

    /**
     * 件级闭环（issue #7973）：最新判定 = {@code rework} 且未复检 ⇒ 普通「记返工」被拒（409）。
     *
     * <p>🔴 {@code recheck} 是显式的新一轮判定入口：修好了走 {@code pass}，没修好走
     * {@code rework} + {@code recheck=true}（不是盲重复提交）。</p>
     */
    private void requireNoPendingRework(Long tenantId, String orderItemId, String setNo,
                                        String result, boolean recheck) {
        if (!"rework".equals(result) || recheck) {
            return;
        }
        Map<String, Object> latest = latestForPiece(tenantId, orderItemId, setNo);
        if (latest == null || !"rework".equals(latest.get("result"))) {
            return;
        }
        throw new BusinessException("QUALITY_REWORK_PENDING",
                "这一件已记「做工返工」，正在等复检",
                409,
                "请在质检记录里点「复检通过」（修好了）或「复检仍有问题」（还没修好）；后者会追加一条新判定");
    }

    /**
     * 幂等键作用域（issue #10328）：租户由 {@code ClientRequestIdService} 的库表键承担，
     * 这里把**工人 + 端点 + 原始键**串成确定性的 64 位十六进制摘要（避免拼接后超过 128 列宽），
     * 保证同一键跨工人 / 跨端点不会互相回放。
     */
    static String scopedKey(String workerId, String clientRequestId) {
        if (!StringUtils.hasText(clientRequestId)) {
            return null;
        }
        String raw = (workerId == null ? "" : workerId.trim()) + "\n" + ENDPOINT_CREATE
                + "\n" + clientRequestId.trim();
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    /**
     * 录入一条质检记录（成品帘级）。
     *
     * @param tenantId   当前租户（调用方从 {@code TenantContext} 取，**不**从 body 取）
     * @param orderItemId 一件成品帘（{@code order_items.id}）—— 质检的**唯一**颗粒度
     * @param result     质检三态之一（{@code pass}/{@code rework}/{@code scrap}）
     * @param reason     不合格原因的**自由补充**（可空；issue #7197 ①：它不再能顶替字典项）
     * @param inspectorId   检验人 id（服务端从 {@code SecurityContext} 解）
     * @param inspectorName 检验人展示名
     * @param inspectedAt   检验时刻（调用方取业务时钟单点 {@code BusinessClock}）
     * @return 逐字段可读的记录视图（判定/原因/检验人/时刻/成品帘）
     */
    public Map<String, Object> create(Long tenantId, String orderItemId, String result, String reason,
                                      String inspectorId, String inspectorName, OffsetDateTime inspectedAt) {
        return create(tenantId, orderItemId, result, reason, null, inspectorId, inspectorName,
                INSPECTOR_EMPLOYEE, inspectedAt, null, null);
    }

    /**
     * 录入一条质检记录（带**检验人身份类别**，issue #7162）—— 工人端扫描后录判定走这里。
     *
     * @param inspectorKind {@code employee}（生意管家）/ {@code worker}（工人 session）；未知值 ⇒ 422
     */
    public Map<String, Object> create(Long tenantId, String orderItemId, String result, String reason,
                                      String inspectorId, String inspectorName, String inspectorKind,
                                      OffsetDateTime inspectedAt) {
        return create(tenantId, orderItemId, result, reason, null, inspectorId, inspectorName, inspectorKind,
                inspectedAt, null, null);
    }

    /**
     * 同上 + **工人身份**（issue #7165）：工人端录判定时，合格 ⇒ 联动完成该件成品帘的「质检」工序，
     * 计件记给该工人；生意管家员工录（{@code actor = null}）⇒ 只完成工序、不计件。
     *
     * <p>不带套号 ⇒ 走 {@link #create(Long, String, String, String, String, String, String, OffsetDateTime, WorkerIdentity, String)}
     * 的「单套自动取 / 多套 422」口径（不猜第 1 套）。</p>
     */
    @org.springframework.transaction.annotation.Transactional(rollbackFor = Exception.class)
    public Map<String, Object> create(Long tenantId, String orderItemId, String result, String reason,
                                      String inspectorId, String inspectorName, String inspectorKind,
                                      OffsetDateTime inspectedAt, WorkerIdentity actor) {
        return create(tenantId, orderItemId, result, reason, null, inspectorId, inspectorName, inspectorKind,
                inspectedAt, actor, null);
    }

    /**
     * 同上 + **件定位键的套号**（issue #7945）：件 = 套号 × 部位 = 一张水洗唛码。
     *
     * <p>套的解析规则见 {@link #resolvePieceSet}：显式给 ⇒ 校验属于该件；只一套 ⇒ 自动取；
     * 多套未给 ⇒ 422（列候选）；该单没有套（存量）⇒ {@code null}（未定位，不猜）。</p>
     */
    @org.springframework.transaction.annotation.Transactional(rollbackFor = Exception.class)
    public Map<String, Object> create(Long tenantId, String orderItemId, String result, String reason,
                                      String inspectorId, String inspectorName, String inspectorKind,
                                      OffsetDateTime inspectedAt, WorkerIdentity actor, String setNoArg) {
        return create(tenantId, orderItemId, result, reason, null, inspectorId, inspectorName, inspectorKind,
                inspectedAt, actor, setNoArg);
    }

    /**
     * **唯一**写入实现（issue #7197 ① 在其上加了 {@code reasonCode}）。
     *
     * <p>🔴 口径：判定 ≠ {@code pass} ⇒ 必须从 {@link QualityReasonDictionary} 里选**一项**
     * （缺 / 空 / 字典外的值 ⇒ 422 具名报错，零写入）；{@code reason} 降级为**自由补充**（可空），
     * 不再能顶替字典项 —— 自由文本（「脏」「污渍」「布面污渍」）会让缺陷分布算成三个原因。</p>
     *
     * <p>存量行（{@code reason_code} 为 {@code null}）**不清洗**：读面如实区分「字典项」与「未归类」，
     * 本方法只作用于**新写入**。</p>
     */
    @org.springframework.transaction.annotation.Transactional(rollbackFor = Exception.class)
    public Map<String, Object> create(Long tenantId, String orderItemId, String result, String reason,
                                      String reasonCode, String inspectorId, String inspectorName,
                                      String inspectorKind, OffsetDateTime inspectedAt, WorkerIdentity actor,
                                      String setNoArg) {
        String kind = inspectorKind == null ? INSPECTOR_EMPLOYEE : inspectorKind.trim();
        if (!INSPECTOR_KINDS.contains(kind)) {
            throw BusinessException.validationError(
                    "inspector_kind 仅支持 employee/worker（员工/工人），收到：" + inspectorKind);
        }
        if (!StringUtils.hasText(orderItemId)) {
            throw BusinessException.validationError("order_item_id 必填：质检的颗粒度是**一件成品帘**，缺它无法落记录");
        }
        String normalized = result == null ? null : result.trim();
        if (normalized == null || !RESULTS.contains(normalized)) {
            throw BusinessException.validationError(
                    "inspection_result 仅支持 pass/rework/scrap（合格/返工/报废），收到："
                            + (result == null ? "null" : result));
        }
        // 🔴 判定 ≠ 合格 ⇒ **必须从原因字典里选一项**（issue #7197 ①：自由文本不是原因键）
        String trimmedReason = reason == null ? null : reason.trim();
        String trimmedCode = reasonCode == null ? null : reasonCode.trim();
        if (trimmedCode != null && trimmedCode.isEmpty()) {
            trimmedCode = null;
        }
        if (!"pass".equals(normalized) && trimmedCode == null) {
            throw BusinessException.validationError(
                    String.format(REASON_CODE_REQUIRED, label(normalized), QualityReasonDictionary.labels()),
                    List.of(BusinessException.detail("reason_code",
                            "判定为「" + label(normalized) + "」时必须选一项不合格原因")),
                    "请先点选一项不合格原因（" + QualityReasonDictionary.labels()
                            + "）；要补充细节写在「原因补充」里");
        }
        if (trimmedCode != null && !QualityReasonDictionary.contains(trimmedCode)) {
            throw BusinessException.validationError(
                    "不合格原因字典里没有「" + trimmedCode + "」，可选：" + QualityReasonDictionary.labels(),
                    List.of(BusinessException.detail("reason_code", "取值不在不合格原因字典内")),
                    "请从上面这几项里选一项（判定为合格时不需要选原因）");
        }

        OrderItem item = resolveOrderItem(tenantId, orderItemId);
        ProcessingOrder po = processingOrderMapper.selectActiveByOrderId(item.getOrderId(), tenantId);
        if (po == null) {
            throw BusinessException.validationError(
                    "该成品帘所属订单尚无活跃加工单，无法质检（质检对象必须是加工中的成品帘）");
        }
        // 件键的「套」半边（issue #7945）：多套未指定 ⇒ 422，绝不猜第 1 套
        ProcessingOrderSet pieceSet = resolvePieceSet(po, orderItemId, setNoArg);

        QualityCheck row = QualityCheck.builder()
                .tenantId(tenantId)
                .processingOrderId(po.getId())
                .orderItemId(orderItemId)
                .setId(pieceSet == null ? null : pieceSet.getId())
                .setNo(pieceSet == null ? null : pieceSet.getSetNo())
                .positionName(item.getProductName())
                .inspectorId(inspectorId)
                .inspectorName(inspectorName)
                .inspectorKind(kind)
                .inspectionResult(normalized)
                .reason(trimmedReason)
                .reasonCode(trimmedCode)
                .inspectedAt(inspectedAt)
                .deleted(0)
                .build();
        insertInspection(row);
        // issue #7165：**合格**才代表这一件的质检工序做完（返工/报废还要再检）
        if ("pass".equals(normalized) && documentOperationLinkage != null) {
            documentOperationLinkage.completeQualityOperation(item.getOrderId(), orderItemId, actor, tenantId);
        }
        return view(row);
    }

    /**
     * 质检记录落库（**唯一**插入实现）：显式质检（{@link #create}）走这一处。
     *
     * <p>🔴 返工**不再**落质检记录（issue #7945，用户 2026-10-27 裁定：「返工是因为布料有质量问题，
     * 而质检是因为加工厂做工有问题，两者有区别」）—— #7919 的 {@code recordReworkReport} 已整体删除；
     * <b>不要</b>在这里加回「返工触发质检」的调用（那会把材料问题记成做工判定）。</p>
     */
    private void insertInspection(QualityCheck row) {
        qualityInspectionMapper.insert(row);
    }

    /**
     * 质检记录读面（按加工单 / 成品帘过滤，时间倒序）。
     *
     * <p>同一件成品帘允许多条（返工后重检）⇒ 读面把**逐条**给出（含 {@code inspected_at}），
     * **不**替客户端挑「当前判定」：那是展示口径，前端按时间序取第一条即可，
     * 服务端不制造第二份聚合。</p>
     */
    public List<Map<String, Object>> list(Long tenantId, String processingOrderId, String orderItemId) {
        LambdaQueryWrapper<QualityCheck> q = new LambdaQueryWrapper<QualityCheck>()
                .eq(QualityCheck::getTenantId, tenantId)
                .eq(QualityCheck::getDeleted, 0)
                .isNull(QualityCheck::getVoidedAt)
                .orderByDesc(QualityCheck::getInspectedAt)
                .orderByDesc(QualityCheck::getCreatedAt);
        if (StringUtils.hasText(processingOrderId)) {
            q.eq(QualityCheck::getProcessingOrderId, processingOrderId);
        }
        if (StringUtils.hasText(orderItemId)) {
            q.eq(QualityCheck::getOrderItemId, orderItemId);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (QualityCheck row : qualityInspectionMapper.selectList(q)) {
            out.add(view(row));
        }
        return out;
    }

    /**
     * **待检清单**（商家「质检记录」页的第一屏，issue #7140）。
     *
     * <p>为什么必须有这个读面：{@link #list} 只能读出**已录**的记录。「哪些成品帘还没检」
     * 它在结构上答不出（没有行 = 没有事实）⇒ 质检员在生意管家上没有工作清单
     * —— 这正是 issue #7140 的现场形态（后端有端点、生意管家一个入口都没有）。</p>
     *
     * <p>口径：一条 = **一件成品帘**（加工单快照 {@code items[].itemId} = {@code order_items.id}，
     * 与 {@link #create} 的颗粒度**同一份**）；只收活跃加工单（已取消的不质检）；
     * {@code state} = 该成品帘**最新一条**记录的判定（无记录 = {@code pending}）。
     * 「最新」排序与 {@link #list} **同一份**（{@code inspected_at} 倒序、同刻再按 {@code created_at} 倒序）。</p>
     *
     * <p>⚠️ <b>不重算任何数量口径</b>：本方法只做「把加工单快照展开成成品帘行 + 取最新判定」，
     * 不碰报工、不算合格率（{@code counts} 只是逐条状态的计数，不是比率）。</p>
     *
     * @param keyword 加工单号关键词（空 = 不限）
     * @param status  {@code all} / {@code pending}（未检）/ {@code pass} / {@code rework} / {@code scrap}
     */
    public Map<String, Object> targets(Long tenantId, String keyword, String status, Integer pageArg, Integer sizeArg) {
        int size = sizeArg == null || sizeArg <= 0 ? TARGETS_DEFAULT_SIZE : Math.min(sizeArg, TARGETS_MAX_SIZE);
        int page = pageArg == null || pageArg <= 0 ? 1 : pageArg;
        String kw = keyword == null ? "" : keyword.trim();
        String filter = StringUtils.hasText(status) ? status.trim() : "all";
        if (!"all".equals(filter) && !"pending".equals(filter) && !RESULTS.contains(filter)) {
            throw BusinessException.validationError(
                    "status 仅支持 pending/pass/rework/scrap/all（未检 / 合格 / 返工 / 报废 / 全部），收到：" + status);
        }

        List<ProcessingOrder> orders = activeOrders(tenantId, kw);
        Map<String, String> orderNoByOrderId = loadOrderNos(orders);
        Map<String, List<ProcessingOrderSet>> setsByPo = loadSets(orders);

        Map<String, Map<String, Object>> latestByPiece = latestInspectionByItem(tenantId, orders);

        List<Map<String, Object>> rows = new ArrayList<>();
        Map<String, Integer> counts = new LinkedHashMap<>();
        counts.put("pending", 0);
        counts.put("pass", 0);
        counts.put("rework", 0);
        counts.put("scrap", 0);
        for (ProcessingOrder po : orders) {
            for (Map<String, Object> piece : piecesOf(po, setsByPo.getOrDefault(po.getId(), List.of()))) {
                String orderItemId = str(piece.get("order_item_id"));
                // 存量行没有订单行 id ⇒ 指不出「哪一件成品帘」⇒ 不可质检（不猜、不编）
                if (!StringUtils.hasText(orderItemId)) {
                    continue;
                }
                Map<String, Object> latest = latestByPiece.get(pieceKey(orderItemId, str(piece.get("set_no"))));
                String state = latest == null ? "pending" : String.valueOf(latest.get("result"));
                if (counts.containsKey(state)) {
                    counts.put(state, counts.get(state) + 1);
                }
                if (!"all".equals(filter) && !filter.equals(state)) {
                    continue;
                }
                Map<String, Object> row = new LinkedHashMap<>(piece);
                row.put("processing_order_id", po.getId());
                row.put("processing_order_no", po.getProcessingOrderNo());
                // 订单号（issue #7160）：同屏给出「这张加工单是哪个订单的」；取不到 ⇒ null，不编值。
                row.put("order_no", orderNoByOrderId.get(po.getOrderId()));
                row.put("processing_status", po.getStatus());
                row.put("state", state);
                row.put("latest", latest);
                rows.add(row);
            }
        }

        int total = rows.size();
        int from = Math.min((page - 1) * size, total);
        int to = Math.min(from + size, total);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("items", new ArrayList<>(rows.subList(from, to)));
        out.put("total", total);
        out.put("page", page);
        out.put("size", size);
        out.put("counts", counts);
        return out;
    }

    // ============================================================ 指标（issue #7192，P0+P1）

    /** 趋势分桶粒度（只认这三种；未知值 ⇒ 422，**不**静默回落 day）。 */
    public static final Set<String> STATS_BUCKETS = Set.of("day", "week", "month");

    /** 分组 Top-N（服务端封顶：页面是「谁在拖后腿」，不是全量排行）。 */
    private static final int STATS_TOP_N = 5;

    /** 趋势桶数上限（超出只保留**最近** N 个桶）。 */
    private static final int STATS_MAX_BUCKETS = 60;

    /** 样本量偏少的阈值（回传给前端做提示；**服务端照样算率**，只是让读数带上样本量）。 */
    public static final int STATS_MIN_SAMPLE = 20;

    private static final DateTimeFormatter MONTH_FMT = DateTimeFormatter.ofPattern("yyyy-MM");

    /**
     * 质检指标（**P0 + P1**，issue #7192）—— 用户 2026-10-18 提问「质检记录缺乏一个合格率的指标？」
     * 并按建议取 P0（率）+ P1（时间窗 / 趋势 / 分组 / 待检积压）。
     *
     * <h3>口径（🔴 全部按「件」聚合，不按记录条数）</h3>
     * <ul>
     *   <li><b>颗粒度 = 一件成品帘</b>（{@code order_item_id} 级，与 {@link #create} 同一把尺子）：
     *       同一件允许多条记录（返工后复检）⇒ 全部先按件折叠成「首检 / 最新」两条事实；</li>
     *   <li><b>首检合格率（FPY）= 首次判定为合格的件数 ÷ 已检件数</b>（复检合格<b>不洗白</b>）—— 主指标；</li>
     *   <li><b>当前合格率 / 返工率 / 报废率</b>：按<b>最新</b>判定计；三者互斥且和为 1（与清单四态同源）；</li>
     *   <li><b>未检件不进分母</b>（未检 ≠ 不合格），0 样本的率一律 {@code null}（前端显示「—」，
     *       <b>不是</b> 0%）；</li>
     *   <li><b>时间窗作用于「首检时刻」</b>（cohort = 窗口内**首次**被检的件）—— 否则窗口会一半落在
     *       返工复检上，率不可比。</li>
     * </ul>
     *
     * <h3>为什么在服务端算（不在前端拼）</h3>
     * <p>与 {@link #targets} 同一条纪律：颗粒度/排序/去重的口径只允许一份（前端只格式化，
     * 不重算率）。分页与清单读面<b>互不影响</b>：本方法只读、不写、不改任何判定口径。</p>
     *
     * @param fromArg 起始时刻（含；缺省 = 本月 1 日 00:00）；支持 {@code 2026-10-01} 或带偏移的 ISO 时刻
     * @param toArg   结束时刻（<b>不含</b>；缺省 = 不限）
     * @param bucketArg {@code day} / {@code week} / {@code month}
     */
    public Map<String, Object> stats(Long tenantId, String fromArg, String toArg, String bucketArg) {
        String bucket = StringUtils.hasText(bucketArg) ? bucketArg.trim() : "day";
        if (!STATS_BUCKETS.contains(bucket)) {
            throw BusinessException.validationError(
                    "bucket 仅支持 day/week/month（日/周/月），收到：" + bucketArg);
        }
        OffsetDateTime from = parseMoment(fromArg, "from");
        OffsetDateTime to = parseMoment(toArg, "to");
        String window = null;
        if (from == null && to == null) {
            from = clock().today().withDayOfMonth(1)
                    .atStartOfDay(clock().zone()).toOffsetDateTime();
            window = "month";
        }
        if (from != null && to != null && !to.isAfter(from)) {
            throw BusinessException.validationError("时间窗不合法：结束时刻必须晚于起始时刻（to 为不含边界）");
        }

        // ① 全部记录（按 inspected_at 升序 + created_at 升序）：首检口径需要「这一件的第一条」，
        //    所以**不能**先按窗口裁行 —— 窗口外首检的件整件不进 cohort（见类注释口径 4）。
        List<QualityCheck> rows = qualityInspectionMapper.selectList(new LambdaQueryWrapper<QualityCheck>()
                .eq(QualityCheck::getTenantId, tenantId)
                .eq(QualityCheck::getDeleted, 0)
                .isNull(QualityCheck::getVoidedAt)
                .orderByAsc(QualityCheck::getInspectedAt)
                .orderByAsc(QualityCheck::getCreatedAt));

        Map<String, QualityCheck> firstByItem = new LinkedHashMap<>();
        Map<String, QualityCheck> lastByItem = new LinkedHashMap<>();
        for (QualityCheck row : rows) {
            String itemId = row.getOrderItemId();
            if (!StringUtils.hasText(itemId)) {
                continue;
            }
            String piece = pieceKey(itemId, row.getSetNo());
            firstByItem.putIfAbsent(piece, row);
            lastByItem.put(piece, row);
        }

        // ② cohort + 计数（全部按件）
        List<Map.Entry<String, QualityCheck>> cohort = new ArrayList<>();
        int inspected = 0;
        int firstPass = 0;
        int currentPass = 0;
        int rework = 0;
        int scrap = 0;
        for (Map.Entry<String, QualityCheck> entry : firstByItem.entrySet()) {
            if (!within(entry.getValue().getInspectedAt(), from, to)) {
                continue;
            }
            cohort.add(entry);
            inspected++;
            if ("pass".equals(entry.getValue().getInspectionResult())) {
                firstPass++;
            }
            QualityCheck last = lastByItem.get(entry.getKey());
            String latest = last == null ? null : last.getInspectionResult();
            if ("pass".equals(latest)) {
                currentPass++;
            } else if ("rework".equals(latest)) {
                rework++;
            } else if ("scrap".equals(latest)) {
                scrap++;
            }
        }

        // ③ 趋势（窗口内零填充的桶；超出上限只保留最近 N 个）
        Map<LocalDate, int[]> buckets = trendBuckets(from, to, bucket);
        for (Map.Entry<String, QualityCheck> entry : cohort) {
            LocalDate at = toLocalDate(entry.getValue().getInspectedAt());
            if (at == null) {
                continue;
            }
            int[] slot = buckets.computeIfAbsent(bucketStart(at, bucket), k -> new int[2]);
            slot[0]++;
            if ("pass".equals(entry.getValue().getInspectionResult())) {
                slot[1]++;
            }
        }
        List<Map<String, Object>> trend = new ArrayList<>();
        for (Map.Entry<LocalDate, int[]> entry : buckets.entrySet()) {
            Map<String, Object> point = new LinkedHashMap<>();
            point.put("bucket", bucketLabel(entry.getKey(), bucket));
            point.put("inspected", entry.getValue()[0]);
            point.put("first_pass", entry.getValue()[1]);
            point.put("first_pass_rate", rate(entry.getValue()[1], entry.getValue()[0]));
            trend.add(point);
        }

        // ④ 分组 Top-N（加工单 / 商品 / 检验人）—— 标签批量取回，不逐行单查
        Map<String, String> poNoById = new HashMap<>();
        Map<String, String> productById = new HashMap<>();
        loadGroupLabels(cohort, poNoById, productById);
        Map<String, int[]> byOrder = new LinkedHashMap<>();
        Map<String, int[]> byProduct = new LinkedHashMap<>();
        Map<String, int[]> byInspector = new LinkedHashMap<>();
        for (Map.Entry<String, QualityCheck> entry : cohort) {
            QualityCheck first = entry.getValue();
            boolean pass = "pass".equals(first.getInspectionResult());
            accumulate(byOrder, poNoById.getOrDefault(str(first.getProcessingOrderId()), "（未标注）"), pass);
            accumulate(byProduct, productById.getOrDefault(entry.getKey(), "（未标注）"), pass);
            String inspector = StringUtils.hasText(first.getInspectorName())
                    ? first.getInspectorName() : "（未标注）";
            accumulate(byInspector, inspector, pass);
        }

        Map<String, Object> counts = new LinkedHashMap<>();
        counts.put("inspected", inspected);
        counts.put("first_pass", firstPass);
        counts.put("current_pass", currentPass);
        counts.put("rework", rework);
        counts.put("scrap", scrap);

        Map<String, Object> rates = new LinkedHashMap<>();
        rates.put("first_pass_rate", rate(firstPass, inspected));
        rates.put("current_pass_rate", rate(currentPass, inspected));
        rates.put("rework_rate", rate(rework, inspected));
        rates.put("scrap_rate", rate(scrap, inspected));

        Map<String, Object> windowView = new LinkedHashMap<>();
        windowView.put("from", from);
        windowView.put("to", to);
        windowView.put("name", window);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("window", windowView);
        out.put("bucket", bucket);
        out.put("min_sample", STATS_MIN_SAMPLE);
        out.put("counts", counts);
        out.put("rates", rates);
        out.put("trend", trend);
        out.put("by_processing_order", topGroups(byOrder));
        out.put("by_product", topGroups(byProduct));
        out.put("by_inspector", topGroups(byInspector));
        out.put("backlog", backlog(tenantId));
        return out;
    }

    /**
     * 待检积压（P1）：未检件数 + 最久待检时长。
     *
     * <p>🔴 <b>近似口径，如实标注</b>：系统里没有「进入待检」的时间戳（待检是**派生读面** ——
     * 没有记录就是未检，见 {@link #targets}），所以「等了多久」只能从**加工单生成时刻**起算
     * —— 它给出的是<b>上界</b>（真实待检时长 ≤ 该值），页面必须写「近似」并说明起算点，
     * 不做假精确。真正的口径要新增落库字段，属 P2（另开单）。</p>
     */
    private Map<String, Object> backlog(Long tenantId) {
        List<ProcessingOrder> orders = activeOrders(tenantId, null);
        Map<String, List<ProcessingOrderSet>> setsByPo = loadSets(orders);
        Map<String, Map<String, Object>> latestByPiece = latestInspectionByItem(tenantId, orders);
        int pending = 0;
        OffsetDateTime oldest = null;
        for (ProcessingOrder po : orders) {
            for (Map<String, Object> piece : piecesOf(po, setsByPo.getOrDefault(po.getId(), List.of()))) {
                String itemId = str(piece.get("order_item_id"));
                // 与清单同一份判据：指不出「哪一件」的行不进来（不猜、不编）
                if (!StringUtils.hasText(itemId)
                        || latestByPiece.containsKey(pieceKey(itemId, str(piece.get("set_no"))))) {
                    continue;
                }
                pending++;
                OffsetDateTime since = po.getCreatedAt() != null ? po.getCreatedAt() : po.getGeneratedAt();
                if (since != null && (oldest == null || since.isBefore(oldest))) {
                    oldest = since;
                }
            }
        }
        Double hours = null;
        if (oldest != null) {
            long minutes = Math.max(0, Duration.between(oldest, clock().nowOffset()).toMinutes());
            hours = Math.round(minutes / 6.0) / 10.0;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pending", pending);
        out.put("oldest_pending_hours", hours);
        out.put("approximate", true);
        out.put("approximate_from", "processing_order.created_at");
        return out;
    }

    /** 一个分组桶：{已检件数, 首检合格件数}（按件计，**不**按记录条数）。 */
    private static void accumulate(Map<String, int[]> acc, String key, boolean pass) {
        int[] slot = acc.computeIfAbsent(key, k -> new int[2]);
        slot[0]++;
        if (pass) {
            slot[1]++;
        }
    }

    /** Top-N（按已检件数降序；率 = 该组首检合格件数 ÷ 该组已检件数）。 */
    private static List<Map<String, Object>> topGroups(Map<String, int[]> acc) {
        List<Map.Entry<String, int[]>> entries = new ArrayList<>(acc.entrySet());
        entries.sort((a, b) -> Integer.compare(b.getValue()[0], a.getValue()[0]));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int i = 0; i < entries.size() && i < STATS_TOP_N; i++) {
            Map.Entry<String, int[]> entry = entries.get(i);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", entry.getKey());
            row.put("inspected", entry.getValue()[0]);
            row.put("first_pass", entry.getValue()[1]);
            row.put("first_pass_rate", rate(entry.getValue()[1], entry.getValue()[0]));
            out.add(row);
        }
        return out;
    }

    /** 分组标签（加工单号 / 商品名 · 颜色）—— 一次 {@code IN}，与清单读面同源。 */
    private void loadGroupLabels(List<Map.Entry<String, QualityCheck>> cohort,
                                 Map<String, String> poNoById, Map<String, String> productById) {
        Set<String> poIds = new LinkedHashSet<>();
        Set<String> itemIds = new LinkedHashSet<>();
        for (Map.Entry<String, QualityCheck> entry : cohort) {
            String poId = str(entry.getValue().getProcessingOrderId());
            if (StringUtils.hasText(poId)) {
                poIds.add(poId);
            }
            itemIds.add(entry.getKey());
        }
        // 商品名 · 颜色取**加工单快照**（与待检清单同一份取数：快照才是那一件的固化真相，
        // 订单行事后可改；快照缺键 ⇒ 下面按订单行品名兜底，再缺 ⇒ 调用方写「（未标注）」）。
        if (!poIds.isEmpty()) {
            List<ProcessingOrder> pos = processingOrderMapper.selectBatchIds(poIds);
            if (pos != null) {
                for (ProcessingOrder po : pos) {
                    poNoById.put(po.getId(), po.getProcessingOrderNo());
                    for (Map<String, Object> item : snapshotItems(po)) {
                        String itemId = str(item.get("itemId"));
                        if (!StringUtils.hasText(itemId)) {
                            continue;
                        }
                        String label = productLabel(str(item.get("productName")), str(item.get("colorName")));
                        if (StringUtils.hasText(label)) {
                            productById.putIfAbsent(itemId, label);
                        }
                    }
                }
            }
        }
        if (!itemIds.isEmpty()) {
            List<OrderItem> items = orderItemMapper.selectBatchIds(itemIds);
            if (items != null) {
                for (OrderItem item : items) {
                    String label = productLabel(item.getProductName(), null);
                    if (StringUtils.hasText(label)) {
                        productById.putIfAbsent(item.getId(), label);
                    }
                }
            }
        }
    }

    /** 商品标签 = 品名 · 颜色（缺一项就只显示另一项；两项都缺 ⇒ {@code null}，由调用方兜底）。 */
    private static String productLabel(String productName, String colorName) {
        boolean hasProduct = StringUtils.hasText(productName);
        boolean hasColor = StringUtils.hasText(colorName);
        if (hasProduct && hasColor) {
            return productName.trim() + " · " + colorName.trim();
        }
        if (hasProduct) {
            return productName.trim();
        }
        return hasColor ? colorName.trim() : null;
    }

    /** 活跃加工单（清单读面与积压指标**同一份**取数口径）。 */
    private List<ProcessingOrder> activeOrders(Long tenantId, String keyword) {
        LambdaQueryWrapper<ProcessingOrder> q = new LambdaQueryWrapper<ProcessingOrder>()
                .eq(ProcessingOrder::getTenantId, tenantId)
                .eq(ProcessingOrder::getDeleted, 0)
                .in(ProcessingOrder::getStatus, TARGET_PROCESSING_STATUSES)
                .orderByDesc(ProcessingOrder::getCreatedAt);
        if (StringUtils.hasText(keyword)) {
            q.like(ProcessingOrder::getProcessingOrderNo, keyword);
        }
        return processingOrderMapper.selectList(q);
    }

    /** 解析时间参数（缺省 ⇒ {@code null} = 该侧不限）；非法 ⇒ 422 具名报错（不静默忽略）。 */
    private OffsetDateTime parseMoment(String raw, String field) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        String value = raw.trim();
        try {
            if (value.length() == 10) {
                return LocalDate.parse(value).atStartOfDay(clock().zone()).toOffsetDateTime();
            }
            return OffsetDateTime.parse(value);
        } catch (DateTimeParseException e) {
            throw BusinessException.validationError(
                    field + " 时间格式不合法（支持 2026-10-01 或 2026-10-01T00:00:00+08:00），收到：" + raw);
        }
    }

    /** 左闭右开窗口：{@code from <= moment < to}（缺省侧不限）。 */
    private static boolean within(OffsetDateTime moment, OffsetDateTime from, OffsetDateTime to) {
        if (moment == null) {
            return false;
        }
        return (from == null || !moment.isBefore(from)) && (to == null || moment.isBefore(to));
    }

    private LocalDate toLocalDate(OffsetDateTime moment) {
        return moment == null ? null : moment.atZoneSameInstant(clock().zone()).toLocalDate();
    }

    private static LocalDate bucketStart(LocalDate date, String bucket) {
        return switch (bucket) {
            case "week" -> date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
            case "month" -> date.withDayOfMonth(1);
            default -> date;
        };
    }

    private static LocalDate previousBucket(LocalDate date, String bucket) {
        return switch (bucket) {
            case "week" -> date.minusWeeks(1);
            case "month" -> date.minusMonths(1);
            default -> date.minusDays(1);
        };
    }

    private static String bucketLabel(LocalDate start, String bucket) {
        return switch (bucket) {
            case "week" -> String.format("%d-W%02d",
                    start.get(WeekFields.ISO.weekBasedYear()),
                    start.get(WeekFields.ISO.weekOfWeekBasedYear()));
            case "month" -> start.format(MONTH_FMT);
            default -> start.toString();
        };
    }

    /** 桶序列（含零填充）：从窗口结尾往回最多 {@link #STATS_MAX_BUCKETS} 个桶，按时间升序。 */
    private Map<LocalDate, int[]> trendBuckets(OffsetDateTime from, OffsetDateTime to, String bucket) {
        LocalDate end = toLocalDate(to != null ? to : clock().nowOffset());
        LocalDate start = toLocalDate(from);
        if (end == null) {
            end = clock().today();
        }
        if (start == null) {
            start = end.minusMonths(1);
        }
        LocalDate endBucket = bucketStart(end, bucket);
        LocalDate startBucket = bucketStart(start, bucket);
        List<LocalDate> keys = new ArrayList<>();
        LocalDate cursor = endBucket;
        while (!cursor.isBefore(startBucket) && keys.size() < STATS_MAX_BUCKETS) {
            keys.add(cursor);
            cursor = previousBucket(cursor, bucket);
        }
        Collections.reverse(keys);
        Map<LocalDate, int[]> map = new TreeMap<>();
        for (LocalDate key : keys) {
            map.put(key, new int[2]);
        }
        return map;
    }

    /** 比率（0~1，四位小数）；**分母为 0 ⇒ {@code null}**（前端显示「—」，不是 0%）。 */
    private static Double rate(int numerator, int denominator) {
        if (denominator <= 0) {
            return null;
        }
        return Math.round(numerator * 10000.0 / denominator) / 10000.0;
    }

    /**
     * 批量取回这批加工单所属的**销售订单号**（issue #7160；一次 {@code IN}，不逐行单查）。
     *
     * <p>租户与软删口径由 {@code OrderMapper} 的标准方法兜底（{@code TenantLineInnerInterceptor} +
     * {@code Order} 的 {@code @TableLogic}），与单查同口径、不因批量而放宽。存量加工单缺
     * {@code order_id} / 订单已不可见 ⇒ 不进表 ⇒ 行上 {@code order_no=null}（界面渲染 {@code —}，不编值）。</p>
     */
    private Map<String, String> loadOrderNos(List<ProcessingOrder> processingOrders) {
        Set<String> orderIds = new LinkedHashSet<>();
        for (ProcessingOrder po : processingOrders) {
            if (StringUtils.hasText(po.getOrderId())) {
                orderIds.add(po.getOrderId());
            }
        }
        Map<String, String> noById = new HashMap<>();
        if (orderIds.isEmpty()) {
            return noById;
        }
        List<Order> rows = orderMapper.selectBatchIds(orderIds);
        if (rows != null) {
            for (Order order : rows) {
                noById.put(order.getId(), order.getOrderNo());
            }
        }
        return noById;
    }

    /** 一次取回这批加工单的全部记录，按成品帘取**最新一条**（排序与 {@link #list} 同源）。 */
    private Map<String, Map<String, Object>> latestInspectionByItem(Long tenantId, List<ProcessingOrder> orders) {
        Map<String, Map<String, Object>> latestByItem = new LinkedHashMap<>();
        if (orders.isEmpty()) {
            return latestByItem;
        }
        List<String> processingOrderIds = new ArrayList<>();
        for (ProcessingOrder po : orders) {
            processingOrderIds.add(po.getId());
        }
        LambdaQueryWrapper<QualityCheck> q = new LambdaQueryWrapper<QualityCheck>()
                .eq(QualityCheck::getTenantId, tenantId)
                .eq(QualityCheck::getDeleted, 0)
                .isNull(QualityCheck::getVoidedAt)
                .in(QualityCheck::getProcessingOrderId, processingOrderIds)
                .orderByDesc(QualityCheck::getInspectedAt)
                .orderByDesc(QualityCheck::getCreatedAt);
        for (QualityCheck row : qualityInspectionMapper.selectList(q)) {
            // 件键 = 套号 × 部位（issue #7945）：只用 order_item_id 会把两樘窗的同一部位混成一件
            latestByItem.putIfAbsent(pieceKey(row.getOrderItemId(), row.getSetNo()), view(row));
        }
        return latestByItem;
    }

    /** 加工单快照里的成品帘行（兼容 JSON 字符串形态；形态不干净 ⇒ 该单不出待检行，**不编值**）。 */
    private List<Map<String, Object>> snapshotItems(ProcessingOrder po) {
        Object snapshot = po.getItemsSnapshot();
        if (snapshot instanceof String s) {
            if (!StringUtils.hasText(s)) {
                return List.of();
            }
            try {
                snapshot = objectMapper.readValue(s, Object.class);
            } catch (Exception e) {
                return List.of();
            }
        }
        if (snapshot == null) {
            return List.of();
        }
        try {
            return objectMapper.convertValue(snapshot, new TypeReference<List<Map<String, Object>>>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    /** 快照字段取值（缺键 / null ⇒ null，**不折算成空串**）。 */
    private String str(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    // ==================================================== 件键（issue #7945：套号 × 部位）

    /**
     * 件键 = 套号 × 部位（= 一张水洗唛码）；为了能用 {@code Map} 直接查，拼成字符串。
     *
     * <p><b>null 安全</b>：无套（存量单）⇒ {@code "|item"}；有套 ⇒ {@code "PO-...-001|item"}。
     * 两类互不相等 —— 存量/未定位的记录**不会**被折算到某一樘（不猜）。</p>
     */
    static String pieceKey(String orderItemId, String setNo) {
        return (setNo == null ? "" : setNo.trim()) + "|" + (orderItemId == null ? "" : orderItemId);
    }

    /**
     * 解析「这一件属于哪一套」（issue #7945）。
     *
     * <ul>
     *   <li>显式套号 ⇒ 必须是该单的 live 套，且该套部位清单**包含**这件（不跨件）；否则 422 列候选；</li>
     *   <li>未给 + 恰好一套 ⇒ 取该套（无歧义）；该套不含这件（脏数据）⇒ {@code null}（不猜）；</li>
     *   <li>未给 + 多套 ⇒ 422 列候选（**不猜第 1 套**）；</li>
     *   <li>该单没有套（存量/未装配）⇒ {@code null}。</li>
     * </ul>
     */
    private ProcessingOrderSet resolvePieceSet(ProcessingOrder po, String orderItemId, String setNoArg) {
        if (processingOrderSetMapper == null) {
            return null;
        }
        List<ProcessingOrderSet> sets = processingOrderSetMapper.selectList(
                new LambdaQueryWrapper<ProcessingOrderSet>()
                        .eq(ProcessingOrderSet::getTenantId, po.getTenantId())
                        .eq(ProcessingOrderSet::getProcessingOrderId, po.getId())
                        .eq(ProcessingOrderSet::getDeleted, 0)
                        .isNull(ProcessingOrderSet::getVoidedAt)
                        .orderByAsc(ProcessingOrderSet::getSetIndex));
        if (sets == null || sets.isEmpty()) {
            return null;
        }
        String wanted = setNoArg == null ? null : setNoArg.trim();
        if (StringUtils.hasText(wanted)) {
            for (ProcessingOrderSet set : sets) {
                if (!wanted.equals(set.getSetNo())) {
                    continue;
                }
                if (set.getPositionItemIds() == null || !set.getPositionItemIds().contains(orderItemId)) {
                    throw BusinessException.validationError(String.format(
                            "套号「%s」不包含这件成品帘：套号与部位必须一致（不跨件质检）", wanted));
                }
                return set;
            }
            throw BusinessException.validationError(String.format(
                    "这张加工单没有套号「%s」；可选：%s", wanted, setNos(sets)));
        }
        if (sets.size() == 1) {
            ProcessingOrderSet only = sets.get(0);
            return only.getPositionItemIds() != null && only.getPositionItemIds().contains(orderItemId)
                    ? only : null;
        }
        throw BusinessException.validationError(String.format(
                "这张加工单有 %d 套，请指定套号（set_no）再提交：%s", sets.size(), setNos(sets)));
    }

    /** 套号候选清单（报错文案用；**不**给空串占位）。 */
    private static String setNos(List<ProcessingOrderSet> sets) {
        List<String> nos = new ArrayList<>();
        for (ProcessingOrderSet set : sets) {
            if (StringUtils.hasText(set.getSetNo())) {
                nos.add(set.getSetNo());
            }
        }
        return nos.isEmpty() ? "（该单套号缺失）" : String.join("、", nos);
    }

    /** 一次取回这批加工单的 live 套（按加工单分组；未装配/空单 ⇒ 空表）。 */
    private Map<String, List<ProcessingOrderSet>> loadSets(List<ProcessingOrder> orders) {
        Map<String, List<ProcessingOrderSet>> byPo = new LinkedHashMap<>();
        if (processingOrderSetMapper == null || orders.isEmpty()) {
            return byPo;
        }
        List<String> ids = new ArrayList<>();
        for (ProcessingOrder po : orders) {
            ids.add(po.getId());
        }
        List<ProcessingOrderSet> sets = processingOrderSetMapper.selectList(
                new LambdaQueryWrapper<ProcessingOrderSet>()
                        .eq(ProcessingOrderSet::getDeleted, 0)
                        .isNull(ProcessingOrderSet::getVoidedAt)
                        .in(ProcessingOrderSet::getProcessingOrderId, ids)
                        .orderByAsc(ProcessingOrderSet::getSetIndex));
        if (sets != null) {
            for (ProcessingOrderSet set : sets) {
                byPo.computeIfAbsent(set.getProcessingOrderId(), k -> new ArrayList<>()).add(set);
            }
        }
        return byPo;
    }

    /**
     * 把一张加工单展开成**一件一行**（套 × 部位）。
     *
     * <p>没有套（存量单）⇒ 回落到快照行（{@code set_no=null}，旧行为一字不变）；
     * 套指向的部位不在快照里 ⇒ 该行不产出（**不编**）。</p>
     */
    private List<Map<String, Object>> piecesOf(ProcessingOrder po, List<ProcessingOrderSet> sets) {
        Map<String, Map<String, Object>> itemById = new LinkedHashMap<>();
        for (Map<String, Object> item : snapshotItems(po)) {
            String itemId = str(item.get("itemId"));
            if (StringUtils.hasText(itemId)) {
                itemById.putIfAbsent(itemId, item);
            }
        }
        List<Map<String, Object>> pieces = new ArrayList<>();
        for (ProcessingOrderSet set : sets) {
            if (set.getPositionItemIds() == null) {
                continue;
            }
            for (String itemId : set.getPositionItemIds()) {
                Map<String, Object> item = StringUtils.hasText(itemId) ? itemById.get(itemId) : null;
                if (item == null) {
                    continue;
                }
                pieces.add(pieceRow(po, itemId, set.getId(), set.getSetNo(), item));
            }
        }
        if (!pieces.isEmpty()) {
            return pieces;
        }
        // 没套（存量单）⇒ 回落快照行：一行 = 一个部位行（旧口径），件键只剩 order_item_id
        for (Map.Entry<String, Map<String, Object>> entry : itemById.entrySet()) {
            pieces.add(pieceRow(po, entry.getKey(), null, null, entry.getValue()));
        }
        return pieces;
    }

    /** 一件的展示行（件键 + 快照字段；{@code quantity} 对成套件恒为 1，旧口径保留原值）。 */
    private Map<String, Object> pieceRow(ProcessingOrder po, String orderItemId, String setId, String setNo,
                                         Map<String, Object> item) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("order_item_id", orderItemId);
        row.put("set_id", setId);
        row.put("set_no", setNo);
        row.put("piece_key", pieceKey(orderItemId, setNo));
        row.put("processing_order_id", po.getId());
        row.put("processing_order_no", po.getProcessingOrderNo());
        row.put("product_name", str(item.get("productName")));
        row.put("color_name", str(item.get("colorName")));
        row.put("sku", str(item.get("sku")));
        row.put("quantity", setNo == null ? item.get("quantity") : 1);
        row.put("unit", str(item.get("unit")));
        return row;
    }

    /**
     * 定位一件成品帘（三重校验：存在 + 同租户 + 未软删）。
     *
     * <p>跨租户与不存在<b>给出同一个 404</b>（逐字同一形态）—— 403 等于承认「这个 id 存在，
     * 只是不给你看」（与发货读面同款纪律）。</p>
     */
    private OrderItem resolveOrderItem(Long tenantId, String orderItemId) {
        OrderItem item = orderItemMapper.selectById(orderItemId);
        if (item == null || !tenantId.equals(item.getTenantId())
                || (item.getDeleted() != null && item.getDeleted() != 0)) {
            throw BusinessException.notFound("成品帘");
        }
        return item;
    }

    /** 逐字段可读的记录视图（**缺值不渲染假数据**：null 原样为 null，不折 0 / 不写 undefined）。 */
    /**
     * 某件成品帘的**最新一条**质检判定（无记录 ⇒ {@code null}；「未检」不折成「合格」）。
     *
     * <p>工人端扫描后的质检区块用它显示「这件检过没有、上次判了什么」—— 与商家端读面
     * （{@link #list} 时间倒序取第一条）**同一份排序口径**（{@link com.migao.admin.mapper.QualityCheckMapper#selectLatestByOrderItemIds}）。</p>
     */
    public Map<String, Object> latest(Long tenantId, String orderItemId) {
        if (!StringUtils.hasText(orderItemId)) {
            throw BusinessException.validationError("order_item_id 必填：质检的颗粒度是一件成品帘");
        }
        List<QualityCheck> rows = qualityInspectionMapper.selectLatestByOrderItemIds(List.of(orderItemId.trim()));
        return rows == null || rows.isEmpty() ? null : view(rows.get(0));
    }

    /**
     * 这一件（套号 × 部位）的质检记录（issue #7973）—— 工人扫码屏「质检记录（做工）」块的唯一数据源。
     *
     * <p>🔴 件键必须带上 {@code set_no}（#7945）：同一 {@code order_item_id} 在多套里重复出现，
     * 只按部位行取最新会把 A 樘的判定画到 B 樘上（件级闭环会因此按**别的一件**的记录挡人）。
     * 套号缺失 = 存量单 / 旧调用方 ⇒ 退回既有「按部位行」口径（不猜套）。</p>
     *
     * @param limit 返回条数上限（最新在前）；{@code <= 0} 按 1 处理
     */
    public List<Map<String, Object>> records(Long tenantId, String orderItemId, String setNo, int limit) {
        if (!StringUtils.hasText(orderItemId)) {
            return List.of();
        }
        LambdaQueryWrapper<QualityCheck> wrapper = new LambdaQueryWrapper<QualityCheck>()
                .eq(QualityCheck::getTenantId, tenantId)
                .eq(QualityCheck::getDeleted, 0)
                .isNull(QualityCheck::getVoidedAt)
                .eq(QualityCheck::getOrderItemId, orderItemId.trim())
                .orderByDesc(QualityCheck::getInspectedAt)
                .orderByDesc(QualityCheck::getCreatedAt);
        if (StringUtils.hasText(setNo)) {
            wrapper.eq(QualityCheck::getSetNo, setNo.trim());
        }
        List<QualityCheck> rows = qualityInspectionMapper.selectList(wrapper);
        List<Map<String, Object>> out = new ArrayList<>();
        for (QualityCheck row : rows) {
            if (out.size() >= Math.max(1, limit)) {
                break;
            }
            out.add(view(row));
        }
        return out;
    }

    /**
     * 租户内**最近质检记录**（issue #10633；工人端「质检记录」页进入即看流水）。
     *
     * <p>与 {@link #records} 同一份排序（{@code inspected_at} 倒序、同刻再按 {@code created_at}
     * 倒序）与同一份逐条视图（{@link #view}），最新在前、最多 {@code limit} 条（{@code <= 0} 按 1）。
     * 只取未删除、未作废的行。</p>
     */
    public List<Map<String, Object>> recent(Long tenantId, int limit) {
        LambdaQueryWrapper<QualityCheck> wrapper = new LambdaQueryWrapper<QualityCheck>()
                .eq(QualityCheck::getTenantId, tenantId)
                .eq(QualityCheck::getDeleted, 0)
                .isNull(QualityCheck::getVoidedAt)
                .orderByDesc(QualityCheck::getInspectedAt)
                .orderByDesc(QualityCheck::getCreatedAt)
                .last("LIMIT " + Math.max(1, limit));
        List<Map<String, Object>> out = new ArrayList<>();
        for (QualityCheck row : qualityInspectionMapper.selectList(wrapper)) {
            out.add(view(row));
        }
        return out;
    }

    /**
     * 这一件（套号 × 部位）的**最新**判定；套号缺失 ⇒ 沿用 {@link #latest}（按部位行的存量口径）。
     *
     * <p>工人端「待复检」门禁用它（issue #7973）：只有**同一件**的未闭环判定才挡新报。</p>
     */
    public Map<String, Object> latestForPiece(Long tenantId, String orderItemId, String setNo) {
        if (!StringUtils.hasText(setNo)) {
            return latest(tenantId, orderItemId);
        }
        List<Map<String, Object>> rows = records(tenantId, orderItemId, setNo, 1);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> view(QualityCheck row) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("id", row.getId());
        v.put("order_item_id", row.getOrderItemId());
        // 件键的另一半（issue #7945）：套号 × 部位 = 一张水洗唛码；null = 未定位（不编）
        v.put("set_id", row.getSetId());
        v.put("set_no", row.getSetNo());
        v.put("piece_key", pieceKey(row.getOrderItemId(), row.getSetNo()));
        v.put("processing_order_id", row.getProcessingOrderId());
        v.put("position_name", row.getPositionName());
        v.put("result", row.getInspectionResult());
        v.put("result_label", label(row.getInspectionResult()));
        v.put("reason", row.getReason());
        // issue #7197 ①：字典项 + 它的中文名（商家面文案，不把 code 上屏）。
        // 存量行（reason_code = null）⇒ 两者都是 null：读面**如实**表示「未归类」，不猜、不回填。
        v.put("reason_code", row.getReasonCode());
        v.put("reason_label", QualityReasonDictionary.label(row.getReasonCode()));
        v.put("inspector_id", row.getInspectorId());
        v.put("inspector_name", row.getInspectorName());
        // issue #7162：一条只加不改 —— 读面能区分「生意管家员工录的」与「工人端录的」
        v.put("inspector_kind", row.getInspectorKind() == null ? INSPECTOR_EMPLOYEE : row.getInspectorKind());
        v.put("inspected_at", row.getInspectedAt());
        return v;
    }

    /** 三态的中文标签（展示用；未知值如实回 null，不猜）。 */
    private String label(String result) {
        if (result == null) {
            return null;
        }
        return switch (result) {
            case "pass" -> "合格";
            case "rework" -> "返工";
            case "scrap" -> "报废";
            default -> null;
        };
    }
}
