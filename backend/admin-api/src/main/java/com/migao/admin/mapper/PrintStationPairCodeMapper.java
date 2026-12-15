package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.PrintStationPairCode;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 打印站配对码（V237，issue #9871）。对应表：{@code print_station_pair_codes}。
 *
 * <p>两条手写 SQL 都 {@code @InterceptorIgnore(tenantLine = "true")}：配对码是<b>跨租户全局唯一</b>的
 * 一次性凭据，打印站兑换时**还没有租户上下文</b>（租户只从码行里读，不从请求参数取）。</p>
 */
@Mapper
public interface PrintStationPairCodeMapper extends BaseMapper<PrintStationPairCode> {

    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT id, tenant_id, code, expires_at, used_at, created_by, created_at "
            + "FROM print_station_pair_codes WHERE code = #{code}")
    PrintStationPairCode selectByCode(@Param("code") String code);

    /**
     * 原子兑换：只有「未用 + 未过期」的那一行会被置 {@code used_at}。
     *
     * @return 受影响行数（1 = 本次兑换成功；0 = 码不存在/已用/已过期 —— 并发兑换只有一方拿到 1）
     */
    @InterceptorIgnore(tenantLine = "true")
    @Update("UPDATE print_station_pair_codes SET used_at = NOW() "
            + "WHERE code = #{code} AND used_at IS NULL AND expires_at > NOW()")
    int consume(@Param("code") String code);
}
