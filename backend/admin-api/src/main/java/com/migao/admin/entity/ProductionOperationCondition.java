package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 工序适用条件（V252，issue #10206 / 总单 #10172）：<b>条件按 ID 引用</b>。
 *
 * <p>一道条件 = 「某个触发维命中时，对 {@code operationId} 这道定义做 insert / remove」；
 * {@code triggerKind = NULL} 且 {@code position} 非空 = 纯部位条件（部位只作适用限定，不是身份/价维）。
 * 恰一触发维由 DB CHECK 保证。{@code production_route_rules} 旧表过渡期保留为兼容镜像。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("production_operation_conditions")
public class ProductionOperationCondition {

    public static final String TRIGGER_CRAFT = "craft";
    public static final String TRIGGER_PROCESSING_ITEM = "processing_item";
    public static final String TRIGGER_SPECIAL_OPTION = "special_option";
    public static final String TRIGGER_SALES_FORM = "sales_form";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    /** 被增删的工序定义 id（不存名称、不存变体名）。 */
    private String operationId;

    /** craft / processing_item / special_option / sales_form；NULL = 纯部位条件。 */
    private String triggerKind;

    private String craftId;

    private String processingItemId;

    private String specialOptionId;

    private String salesForm;

    /** 部位限定（保留的适用条件维；不是工序身份/价维度）。 */
    private String position;

    /** insert / remove（factor 计件系数档已无消费者，不进本模型）。 */
    private String action;

    private String status;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
