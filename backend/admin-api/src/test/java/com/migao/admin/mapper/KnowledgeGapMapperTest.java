package com.migao.admin.mapper;

// case_ids: MC-397

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.TableFieldInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.KnowledgeGap;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/** KnowledgeGapMapper 契约（issue #9523）：表名 / 主键 / 字段 ↔ 列名映射。 */
@DisplayName("KnowledgeGapMapper 契约")
class KnowledgeGapMapperTest {

    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), KnowledgeGap.class);
    }

    @Test
    @DisplayName("继承 BaseMapper（标准 CRUD）")
    void extendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(KnowledgeGapMapper.class)).isTrue();
    }

    @Test
    @DisplayName("表名 / 主键 = knowledge_gaps / id（自增）")
    void tableNameAndKey() {
        TableInfo info = TableInfoHelper.getTableInfo(KnowledgeGap.class);
        assertThat(info).isNotNull();
        assertThat(info.getTableName()).isEqualTo("knowledge_gaps");
        assertThat(info.getKeyColumn()).isEqualTo("id");
        assertThat(info.getIdType()).isEqualTo(com.baomidou.mybatisplus.annotation.IdType.AUTO);
    }

    @Test
    @DisplayName("字段映射：租户 / 问题 / 次数 / 状态 / 时间列名逐字对齐 V223")
    void fieldColumnMapping() {
        TableInfo info = TableInfoHelper.getTableInfo(KnowledgeGap.class);
        Map<String, String> columns = info.getFieldList().stream()
                .collect(Collectors.toMap(TableFieldInfo::getProperty, TableFieldInfo::getColumn));

        assertThat(columns)
                .containsEntry("tenantId", "tenant_id")
                .containsEntry("queryText", "query_text")
                .containsEntry("category", "category")
                .containsEntry("hitCount", "hit_count")
                .containsEntry("status", "status")
                .containsEntry("firstSeenAt", "first_seen_at")
                .containsEntry("lastSeenAt", "last_seen_at");
    }
}
