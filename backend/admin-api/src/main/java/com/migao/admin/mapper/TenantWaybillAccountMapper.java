package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.TenantWaybillAccount;
import org.apache.ibatis.annotations.Mapper;

import java.util.List;

/**
 * 面单账号（issue #9573 P1a）。对应表：{@code tenant_waybill_accounts}。
 */
@Mapper
public interface TenantWaybillAccountMapper extends BaseMapper<TenantWaybillAccount> {

    /** 本租户全部**活跃**账号（列表 / 就绪门禁的 verified 集合共用）。 */
    default List<TenantWaybillAccount> selectActiveByTenant(Long tenantId) {
        return selectList(new LambdaQueryWrapper<TenantWaybillAccount>()
                .eq(TenantWaybillAccount::getTenantId, tenantId)
                .eq(TenantWaybillAccount::getDeleted, 0));
    }

    /** 本租户某承运商的**活跃**账号（upsert / 验证 / 删除共用同一份 where）；无行 ⇒ {@code null}。 */
    default TenantWaybillAccount selectActiveByTenantAndCarrier(Long tenantId, String carrierCode) {
        return selectOne(new LambdaQueryWrapper<TenantWaybillAccount>()
                .eq(TenantWaybillAccount::getTenantId, tenantId)
                .eq(TenantWaybillAccount::getCarrierCode, carrierCode)
                .eq(TenantWaybillAccount::getDeleted, 0));
    }
}
