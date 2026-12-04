package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.TenantWaybillSettings;
import org.apache.ibatis.annotations.Mapper;

/**
 * 物流取号租户级授权（issue #9573 P1a）。对应表：{@code tenant_waybill_settings}。
 */
@Mapper
public interface TenantWaybillSettingsMapper extends BaseMapper<TenantWaybillSettings> {

    /**
     * 本租户的**活跃**授权行（{@code tenant_id} + {@code deleted = 0}）；无行 ⇒ {@code null}（= 未授权）。
     *
     * <p>查询口径只写一处（读面 / 授权 / 撤销共用）—— 两处各写一遍 where 条件，
     * 迟早一处漏 {@code deleted = 0}（软删行被当成生效授权）。</p>
     */
    default TenantWaybillSettings selectActiveByTenant(Long tenantId) {
        return selectOne(new LambdaQueryWrapper<TenantWaybillSettings>()
                .eq(TenantWaybillSettings::getTenantId, tenantId)
                .eq(TenantWaybillSettings::getDeleted, 0));
    }
}
