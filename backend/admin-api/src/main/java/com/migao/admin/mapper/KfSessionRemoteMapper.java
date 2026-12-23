package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.migao.admin.entity.KfSessionRemote;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface KfSessionRemoteMapper {

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT * FROM kf_session_remote WHERE session_id = #{sessionId} LIMIT 1")
    KfSessionRemote selectBySessionId(@Param("sessionId") String sessionId);

    /** 工作台批量装饰用：按会话 ID 批量取镜像行（issue #9198）。 */
    @InterceptorIgnore(tenantLine = "true")
    @Select("<script>SELECT * FROM kf_session_remote WHERE session_id IN "
            + "<foreach collection='ids' item='id' open='(' separator=',' close=')'>#{id}</foreach>"
            + "</script>")
    java.util.List<KfSessionRemote> selectBySessionIds(@Param("ids") java.util.List<String> ids);

    /**
     * 「AI 接待中」的会话（issue #9414）：本租户、当前段未结束、**且没有任何等待/进行中的人工会话**。
     *
     * <p>「有没有人介入」的判据在 {@code agent_sessions.ai_session_id}（转人工时落行）；一旦有
     * waiting/active 行，这段就该由人工会话行表达，AI 列表里**不能**再出现（否则同一段会话
     * 会同时挂在「AI 接待中」和「待接待」两处，坐席读起来就是自相矛盾）。</p>
     *
     * <p>🔴 <b>state 要分档，不能一刀切</b>（issue #9541）：2 = 企微「待接入池」、3 = 企微侧人工接待、
     * 4 = 已结束 —— 2/3 都**不是 AI 在接待**，但它们的顾客还卡在那里、坐席必须看得见并有出口
     * （「结束本段」）；只有 4 不入列表。把 2/3 一起过滤掉 = 让顾客从界面上消失；不过滤 = 把池中会话
     * 画成「AI 接待中」（顾客永远收不到回复、界面却像 AI 在发呆，2026-12-02 真机实测）。
     * ⇒ 列表取 0/1/2/3，**分档文案由前端按 state 渲染**（`toAiRows`）。</p>
     *
     * <p>🔴 <b>「人工接待刚结束、之后顾客还没再说话」的段同样不入列表</b>（issue #9730）：
     * 转人工**刻意**不把企微 state 切到 3（#9432：切了坐席就发不出消息）⇒ 接管后的段一直停在 1；
     * 而结束人工接待的联动（{@code KfSessionEndListener}）只对 state=3 生效 ⇒ 段没关、state 仍是 1，
     * 于是同一段会话既在「已结束」（{@code agent_sessions.status=ended}）又挂在「AI 接待中」——
     * 2026-12-07 用户现场读到的就是这个（「我刚结束它，它怎么还在 AI 接待中」）。
     * 口径：**AI 接待中 = 顾客那边有新动静、且这段由 AI 负责**。最后一条顾客消息早于最后一次人工接待
     * 结束 ⇒ 这段此刻没有任何人在接待，历史交给「已结束」表达；顾客下一条消息会 {@code touch} 段
     * （`last_msg_at` 前移）⇒ 自动回到 AI 段。
     * {@code last_msg_at} 为空（拿不到真值）⇒ **不隐藏**：宁可多显示，不许静默吞掉会话。</p>
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT r.session_id AS sessionId, r.open_kfid AS openKfid, r.external_userid AS externalUserid, "
            + "r.state AS state, r.last_msg_at AS lastMsgAt "
            + "FROM kf_session_remote r "
            + "WHERE r.tenant_id = #{tenantId} AND r.closed_at IS NULL "
            + "AND r.state <> 4 "
            + "AND NOT EXISTS (SELECT 1 FROM agent_sessions a WHERE a.ai_session_id = r.session_id "
            + "                AND a.status IN ('waiting','active')) "
            + "AND NOT EXISTS (SELECT 1 FROM agent_sessions h WHERE h.ai_session_id = r.session_id "
            + "                AND h.status IN ('ended','transferred') AND h.ended_at IS NOT NULL "
            + "                AND h.ended_at >= r.last_msg_at) "
            + "ORDER BY r.last_msg_at DESC NULLS LAST LIMIT #{limit}")
    java.util.List<com.migao.admin.dto.kf.KfAiSessionRow> selectAiHandled(@Param("tenantId") Long tenantId,
                                                                          @Param("limit") int limit);

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT * FROM kf_session_remote WHERE tenant_id = #{tenantId} AND open_kfid = #{openKfid} "
            + "AND external_userid = #{externalUserid} AND closed_at IS NULL LIMIT 1")
    KfSessionRemote selectCurrent(@Param("tenantId") Long tenantId,
                                  @Param("openKfid") String openKfid,
                                  @Param("externalUserid") String externalUserid);

    /** 同一 (open_kfid, external_userid) 的当前段唯一（部分索引）⇒ 并发建会话只成功一个。 */
    @InterceptorIgnore(tenantLine = "true")
    @Insert("INSERT INTO kf_session_remote (session_id, tenant_id, open_kfid, external_userid, state, epoch) "
            + "VALUES (#{sessionId}, #{tenantId}, #{openKfid}, #{externalUserid}, 0, 1) "
            + "ON CONFLICT (open_kfid, external_userid) WHERE closed_at IS NULL DO NOTHING")
    int insertIgnore(@Param("sessionId") String sessionId,
                     @Param("tenantId") Long tenantId,
                     @Param("openKfid") String openKfid,
                     @Param("externalUserid") String externalUserid);

    @InterceptorIgnore(tenantLine = "true")
    @Update("UPDATE kf_session_remote SET last_msg_at = NOW(), last_sync_at = NOW(), updated_at = NOW() "
            + "WHERE session_id = #{sessionId}")
    int touch(@Param("sessionId") String sessionId);

    @InterceptorIgnore(tenantLine = "true")
    @Update("UPDATE kf_session_remote SET state = #{state}, version = version + 1, updated_at = NOW() "
            + "WHERE session_id = #{sessionId}")
    int updateState(@Param("sessionId") String sessionId, @Param("state") int state);

    /** 人工/接口结束当前段：state=4 + closed_at；下条客户消息会建新 epoch 会话。 */
    @InterceptorIgnore(tenantLine = "true")
    @Update("UPDATE kf_session_remote SET state = 4, closed_at = NOW(), close_reason = #{reason}, "
            + "version = version + 1, updated_at = NOW() "
            + "WHERE session_id = #{sessionId} AND closed_at IS NULL")
    int closeSession(@Param("sessionId") String sessionId, @Param("reason") String reason);

    /** 渠道下的会话数（删除渠道前的守卫：有会话就不许删，改用停用）。 */
    @Select("SELECT COUNT(*) FROM kf_session_remote WHERE tenant_id = #{tenantId} AND open_kfid = #{openKfid}")
    long countByChannel(@Param("tenantId") Long tenantId, @Param("openKfid") String openKfid);
}
