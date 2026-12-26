// case_ids: FN-008

package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.FinanceStatementLine;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** FinanceStatementLineMapper 标准 CRUD 契约（issue #10479）。 */
@DisplayName("FinanceStatementLineMapper 验证")
class FinanceStatementLineMapperTest {

    @Test
    @DisplayName("继承 BaseMapper — 标准 CRUD 由租户拦截器覆盖")
    void extendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(FinanceStatementLineMapper.class)).isTrue();
    }
}
