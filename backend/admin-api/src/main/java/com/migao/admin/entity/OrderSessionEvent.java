package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.OffsetDateTime;

/**
 * 订单会话事件（V230，issue #9710，父单 #9682）。
 *
 * <p>只记录**已发生的事实**（如建单成功的 {@code created}）；存量不回填。
 * 与 {@code orders.source_session_id} 是「事件流 vs 当前归因」的关系，不互相替代。</p>
 */
@Data
@TableName("order_session_events")
public class OrderSessionEvent {

    @TableId(type = IdType.INPUT)
    private String id;
    private Long tenantId;
    private String sessionId;
    /** created / cancelled（后续可扩展 selected/confirmed）。 */
    private String stage;
    private String orderNo;
    private OffsetDateTime createdAt;
}
