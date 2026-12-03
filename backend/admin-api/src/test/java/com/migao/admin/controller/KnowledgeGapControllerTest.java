package com.migao.admin.controller;

// case_ids: MC-397

import com.migao.admin.security.RequirePermission;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/** 知识缺口控制器的权限/路由面（issue #9523）：读用读码、忽略用写码。 */
@DisplayName("KnowledgeGapController：读面 knowledge:view、忽略 knowledge:manage")
class KnowledgeGapControllerTest {

    private static RequirePermission permissionOf(String name, Class<?>... types) throws Exception {
        Method m = KnowledgeGapController.class.getMethod(name, types);
        return m.getAnnotation(RequirePermission.class);
    }

    @Test
    @DisplayName("列表 = 读面 ⇒ knowledge:view + GET")
    void listUsesReadCode() throws Exception {
        RequirePermission p = permissionOf("list", int.class, int.class);
        assertThat(p).isNotNull();
        assertThat(p.value()).isEqualTo("knowledge:view");
        assertThat(KnowledgeGapController.class.getMethod("list", int.class, int.class)
                .getAnnotation(GetMapping.class)).isNotNull();
    }

    @Test
    @DisplayName("忽略 = 写面 ⇒ knowledge:manage + POST /{id}/ignore")
    void ignoreUsesManageCode() throws Exception {
        RequirePermission p = permissionOf("ignore", String.class);
        assertThat(p).isNotNull();
        assertThat(p.value()).isEqualTo("knowledge:manage");
        assertThat(KnowledgeGapController.class.getMethod("ignore", String.class)
                .getAnnotation(PostMapping.class).value()).containsExactly("/{id}/ignore");
    }
}
