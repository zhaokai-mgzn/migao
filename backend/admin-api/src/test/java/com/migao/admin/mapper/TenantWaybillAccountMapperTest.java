// case_ids: MC-400
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.TableFieldInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.TenantWaybillAccount;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link TenantWaybillAccountMapper} / {@link TenantWaybillAccount} 契约（issue #9573 P1a）。
 *
 * <p>判据（都能红）：表名 / 主键对齐 V226；密文与状态列齐全（{@code credential_ciphertext} /
 * {@code key_version} / {@code status} / {@code last_error}）；两个查询口径都是 default 方法
 * —— 删掉各自写一遍 where，判据 3 红。</p>
 */
@DisplayName("TenantWaybillAccountMapper 面单账号表（issue #9573 P1a）")
class TenantWaybillAccountMapperTest {

    @BeforeAll
    static void initTableInfo() {
        MybatisConfiguration configuration = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(configuration, "");
        TableInfoHelper.initTableInfo(assistant, TenantWaybillAccount.class);
    }

    @Test
    @DisplayName("判据 1：表名 / 主键逐字对齐迁移（V226）")
    void tableNameAndKeyColumn() {
        TableInfo info = TableInfoHelper.getTableInfo(TenantWaybillAccount.class);
        assertThat(info.getTableName()).isEqualTo("tenant_waybill_accounts");
        assertThat(info.getKeyColumn()).isEqualTo("id");
        assertThat(BaseMapper.class.isAssignableFrom(TenantWaybillAccountMapper.class)).isTrue();
    }

    @Test
    @DisplayName("判据 2：凭据密文 / 密钥版本 / 状态列全部映射")
    void fieldColumnMapping() {
        TableInfo info = TableInfoHelper.getTableInfo(TenantWaybillAccount.class);
        Map<String, String> columns = info.getFieldList().stream()
                .collect(Collectors.toMap(TableFieldInfo::getProperty, TableFieldInfo::getColumn));

        assertThat(columns)
                .containsEntry("tenantId", "tenant_id")
                .containsEntry("carrierCode", "carrier_code")
                .containsEntry("provider", "provider")
                .containsEntry("accountKind", "account_kind")
                .containsEntry("credentialCiphertext", "credential_ciphertext")
                .containsEntry("keyVersion", "key_version")
                .containsEntry("status", "status")
                .containsEntry("verifiedAt", "verified_at")
                .containsEntry("lastError", "last_error")
                .containsEntry("deleted", "deleted");
    }

    @Test
    @DisplayName("判据 3：两个查询口径都是 default 方法（读面 / 写面共用同一份 where）")
    void queryMethodsAreDefaults() throws Exception {
        var byTenant = TenantWaybillAccountMapper.class.getMethod("selectActiveByTenant", Long.class);
        var byCarrier = TenantWaybillAccountMapper.class.getMethod(
                "selectActiveByTenantAndCarrier", Long.class, String.class);

        assertThat(byTenant.isDefault()).isTrue();
        assertThat(byTenant.getReturnType()).isEqualTo(List.class);
        assertThat(byCarrier.isDefault()).isTrue();
        assertThat(byCarrier.getReturnType()).isEqualTo(TenantWaybillAccount.class);
    }
}
