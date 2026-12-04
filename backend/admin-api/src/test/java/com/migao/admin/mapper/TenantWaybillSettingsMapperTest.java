// case_ids: MC-400
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.TableFieldInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.TenantWaybillSettings;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link TenantWaybillSettingsMapper} / {@link TenantWaybillSettings} 契约（issue #9573 P1a）。
 *
 * <p>判据（都能红）：表名 / 主键逐字对齐 V225；授权与撤销列齐全；查询口径只写一处
 * （{@code selectActiveByTenant} 是 default 方法 —— 删了它、各写一遍 where ⇒ 判据 3 红）。</p>
 */
@DisplayName("TenantWaybillSettingsMapper 租户授权表（issue #9573 P1a）")
class TenantWaybillSettingsMapperTest {

    @BeforeAll
    static void initTableInfo() {
        MybatisConfiguration configuration = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(configuration, "");
        TableInfoHelper.initTableInfo(assistant, TenantWaybillSettings.class);
    }

    @Test
    @DisplayName("判据 1：表名 / 主键逐字对齐迁移（V225）")
    void tableNameAndKeyColumn() {
        TableInfo info = TableInfoHelper.getTableInfo(TenantWaybillSettings.class);
        assertThat(info.getTableName()).isEqualTo("tenant_waybill_settings");
        assertThat(info.getKeyColumn()).isEqualTo("id");
        assertThat(BaseMapper.class.isAssignableFrom(TenantWaybillSettingsMapper.class)).isTrue();
    }

    @Test
    @DisplayName("判据 2：授权 / 撤销 / 开关列全部映射（撤销留痕靠它们）")
    void fieldColumnMapping() {
        TableInfo info = TableInfoHelper.getTableInfo(TenantWaybillSettings.class);
        Map<String, String> columns = info.getFieldList().stream()
                .collect(Collectors.toMap(TableFieldInfo::getProperty, TableFieldInfo::getColumn));

        assertThat(columns)
                .containsEntry("tenantId", "tenant_id")
                .containsEntry("authorizedBy", "authorized_by")
                .containsEntry("authorizedAt", "authorized_at")
                .containsEntry("termsVersion", "terms_version")
                .containsEntry("enabled", "enabled")
                .containsEntry("revokedAt", "revoked_at")
                .containsEntry("revokedBy", "revoked_by")
                .containsEntry("deleted", "deleted");
    }

    @Test
    @DisplayName("判据 3：selectActiveByTenant 是 default 方法（缺行 = 未授权，查询口径只有一处）")
    void activeByTenantIsADefaultMethod() throws Exception {
        var method = TenantWaybillSettingsMapper.class.getMethod("selectActiveByTenant", Long.class);

        assertThat(method.isDefault()).isTrue();
        assertThat(method.getReturnType()).isEqualTo(TenantWaybillSettings.class);
    }
}
