// case_ids: KF-038
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 指标聚合 SQL 的**形态判据**（issue #9376）—— 不需要 PG，能在任何机器上跑。
 *
 * <p>与 {@code KfStatsAggregationRealDbTest}（真库、判行为）互补：这里判「每个语句都长成该有的样子」，
 * 真库判「它真的算对了」。两者都要：真库跑不了的环境（缺 PG）里，本条仍能拦住**漏掉租户谓词**这类
 * 最贵的一类错误 —— 而这种 SQL 在页面上只表现为「比率看着有点怪」，不会有任何东西变红。</p>
 */
class KfStatsMapperTest {

    private static String sql(String name, Class<?>... params) throws Exception {
        Method m = KfStatsMapper.class.getMethod(name, params);
        return String.join(" ", m.getAnnotation(Select.class).value());
    }

    @Test
    @DisplayName("🔴 类级：KfStatsMapper 的**每一条** @Select 都显式带 tenant_id（漏一条即红）")
    void everySelectCarriesTenantPredicate() {
        List<Method> selects = Arrays.stream(KfStatsMapper.class.getDeclaredMethods())
                .filter(m -> m.getAnnotation(Select.class) != null)
                .toList();

        assertThat(selects).as("本判据必须覆盖全部聚合语句（新增语句不许绕开这条）").hasSize(6);
        for (Method m : selects) {
            String sql = String.join(" ", m.getAnnotation(Select.class).value());
            assertThat(sql)
                    .as("%s 的 SQL 必须显式带 tenant_id（指标是聚合读数，漏谓词 = 把别家商家的会话算进本家）",
                            m.getName())
                    .contains("tenant_id = #{tenantId}");
            assertThat(m.getAnnotation(InterceptorIgnore.class))
                    .as("%s 需要 tenantLine 豁免（租户谓词是显式写的，不靠拦截器改写）", m.getName())
                    .isNotNull();
            assertThat(m.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
        }
    }

    @Test
    @DisplayName("人工介入数 = 去重会话数，且排除软删行（这就是「无人工介入」的补集）")
    void humanSessionsIsDistinctAndNotDeleted() throws Exception {
        String sql = sql("countHumanSessions", Long.class, java.time.OffsetDateTime.class);
        assertThat(sql).contains("COUNT(DISTINCT a.ai_session_id)")
                .contains("JOIN kf_session_remote r ON r.session_id = a.ai_session_id")
                .contains("COALESCE(a.deleted, 0) = 0");
    }

    @Test
    @DisplayName("平均首响：只取 accepted、只算 ≥0 的样本（负样本会把均值拉低甚至变负）")
    void firstResponseOnlyAcceptedNonNegative() throws Exception {
        String sql = sql("avgFirstResponseSeconds", Long.class, java.time.OffsetDateTime.class);
        assertThat(sql).contains("status = 'accepted'")
                .contains("EXTRACT(EPOCH FROM (MIN(o.created_at) - r.created_at))")
                .contains("first_response_seconds >= 0");
    }

    @Test
    @DisplayName("发送失败只看 failed；原因分布按 reason 分组 + 空原因归「未记录」+ Top N")
    void failuresAndReasonsShape() throws Exception {
        String failures = sql("countSendFailures", Long.class, java.time.OffsetDateTime.class);
        assertThat(failures).contains("status = 'failed'");

        String reasons = sql("selectHandoffReasons", Long.class, java.time.OffsetDateTime.class, int.class);
        assertThat(reasons).contains("COALESCE(NULLIF(a.reason, ''), '未记录')")
                .contains("GROUP BY")
                .contains("ORDER BY COUNT(*) DESC")
                .contains("LIMIT #{limit}");
    }
}