package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.PrintStation;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;

/**
 * 打印站（V239，issue #9871）。对应表：{@code print_stations}。
 */
@Mapper
public interface PrintStationMapper extends BaseMapper<PrintStation> {

    /**
     * 按设备 token 哈希查活着的打印站（认证入口，**没有租户上下文** ⇒ 跳过租户插件，
     * 靠全局唯一的 {@code token_hash} 定位）。
     *
     * <p>手写 {@code @Select} 必须显式绑 autoResultMap：{@code printers} 是 JSONB（JacksonTypeHandler），
     * 不绑处理器时列会落成 JSON 字符串（issue #3340 / #4865 同根因；判据 =
     * {@code JacksonTypeHandlerMappingGuardTest}）。</p>
     */
    @ResultMap("mybatis-plus_PrintStation")
    @InterceptorIgnore(tenantLine = "true")
    @Select("SELECT id, tenant_id, name, token_hash, platform, agent_version, printers, print_defaults, last_seen_at, "
            + "created_by, created_at, updated_at, revoked_at, deleted "
            + "FROM print_stations WHERE token_hash = #{tokenHash} AND deleted = 0 AND revoked_at IS NULL")
    PrintStation selectActiveByTokenHash(@Param("tokenHash") String tokenHash);
}
