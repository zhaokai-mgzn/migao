// case_ids: FN-008

package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.CustomerPaymentIdentity;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** CustomerPaymentIdentityMapper 标准 CRUD 契约（issue #10479）。 */
@DisplayName("CustomerPaymentIdentityMapper 验证")
class CustomerPaymentIdentityMapperTest {

    @Test
    @DisplayName("继承 BaseMapper — 标准 CRUD 由租户拦截器覆盖")
    void extendsBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(CustomerPaymentIdentityMapper.class)).isTrue();
    }
}
