package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/** 流水动作结果（issue #10479）。 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class StatementActionResponse {
    private String message;
}
