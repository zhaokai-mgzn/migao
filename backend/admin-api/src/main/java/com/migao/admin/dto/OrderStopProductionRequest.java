package com.migao.admin.dto;

import lombok.Data;

import java.util.List;

/**
 * 改单后「截停生产流程并重新派单」请求（issue #10418）。
 *
 * <p>{@code revokeOperationIds} = 操作员选择「撤销已报工、需要重新报工」的工序实例 id；
 * 不传/空 = 已报工进度全部继承到新加工单。</p>
 */
@Data
public class OrderStopProductionRequest {

    private List<String> revokeOperationIds;
}
