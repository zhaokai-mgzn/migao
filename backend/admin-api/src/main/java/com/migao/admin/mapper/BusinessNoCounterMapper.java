package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 业务单号当日序号计数器（V262 / issue #10466）。
 *
 * <p>一条语句完成「取下一个序号」：{@code INSERT ... ON CONFLICT DO UPDATE ... RETURNING}，
 * 跨实例 / 重启安全，不需要进程内状态。</p>
 *
 * <p>🔴 表在租户拦截面内（有 tenant_id 列），但取号 SQL 自己带 {@code tenant_id} 参数
 * （全局单号 = 0），故手写 SQL 显式 {@code @InterceptorIgnore} —— 避免拦截器再拼一遍谓词。</p>
 */
@Mapper
public interface BusinessNoCounterMapper {

    @InterceptorIgnore(tenantLine = "true")
    @Options(flushCache = Options.FlushCachePolicy.TRUE, useCache = false)
    @Select("WITH upserted AS ("
            + "INSERT INTO business_no_counters (tenant_id, bucket, next_val) "
            + "VALUES (#{tenantId}, #{bucket}, 1) "
            + "ON CONFLICT (tenant_id, bucket) DO UPDATE "
            + "SET next_val = business_no_counters.next_val + 1 "
            + "RETURNING next_val) "
            + "SELECT next_val FROM upserted")
    Long nextVal(@Param("tenantId") Long tenantId, @Param("bucket") String bucket);
}
