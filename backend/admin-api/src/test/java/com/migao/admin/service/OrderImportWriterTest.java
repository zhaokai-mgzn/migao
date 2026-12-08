// case_ids: MIG-015

package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.OrderMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 订单导入的单张写入点（issue #9761）。
 *
 * <p>为什么它是独立类：`@Transactional` 走 Spring 代理，放在导入服务里自调用不会生效 ⇒
 * 「明细写失败但订单已插入」会留下半张单，而报告还说失败。本判据同时钉住
 * ① 明细写入委托给共享部件（`orderItemMapper.insert` 的唯一实现点仍在 `OrderSharedParts`）；
 * ② 方法带 `@Transactional`（防后人把事务注解删掉）。</p>
 */
@ExtendWith(MockitoExtension.class)
class OrderImportWriterTest {

    @Mock private OrderMapper orderMapper;
    @Mock private OrderSharedParts orderSharedParts;

    @InjectMocks private OrderImportWriter writer;

    @Test
    void insertsOrderThenDelegatesItemsToSharedParts() {
        Order order = new Order();
        order.setId("order-1");
        OrderItem first = new OrderItem();
        first.setSkuCode("SKU-1");
        OrderItem second = new OrderItem();
        second.setSkuCode("SKU-2");
        List<OrderItem> items = List.of(first, second);

        boolean created = writer.write(order, items);

        assertThat(created).isTrue();
        verify(orderMapper).insert(order);
        verify(orderSharedParts).insertImportedItems("order-1", items);
    }

    /**
     * 本单的实例判据（issue #9761）：并发下同一旧单号撞 `uk_orders_tenant_external_order_no`
     * ⇒ **本文件**把 {@link DuplicateKeyException} 收掉并返回 false（不让它冒泡成 5xx），
     * 且不再插明细（否则会留下孤儿行）。
     */
    @Test
    void duplicateKeyMeansIdempotentHitAndWritesNoItems() {
        Order order = new Order();
        order.setId("order-1");
        order.setExternalOrderNo("SO-1");
        when(orderMapper.insert(any(Order.class))).thenThrow(new DuplicateKeyException("uk_orders_tenant_external_order_no"));

        boolean created = writer.write(order, List.of(new OrderItem()));

        assertThat(created).isFalse();
        verify(orderSharedParts, never()).insertImportedItems(anyString(), any());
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
