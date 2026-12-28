// case_ids: PR-119
package com.migao.admin.mapper;

import com.migao.admin.entity.StockBatchClosure;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/** 批次损耗结清 Mapper（V277 / issue #10745）：唯一冲突在 SQL 内原子消解，不冒泡 5xx。 */
@DisplayName("StockBatchClosureMapper SQL 验证")
class StockBatchClosureMapperTest {

    @Test
    @DisplayName("insertIgnoreConflict — 幂等键 = 租户+批次，ON CONFLICT (tenant_id, batch_id) DO NOTHING")
    void insertIgnoreConflictUsesAtomicConflictTarget() throws Exception {
        Method method = StockBatchClosureMapper.class.getMethod(
                "insertIgnoreConflict", StockBatchClosure.class);
        Insert insert = method.getAnnotation(Insert.class);
        assertThat(insert).isNotNull();
        String sql = String.join(" ", insert.value());
        assertThat(sql).contains("INSERT INTO stock_batch_closures");
        assertThat(sql).contains("ON CONFLICT (tenant_id, batch_id) DO NOTHING");
        assertThat(sql).contains("#{c.lossMeters}");
        assertThat(sql).contains("#{c.stocktakeRunId}");
    }

    @Test
    @DisplayName("selectByBatchIds — 按租户 + 批次集合查结清记录（含 IN 脚本）")
    void selectByBatchIdsFiltersTenantAndBatchIds() throws Exception {
        Method method = StockBatchClosureMapper.class.getMethod(
                "selectByBatchIds", Long.class, java.util.Collection.class);
        Select select = method.getAnnotation(Select.class);
        assertThat(select).isNotNull();
        String sql = String.join(" ", select.value());
        assertThat(sql).contains("FROM stock_batch_closures");
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("batch_id IN");
        assertThat(sql).contains("#{id}");
    }
}
