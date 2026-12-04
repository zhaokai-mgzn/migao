// case_ids: MC-400
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.TableFieldInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfo;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.WaybillOrder;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link WaybillRecordMapper} / {@link WaybillOrder} 契约（issue #9573 P1a）。
 *
 * <p>判据（都能红）：表名 / 主键对齐 V226；运单号 / 状态 / 快照列齐全；查询口径
 * {@code selectActiveByOrder} 是 default 方法（删掉各自写 where ⇒ 判据 3 红）；
 * 实体确实**没有**订单状态列（取号不碰订单）。</p>
 */
@DisplayName("WaybillRecordMapper 运单记录表（issue #9573 P1a）")
class WaybillRecordMapperTest {

    @BeforeAll
    static void initTableInfo() {
        MybatisConfiguration configuration = new MybatisConfiguration();
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(configuration, "");
        TableInfoHelper.initTableInfo(assistant, WaybillOrder.class);
    }

    @Test
    @DisplayName("判据 1：表名 / 主键逐字对齐迁移（V226）")
    void tableNameAndKeyColumn() {
        TableInfo info = TableInfoHelper.getTableInfo(WaybillOrder.class);
        assertThat(info.getTableName()).isEqualTo("waybill_orders");
        assertThat(info.getKeyColumn()).isEqualTo("id");
        assertThat(BaseMapper.class.isAssignableFrom(WaybillRecordMapper.class)).isTrue();
    }

    @Test
    @DisplayName("判据 2：运单号 / 状态 / 发货单 / 快照列全部映射")
    void fieldColumnMapping() {
        TableInfo info = TableInfoHelper.getTableInfo(WaybillOrder.class);
        Map<String, String> columns = info.getFieldList().stream()
                .collect(Collectors.toMap(TableFieldInfo::getProperty, TableFieldInfo::getColumn));

        assertThat(columns)
                .containsEntry("tenantId", "tenant_id")
                .containsEntry("orderId", "order_id")
                .containsEntry("carrierCode", "carrier_code")
                .containsEntry("trackingNo", "tracking_no")
                .containsEntry("status", "status")
                .containsEntry("shipmentId", "shipment_id")
                .containsEntry("requestSnapshot", "request_snapshot")
                .containsEntry("responseSnapshot", "response_snapshot");
        assertThat(columns).doesNotContainKeys("orderStatus", "order_status");
    }

    @Test
    @DisplayName("判据 3：selectActiveByOrder 是 default 方法（活跃运单口径只有一处）")
    void selectActiveByOrderIsADefaultMethod() throws Exception {
        var method = WaybillRecordMapper.class.getMethod("selectActiveByOrder", Long.class, String.class);

        assertThat(method.isDefault()).isTrue();
        assertThat(method.getReturnType()).isEqualTo(WaybillOrder.class);
    }
}
