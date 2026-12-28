// case_ids: PR-004, PR-005
// 操作人显示名解析（issue #10742）：单据里存的登录账号/手机号/用户 ID → 员工姓名（users.nickname）。
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.User;
import com.migao.admin.mapper.UserMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("OperatorNameResolver 操作人显示名解析（issue #10742）")
class OperatorNameResolverTest {

    private static final Long TENANT = 1L;

    @Mock
    private UserMapper userMapper;

    private OperatorNameResolver resolver;

    @BeforeEach
    void setUp() {
        resolver = new OperatorNameResolver(userMapper);
    }

    private User user(String id, String username, String phone, String nickname) {
        return User.builder().id(id).tenantId(TENANT).username(username).phone(phone).nickname(nickname).build();
    }

    @Test
    @DisplayName("登录手机号 / 员工登录名 / 用户 ID 都解析为员工姓名；批量映射只含命中项")
    void resolvesPhoneUsernameAndIdToNickname() {
        when(userMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(
                user("u-1", "zhangsan", "13900001025", "张三")));

        assertThat(resolver.resolve(TENANT, "13900001025")).isEqualTo("张三");
        assertThat(resolver.resolve(TENANT, "zhangsan")).isEqualTo("张三");
        assertThat(resolver.resolve(TENANT, "u-1")).isEqualTo("张三");

        Map<String, String> names = resolver.resolveAll(TENANT, List.of("13900001025", "system", "zhangsan"));
        assertThat(names).containsEntry("13900001025", "张三").containsEntry("zhangsan", "张三")
                .doesNotContainKey("system");
    }

    @Test
    @DisplayName("姓名缺失时回落登录名 / 手机号；解析不到（system / internal-service / 工人姓名）原样返回")
    void fallsBackAndKeepsUnknownOperators() {
        when(userMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(
                user("u-2", "lisi", "13900001026", null)));

        assertThat(resolver.resolve(TENANT, "lisi")).isEqualTo("lisi");
        assertThat(resolver.resolve(TENANT, "system")).isEqualTo("system");
        assertThat(resolver.resolve(TENANT, "internal-service")).isEqualTo("internal-service");
        assertThat(resolver.resolve(TENANT, "王师傅")).isEqualTo("王师傅");
        assertThat(resolver.resolve(TENANT, null)).isNull();
        assertThat(resolver.resolve(TENANT, "  ")).isEqualTo("  ");
    }

    @Test
    @DisplayName("无租户上下文 / 空输入 ⇒ 不查库、原样返回（不泄漏跨租户姓名）")
    void noTenantOrEmptyDoesNotResolve() {
        assertThat(resolver.resolve(null, "13900001025")).isEqualTo("13900001025");
        assertThat(resolver.resolveAll(null, List.of("13900001025"))).isEmpty();
        assertThat(resolver.resolveAll(TENANT, List.of())).isEmpty();
    }
}
