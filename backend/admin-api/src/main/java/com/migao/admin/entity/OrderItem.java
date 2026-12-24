package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;

/**
 * 订单明细实体类
 * 对应表：order_items
 *
 * <p>🔴 改单（issue #10460）按整行内容保存：可空内容列全部 {@code updateStrategy = ALWAYS}，
 * 否则 MyBatis-Plus {@code updateById} 的默认 NOT_NULL 策略会把「清空宽高 / 加工项 / 工艺」的字段
 * 留在旧值上。主键 / 租户 / 订单归属 / 审计列不在此列（不参与整行清空）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "order_items", autoResultMap = true)
public class OrderItem {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String orderId;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String productId;

    /** 下单指定的 SKU（V180，issue #7375 段 2）：无外键（SKU 会硬删重建），追溯优先用 {@link #skuCode}。 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Long skuId;

    /** SKU 货号快照（V180）：SKU 重建后仍可追溯。 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String skuCode;

    /** 单价来源（V180）：`price_book_*` / `sku_standard_price` / `no_price_book` / `client`。 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String priceSource;

    /** 服务端改写前的客户端单价（V180）：`null` = 未改写（事后对账「改前是多少」）。 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private java.math.BigDecimal priceClientUnitPrice;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String productName;

    /**
     * 数量（issue #3666：DECIMAL(10,2)）。口径按计价方式——per_meter=米数、
     * per_set=1、per_area=宽×高（㎡，可为小数如 8.4）。
     */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal quantity;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal unitPrice;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal width;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal height;

    @TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class,
            updateStrategy = FieldStrategy.ALWAYS)
    private Object processingInfo;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal subtotal;

    // ── 下单行要素（V63，issue #4362，S1）──────────────────────────────────────
    // 此前这些要素要么埋在 processing_info JSONB，要么只在 C 端澄清清单里被问过却不落库
    // ⇒ 加工单只能靠加工项名**猜**部位/工艺（实证 V58：纱帘订单拿到布帘的 11 道工序，
    // 工序与计件工资全错）。**全部 nullable、不设必填校验**（用户裁定「部位不是必填的」）
    // ⇒ 派生路径不退场，它是**长期兜底**（见 ProcessingOrderService.deriveRouteKey）。
    // 逐列语义见 V63__structure_order_line_craft_spec.sql 的列注释（DB 是权威）。

    /** 部位/帘种（布帘/纱帘/帘头）；工序库路线按它索引（production_routings.curtain_type） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String curtainType;

    /** 安装工艺＝打褶/悬挂方式（韩褶/打孔/穿杆/平幔）；**单值**。四爪钩是加工项、不是工艺 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String craft;

    /**
     * 打开方式（**开数**，issue #4387 判据 1）：**正整数** 1 单开 / 2 对开 / 3 三开 / 4 四开 …，
     * **不是固定枚举**（用户口径含三开）。列语义权威 = DB 列注释（V64 已修正 V63 的 1/2/4 口径）。
     */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Integer openCount;

    /** 加工类型（定高买宽 / 定宽买高） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String cuttingMode;

    /** 是否定型（部位级开关；false ⇒ 加工单实例化剔除 定型-布/复烫-布） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Boolean isShaped;

    /** 理论褶倍（名义倍数，如 2.00） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal fullness;

    /** 实际褶倍（由实际用料反算，如 1.86）—— 与理论褶倍**分开存**，不是冗余字段 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal fullnessActual;

    /** 褶距（米，韩褶默认 0.1） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal pleatSpacing;

    /** 总褶数（与工序应做数量口径对齐：韩褶-布 的 qty 单位＝折） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Integer pleatCount;

    /** 是否对花 */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Boolean hasPattern;

    /** 转角（取自澄清清单窗型；影响开数与片数） */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String corner;

    /**
     * 本行售卖方式（**订单级偏好**，V111）：{@code bulk_cut}(散剪) / {@code full_roll}(整卷)。
     * {@code null} = 下单未指定（不猜）。用户裁定 2026-09-21「在订单中再体现客户要求优先整卷发货」。
     */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String sellingMethod;

    /**
     * 整卷数（V111）：优先整卷发货时发出的整卷数
     * （{@code floor(quantity / rollLengthM)}）。
     * {@code null} = 未要求整卷或货号未配卷长（**禁止**推算）。
     */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Integer rollCount;

    /**
     * 下单时该货号「1 卷 = 多少米」的**快照**（V111）：订单是快照不是视图。
     */
    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private BigDecimal rollLengthM;

    /**
     * 材料裁剪时刻（列 {@code order_items.material_consumed_at}，V261 / issue #10463）。
     * 裁剪/精裁报工后写入；非 NULL 的行在取消/作废时不回补 SKU 库存。不由改单整行更新触碰。
     */
    private OffsetDateTime materialConsumedAt;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;

    @TableLogic
    private Integer deleted;
}
