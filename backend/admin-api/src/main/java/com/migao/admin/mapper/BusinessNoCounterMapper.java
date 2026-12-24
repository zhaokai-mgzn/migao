package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 业务单号当日序号计数器（V261 / issue #10466）。
 *
 * <p>一条语句完成「取下一个序号」：{@code INSERT ... ON CONFLICT DO UPDATE ... RETURNING}，
 * 跨实例 / 重启安全，不需要进程内状态。</p>
 *
 * <p>🔴 表无 tenant_id（桶里已带租户），故手写 SQL 显式 {@code @InterceptorIgnore}。</p>
 */
@Mapper
public interface BusinessNoCounterMapper {

    @InterceptorIgnore(tenantLine = "true")
    @Options(flushCache = Options.FlushCachePolicy.TRUE, useCache = false)
    @Select("WITH upserted AS ("
            + "INSERT INTO business_no_counters (bucket, next_val) VALUES (#{bucket}, 1) "
            + "ON CONFLICT (bucket) DO UPDATE SET next_val = business_no_counters.next_val + 1 "
            + "RETURNING next_val) "
            + "SELECT next_val FROM upserted")
    Long nextVal(@Param("bucket") String bucket);
}
