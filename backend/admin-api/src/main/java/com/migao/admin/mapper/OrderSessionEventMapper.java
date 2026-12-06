package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.OrderSessionEvent;
import org.apache.ibatis.annotations.Mapper;

/**
 * 订单会话事件 mapper（V230，issue #9710，父单 #9682）。
 *
 * <p>写入方 = {@code OrderSessionEventService}（REQUIRES_NEW，best-effort）；
 * 读取方 = 会话阶段列表的 lateral 子查询（按 {@code tenant_id + session_id} 现取最新一条）。</p>
 */
@Mapper
public interface OrderSessionEventMapper extends BaseMapper<OrderSessionEvent> {
}
