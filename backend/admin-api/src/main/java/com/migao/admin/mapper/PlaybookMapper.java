package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.dto.PlaybookStatsRow;
import com.migao.admin.entity.Playbook;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 口径卡 Mapper（issue #8175）。
 *
 * <p><b>状态迁移一律 CAS（条件更新 + 按影响行数判归属）</b>：审核是两个人可能同时点的动作。
 * 若写成「先 select 出 draft → 应用层判 → updateById（WHERE 仅主键）」，读与写之间没有互斥
 * ⇒ 并发双审核会让两条路径都"成功"，审计里出现两条互相矛盾的迁移记录。
 * 这里把前态写进 WHERE：影响行数 0 = 不存在 / 跨租户 / 已被别人处置过。</p>
 *
 * <p>谓词里<b>显式写 {@code tenant_id}</b>（不依赖租户拦截器在场）—— 口径会直接进 system prompt，
 * 越权读等于把别家的经营规则灌进本家对话。</p>
 */
@Mapper
public interface PlaybookMapper extends BaseMapper<Playbook> {

    /** draft → active（审核通过）。 */
    @Update("UPDATE playbooks SET state = 'active', activated_at = #{now}, "
            + "reviewed_by = #{reviewedBy}, updated_at = #{now} "
            + "WHERE id = #{id} AND tenant_id = #{tenantId} AND state = 'draft'")
    int activateIfDraft(@Param("id") String id,
                        @Param("tenantId") Long tenantId,
                        @Param("reviewedBy") String reviewedBy,
                        @Param("now") OffsetDateTime now);

    /** active → retired（退役）。 */
    @Update("UPDATE playbooks SET state = 'retired', retired_at = #{now}, "
            + "reviewed_by = #{reviewedBy}, updated_at = #{now} "
            + "WHERE id = #{id} AND tenant_id = #{tenantId} AND state = 'active'")
    int retireIfActive(@Param("id") String id,
                       @Param("tenantId") Long tenantId,
                       @Param("reviewedBy") String reviewedBy,
                       @Param("now") OffsetDateTime now);

    /**
     * 本租户全部生效口径（冲突消解写面守卫的参照面，issue #8175 P2）。
     *
     * <p>为什么整取而不是「按 key 查一条」：冲突组的判据是 **scope + 触发条件（JSON 树相等）
     * 或 conflict_key 相等**，JSON 树相等在 SQL 里要么依赖 jsonb cast（脏数据会整条报错）、
     * 要么要在 SQL 里复刻一套规范化算法（与 Python 侧必然漂移）。本表是「少而准」的工件
     * （每租户十几到上百行），整取后在服务层比较，判据面只有一份实现。</p>
     */
    @Select("SELECT id, tenant_id, scope, scope_role, trigger_json, correct_text, "
            + "counter_json, source_session_id, source_turn, hits, state, conflict_key "
            + "FROM playbooks WHERE tenant_id = #{tenantId} AND state = 'active' "
            + "ORDER BY id ASC")
    List<Playbook> selectActiveByTenant(@Param("tenantId") Long tenantId);
    /**
     * 学习面基线读数（issue #9521）：一条聚合 SQL，按租户。
     *
     * <p>为什么是「一条」而不是 8 次 count：这些读数会同屏展示，分多次查会读到**不同时刻**的库
     * （审核恰好发生在两次查询之间 ⇒ 摘要自相矛盾）。单条语句快照语义一致，也少 7 次往返。
     * 谓词里显式写 {@code tenant_id}（同本接口其它方法：口径越权读 = 把别家规则灌进本家 prompt）。</p>
     */
    @Select("SELECT "
            + "COUNT(*) FILTER (WHERE created_at >= #{since}) AS created, "
            + "COUNT(*) FILTER (WHERE created_at >= #{since} AND activated_at IS NOT NULL) AS activated, "
            + "COUNT(*) FILTER (WHERE state = 'active') AS active, "
            + "COUNT(*) FILTER (WHERE state = 'retired') AS retired, "
            + "COUNT(*) FILTER (WHERE state = 'draft') AS draft, "
            + "COALESCE(SUM(hits) FILTER (WHERE state = 'active'), 0) AS hits, "
            + "COUNT(*) FILTER (WHERE conflict_key IS NOT NULL) AS conflicts, "
            + "MIN(created_at) FILTER (WHERE state = 'draft') AS oldest_draft_at "
            + "FROM playbooks WHERE tenant_id = #{tenantId}")
    PlaybookStatsRow selectStats(@Param("tenantId") Long tenantId,
                                 @Param("since") OffsetDateTime since);

}
