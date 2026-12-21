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
 * 工序定义（V249，issue #10174 / #10181）：**一租户一道逻辑工序一行**。
 *
 * <p>与旧的 {@code production_operations}（按部位分设的变体名库）并存于过渡期：
 * 本表是配置与计件单价的唯一真值源；旧表继续提供工人端快照名 / 数量引擎变体名的兼容映射。
 * 无 {@code position} / 无部位后缀；{@code unitPrice == null} = **未定价**（≠ 0 元）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "production_operation_definitions", autoResultMap = true)
public class ProductionOperationDefinition {

    public static final String STATUS_ACTIVE = "active";
    public static final String STATUS_DISABLED = "disabled";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    /** 逻辑工序名（唯一；如「韩褶」「三边」）。 */
    private String name;

    /** 车间工位分组：裁剪 / 车位 / 后道 / 其他。 */
    private String groupName;

    /** 计件单位：米 / 折 / 幅 / 孔 / 套 / 卷 / 个 / 件。 */
    private String unit;

    /** 作用域：position（部位级）/ set（套级，每樘窗一次）。 */
    private String scope;

    /** 唯一当前价；NULL = 未定价，0 = 明确定价 0 元。 */
    private BigDecimal unitPrice;

    private Boolean isStartMarker;

    private Integer sortOrder;

    /** active / disabled。 */
    private String status;

    /** provenance：实证 / 推算 / 占位待确认；NULL = 来源未知。 */
    private String source;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
