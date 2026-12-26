// case_ids: DF-017, PG-020, OR-045, WH-012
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
import static org.mockito.Mockito.when;

/**
 * 「本单全部成品已在库」唯一读面（issue #10071 / #10300）—— 出库判定（待出库列表 / 发货守卫）共用的判据。
 *
 * <p>口径 = 订单商品行（每行一套）；不读生产侧派生的 token / set_id。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class FinishedGoodsReadinessServiceTest {

    private static final Long TENANT = 1L;

    @Mock private OrderItemMapper orderItemMapper;
    @Mock private FinishedGoodsStockMapper stockMapper;
    @Mock private ProcessingSetPartTokenMapper tokenMapper;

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

    private FinishedGoodsStock stock(String setId, String itemId) {
        return FinishedGoodsStock.builder().setId(setId).orderItemId(itemId).status("in_stock").build();
    }

    private FinishedGoodsReadinessService service() {
        return new FinishedGoodsReadinessService(orderItemMapper, stockMapper);
    }

    @Test
    @DisplayName("🔴 订单两套（两个商品行）都有在库成品 ⇒ 就绪；不依赖 set_id / 套×部位 token")
    void allOrderItemsInStockIsReady() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        assertThat(service().allPiecesInStock(order(), TENANT,
                List.of(stock("s1", "i1"), stock("s2", "i2")))).isTrue();
    }

    @Test
    @DisplayName("🔴 订单两套只有一套在库 ⇒ 不可出库")
    void partialOrderItemsInStockIsNotReady() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        assertThat(service().allPiecesInStock(order(), TENANT, List.of(stock("s1", "i1")))).isFalse();
    }

    @Test
    @DisplayName("无 set_id / 无 token 信息也按订单商品行判定：全在库 ⇒ 就绪；缺一行 ⇒ 否")
    void orderItemGranularityIsReadyOnlyWhenAllItemsInStock() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));

        FinishedGoodsReadinessService service = service();
        assertThat(service.allPiecesInStock(order(), TENANT,
                List.of(stock(null, "i1"), stock(null, "i2")))).isTrue();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(stock(null, "i1")))).isFalse();
    }

    @Test
    @DisplayName("#10438 有专属件码的订单：成品帘全在库但余料带回未入库 ⇒ 不可出库；专属件也入库 ⇒ 可出库")
    void optionPieceInStockIsRequiredForOutbound() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1")));
        ProcessingSetPartToken option = ProcessingSetPartToken.builder()
                .id("opt-token-1").pieceKind(ProcessingSetPartToken.KIND_OPTION).optionName("余料带回")
                .tenantId(TENANT).deleted(0).build();
        when(tokenMapper.selectByOrderId(TENANT, "o1")).thenReturn(List.of(option));
        FinishedGoodsReadinessService service = service();
        org.springframework.test.util.ReflectionTestUtils.setField(service, "tokenMapper", tokenMapper);

        FinishedGoodsStock curtain = stock("s1", "i1");
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(curtain)))
                .as("收货口还少余料带回这一件 ⇒ 不整单出库")
                .isFalse();

        FinishedGoodsStock leftover = FinishedGoodsStock.builder()
                .setId("s1").orderItemId("i1").partTokenId("opt-token-1")
                .pieceKind(FinishedGoodsStock.PIECE_OPTION).optionName("余料带回")
                .status("in_stock").build();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(curtain, leftover))).isTrue();
    }

    @Test
    @DisplayName("#10480 专属件在库行不能顶替成品帘：只有余料带回在库 ⇒ 不可出库")
    void optionPieceStockDoesNotCountAsCurtainPiece() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1")));
        ProcessingSetPartToken option = ProcessingSetPartToken.builder()
                .id("opt-token-1").pieceKind(ProcessingSetPartToken.KIND_OPTION).optionName("余料带回")
                .tenantId(TENANT).deleted(0).build();
        when(tokenMapper.selectByOrderId(TENANT, "o1")).thenReturn(List.of(option));
        FinishedGoodsReadinessService service = service();
        org.springframework.test.util.ReflectionTestUtils.setField(service, "tokenMapper", tokenMapper);

        FinishedGoodsStock leftover = FinishedGoodsStock.builder()
                .setId("s1").orderItemId("i1").partTokenId("opt-token-1")
                .pieceKind(FinishedGoodsStock.PIECE_OPTION).optionName("余料带回")
                .status("in_stock").build();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(leftover)))
                .as("余料带回在库 ≠ 成品帘在库：专属件与商品行共用 order_item_id，判定必须只认 part 行")
                .isFalse();
    }

    @Test
    @DisplayName("没有订单行 / 没有在库行 / 跨租户 ⇒ 不可出库（不把空集说成已入库）")
    void emptyOrForeignOrderIsNotReady() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of());

        FinishedGoodsReadinessService service = service();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of())).isFalse();
        assertThat(service.allPiecesInStock(order(), TENANT + 1, List.of(stock("s1", "i1")))).isFalse();
        assertThat(service.allPiecesInStock(order(), TENANT, List.of(stock("s1", "i1")))).isFalse();
    }

    @Test
    @DisplayName("🔴 守卫三态：订单有商品行 → 全部在库 true / 未全部在库 false；无商品行 → null（不适用）")
    void finishedCurtainReadyIsTriState() {
        when(orderItemMapper.selectList(any())).thenReturn(List.of(item("i1"), item("i2")));
        when(stockMapper.selectInStockByOrder(TENANT, "o1"))
                .thenReturn(List.of(stock("s1", "i1"), stock("s2", "i2")));

        FinishedGoodsReadinessService service = service();
        assertThat(service.finishedCurtainReady(order(), TENANT)).isTrue();

        when(stockMapper.selectInStockByOrder(TENANT, "o1")).thenReturn(List.of(stock("s1", "i1")));
        assertThat(service.finishedCurtainReady(order(), TENANT)).isFalse();

        when(orderItemMapper.selectList(any())).thenReturn(List.of());
        assertThat(service.finishedCurtainReady(order(), TENANT))
                .as("无商品行（无套）⇒ 不走全部成品在库判定").isNull();
    }
}
