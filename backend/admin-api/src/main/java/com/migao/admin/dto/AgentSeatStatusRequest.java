package com.migao.admin.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/** 坐席值班状态变更请求（issue #9567）：online / busy / offline。 */
@Data
public class AgentSeatStatusRequest {

    @NotBlank(message = "状态不能为空")
    private String status;
}