package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.mapper.OrderMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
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
 * <p>明细插入走 {@link OrderSharedParts#insertImportedItems} —— {@code orderItemMapper.insert} 的
 * **唯一实现点**仍在共享部件里，本类只负责事务边界。</p>
 *
 * <h2>唯一键冲突的处理（{@code unique_write_ledger} 登记口径）</h2>
 * <p>{@code orders} 上有两根唯一约束：{@code order_no}（列级 UNIQUE）与本单新增的
 * {@code uk_orders_tenant_external_order_no}（部分唯一，仅迁移单写）。并发导入同一旧单号时，
 * 第二笔会撞后者 —— 若放任它冒泡就是 **5xx**，而正确语义是「幂等命中」。⇒ 本方法**自己** catch
 * {@link DuplicateKeyException} 并返回 {@code false}，由调用方回读判定「已存在 / 真冲突」：
 * 冲突处理必须与 {@code orderMapper.insert} 在**同一个文件**里，否则
 * {@code test_idempotent_unique_write_guard} 无法把它归因到这个写入点（实测：登记在调用方文件 ⇒ 判红）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderImportWriter {

    private final OrderMapper orderMapper;
    private final OrderSharedParts orderSharedParts;

    /**
     * 写一张历史订单 + 它的明细。
     *
     * @return {@code true} = 本次真的写入了；{@code false} = 撞唯一键（并发下同一旧单号已被别人导入），
     *         调用方须回读确认后再决定算「跳过」还是「失败」
     */
    @Transactional(rollbackFor = Exception.class)
    public boolean write(Order order, List<OrderItem> items) {
        try {
            orderMapper.insert(order);
        } catch (DuplicateKeyException e) {
            log.info("[order-import] 撞唯一键（并发下同一旧单号已被导入）: externalOrderNo={}",
                    order.getExternalOrderNo());
            return false;
        }
        orderSharedParts.insertImportedItems(order.getId(), items);
        return true;
    }
}
