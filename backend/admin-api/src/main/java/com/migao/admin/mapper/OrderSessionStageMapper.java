package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.migao.admin.dto.OrderSessionStageRow;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 订单会话阶段只读推导（issue #9708，父单 #9682）。
 *
 * <p>数据全部来自现有表：`kf_session_remote`（会话）+ `session_messages`（AI/顾客消息）+
 * `orders.source_session_id`（V228 归因）+ `agent_sessions`（人工介入）。**不新增表、不写数据**。</p>
 *
 * <p>SQL 显式带 {@code tenant_id} 且 {@code @InterceptorIgnore}：KF 线程可能没有 TenantContext，
 * 聚合/列表不能依赖自动租户条件（否则会把别家的会话列出来）。</p>
 */
@Mapper
public interface OrderSessionStageMapper {

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT r.session_id AS \"sessionId\", r.created_at AS \"createdAt\", "
            + "(SELECT MAX(m.created_at) FROM session_messages m "
            + "  WHERE m.tenant_id = r.tenant_id AND m.session_id = r.session_id "
            + "    AND m.role = 'user' AND COALESCE(m.deleted, 0) = 0) AS \"lastUserAt\", "
            + "(SELECT MAX(m.created_at) FROM session_messages m "
            + "  WHERE m.tenant_id = r.tenant_id AND m.session_id = r.session_id "
            + "    AND m.role = 'assistant' AND COALESCE(m.deleted, 0) = 0) AS \"lastAiAt\", "
            + "o.order_no AS \"orderNo\", o.status AS \"orderStatus\", o.paid_at AS \"paidAt\", "
            + "(a.ai_session_id IS NOT NULL) AS \"humanHandoff\", "
            + "e.stage AS \"latestEventStage\", e.created_at AS \"latestEventAt\" "
            + "FROM kf_session_remote r "
            + "LEFT JOIN LATERAL ("
            + "  SELECT o.order_no, o.status, o.paid_at FROM orders o "
            + "  WHERE o.tenant_id = r.tenant_id AND o.source_session_id = r.session_id "
            + "    AND COALESCE(o.deleted, 0) = 0 "
            + "  ORDER BY o.created_at DESC LIMIT 1"
            + ") o ON TRUE "
            + "LEFT JOIN LATERAL ("
            + "  SELECT a.ai_session_id FROM agent_sessions a "
            + "  WHERE a.tenant_id = r.tenant_id AND a.ai_session_id = r.session_id "
            + "    AND COALESCE(a.deleted, 0) = 0 LIMIT 1"
            + ") a ON TRUE "
            + "LEFT JOIN LATERAL ("
            + "  SELECT e.stage, e.created_at FROM order_session_events e "
            + "  WHERE e.tenant_id = r.tenant_id AND e.session_id = r.session_id "
            + "  ORDER BY e.created_at DESC LIMIT 1"
            + ") e ON TRUE "
            + "WHERE r.tenant_id = #{tenantId} AND r.created_at >= #{since} "
            + "ORDER BY r.created_at DESC LIMIT #{limit}")
    List<OrderSessionStageRow> selectSessionStages(@Param("tenantId") Long tenantId,
                                                   @Param("since") OffsetDateTime since,
                                                   @Param("limit") int limit);
}
