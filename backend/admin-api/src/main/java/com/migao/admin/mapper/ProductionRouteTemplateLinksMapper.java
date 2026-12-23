package com.migao.admin.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/**
 * 路线模板结构化子表（V253，issue #10207）的读写语句：
 * {@code production_route_template_operations} / {@code production_route_template_positions}。
 * 路线是**无序集合**，无 seq/priority 列；写入用 ON CONFLICT DO NOTHING（幂等）。
 */
@Mapper
public interface ProductionRouteTemplateLinksMapper {

    @Select("SELECT operation_id FROM production_route_template_operations "
            + "WHERE tenant_id = #{tenantId} AND route_id = #{routeId} ORDER BY operation_id")
    List<String> selectOperationIdsByRoute(@Param("tenantId") Long tenantId,
                                           @Param("routeId") String routeId);

    @Select("SELECT position FROM production_route_template_positions "
            + "WHERE tenant_id = #{tenantId} AND route_id = #{routeId} ORDER BY position")
    List<String> selectPositionsByRoute(@Param("tenantId") Long tenantId,
                                        @Param("routeId") String routeId);

    @Insert("INSERT INTO production_route_template_operations (tenant_id, route_id, operation_id) "
            + "VALUES (#{tenantId}, #{routeId}, #{operationId}) "
            + "ON CONFLICT (route_id, operation_id) DO NOTHING")
    int insertOperationIgnoreConflict(@Param("tenantId") Long tenantId,
                                      @Param("routeId") String routeId,
                                      @Param("operationId") String operationId);

    @Insert("INSERT INTO production_route_template_positions (tenant_id, route_id, position) "
            + "VALUES (#{tenantId}, #{routeId}, #{position}) "
            + "ON CONFLICT (route_id, position) DO NOTHING")
    int insertPositionIgnoreConflict(@Param("tenantId") Long tenantId,
                                     @Param("routeId") String routeId,
                                     @Param("position") String position);

    @Delete("DELETE FROM production_route_template_operations "
            + "WHERE tenant_id = #{tenantId} AND route_id = #{routeId}")
    int deleteOperationsByRoute(@Param("tenantId") Long tenantId, @Param("routeId") String routeId);

    @Delete("DELETE FROM production_route_template_positions "
            + "WHERE tenant_id = #{tenantId} AND route_id = #{routeId}")
    int deletePositionsByRoute(@Param("tenantId") Long tenantId, @Param("routeId") String routeId);
}
