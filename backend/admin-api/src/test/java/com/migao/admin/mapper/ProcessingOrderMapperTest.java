// case_ids: PG-001, PG-005, PG-008, PG-018, PG-019, PG-063

package com.migao.admin.mapper;

import com.migao.admin.entity.ProcessingOrder;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.time.OffsetDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ProcessingOrderMapper 自定义 SQL 验证测试（issue #3340）
 * 验证：显式租户参数（tenant_id = #{tenantId}，fail-closed 双保险）、活跃/完成态过滤语义正确、
 * 生产完工的唯一写路径（markCompletedIfActive，issue #4117）不被改回「订单侧直写状态」。
 */
@DisplayName("ProcessingOrderMapper SQL 验证")
class ProcessingOrderMapperTest {

    @Test
    @DisplayName("insertIgnoreProcessingNoConflict — 建单即写的 order_kind 不能漏（issue #10528）")
    void insertIgnoreProcessingNoConflict_includesOrderKind() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod(
                "insertIgnoreProcessingNoConflict", ProcessingOrder.class, String.class);
        Insert insert = method.getAnnotation(Insert.class);
        assertThat(insert).isNotNull();
        String sql = String.join(" ", insert.value());
        assertThat(sql).contains("order_kind");
        assertThat(sql).contains("#{o.orderKind,jdbcType=VARCHAR}");
    }

    @Test
    @DisplayName("所有 processing_orders 自定义 INSERT 都覆盖 order_kind（类级守卫，issue #10528）")
    void allCustomProcessingOrderInsertsIncludeOrderKind() {
        for (Method method : ProcessingOrderMapper.class.getDeclaredMethods()) {
            Insert insert = method.getAnnotation(Insert.class);
            if (insert == null) continue;
            String sql = String.join(" ", insert.value()).replaceAll("\\s+", " ").trim();
            if (!sql.startsWith("INSERT INTO processing_orders")) continue;
            assertThat(sql)
                    .as("自定义 INSERT %s 漏了建单即写的 order_kind ⇒ 卖布单落库会被 DB 默认值吞成 processing", method.getName())
                    .contains("order_kind");
        }
    }

    @Test
    @DisplayName("selectActiveByOrderId — 活跃态过滤 + 显式租户参数")
    void selectActiveByOrderId_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod("selectActiveByOrderId", String.class, Long.class);
        Select select = method.getAnnotation(Select.class);
        assertThat(select).isNotNull();
        String sql = String.join(" ", select.value());
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("status IN ('generated','issued','in_processing','completed','outbound_completed')");
        assertThat(sql).contains("deleted = 0");
        assertThat(sql).contains("LIMIT 1");
    }

    @Test
    @DisplayName("countCompletedByOrderId — 仅统计 completed")
    void countCompletedByOrderId_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod("countCompletedByOrderId", String.class, Long.class);
        Select select = method.getAnnotation(Select.class);
        assertThat(select).isNotNull();
        String sql = String.join(" ", select.value());
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("status = 'completed'");
        assertThat(sql).contains("deleted = 0");
    }

    @Test
    @DisplayName("selectByKeyword — 加工单号/订单号/UUID 三路解析")
    void selectByKeyword_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod("selectByKeyword", String.class, Long.class);
        Select select = method.getAnnotation(Select.class);
        assertThat(select).isNotNull();
        String sql = String.join(" ", select.value());
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("LEFT JOIN orders o ON po.order_id = o.id");
        assertThat(sql).contains("po.processing_order_no");
        assertThat(sql).contains("o.order_no");
        assertThat(sql).contains("LIMIT 10");
    }

    @Test
    @DisplayName("markCompletedIfActive — 只置**加工单** completed（活跃集 + 显式租户参数 + 首次完工时间不覆盖）")
    void markCompletedIfActive_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod(
                "markCompletedIfActive", String.class, Long.class, OffsetDateTime.class);
        Update update = method.getAnnotation(Update.class);
        assertThat(update).isNotNull();
        String sql = String.join(" ", update.value());
        // 写的是 processing_orders（**不是** orders：订单状态机是唯一真相源，生产侧不得直写订单状态）
        assertThat(sql).startsWith("UPDATE processing_orders");
        assertThat(sql).contains("SET status = 'completed'");
        assertThat(sql).contains("completed_at = COALESCE(completed_at, #{completedAt})");
        // 与 selectActiveByOrderId 同活跃集：并发取消的加工单不会被复活；已是 completed 时幂等
        assertThat(sql).contains("status IN ('generated','issued','in_processing','completed')");
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("deleted = 0");
    }

    @Test
    @DisplayName("markOutboundCompletedByOrderId — 出库完成终态（按订单、CAS 谓词、写时刻、不复活取消单）")
    void markOutboundCompletedByOrderId_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod(
                "markOutboundCompletedByOrderId", String.class, Long.class, OffsetDateTime.class);
        Update update = method.getAnnotation(Update.class);
        assertThat(update).isNotNull();
        String sql = String.join(" ", update.value());
        assertThat(sql).startsWith("UPDATE processing_orders");
        assertThat(sql).contains("SET status = 'outbound_completed'");
        assertThat(sql).contains("outbound_completed_at = COALESCE(outbound_completed_at, #{now})");
        assertThat(sql).contains("WHERE tenant_id = #{tenantId} AND order_id = #{orderId} AND deleted = 0");
        assertThat(sql).contains("status IN ('generated','issued','in_processing','completed')");
    }

    @Test
    @DisplayName("incrementPrintCount — print_count 原子自增（SQL 内 +1，不读改写；租户/软删守卫）")
    void incrementPrintCount_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod(
                "incrementPrintCount", String.class, Long.class, OffsetDateTime.class);
        Update update = method.getAnnotation(Update.class);
        assertThat(update).isNotNull();
        String sql = String.join(" ", update.value());
        assertThat(sql).startsWith("UPDATE processing_orders");
        // 原子自增（并发多标签页打印不丢计数）：COALESCE 兜住历史 NULL 值
        assertThat(sql).contains("SET print_count = COALESCE(print_count, 0) + 1");
        assertThat(sql).doesNotContain("print_count = #{");
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("deleted = 0");
    }

    @Test
    @DisplayName("revokeQrToken — qr_token 置 NULL（旧码立即失效）+ 租户/软删守卫")
    void revokeQrToken_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod(
                "revokeQrToken", String.class, Long.class, OffsetDateTime.class);
        Update update = method.getAnnotation(Update.class);
        assertThat(update).isNotNull();
        String sql = String.join(" ", update.value());
        assertThat(sql).startsWith("UPDATE processing_orders");
        assertThat(sql).contains("SET qr_token = NULL");
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("deleted = 0");
    }

    @Test
    @DisplayName("markInProcessingIfFrom — 首工序报满的**唯一**写路径（#4695/D13）：起始态是 SQL 谓词 ⇒ 并发/重复只转一次")
    void markInProcessingIfFrom_sqlShape() throws Exception {
        Method method = ProcessingOrderMapper.class.getMethod(
                "markInProcessingIfFrom", String.class, Long.class, String.class, OffsetDateTime.class);
        Update update = method.getAnnotation(Update.class);
        assertThat(update).isNotNull();
        String sql = String.join(" ", update.value());
        // 写的是 processing_orders（**不是** orders：订单状态机是唯一真相源，生产侧不得直写订单状态）
        assertThat(sql).startsWith("UPDATE processing_orders");
        assertThat(sql).contains("SET status = 'in_processing'");
        // 🔴 唯一闸门：谓词取「状态机授权过的那个起始态」——
        //    没有它就是一个裸 UPDATE（并发双转 / 从 generated 直达 / 复活 cancelled 全部放行）
        assertThat(sql).contains("AND status = #{fromStatus}");
        // 首次开工时刻不覆盖（与 markCompletedIfActive 同款幂等写法）
        assertThat(sql).contains("in_processing_at = COALESCE(in_processing_at, #{inProcessingAt})");
        assertThat(sql).contains("tenant_id = #{tenantId}");
        assertThat(sql).contains("deleted = 0");
    }
}
