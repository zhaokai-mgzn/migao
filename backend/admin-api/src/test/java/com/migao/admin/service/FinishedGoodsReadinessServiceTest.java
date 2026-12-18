// case_ids: DF-017, PG-020, OR-045
package com.migao.admin.service;

import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.mapper.FinishedGoodsStockMapper;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * 「本单全部成品件已在库」唯一读面（issue #10071）—— 出库判定（待出库列表 / 发货守卫）共用的判据。
 *
 * <p>红证方向：把全部成品在库判成「任一件在库即可」或「跳过 token 覆盖检查」⇒ 半打包用例红。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class FinishedGoodsReadinessServiceTest {

    private static final Long TENANT = 1L;

    @Mock private OrderItemMapper orderItemMapper;
    @Mock private ProcessingSetPartTokenMapper tokenMapper;
    @Mock private FinishedGoodsStockMapper stockMapper;

    @BeforeAll
    static void initLambdaCache() {
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                new org.apache.ibatis.builder.MapperBuilderAssistant(
                        new com.baomidou.mybatisplus.core.MybatisConfiguration(), ""), OrderItem.class);
    }

    private Order order() {
        return Order.builder().id("o1").tenantId(TENANT).status("producing").build();
    }

    private OrderItem item(String id) {
        return OrderItem.builder().id(id).orderId("o1").tenantId(TENANT).deleted(0).build();
    }

    private ProcessingSetPartToken token(String setId, String itemId) {
        return ProcessingSetPartToken.builder().setId(setId).orderItemId(itemId).build();
    }

    private FinishedGoodsStock stock(String setId, String itemId) {
        return FinishedGoodsStock.builder().setId(setId).orderItemId(itemId).status("in_stock").build();
    }

    private FinishedGoodsReadinessService service() {
        return new FinishedGoodsReadinessService(orderItemMapper, tokenMapper, stockMapper);
    }

    @Test
    @DisplayName("🔴 有部位码：全部 token 都有对应在库行 ⇒ 全部成品已入库")
    void allTokensInStockIsReady() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        when(tokenMapper.selectByOrderId(TENANT, "o1"))
                .thenReturn(List.of(token("s1", "i1"), token("s1", "i2")));
        assertThat(service().allPiecesInStock(order(), TENANT,
                List.of(stock("s1", "i1"), stock("s1", "i2")))).isTrue();
    }

    @Test
    @DisplayName("🔴 有部位码：只有部分 token 在库 ⇒ 不可出库")
    void partialTokensInStockIsNotReady() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        when(tokenMapper.selectByOrderId(TENANT, "o1"))
                .thenReturn(List.of(token("s1", "i1"), token("s1", "i2")));
        assertThat(service().allPiecesInStock(order(), TENANT, List.of(stock("s1", "i1")))).isFalse();
    }

    @Test
    @DisplayName("无部位码（卖布单 / 存量单）：全部订单行都在库 ⇒ 已入库；缺一行 ⇒ 否")
    void itemLevelGranularityIsReadyOnlyWhenAllItemsInStock() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        when(tokenMapper.selectByOrderId(TENANT, "o1")).thenReturn(List.of());

        FinishedGoodsReadinessService service = service();
        assertThat(service.allPiecesInStock(order(), TENANT,
                List.of(stock(null, "i1"), stock(null, "i2")))).isTrue();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(stock(null, "i1")))).isFalse();
    }

    @Test
    @DisplayName("没有订单行 / 没有在库行 / 跨租户 ⇒ 不可出库（不把空集说成已入库）")
    void emptyOrForeignOrderIsNotReady() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of());
        when(tokenMapper.selectByOrderId(TENANT, "o1")).thenReturn(List.of());

        FinishedGoodsReadinessService service = service();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of())).isFalse();
        assertThat(service.allPiecesInStock(order(), TENANT + 1, List.of(stock("s1", "i1")))).isFalse();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(stock("s1", "i1")))).isFalse();
    }

    @Test
    @DisplayName("🔴 成品帘守卫三态：有部位码订单 → 全部在库 true / 未全部在库 false；无部位码存量单 → null（不适用）")
    void finishedCurtainReadyIsTriState() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        when(tokenMapper.selectByOrderId(TENANT, "o1"))
                .thenReturn(List.of(token("s1", "i1"), token("s1", "i2")));
        when(stockMapper.selectInStockByOrder(TENANT, "o1"))
                .thenReturn(List.of(stock("s1", "i1"), stock("s1", "i2")));

        FinishedGoodsReadinessService service = service();
        assertThat(service.finishedCurtainReady(order(), TENANT)).isTrue();

        when(stockMapper.selectInStockByOrder(TENANT, "o1"))
                .thenReturn(List.of(stock("s1", "i1")));
        assertThat(service.finishedCurtainReady(order(), TENANT)).isFalse();

        when(tokenMapper.selectByOrderId(TENANT, "o1")).thenReturn(List.of());
        assertThat(service.finishedCurtainReady(order(), TENANT))
                .as("无部位码（卖布单 / 存量单）⇒ 不走成品帘全入库判定").isNull();
    }
}
