package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;

/**
 * 入库单实体（issue #5034）
 * 对应表：inbound_orders（V111）—— 一次布料收货 = 一张单。
 *
 * <p>状态机（V111）：{@code draft}（草稿，**不动库存**）→ {@code posted}（过账：加库存 + 落台账 + 算移动加权成本）；
 * {@code draft} → {@code cancelled}（作废，未动库存）。</p>
 *
 * <p><b>posted 是终态</b>（不可改不可删）：库存已进 {@code stock_ledger_entries}，
 * 冲销须另开单据，不原地改历史。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("inbound_orders")
public class InboundOrder {

    /** 草稿：可改可删，**不动库存** */
    public static final String STATUS_DRAFT = "draft";
    /** 已过账：加库存 + 落台账 + 算成本；**终态** */
    public static final String STATUS_POSTED = "posted";
    /** 已作废：仅 draft 可作废 */
    public static final String STATUS_CANCELLED = "cancelled";

    /** 采购收货（默认来源：普通入库单） */
    public static final String SOURCE_PURCHASE = "purchase";
    /** 期初建账（迁移导入的历史库存；下游「批次建账」单凭它做基线冻结点 —— V117 / issue #5148） */
    public static final String SOURCE_OPENING = "opening";
    /**
     * 工人**拍照入库**（issue #6812，用户 2026-10-13 裁定）：该来源单据的明细行「数量」是**卷数**、
     * {@code roll_length_m} 是**每卷米数**，入库米数 = 数量 × 卷长。
     *
     * <p>为什么用 source 而不是「卷长填没填」做分界：卷长在 {@code purchase} 单上也能填（那是**记录列**，
     * 用户 2026-09-23 裁定 #5034 明确「不参与任何换算」），拿它当单位开关会把商家手建单与存量行一起改读法。
     * 分界必须是**可机械判定**、且**只由这条链写**的列值 —— 该值不由客户端给（见 {@code normalizeSource}）。</p>
     */
    public static final String SOURCE_PHOTO = "photo";
    /**
     * 成品**打包入库**（V196 / issue #7750）：打包动作自动建单，`biz_category=finished`。
     *
     * <p>与 fabric 的来源并列而不是另开一张表：单据生命周期只有一套（见 V196 头注）。
     * 该来源的单据**只由** {@code FinishedGoodsService#receiveByScanReport}（打包工序报工）写 —— 商家手建单不接受它。</p>
     */
    public static final String SOURCE_PACKING = "packing";

    /** 业务类别 · 布料（默认）：过账 = 批次 + SKU 米数库存 + 移动加权成本。 */
    public static final String BIZ_FABRIC = "fabric";
    /** 业务类别 · 成品（V196）：过账 = 分配仓位 + 写 {@code finished_goods_stock}，不碰 SKU 米数库存。 */
    public static final String BIZ_FINISHED = "finished";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    /** 业务单号 RK-yyMMdd-NNN（**租户内**唯一，V117 起；DB 唯一索引兜底防重号） */
    private String inboundNo;

    /** 供应商（文本，MVP 不建主数据） */
    private String supplier;

    /**
     * 供应商档案引用（issue #7369 段 2）：NULL = 未建档 / 待指派。
     *
     * <p>⚠️ 与 {@link #supplier} **不是**同一件东西：那是**单据快照**（当时收货写的什么），
     * 这是**主数据引用**（哪家档案）。供应商改名后文本不变、本列不变 —— 要按供应商聚合就看本列。
     */
    private String supplierId;

    /** 供应商送货单号（对账用） */
    private String supplierDocNo;

    /** 仓库/仓位（文本快照 —— 与 {@link #warehouseId} **不是同一件事**：那是主数据引用） */
    private String warehouse;

    /** 仓库引用（V196）：NULL = 未指定（存量单据全为 NULL） */
    private Long warehouseId;

    /** 来源采购单 id（V276 / issue #10743）：NULL = 非采购单收货自动生成（手动/期初/拍照/成品） */
    private String purchaseOrderId;

    /**
     * 业务类别（V196）：{@link #BIZ_FABRIC} / {@link #BIZ_FINISHED}。
     *
     * <p>过账语义的**唯一分界**：fabric 走批次与 SKU 库存，finished 走仓位与成品在库。
     * 存量行由 DB 缺省值补成 fabric（V196 NOT NULL DEFAULT 'fabric'）。</p>
     */
    private String bizCategory;

    /** 入库日期（业务日期，可回填历史单） */
    private LocalDate inboundDate;

    /** 见 {@link #STATUS_DRAFT} / {@link #STATUS_POSTED} / {@link #STATUS_CANCELLED} */
    private String status;

    /** 单据总额 = Σ 行金额（过账时冻结） */
    private BigDecimal totalAmount;

    /** 单据来源：见 {@link #SOURCE_PURCHASE} / {@link #SOURCE_OPENING} / {@link #SOURCE_PHOTO}（V117 起；CHECK 约束限定取值） */
    private String source;

    /**
     * 建单**运行级**幂等键（V117，issue #5148）。
     *
     * <p>同一 {@code (tenantId, importRunId)} 至多一张未软删的单（部分唯一索引
     * {@code uk_inbound_orders_tenant_import_run}）⇒ 同一份导入重跑不会建出第二张草稿单
     * （两张都过账 = 库存加两次）。{@code NULL} = 普通建单，不参与去重。</p>
     */
    private String importRunId;

    private String remark;

    private OffsetDateTime postedAt;

    private String postedBy;

    private OffsetDateTime cancelledAt;

    private String cancelledBy;

    private String cancelledReason;

    private String createdBy;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;

    /** 软删：标 @TableLogic ⇒ 查询自动带 deleted = 0（软删行不得出现在列表/详情里） */
    @TableLogic
    private Integer deleted;
}
