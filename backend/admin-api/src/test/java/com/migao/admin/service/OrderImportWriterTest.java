// case_ids: MIG-015

package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;

/**
 * 订单导入的单张写入点（issue #9761）。
 *
 * <p>为什么它是独立类：`@Transactional` 走 Spring 代理，放在导入服务里自调用不会生效 ⇒
 * 「明细写失败但订单已插入」会留下半张单，而报告还说失败。本判据同时钉住
 * ① item 的 `orderId` 由写入点统一回填；② 方法带 `@Transactional`（防后人把事务注解删掉）。</p>
 */
@ExtendWith(MockitoExtension.class)
class OrderImportWriterTest {

    @Mock private OrderMapper orderMapper;
    @Mock private OrderItemMapper orderItemMapper;

    @InjectMocks private OrderImportWriter writer;

    @Test
    void insertsOrderThenItemsWithOrderId() {
        Order order = new Order();
        order.setId("order-1");
        OrderItem first = new OrderItem();
        first.setSkuCode("SKU-1");
        OrderItem second = new OrderItem();
        second.setSkuCode("SKU-2");

        writer.write(order, List.of(first, second));

        verify(orderMapper).insert(order);
        verify(orderItemMapper).insert(first);
        verify(orderItemMapper).insert(second);
        assertThat(first.getOrderId()).isEqualTo("order-1");
        assertThat(second.getOrderId()).isEqualTo("order-1");
    }

    @Test
    void writeIsTransactional() throws Exception {
        Transactional annotation = OrderImportWriter.class
                .getMethod("write", Order.class, List.class)
                .getAnnotation(Transactional.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.rollbackFor()).contains(Exception.class);
    }
}
