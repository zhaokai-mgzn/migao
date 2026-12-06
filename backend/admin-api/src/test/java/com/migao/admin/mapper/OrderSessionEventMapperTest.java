package com.migao.admin.mapper;

// case_ids: OR-001

import com.baomidou.mybatisplus.annotation.TableName;
import com.migao.admin.entity.OrderSessionEvent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 订单会话事件实体 ↔ 表的映射守卫（V230，issue #9710）。 */
class OrderSessionEventMapperTest {

    @Test
    @DisplayName("实体映射到 order_session_events（V230）")
    void entityMapsToTable() {
        assertThat(OrderSessionEvent.class.getAnnotation(TableName.class))
                .as("必须显式声明表名，防改类名后静默写错表")
                .isNotNull();
        assertThat(OrderSessionEvent.class.getAnnotation(TableName.class).value())
                .isEqualTo("order_session_events");
    }
}
