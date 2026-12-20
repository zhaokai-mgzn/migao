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
 * 工序定义版本账（V249）：每次**真的变更**追加一行；当前值以 {@code production_operation_definitions} 为准。
 * 只作审计，不参与取价。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "production_operation_definition_versions", autoResultMap = true)
public class ProductionOperationDefinitionVersion {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String operationId;

    private String name;

    private String groupName;

    private String unit;

    private String scope;

    private BigDecimal unitPrice;

    private Boolean isStartMarker;

    private Integer sortOrder;

    private String status;

    private String source;

    private OffsetDateTime createdAt;

    private Integer deleted;
}
