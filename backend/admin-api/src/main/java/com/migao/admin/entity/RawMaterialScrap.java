package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;

/**
 * 报废原料台账（V262 / issue #10469）：裁剪后订单终止时不可回库的批次原料。
 *
 * <p>零价值（沿用余料台账口径）：只记实物数量、来源与原因，不计价，不写库存金额/销售账。
 * 一行 = 一个「加工单 × 订单行 × 批次」的净消耗；幂等键是
 * {@code (tenant_id, source_processing_order_no, source_order_item_id, batch_id)}。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("raw_material_scraps")
public class RawMaterialScrap {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    private String sourceOrderNo;
    private String sourceProcessingOrderNo;
    private String sourceOrderItemId;
    private Long batchId;
    private String batchNo;
    private String dyeLot;
    private String productId;
    private String productName;
    private Long skuId;
    private String skuCode;
    private BigDecimal scrapMeters;
    private String scrapReason;
    private String createdBy;
    private OffsetDateTime createdAt;

    @TableLogic
    private Integer deleted;
}
