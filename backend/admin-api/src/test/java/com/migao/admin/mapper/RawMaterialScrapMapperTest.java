// case_ids: OR-085
package com.migao.admin.mapper;

import com.migao.admin.entity.RawMaterialScrap;
import org.apache.ibatis.annotations.Insert;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/** 报废原料 Mapper（issue #10469）：唯一冲突在 SQL 内原子消解，不冒泡 5xx。 */
@DisplayName("RawMaterialScrapMapper SQL 验证")
class RawMaterialScrapMapperTest {

    @Test
    @DisplayName("insertIgnoreConflict — 幂等键 = 租户+加工单+订单行+批次，部分唯一索引谓词逐字匹配")
    void insertIgnoreConflict_usesAtomicConflictTarget() throws Exception {
        Method method = RawMaterialScrapMapper.class.getMethod(
                "insertIgnoreConflict", RawMaterialScrap.class);
        Insert insert = method.getAnnotation(Insert.class);
        assertThat(insert).isNotNull();
        String sql = String.join(" ", insert.value());
        assertThat(sql).contains("INSERT INTO raw_material_scraps");
        assertThat(sql).contains("ON CONFLICT (tenant_id, source_processing_order_no, "
                + "source_order_item_id, batch_id)");
        assertThat(sql).contains("WHERE deleted = 0 DO NOTHING");
        assertThat(sql).contains("#{s.scrapMeters}");
        assertThat(sql).contains("#{s.scrapReason}");
    }
}
