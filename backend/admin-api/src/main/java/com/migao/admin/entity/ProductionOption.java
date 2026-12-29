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
@TableName(value = "production_special_options", autoResultMap = true)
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

    /** 是否在下单页作为可选项（V258，issue #10393）；默认 true。 */
    private Boolean orderEnabled;

    /** 选中后是否每套额外打印一张专属水洗唛（V258，issue #10393）；默认 false（余料带回/绑带默认 true）。 */
    private Boolean washLabelPrint;

    /** 同组单选题组键（V269，issue #10507）；如「新式绑带」「老式绑带」都填「绑带」。 */
    private String exclusiveGroup;

    /** 是否自动带出绑带加工费行（V269，issue #10507）。 */
    private Boolean autoFeeEnabled;

    /** 每只绑带加工费单价（元/套）；关闭自动加工费时仍用 customerUnitPrice 兜底。 */
    private BigDecimal autoFeeUnitPrice;

    /** 自动加工费计费数量：per_set 固定 1 / per_open 按开数。 */
    private String autoFeeCountMode;

    /** 每只绑带额外面料米数；NULL / 0 = 不加料。 */
    private BigDecimal autoMaterialPerPiece;

    /** 额外用料净窗高阈值（米）；NULL = 不加料。 */
    private BigDecimal autoMaterialMinHeight;

    /** 参与算料的通用规则（V280）：{type, params}；NULL = 不影响用料 */
    @com.baomidou.mybatisplus.annotation.TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object calcRule;

    /** 收费方式通用规则（V280）：{mode, enabled, count_basis, unit, price} */
    @com.baomidou.mybatisplus.annotation.TableField(typeHandler = com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler.class)
    private Object feeRule;

    private String source;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
