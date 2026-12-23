package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.PrintStationJob;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 打印站任务（V240，issue #9871）。对应表：{@code print_station_jobs}。
 */
@Mapper
public interface PrintStationJobMapper extends BaseMapper<PrintStationJob> {

    /**
     * 按打印页 token 哈希查任务（打印页入口**没有租户上下文** ⇒ 跳过租户插件，
     * 靠全局唯一的 {@code print_token_hash} 定位）。
     */
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT id, tenant_id, station_id, printer_name, doc_target, order_id, media_id, "
            + "print_token_hash, print_token_expires_at, print_token_used_at, status, error_message, "
            + "created_by, created_at, dispatched_at, printing_at, finished_at, deleted "
            + "FROM print_station_jobs WHERE print_token_hash = #{tokenHash} AND deleted = 0")
    PrintStationJob selectByTokenHash(@Param("tokenHash") String tokenHash);

    /**
     * 原子消费打印页 token：只有「未用 + 未过期」的那一行会被置 {@code print_token_used_at}。
     *
     * @return 受影响行数（1 = 本次消费成功；0 = 已用/已过期 —— 并发打同一个链接只有一方拿到 1）
     */
    @InterceptorIgnore(tenantLine = "true")
    @Update("UPDATE print_station_jobs SET print_token_used_at = NOW() "
            + "WHERE print_token_hash = #{tokenHash} AND print_token_used_at IS NULL "
            + "AND print_token_expires_at > NOW() AND deleted = 0")
    int consumePrintToken(@Param("tokenHash") String tokenHash);
}
