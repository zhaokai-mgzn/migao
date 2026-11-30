package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.migao.admin.dto.KfStatsResponse;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 微信客服运营指标的聚合查询（issue #9376）。
 *
 * <p>数据都在既有表里（{@code kf_session_remote} / {@code agent_sessions} / {@code kf_outbox}），
 * 本 PR 不新增表、不新增迁移。</p>
 *
 * <p><b>每条 SQL 都显式带 {@code tenant_id}</b>（与 {@code KfSessionRemoteMapper} 同款
 * {@code @InterceptorIgnore}）：指标是跨会话的聚合读数，漏掉租户谓词就是把别家商家的会话
 * 算进本家的比率里，而页面上看不出任何异常（这只是比值，不会 404、不会报错）。</p>
 */
@Mapper
public interface KfStatsMapper {

    /** 窗口内会话数（{@code created_at} = 会话建立时点；同一个客户的 epoch 分段各算一次）。 */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(*) FROM kf_session_remote "
            + "WHERE tenant_id = #{tenantId} AND created_at >= #{since}")
    long countSessions(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    /**
     * 人工介入过的**去重**会话数 = 「无人工介入」的补集（AI 解决率的分子之一）。
     *
     * <p>定义唯一：该 KF 会话存在 {@code agent_sessions.ai_session_id = session_id} 的行。
     * 不用「AI 回了几条」这类无法复算的口径（见设计文档「指标口径与分母」）。</p>
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(DISTINCT a.ai_session_id) FROM agent_sessions a "
            + "JOIN kf_session_remote r ON r.session_id = a.ai_session_id "
            + "WHERE a.tenant_id = #{tenantId} AND COALESCE(a.deleted, 0) = 0 "
            + "AND r.tenant_id = #{tenantId} AND r.created_at >= #{since}")
    long countHumanSessions(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    /**
     * 平均首响（秒）：每个会话取**第一条 accepted** 出站消息（= 消息真的被企微接收），
     * 减去会话建立时点。
     *
     * <p><b>负值样本剔除</b>：发送早于会话建立只可能来自复用旧 outbox 行或时钟回拨 ——
     * 计入会把均值拉低甚至变负，读数就废了。无样本 ⇒ SQL 返回 NULL（Java null），不是 0。</p>
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT AVG(x.first_response_seconds) FROM ("
            + "SELECT EXTRACT(EPOCH FROM (MIN(o.created_at) - r.created_at)) AS first_response_seconds "
            + "FROM kf_session_remote r "
            + "JOIN kf_outbox o ON o.session_id = r.session_id "
            + "AND o.tenant_id = #{tenantId} AND o.status = 'accepted' "
            + "WHERE r.tenant_id = #{tenantId} AND r.created_at >= #{since} "
            + "GROUP BY r.session_id, r.created_at) x "
            + "WHERE x.first_response_seconds >= 0")
    Double avgFirstResponseSeconds(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    /** 窗口内出站消息行数（平均轮次的分子；含 pending/failed —— 是「AI 尝试发出的条数」）。 */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(*) FROM kf_outbox WHERE tenant_id = #{tenantId} AND created_at >= #{since}")
    long countOutbox(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    /** 窗口内发送失败行数（{@code msg_send_fail} 把 accepted 改判 failed 的终态）。 */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COUNT(*) FROM kf_outbox "
            + "WHERE tenant_id = #{tenantId} AND created_at >= #{since} AND status = 'failed'")
    long countSendFailures(@Param("tenantId") Long tenantId, @Param("since") OffsetDateTime since);

    /**
     * 转人工原因分布（Top N）：只统计**本租户窗口内 KF 会话**对应的人工会话行。
     *
     * <p>计数单位是 {@code agent_sessions} **行**：同一个 AI 会话二次转人工会各计一次
     * （故 sum(count) 可能 ≥ humanSessions）。原因缺失/空串 ⇒「未记录」，不留一个无名的桶。</p>
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT COALESCE(NULLIF(a.reason, ''), '未记录') AS reason, COUNT(*) AS count "
            + "FROM agent_sessions a "
            + "JOIN kf_session_remote r ON r.session_id = a.ai_session_id "
            + "WHERE a.tenant_id = #{tenantId} AND COALESCE(a.deleted, 0) = 0 "
            + "AND r.tenant_id = #{tenantId} AND r.created_at >= #{since} "
            + "GROUP BY COALESCE(NULLIF(a.reason, ''), '未记录') "
            + "ORDER BY COUNT(*) DESC, COALESCE(NULLIF(a.reason, ''), '未记录') ASC "
            + "LIMIT #{limit}")
    List<KfStatsResponse.HandoffReason> selectHandoffReasons(@Param("tenantId") Long tenantId,
                                                             @Param("since") OffsetDateTime since,
                                                             @Param("limit") int limit);
}