package com.migao.admin.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.print.PrintStationDtos.AgentJobResultRequest;
import com.migao.admin.dto.print.PrintStationDtos.PairRequest;
import com.migao.admin.dto.print.PrintStationDtos.PairResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrintDefault;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationJobView;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.dto.print.PrintStationDtos.ReportPrintersRequest;
import com.migao.admin.dto.print.PrintStationDtos.SavePrintDefaultsRequest;
import com.migao.admin.entity.PrintStation;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.service.PrintStationChannel;
import com.migao.admin.service.PrintStationJobService;
import com.migao.admin.service.PrintStationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;
import java.util.Map;

/**
 * 生意管家打印站 · 打印站面（issue #9871；由独立客户端 migao-print-station 调用）。
 *
 * <p><b>不走商家 JWT</b>（{@code SecurityConfig} 里这三条路径 permitAll，认证在端点内）：</p>
 * <ul>
 *   <li>{@code POST /api/print-stations/pair} —— 一次性配对码换长期设备 token（明文只回这一次）</li>
 *   <li>{@code PUT  /api/print-stations/agent/printers} —— 上报本机打印机清单（凭设备 token）</li>
 *   <li>{@code GET  /api/print-stations/agent/stream} —— SSE 长连接（凭设备 token）；服务器沿它推任务</li>
 *   <li>{@code POST /api/print-stations/agent/jobs/{jobId}/result} —— 回报任务进度（printing / succeeded / failed）</li>
 *   <li>{@code GET/PUT /api/print-stations/agent/defaults} —— 读写本站点默认出纸映射（issue #10665）</li>
 * </ul>
 *
 * <p>设备 token 走 {@code X-Print-Station-Token} 头（不放在 URL 里：URL 会进访问日志）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/print-stations")
@RequiredArgsConstructor
public class PrintStationAgentController {

    private static final String TOKEN_HEADER = "X-Print-Station-Token";

    private final PrintStationService printStationService;
    private final PrintStationJobService printStationJobService;
    private final PrintStationChannel printStationChannel;
    private final ObjectMapper objectMapper;

    @PostMapping("/pair")
    public ApiResponse<PairResponse> pair(@RequestBody(required = false) PairRequest request) {
        return ApiResponse.success(printStationService.pair(request));
    }

    @PutMapping("/agent/printers")
    public ApiResponse<PrintStationView> reportPrinters(
            @RequestHeader(value = TOKEN_HEADER, required = false) String token,
            @RequestBody(required = false) ReportPrintersRequest request) {
        PrintStation station = requireStation(token);
        return ApiResponse.success(printStationService.reportPrinters(station, request));
    }

    @GetMapping("/agent/defaults")
    public ApiResponse<List<PrintDefault>> defaults(
            @RequestHeader(value = TOKEN_HEADER, required = false) String token) {
        PrintStation station = requireStation(token);
        return ApiResponse.success(printStationService.defaultsForStation(station));
    }

    @PutMapping("/agent/defaults")
    public ApiResponse<List<PrintDefault>> saveDefaults(
            @RequestHeader(value = TOKEN_HEADER, required = false) String token,
            @RequestBody(required = false) SavePrintDefaultsRequest request) {
        PrintStation station = requireStation(token);
        return ApiResponse.success(printStationService.saveDefaults(station, request));
    }

    @GetMapping("/agent/stream")
    public SseEmitter stream(@RequestHeader(value = TOKEN_HEADER, required = false) String token) {
        PrintStation station = requireStation(token);
        SseEmitter emitter = new SseEmitter(0L);
        PrintStationChannel.Connection connection = (event, payload) -> {
            try {
                emitter.send(SseEmitter.event()
                        .name(event)
                        .data(payload, MediaType.APPLICATION_JSON));
            } catch (Exception e) {
                throw new IllegalStateException("打印站 SSE 连接已断开", e);
            }
        };
        printStationChannel.register(station.getId(), connection);
        emitter.onCompletion(() -> printStationChannel.unregister(station.getId(), connection));
        emitter.onTimeout(() -> printStationChannel.unregister(station.getId(), connection));
        emitter.onError(e -> printStationChannel.unregister(station.getId(), connection));
        printStationService.touch(station.getTenantId(), station.getId());
        try {
            connection.send("connected", Map.of("stationId", station.getId()));
        } catch (RuntimeException e) {
            printStationChannel.unregister(station.getId(), connection);
            throw new BusinessException("PRINT_STATION_STREAM_FAILED", "打印站连接建立失败，请重试", 503);
        }
        return emitter;
    }

    @PostMapping("/agent/jobs/{jobId}/result")
    public ApiResponse<PrintStationJobView> reportJobResult(
            @RequestHeader(value = TOKEN_HEADER, required = false) String token,
            @PathVariable("jobId") Long jobId,
            @RequestBody(required = false) AgentJobResultRequest request) {
        PrintStation station = requireStation(token);
        return ApiResponse.success(printStationJobService.reportResult(station, jobId, request));
    }

    private PrintStation requireStation(String token) {
        PrintStation station = printStationService.authenticate(token);
        if (station == null) {
            throw new BusinessException("PRINT_STATION_UNAUTHORIZED", "打印站凭证无效，请重新配对", 401);
        }
        return station;
    }
}
