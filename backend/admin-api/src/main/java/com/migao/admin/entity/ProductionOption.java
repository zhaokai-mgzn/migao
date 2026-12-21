package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;

/**
 * 特殊选项目录 + 对客价（V252，issue #10206）：价从 {@code production_route_rules.customer_unit_price}
 * 拆出，触发条件只引用本表 id。{@code customerUnitPrice NULL} = 未定价（≠ 0 元）。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("production_special_options")
public class ProductionOption {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String name;

    /** 计价单位；对客价按元/套。 */
    private String unit;

    private BigDecimal customerUnitPrice;

    private String status;

    private Integer sortOrder;

    /** 是否在下单页作为可选项（V255，issue #10393）；默认 true。 */
    private Boolean orderEnabled;

    /** 选中后是否每套额外打印一张专属水洗唛（V255，issue #10393）；默认 false（余料带回/绑带默认 true）。 */
    private Boolean washLabelPrint;

    private String source;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
