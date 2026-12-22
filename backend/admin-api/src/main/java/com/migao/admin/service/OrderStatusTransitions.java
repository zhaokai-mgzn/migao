package com.migao.admin.service;

import com.migao.admin.exception.BusinessException;

import java.util.Map;
import java.util.Set;

/**
 * 订单状态机（**唯一实现点**）：流转表 + 中文标签 + 合法流转断言（issue #5648）。
 *
 * <p><b>为什么必须是唯一实现点</b>：本单在状态机里加了 {@code packed}（打包态），
 * 而「工人打包 / 工人发货」是**第二条**消费者（{@code OrderShipmentService}）——
 * 若两条路各写一份流转表，迟早分叉成「工人能走的流转商家走不了」这类静默不一致。
 * {@link OrderService} 的两个既有静态字段改为**引用本类**（一行），
 * 既有调用点一字未动。</p>
 *
 * <h3>{@code packed} 的位置与口径（issue #5648 裁定，2026-09-26）</h3>
 * <p>用户逐字裁定：「**打包与发货都是工人的动作**」（与 d9「实际就是工人发货的」一致）
 * ⇒ {@code packed} 插在 {@code producing} 与 {@code shipped} 之间，由工人在 H5 推进。</p>
 *
 * <ul>
 *   <li><b>一步到底允许</b>：{@code confirmed → shipped} / {@code producing → shipped} 仍然保留
 *       —— 车间现实里小单不单独点「打包」，把打包做成硬前置会凭空多一步。但
 *       {@code OrderShipmentService} 在发货时**同事务补记** {@code packed_at}
 *       （「发出去的货必然已经被打包过」是物理事实），数据上不出现「跳过打包」的无痕形态。</li>
 *   <li><b>{@code packed} 的唯一出口是 {@code shipped}</b>：撤销打包**不在这张表里**。
 *       它是**具名动作**（{@code OrderShipmentService.unpack}，必带理由 + 留痕），走
 *       {@code transitionStatusAtomic} 但**不扩大本表** —— 否则商家侧
 *       {@code PUT /orders/{id}/status} 也能无理由地把已打包单一键退回生产，
 *       而那条路没有理由字段、留不下痕（涉责任面必须有痕）。</li>
 * </ul>
 */
public final class OrderStatusTransitions {

    /**
     * 订单状态的**唯一取值载体**（issue #8198，P2-2a）：值与数据库存储值**逐字相等**。
     *
     * <p><b>为什么是常量、不是枚举</b>（issue #8198 评论裁定，2026-10-31，仓库所有者读码后）：
     * 枚举会引入**第三种表示**（枚举 / 字符串 / DB 值），而实体字段是 {@code String} —— 每次进出都要
     * {@code valueOf} / {@code code}，净增转换噪音；它**不带来**这里真正想要的东西（扫面判据用常量一样能做）；
     * 按最少代码阶梯属 YAGNI：先解决「散落」这一个问题，等真有「需要穷举 switch」的场景再升级成枚举。</p>
     *
     * <p>「状态全集」的权威**仍是** {@link #STATUS_TRANSITIONS} 的键集 —— 本类不另立第二份全集定义；
     * 常量集 == 该键集由 {@code OrderStatusConstantsTest} 逐值核对（判据红证：改一个常量的值 ⇒ 状态机测试红）。</p>
     */
    public static final String PENDING = "pending";
    public static final String CONFIRMED = "confirmed";
    public static final String PRODUCING = "producing";
    public static final String PACKED = "packed";
    public static final String SHIPPED = "shipped";
    public static final String COMPLETED = "completed";
    public static final String CANCELLED = "cancelled";

    /**
     * 合法的状态流转定义：key = 当前状态，value = 允许流转到的目标状态集合。
     *
     * <p>相对 issue #5648 之前**只多两个目标**：{@code confirmed → packed}、
     * {@code producing → packed}；以及新键 {@code packed → shipped}。
     * 其余五条逐字未改（回归判据在 {@code OrderStatusTransitionsTest}）。</p>
     */
    public static final Map<String, Set<String>> STATUS_TRANSITIONS = Map.of(
            PENDING, Set.of(CONFIRMED, CANCELLED),
            CONFIRMED, Set.of(PRODUCING, PACKED, SHIPPED, CANCELLED),
            PRODUCING, Set.of(PACKED, SHIPPED, CANCELLED),
            PACKED, Set.of(SHIPPED),
            SHIPPED, Set.of(COMPLETED),
            COMPLETED, Set.of(),
            CANCELLED, Set.of()
    );

    /** 订单状态 → 中文业务术语（错误消息用，直接展示给企业客户 ⇒ 必须中文）。 */
    public static final Map<String, String> ORDER_STATUS_LABELS = Map.of(
            PENDING, "待付款",
            CONFIRMED, "已确认",
            PRODUCING, "生产中",
            PACKED, "已打包",
            SHIPPED, "已发货",
            COMPLETED, "已完成",
            CANCELLED, "已取消"
    );

    /**
     * **内容可编辑**的状态集合（issue #5842；用户 2026-10-01 裁定「未付款订单允许修改」）。
     *
     * <p>为什么放在本类（状态机）而不是 {@code OrderService}：它是**状态判定**，
     * 与流转表是同一个事实的两个面 —— 各写一份就会出现「状态机能流转、编辑通道却不认」这类
     * 静默不一致（{@link #STATUS_TRANSITIONS} 之所以是唯一实现点，理由同）。</p>
     *
     * <p><b>取值为什么恰好是 {@code pending}</b>（不是"按惯例"）：`pending` 是**唯一尚未扣库存**
     * 的状态 —— 扣减发生在确认支付（{@code OrderService.confirmPayment} → {@code confirmed}），
     * 而 {@code confirmed} 及其在流转图上的**全部后继**（producing / packed / shipped / completed /
     * cancelled）都已带库存副作用（取消 / 退货要回滚库存就是证据）。这个等价关系不是散文：
     * 它由 {@code OrderContentEditableTransitionsTest} 按**流转图可达闭包**逐值推导
     * （{@code 状态全集 − reachable(confirmed)} == {@link #CONTENT_EDITABLE_STATUSES}）
     * ⇒ 将来状态机加新态时，是"忘了评估可编辑性"这件事**变红**，而不是静默放行。</p>
     */
    public static final Set<String> CONTENT_EDITABLE_STATUSES = Set.of(PENDING);

    private OrderStatusTransitions() {
    }

    /**
     * **关联加工单仍是初始化态时也允许改内容**的订单状态集合（issue #10387）。
     *
     * <p>用户口径：「只要订单关联的加工单状态还是初始化都允许修改」。初始化态 =
     * {@code generated}（{@link ProcessingOrderService#STATUS_GENERATED}，尚未下发/开工）。
     * 已发货 / 已完成 / 已取消仍拒绝：那些状态的货已出或单已终结，改内容没有可执行的落点。</p>
     */
    private static final Set<String> EDITABLE_WITH_INITIAL_WORK_ORDER_STATUSES =
            Set.of(PENDING, CONFIRMED, PRODUCING, PACKED);

    /**
     * 活跃加工单已进入生产（{@code issued} / {@code in_processing}）时可改内容的订单状态集合
     * （issue #10418：改单后由操作员确认截停/继续，必须先允许生产中改单）。
     *
     * <p>{@code packed} 不放开：截停后旧单取消只能回退 producing→confirmed，
     * packed 不是可重新生成加工单的状态，放进来会造出“改了但无法截停重排”的死路。</p>
     */
    private static final Set<String> EDITABLE_WITH_ACTIVE_WORK_ORDER_STATUSES =
            Set.of(CONFIRMED, PRODUCING);

    /** 活跃加工单的状态是否允许进入改单通道（不做订单状态判断；订单状态另由本类判定）。 */
    public static boolean isActiveProcessingOrderEditable(String activeProcessingOrderStatus) {
        return activeProcessingOrderStatus == null
                || ProcessingOrderService.STATUS_GENERATED.equals(activeProcessingOrderStatus)
                || "issued".equals(activeProcessingOrderStatus)
                || ProcessingOrderService.STATUS_IN_PROCESSING.equals(activeProcessingOrderStatus);
    }

    /** 该状态下订单内容是否可编辑（未知名一律返回 false —— 不放过）。 */
    public static boolean isContentEditable(String status) {
        return status != null && CONTENT_EDITABLE_STATUSES.contains(status);
    }

    /**
     * 订单内容是否可编辑（issue #10387 起把「关联加工单」纳入判据）：
     * <ul>
     *   <li>没有活跃加工单 ⇒ 与既有口径一致（仅 {@code pending} 可改）；</li>
     *   <li>有活跃加工单 ⇒ 只有状态为 {@code generated}（初始化态）且订单状态未到
     *       已发货/已完成/已取消时可改；其余加工单状态（已发加工/加工中/完成/出库完成）一律拒绝。</li>
     * </ul>
     */
    public static boolean isContentEditable(String status, String activeProcessingOrderStatus) {
        if (activeProcessingOrderStatus != null) {
            if (ProcessingOrderService.STATUS_GENERATED.equals(activeProcessingOrderStatus)) {
                return EDITABLE_WITH_INITIAL_WORK_ORDER_STATUSES.contains(status);
            }
            // issue #10418：生产中（已发加工/加工中）也允许改单；保存后由操作员确认是否截停。
            if ("issued".equals(activeProcessingOrderStatus)
                    || ProcessingOrderService.STATUS_IN_PROCESSING.equals(activeProcessingOrderStatus)) {
                return EDITABLE_WITH_ACTIVE_WORK_ORDER_STATUSES.contains(status);
            }
            return false;
        }
        return isContentEditable(status);
    }

    /**
     * 断言该状态下允许改内容；否则抛 **422** + 中文文案（沿用 {@link #ORDER_STATUS_LABELS}）。
     *
     * <p>文案里同时给出「当前状态」与「可编辑状态」，商家读到能直接知道下一步做什么
     * （先收款还是先修改），不是一句「操作不允许」。</p>
     */
    public static void assertContentEditable(String status) {
        if (isContentEditable(status)) {
            return;
        }
        throw BusinessException.validationError(String.format(
                "订单当前状态为「%s」，只有「%s」的订单可以修改内容；"
                        + "已收款及之后的状态如需更正，请先取消订单后重新下单",
                label(status), label(PENDING)));
    }

    /** 内容可编辑断言（issue #10387：待付款，或关联加工单仍是初始化态且订单尚未发货/完成）。 */
    public static void assertContentEditable(String status, String activeProcessingOrderStatus) {
        if (isContentEditable(status, activeProcessingOrderStatus)) {
            return;
        }
        throw BusinessException.validationError(String.format(
                "订单当前状态为「%s」，只有「%s」的订单可以修改内容；"
                        + "关联加工单未开始（已生成）或仍在生产中的订单也允许修改。"
                        + "已发货及之后的状态如需更正，请先取消订单后重新下单",
                label(status), label(PENDING)));
    }

    /** 状态值是否是状态机认识的状态（未知值一律拒绝，不做默认回落）。 */
    public static boolean isKnownStatus(String status) {
        return status != null && STATUS_TRANSITIONS.containsKey(status);
    }

    /** 状态的中文标签（未知值原样返回 —— 报错时至少能看见调用方传了什么）。 */
    public static String label(String status) {
        return ORDER_STATUS_LABELS.getOrDefault(status, status);
    }

    /**
     * 断言 {@code from → to} 是合法流转；非法一律抛 400（**不放过、不自动纠正**）。
     */
    public static void assertTransitionAllowed(String from, String to) {
        if (!isKnownStatus(to)) {
            throw BusinessException.validationError("无效的订单状态: " + label(to));
        }
        Set<String> allowed = STATUS_TRANSITIONS.getOrDefault(from, Set.of());
        if (!allowed.contains(to)) {
            throw BusinessException.validationError(
                    String.format("订单状态不允许从 [%s] 变更为 [%s]", label(from), label(to)));
        }
    }

    /** 从 {@code from} 出发的合法目标集合（只读；缺失状态返回空集）。 */
    public static Set<String> allowedTargets(String from) {
        return STATUS_TRANSITIONS.getOrDefault(from, Set.of());
    }
}
