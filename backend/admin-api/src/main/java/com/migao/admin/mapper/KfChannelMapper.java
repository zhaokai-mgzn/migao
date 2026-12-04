package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.KfChannel;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

public interface KfChannelMapper extends BaseMapper<KfChannel> {

    /**
     * 回调里没有 TenantContext（企业微信不可能是登录态）⇒ 显式忽略租户拦截，
     * 用 corp_id + open_kfid 反查渠道，再由渠道行拿到 tenant_id。
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT * FROM kf_channels WHERE corp_id = #{corpId} AND open_kfid = #{openKfid} LIMIT 1")
    KfChannel selectByCorpAndOpenKfid(@Param("corpId") String corpId, @Param("openKfid") String openKfid);

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT * FROM kf_channels WHERE open_kfid = #{openKfid} AND status = 'active' LIMIT 1")
    KfChannel selectByOpenKfid(@Param("openKfid") String openKfid);

    /**
     * 低频复核要扫的渠道（issue #9578）：所有 {@code status = 'active'} 的行，跨租户。
     *
     * <p>必须显式 {@code @InterceptorIgnore}：复核跑在 {@code kfScheduler} 线程上，**没有**
     * TenantContext ⇒ 全局租户插件 fail-closed 抛 {@code Tenant context not initialized}
     * （同 {@code KfSyncCursorMapper#markAllActiveDirty}）。</p>
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT * FROM kf_channels WHERE status = 'active'")
    List<KfChannel> selectActiveForRecheck();

    /**
     * 凭证失效 ⇒ {@code active → expired}（issue #9578）。
     *
     * <p><b>条件更新，天然幂等</b>：{@code WHERE ... AND status = 'active'} ⇒ 同一条渠道的两个
     * outbox 同时失败也只有一次真正的状态翻转；已 {@code revoked} / {@code unauthorized} 的渠道
     * **不被覆盖**（那是人工结论，不是授权失效）。</p>
     *
     * <p>返回 0 行 = 状态早就不是 active（并发下已被别人翻过），调用方无需也不许再写别的状态。</p>
     */
    @InterceptorIgnore(tenantLine = "true")
    @Update("UPDATE kf_channels SET status = 'expired', updated_at = NOW() "
            + "WHERE id = #{id} AND tenant_id = #{tenantId} AND status = 'active'")
    int markExpired(@Param("id") String id, @Param("tenantId") Long tenantId);
}
