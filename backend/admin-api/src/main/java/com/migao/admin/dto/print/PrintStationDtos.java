package com.migao.admin.dto.print;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 生意管家打印站（issue #9871）的请求/读数 DTO。
 */
public final class PrintStationDtos {

    private PrintStationDtos() {
    }

    /** 打印站配对请求（agent → server；凭一次性配对码，无需商家登录）。 */
    public record PairRequest(String code, String name, String platform, String version) {
    }

    /** 一台本机 Windows 打印机（名字 = 系统里的打印机名，打印时原样回传）。 */
    public record PrinterInfo(String name, Boolean isDefault) {
    }

    /** 打印站上报本机打印机清单。 */
    public record ReportPrintersRequest(List<PrinterInfo> printers, String version) {
    }

    /** 管理端生成的一次性配对码。 */
    public record PairCodeResponse(String code, OffsetDateTime expiresAt) {
    }

    /** 配对成功：设备 id + 长期设备 token（明文**只返回这一次**）。 */
    public record PairResponse(Long stationId, String token) {
    }

    /** 管理端读面：打印站 + 在线态（SSE 连接在不在）。 */
    public record PrintStationView(
            Long id,
            String name,
            String platform,
            String agentVersion,
            List<PrinterInfo> printers,
            boolean online,
            OffsetDateTime lastSeenAt,
            OffsetDateTime createdAt) {
    }
}
