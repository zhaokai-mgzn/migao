package com.migao.admin.controller;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrintPageInfo;
import com.migao.admin.service.PrintStationJobService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 打印页入口（issue #9871）：{@code GET /api/print/pages/{token}} —— 打印站内嵌 WebView2 打开
 * 打印页时用**一次性、短时效**的 token 换这张单据的描述（单据位 / 订单 / 纸型 / 目标打印机）。
 *
 * <p><b>公开路径</b>（{@code SecurityConfig} permitAll）：打印站没有商家登录态，凭据就是这个 token；
 * 它只回单据描述，**不回业务数据**（订单内容由打印页在下一步按同一规则取）。token 只存哈希、
 * 10 分钟过期、用一次即焚（{@code consumePrintToken} 原子消费）。</p>
 */
@RestController
@RequestMapping("/api/print/pages")
@RequiredArgsConstructor
public class PrintPageController {

    private final PrintStationJobService printStationJobService;

    @GetMapping("/{token}")
    public ApiResponse<PrintPageInfo> resolve(@PathVariable("token") String token) {
        return ApiResponse.success(printStationJobService.resolvePrintPage(token));
    }
}
