// case_ids: FN-008

package com.migao.admin.service;

import com.migao.admin.dto.CustomerPaymentIdentityRequest;
import com.migao.admin.dto.CustomerPaymentIdentityResponse;
import com.migao.admin.entity.CustomerPaymentIdentity;
import com.migao.admin.entity.CustomerProfile;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.CustomerPaymentIdentityMapper;
import com.migao.admin.mapper.CustomerProfileMapper;
import com.migao.admin.time.BusinessClock;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@DisplayName("CustomerPaymentIdentityService 客户付款身份")
class CustomerPaymentIdentityServiceTest {

    @Mock CustomerPaymentIdentityMapper identityMapper;
    @Mock CustomerProfileMapper customerProfileMapper;

    private CustomerPaymentIdentityService service;
    private final BusinessClock clock = new BusinessClock(Clock.fixed(
            OffsetDateTime.parse("2026-12-24T04:00:00Z").toInstant(), ZoneOffset.UTC));

    @BeforeAll
    static void initTableInfo() {
        var configuration = new com.baomidou.mybatisplus.core.MybatisConfiguration();
        var assistant = new org.apache.ibatis.builder.MapperBuilderAssistant(configuration, "");
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, CustomerPaymentIdentity.class);
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(assistant, CustomerProfile.class);
    }

    @BeforeEach
    void setUp() {
        service = new CustomerPaymentIdentityService(identityMapper, customerProfileMapper, clock);
    }

    @Test
    @DisplayName("新增：账号去空格/横线后只存指纹与尾号，不存明文")
    void addStoresHashAndTailOnly() {
        when(customerProfileMapper.selectById("c1")).thenReturn(
                CustomerProfile.builder().id("c1").tenantId(1L).wechatNickname("王老板").build());
        when(identityMapper.selectOne(any())).thenReturn(null);
        CustomerPaymentIdentityRequest request = new CustomerPaymentIdentityRequest();
        request.setChannel("bank");
        request.setPayerName("王老板");
        request.setPayerAccount("6222 0202-0000 1234");

        CustomerPaymentIdentityResponse result = service.add(1L, "c1", request, "u1");

        assertThat(result.getAccountTail()).isEqualTo("1234");
        ArgumentCaptor<CustomerPaymentIdentity> cap = ArgumentCaptor.forClass(CustomerPaymentIdentity.class);
        verify(identityMapper).insert(cap.capture());
        assertThat(cap.getValue().getAccountHash()).hasSize(64);
        assertThat(cap.getValue().getPayerName()).isEqualTo("王老板");
    }

    @Test
    @DisplayName("新增：同一付款账号已绑定其他客户时显式拒绝，不覆盖")
    void addRejectsAccountBoundToAnotherCustomer() {
        when(customerProfileMapper.selectById("c1")).thenReturn(
                CustomerProfile.builder().id("c1").tenantId(1L).wechatNickname("王老板").build());
        CustomerPaymentIdentity existing = CustomerPaymentIdentity.builder()
                .id("i1").tenantId(1L).customerId("c2").channel("bank").accountHash("h").build();
        when(identityMapper.selectOne(any())).thenReturn(existing);
        CustomerPaymentIdentityRequest request = new CustomerPaymentIdentityRequest();
        request.setChannel("bank");
        request.setPayerName("王老板");
        request.setPayerAccount("6222020200001234");

        assertThatThrownBy(() -> service.add(1L, "c1", request, "u1"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已绑定其他客户");
        verify(identityMapper, never()).insert(any(CustomerPaymentIdentity.class));
    }

    @Test
    @DisplayName("匹配分：账号指纹 60 优先于归一化名称 35")
    void scoreUsesAccountThenName() {
        CustomerPaymentIdentity byAccount = CustomerPaymentIdentity.builder()
                .id("i1").tenantId(1L).customerId("c1").channel("wechat")
                .payerName("王老板").normalizedName("王老板").accountHash("hash-1").build();
        when(identityMapper.selectList(any())).thenReturn(List.of(byAccount));

        assertThat(service.scoreForCustomer(1L, "c1", "wechat", "王老板", "hash-1")).isEqualTo(60);
        assertThat(service.scoreForCustomer(1L, "c1", "wechat", "王老板", "other")).isEqualTo(35);
        assertThat(service.scoreForCustomer(1L, "c1", "alipay", "王老板", "hash-1")).isZero();
    }
}
