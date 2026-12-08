package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * 订单导入的**单张写入点**（issue #9761）：订单 + 明细在**一个事务**里落库。
 *
 * <p>为什么单独一个 bean：{@code @Transactional} 走 Spring 代理，若把写方法放在
 * {@link OrderImportService} 里自调用（this.write）代理不生效 ⇒ 「明细写失败但订单已插入」的半张单
 * 会留在库里，而报告还说失败 —— 这正是订单迁移最不可接受的形态。分批提交（逐单事务）而不是
 * 整批一个事务，是因为订单是**非资金级、逐单可重跑**的（与库存的全或无相反）。</p>
 *
 * <p>明细插入走 {@link OrderSharedParts#insertImportedItems} —— `orderItemMapper.insert` 的
 * **唯一实现点**仍在共享部件里，本类只负责事务边界。</p>
 */
@Service
@RequiredArgsConstructor
public class OrderImportWriter {

    private final OrderMapper orderMapper;
    private final OrderSharedParts orderSharedParts;

    @Transactional(rollbackFor = Exception.class)
    public void write(Order order, List<OrderItem> items) {
        orderMapper.insert(order);
        orderSharedParts.insertImportedItems(order.getId(), items);
    }
}
