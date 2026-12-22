package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.ProductionOperationPosition;
import com.migao.admin.entity.ProductionOperationPositionPriceVersion;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProductionOperationPositionMapper;
import com.migao.admin.mapper.ProductionOperationPositionPriceVersionMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 部位价目矩阵**写面**（issue #4587 ② = 母单 #4586 包A）：
 * 唯一入口 = {@code PUT /api/admin/production/operation-positions/{id}}。
 *
 * <p><b>这一屏的价 = 给工人的「计件单价」（报工工资 = 数量 × 计件单价）</b>，
 * <b>不是</b>对客加工费 —— 对客那两本账在别处：基础加工费 = 加工项组合费用（元/米），
 * 特殊选项 = {@code production_route_rules.customer_unit_price}（元/套，V77）。
 * ⚠️ 三本账不得互读、不得混（用户裁定 2026-09-19：「工序项当前的计件单价就是满足的，
 * 包工工资在计件工资体现，算法是数量 × 计件单价」）。</p>
 *
 * <p>本类**从不读**对客那一列（上面只是文档里对照说明）—— 这条纪律由
 * {@code tests/unit_ci_workflows/test_option_fee_seed.py} 的「两套账不互读」判据守着：
 * 它**只看代码**（扫描前做 Java 词法级去注释，字符串字面量保留）⇒ 文档里写清列名是安全的
 * （issue #4595 修准了该判据；此前它是裸子串扫描，会把注释里的提及误判成越界读取）。</p>
 *
 * <p><b>状态（issue #4937 / O1 之后的终态；issue #6127 推广到整个可写键集合）</b>：可写面**只剩
 * `unit_price` 一列**，且它是**显式枚举**的（{@link #WRITABLE_KEYS}）—— 词表外的键（含已退场的
 * {@code applicable}，以及拼错的键 / 只有读面才有的键如 {@code position}）一律 **422 + 可行动 hint**
 * （<b>拒绝</b>，不静默忽略）。价的两态仍在：显式传 {@code unit_price=null} ⇒ 「<b>未定价</b>」
 * （<b>≠ 0 元</b>）；传数值 ⇒ 有价（{@code 0} 就是<b>有价 0 元</b>，与「未定价」在数据上可区分）。</p>
 *
 * <p>⚠️ <b>读面键集 ≠ 写面可写键集</b>（issue #6127）：{@code GET /operation-positions} 的行里有
 * {@code position} / {@code applicable} / {@code group} 等键，客户端把它们**回传**到写面是常见误用
 * —— 回传在这里不是「部分更新」而是**协议外输入**，必须拒绝：否则商家以为改了部位归属，
 * 实际库里一字未动（静默 no-op），而这正是最忌的形态。</p>
 *
 * <p><b>留痕（不许静默）</b>：价<b>真的变了</b>才同事务向
 * {@code production_operation_position_price_versions}（V86）追加一行 —— 本仓既有契约是
 * 「改价必须留痕」（工序价 V55 / 路线 V60 / 选项对客价 V77），矩阵价此前<b>没有账</b>。</p>
 *
 * <p><b>为什么单独一个类</b>：读面在 {@link ProductionRoutingReadService}（只有 SELECT）、
 * 工序库写面在 {@link ProductionOperationCommandService} —— 「谁在改矩阵价」必须可 grep
 * （与 #4204 的读写分开同口径）。响应形态复用读面的同一份整形（{@code positionRowView}），
 * 两处各拼一份必然漂移。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionOperationPositionCommandService {

    /** 单价小数位（列是 {@code NUMERIC(10,2)}）：超两位**拒绝**，不静默四舍五入。 */
    private static final int PRICE_SCALE = 2;

    /**
     * 写面**可写键的显式枚举**（issue #6127）—— 词表外一律 422，不静默忽略。
     *
     * <p>形态复用本仓既有的「未知键即 422」口径（{@code WorkerPages} /
     * {@code CuttingHeightConfigService} / {@code CraftCalcConfigService} 的 {@code validate}
     * 里同一句：「拼错的键会被静默忽略 ⇒ 商家以为改了却没改；合法键：…」）。⚠️ 本端点是**部分更新**
     * （只写 body 里出现的键），故**不**照抄那三处的「缺键也拒」那一半（那是全量替换语义）——
     * 只取「未知键即拒」。</p>
     *
     * <p>为什么是**枚举**而不是「按实体/DTO 反推」：白名单必须能被 grep 到、能被判据**逐键打靶**
     * （见 {@code ProductionOperationPositionCommandServiceTest} 的类级判据）；这里一旦放宽成通配，
     * 那次改动必须在源码里留痕。</p>
     */
    static final Set<String> WRITABLE_KEYS = new LinkedHashSet<>(List.of("unit_price"));

    /**
     * **已退场**字段（issue #4937 / O1）：收到即拒，但文案与「未知键」**分开** —— 它是退场了、
     * 不是拼错；说清这点调用方才知道该改**契约**而不是改拼写。
     */
    private static final Set<String> RETIRED_KEYS = new LinkedHashSet<>(List.of("applicable"));

    private final ProductionOperationPositionMapper productionOperationPositionMapper;
    private final ProductionOperationPositionPriceVersionMapper priceVersionMapper;
    /** 响应形态 = ① 的单行同构（同一份 {@code positionView}，前端同一个类型渲染）。 */
    private final ProductionRoutingReadService productionRoutingReadService;
    /** 工序库存在性判据（issue #9845：补行前必须确认这道工序在库里）。 */
    private final ProductionOperationQueryService productionOperationQueryService;
    // ⛔ issue #4937 / O1：原来的 `ProductionOperationQueryService` 依赖（#4798 的
    // 「结果态 applicable=true 必须解析得到变体工序」护栏）已**随 `applicable` 字段主体一并退休**
    // —— 判据的输入不复存在。「能解析出变体」这件事现由实例化侧的 `missing_operations` 兜底
    // （`ProcessingOrderService.buildRoute` fail-closed 并指名报缺）。

    /** 补价目行 body 的**可写键**（issue #9845）：`logical_name`（必填）+ `unit_price`（可选，null=未定价）。 */
    static final Set<String> CREATE_KEYS = new LinkedHashSet<>(List.of("logical_name", "unit_price"));

    /**
     * 给「工序库里在、没有任何价目行」的工序**补一行**（issue #9845；纯追加、不破坏原工序）。
     *
     * <p>写一行 {@code position='通用'}（V102 塌缩终态）+ {@code unit_price}（缺省 / null = 未定价，≠ 0 元）。
     * 护栏（全部 422 + details，写库前拦截）：
     * ① 同一 (租户, 逻辑名) 已有未删价目行 ⇒ 拒绝（不静默造第二行，那会让「一道工序一个价」变两行）；
     * ② 工序库里没有这道逻辑工序 ⇒ 拒绝；
     * ③ body 出现词表外的键（含已退场的 {@code applicable}）⇒ 拒绝，不静默忽略。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> create(Map<String, Object> body, Long tenantId) {
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        String logicalName = "";
        BigDecimal unitPrice = null;
        if (body != null) {
            for (String key : body.keySet()) {
                if (CREATE_KEYS.contains(key)) {
                    continue;
                }
                if (RETIRED_KEYS.contains(key)) {
                    details.add(BusinessException.detail(key,
                            "部位适用性已退场，不再受理该字段 —— 补价目行只传 logical_name（+ 可选 unit_price）"));
                } else {
                    details.add(BusinessException.detail(key,
                            "不是补价目行的可写键（未知/不可写键会被静默忽略；合法键：" + CREATE_KEYS + "）"));
                }
            }
            Object rawName = body.get("logical_name");
            logicalName = rawName == null ? "" : String.valueOf(rawName).trim();
            if (body.containsKey("unit_price")) {
                unitPrice = price(body.get("unit_price"), details);
            }
        }
        if (logicalName.isEmpty()) {
            details.add(BusinessException.detail("logical_name", "必须给工序的逻辑名（如「配料」）"));
        }
        if (!details.isEmpty()) {
            throw BusinessException.validationError(
                    "补价目行未通过校验（" + details.size() + " 条问题）", details,
                    "body 只含 logical_name（必填）+ unit_price（可选，null = 未定价）；未知键一律拒绝");
        }
        if (!productionOperationQueryService.hasLogicalOperation(tenantId, logicalName)) {
            details.add(BusinessException.detail("logical_name",
                    "工序库里没有「" + logicalName + "」这道工序 —— 先新建工序（新建时会自带价目行）"));
            throw BusinessException.validationError("补价目行未通过校验（1 条问题）", details,
                    "只能给工序库里已存在的工序补价目行");
        }
        Long existing = productionOperationPositionMapper.selectCount(
                new LambdaQueryWrapper<ProductionOperationPosition>()
                        .eq(ProductionOperationPosition::getTenantId, tenantId)
                        .eq(ProductionOperationPosition::getLogicalName, logicalName)
                        .eq(ProductionOperationPosition::getDeleted, 0));
        if (existing != null && existing > 0) {
            details.add(BusinessException.detail("logical_name",
                    "「" + logicalName + "」已有价目行 —— 请直接改价（不要重复补一行）"));
            throw BusinessException.validationError("补价目行未通过校验（1 条问题）", details,
                    "同一 (租户, 逻辑名) 只允许一条未删价目行");
        }
        OffsetDateTime now = OffsetDateTime.now();
        ProductionOperationPosition row = ProductionOperationPosition.builder()
                .tenantId(tenantId)
                .logicalName(logicalName)
                .position(ProductionOperationQueryService.COLLAPSE_NEUTRAL_POSITION)
                .unitPrice(unitPrice)
                .applicable(true)
                .status(ProductionOperationPosition.STATUS_ACTIVE)
                .createdAt(now)
                .updatedAt(now)
                .deleted(0)
                .build();
        try {
            productionOperationPositionMapper.insert(row);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            // 并发窗口：两个请求同时通过上面的存在性检查 ⇒ 后到者撞唯一索引。
            // 冲突映射（不是 500）：与上面的重复护栏同一条 422 + 可行动文案（unique_write_ledger 已登记）。
            details.add(BusinessException.detail("logical_name",
                    "「" + logicalName + "」已有价目行 —— 请直接改价（不要重复补一行）"));
            throw BusinessException.validationError("补价目行未通过校验（1 条问题）", details,
                    "同一 (租户, 逻辑名) 只允许一条未删价目行");
        }
        log.info("补价目行: tenantId={}, rowId={}, logicalName={}, position={}, unitPrice={}",
                tenantId, row.getId(), logicalName, row.getPosition(), unitPrice);
        return productionRoutingReadService.positionRowView(tenantId, row);
    }

    /**
     * 矩阵格就地改价（**部分更新**：只写 body 里出现的键）。
     *
     * <p>🔴 <b>{@code applicable} 已退场（issue #4937 / O1，用户裁定 2026-09-21「不计成本的改」）</b>：
     * body 里出现 {@code applicable} ⇒ <b>422 + 可行动 hint</b>（「部位适用性已退场，不再受理该字段」），
     * <b>拒绝</b>而**不静默忽略** —— 静默 no-op 是本仓最忌的形态（调用方以为改成了「不做」，
     * 实际那格照旧参与实例化 ⇒ 工人按错工序拿钱，且**没有任何报错**）。
     * 其护栏 {@code variantOperationOf}（#4798 的「结果态 {@code applicable=true} 必须解析得到变体」）
     * 随该字段主体**一并退休** —— 判据的输入已经不复存在（且「能解析出变体」这件事已由
     * 实例化侧的 {@code missing_operations} 兜底）。</p>
     *
     * <p>🔴 <b>issue #6127：把上面这条从「只钉 {@code applicable} 一个词」推广到
     * {@link #WRITABLE_KEYS} 整个词表</b> —— 改前 {@code {"position":"纱帘"}} 是 <b>HTTP 200、
     * 字段级 diff 只有 {@code updated_at} 变</b>（静默 no-op，商家以为改了部位归属）；
     * 现在词表外的键一律 <b>422 逐键点名 + 给出合法键</b>，且**写库前拦截**（details 非空就抛，
     * 改价与版本账一行都不落）。判据 =
     * {@code ProductionOperationPositionCommandServiceTest#unknownKeysAreRejectedBeforeAnyWrite}。</p>
     *
     * @param body 只可含 {@code unit_price}（number|null）；**词表外的键一律 422**（不是静默忽略）
     *             —— {@code null} 的价 = 显式改回**未定价**（≠ 0 元）
     * @return 更新后的矩阵格（形态与 {@code GET /operation-positions} 的**单行同构**）
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> update(String id, Map<String, Object> body, Long tenantId) {
        ProductionOperationPosition row =
                id == null ? null : productionOperationPositionMapper.selectById(id);
        if (row == null || !tenantId.equals(row.getTenantId())
                || !Integer.valueOf(0).equals(row.getDeleted())) {
            throw BusinessException.notFound("部位价目行");
        }
        // 改价前的价必须先留存：下面 row 会被就地改成新值（用于响应），改完再比就恒等 ⇒ 版本账永空
        BigDecimal previousPrice = row.getUnitPrice();
        BigDecimal newPrice = previousPrice;
        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        // ⛔ **显式拒绝**（不是静默忽略）：词表外一律 422 —— issue #6127 把 #4937 的「只钉
        // `applicable` 一个词」推广到**整个可写键集合**（`WRITABLE_KEYS`）；文案形态照抄本仓既有的
        // 「未知键即 422」口径（WorkerPages / CuttingHeightConfigService /
        // CraftCalcConfigService 的 validate 里同一句）—— 静默 no-op 是「商家以为改了却没改」的载体。
        if (body != null) {
            for (String key : body.keySet()) {
                if (WRITABLE_KEYS.contains(key)) {
                    continue;
                }
                if (RETIRED_KEYS.contains(key)) {
                    details.add(BusinessException.detail(key,
                            "部位适用性已退场，不再受理该字段 —— 矩阵格只承载「这道逻辑工序的计件单价」；"
                                    + "请只传 unit_price（不传 applicable）"));
                } else {
                    details.add(BusinessException.detail(key,
                            "不是部位价目写面的可写键（未知/不可写键会被静默忽略 ⇒ 商家以为改了却没改；"
                                    + "合法键：" + WRITABLE_KEYS + "）"));
                }
            }
        }
        if (body != null && body.containsKey("unit_price")) {
            newPrice = price(body.get("unit_price"), details);
        }
        if (!details.isEmpty()) {
            // 违规**一次报全**（不是报第一条就返回）；失败一律不落库
            throw BusinessException.validationError(
                    "部位价目更新未通过校验（" + details.size() + " 条问题）", details,
                    "可写键只有 " + WRITABLE_KEYS + "（词表外的键一律拒绝，不静默忽略）；"
                            + "单价填 ≥ 0 且最多两位小数的金额；要表示「未定价」请传 null，**不要**传 0");
        }
        int rows = productionOperationPositionMapper.updateUnitPrice(
                row.getId(), tenantId, newPrice, OffsetDateTime.now());
        if (rows == 0) {
            throw BusinessException.notFound("部位价目行");
        }
        row.setUnitPrice(newPrice);
        if (priceChanged(previousPrice, newPrice)) {
            priceVersionMapper.insert(ProductionOperationPositionPriceVersion.builder()
                    .tenantId(tenantId)
                    .positionRowId(row.getId())
                    .unitPrice(newPrice)
                    .createdAt(OffsetDateTime.now())
                    .deleted(0)
                    .build());
            log.info("部位价目调价: tenantId={}, rowId={}, {} × {} : {} -> {}",
                    tenantId, row.getId(), row.getLogicalName(), row.getPosition(),
                    previousPrice, newPrice);
        }
        return productionRoutingReadService.positionRowView(tenantId, row);
    }

    /**
     * **残留价目行的清理出口**（issue #9830 / #9837）：价目行还在、它挂的那道工序已经不在工序库里。
     *
     * <p>只治存量：新删除链路（issue #9826）已在同一事务里级联软删矩阵行，但此前删过的工序会留下
     * 价目行，读面照旧把它渲染成「未分组」里的一行 —— 商家既配不了价、抽屉还说「在工序库里有这一行」，
     * 删除按钮又被禁用 ⇒ **完全没有出口**（线上反馈原话：「这个提示不对」「不应该限制」）。</p>
     *
     * <p>🔴 <b>护栏 = 与读面同一把尺</b>：用 {@link ProductionRoutingReadService#positionRowView}
     * 解析 {@code variant_operation_id}（含 V102「通用」→ 布帘 回落；工序目录按 {@code deleted=0} 取、
     * **不按 status 过滤** ⇒ 已停用的工序同样解析得到）。解析得到 ⇒ 这道工序**还在**
     * （哪怕已停用）⇒ <b>422 拒绝</b>，绝不许把活配置当残留行删掉；解析不到 ⇒ 才是孤儿。</p>
     *
     * <p>🔴 同一逻辑工序在库里可能有多条物理价目行（V70/V102 存量：通用 / 布帘 / 纱帘 / 帘头…），
     * 而读面 {@code collapseToLogical} 只展示其中一条代表行。只软删这一条会让刷新后的下一条
     * **顶上来继续显示** ⇒ 商家看到「删不干净」（issue #10160）。⇒ 本方法把**同一
     * {@code logical_name} 的全部残留行**一起软删；仍能解析到工序的 sibling 行一律跳过（不删活配置）。</p>
     *
     * @return {@code {id, deleted:true, deleted_rows}}；行不存在 / 跨租户 / 已软删 ⇒ 404
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> deleteOrphan(String id, Long tenantId) {
        ProductionOperationPosition row =
                id == null ? null : productionOperationPositionMapper.selectById(id);
        if (row == null || !tenantId.equals(row.getTenantId())
                || !Integer.valueOf(0).equals(row.getDeleted())) {
            throw BusinessException.notFound("工序单价行");
        }
        Map<String, Object> view = productionRoutingReadService.positionRowView(tenantId, row);
        if (view.get("variant_operation_id") != null) {
            // 活配置不许从这里删：它仍能解析到工序（含已停用）⇒ 要走工序上的停用 / 删除
            throw BusinessException.validationError(
                    "「" + row.getLogicalName() + "」还在工序库里，这张单价行不能当残留行清理",
                    List.of(BusinessException.detail("id",
                            "该行仍能解析到工序库里的工序（含已停用的）——要停用/删除请到那道工序的「管理▸」里操作")),
                    "只有「工序已从工序库删除、只剩这张单价行」的行才允许从这里清理；"
                            + "仍在库里的工序请用工序上的停用 / 删除（删除会一并清掉它的单价行）");
        }
        // 同逻辑工序的 physical 行（读面只收敛出代表行；其余行必须一起清，否则刷新后「换一条」继续显示）
        List<ProductionOperationPosition> sameLogical = productionOperationPositionMapper.selectList(
                new LambdaQueryWrapper<ProductionOperationPosition>()
                        .eq(ProductionOperationPosition::getTenantId, tenantId)
                        .eq(ProductionOperationPosition::getLogicalName, row.getLogicalName())
                        .eq(ProductionOperationPosition::getDeleted, 0)
                        .eq(ProductionOperationPosition::getStatus, "active"));
        Map<String, ProductionOperationPosition> candidates = new LinkedHashMap<>();
        candidates.put(row.getId(), row);
        if (sameLogical != null) {
            for (ProductionOperationPosition sibling : sameLogical) {
                if (sibling != null && sibling.getId() != null) {
                    candidates.putIfAbsent(sibling.getId(), sibling);
                }
            }
        }
        OffsetDateTime now = OffsetDateTime.now();
        int rows = 0;
        for (ProductionOperationPosition candidate : candidates.values()) {
            // 与读面同一把尺：仍能解析到工序（含已停用）的 sibling 不是残留行，不动它
            Map<String, Object> candidateView = candidate.getId().equals(id)
                    ? view : productionRoutingReadService.positionRowView(tenantId, candidate);
            if (candidateView.get("variant_operation_id") != null) {
                continue;
            }
            int deleted = productionOperationPositionMapper.softDelete(candidate.getId(), tenantId, now);
            if (candidate.getId().equals(id) && deleted == 0) {
                throw BusinessException.notFound("工序单价行");
            }
            rows += deleted;
        }
        log.info("清理残留价目行: tenantId={}, rowId={}, logicalName={}, position={}, deletedRows={}",
                tenantId, id, row.getLogicalName(), row.getPosition(), rows);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", id);
        result.put("deleted", true);
        result.put("deleted_rows", rows);
        return result;
    }

    /**
     * 价**真的变了**才记账（{@code null} 与任何值都算变：改回未定价 / 不做 ⇒ 价清空）。
     *
     * <p>用 {@code compareTo} 而不是 {@code equals}：{@code 0.40} 与 {@code 0.4} 是同一个价
     * （{@code BigDecimal.equals} 按 scale 比 ⇒ 会把「同价的另一种写法」记成一次调价）。</p>
     */
    private static boolean priceChanged(BigDecimal before, BigDecimal after) {
        if (before == null || after == null) {
            return before != after;
        }
        return before.compareTo(after) != 0;
    }

    /**
     * 计件单价解析：{@code null} / 空串 ⇒ {@code null}（= 改回**未定价**，**≠ 0 元**）；
     * 非数值 / 负数 / 超过两位小数 ⇒ 记 detail（422 逐条理由）。
     *
     * <p>为什么用 {@code setScale(2, UNNECESSARY)} 而不是 {@code round}：前者在「填了 6.005」时
     * <b>抛异常</b>（商家知道自己填多了），后者静默变成 6.01（改了钱且无人知道）。</p>
     */
    private static BigDecimal price(Object value, List<ApiResponse.ErrorDetail> details) {
        String text = value == null ? "" : String.valueOf(value).trim();
        if (text.isEmpty()) {
            return null;
        }
        BigDecimal parsed;
        try {
            parsed = new BigDecimal(text);
        } catch (NumberFormatException e) {
            details.add(BusinessException.detail("unit_price",
                    "单价必须是数字（元/单位）；要表示「未定价」请传 null 或空串，**不要**传 0"));
            return null;
        }
        if (parsed.signum() < 0) {
            details.add(BusinessException.detail("unit_price",
                    "单价不能为负（这是付工人的**计件**单价，不是对客加工费）"));
            return null;
        }
        try {
            return parsed.setScale(PRICE_SCALE, RoundingMode.UNNECESSARY);
        } catch (ArithmeticException e) {
            details.add(BusinessException.detail("unit_price",
                    "单价最多两位小数（列是 NUMERIC(10,2)）—— 不接受静默四舍五入，请自己改到两位"));
            return null;
        }
    }
}
