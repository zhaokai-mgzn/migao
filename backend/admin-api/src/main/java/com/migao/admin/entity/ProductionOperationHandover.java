package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 占工移交记录（V279，issue #10813）。
 *
 * <p>报工 = 占工；移交 = 把整道工序的占工流水从 A 转到 B（同租户、在职、绑定同一逻辑工序）。
 * 直接生效，无待接手状态；原流水 voided，新流水 source='handover'。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("production_operation_handovers")
public class ProductionOperationHandover {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String processingOrderId;

    private String operationId;

    private String fromWorkerId;

    private String fromWorkerName;

    private String toWorkerId;

    private String toWorkerName;

    private String reason;

    private String createdBy;

    private OffsetDateTime createdAt;

    @TableLogic
    private Integer deleted;
}
