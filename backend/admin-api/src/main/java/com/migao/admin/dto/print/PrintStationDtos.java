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

    /**
     * 站点级默认出纸映射（issue #10665）：单据类型 × 纸型 → 本打印站的一台打印机。
     *
     * <p>{@code docTarget} 取值与打印任务一致（quotation / sales / processing / labels）；
     * {@code mediaId} 取 admin-web 的 {@code print-media.json}（后端只校验非空长度，不复制介质矩阵）；
     * {@code printerName} 是本打印站上报的 Windows 打印机名。</p>
     */
    public record PrintDefault(String docTarget, String mediaId, String printerName) {
    }

    /** 终端提交的整份默认出纸映射（按 station + docTarget + mediaId 去重，后者覆盖前者）。 */
    public record SavePrintDefaultsRequest(List<PrintDefault> defaults) {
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

    /**
     * 管理端发起打印：把某张单据打到某打印站的某台打印机（无队列：打印站离线 ⇒ 直接 409）。
     *
     * <p>{@code docHeaderId}（V255，issue #10373）= 本次所用的单据抬头；省略 / null ⇒ 打印页按默认抬头回落。</p>
     */
    public record CreateJobRequest(
            Long stationId,
            String printerName,
            String docTarget,
            String orderId,
            String mediaId,
            Long docHeaderId) {
        /** 兼容既有调用方（不指定抬头 ⇒ 用默认抬头）。 */
        public CreateJobRequest(Long stationId, String printerName, String docTarget,
                                String orderId, String mediaId) {
            this(stationId, printerName, docTarget, orderId, mediaId, null);
        }
    }

    /**
     * 本机直打（issue #10157）：生成一次性打印页，不绑定打印站 ——
     * 由这台电脑上运行着的终端本机服务加载该 URL 出纸（不需要配对）。
     *
     * <p>{@code docHeaderId}（V255，issue #10373）= 本次所用的单据抬头；省略 / null ⇒ 打印页按默认抬头回落。</p>
     */
    public record CreateLocalPrintPageRequest(
            String printerName,
            String docTarget,
            String orderId,
            String mediaId,
            Long docHeaderId) {
        /** 兼容既有调用方（不指定抬头 ⇒ 用默认抬头）。 */
        public CreateLocalPrintPageRequest(String printerName, String docTarget,
                                           String orderId, String mediaId) {
            this(printerName, docTarget, orderId, mediaId, null);
        }
    }

    /** 本机直打的一次性打印页 URL + 过期时间。 */
    public record LocalPrintPageResponse(String url, OffsetDateTime expiresAt) {
    }

    /** 打印任务读面。 */
    public record PrintStationJobView(
            Long id,
            Long stationId,
            String printerName,
            String docTarget,
            String orderId,
            String mediaId,
            String status,
            String errorMessage,
            OffsetDateTime createdAt,
            OffsetDateTime dispatchedAt,
            OffsetDateTime printingAt,
            OffsetDateTime finishedAt) {
    }

    /** 打印站回报任务进度（printing / succeeded / failed）。 */
    public record AgentJobResultRequest(String status, String error) {
    }

    /**
     * 打印页 token 换到的单据描述（打印页据此渲染）。
     *
     * <p>{@code accessToken} 是给**发起打印的那个人**签发的 300 秒短时效会话：打印页用它在
     * 打印站的隐藏浏览器里读同一批订单读面（订单详情 / 发货 / 工序 / 加工单），拿完就过期。
     * 拿不到（用户已删）⇒ {@code null}（打印页显示失败原因，不白屏）。</p>
     */
    public record PrintPageInfo(
            Long jobId,
            String docTarget,
            String orderId,
            String mediaId,
            String printerName,
            String accessToken,
            Long docHeaderId) {
        /** 兼容既有调用方（没有抬头 id ⇒ 打印页按默认抬头回落）。 */
        public PrintPageInfo(Long jobId, String docTarget, String orderId, String mediaId,
                             String printerName, String accessToken) {
            this(jobId, docTarget, orderId, mediaId, printerName, accessToken, null);
        }
    }
}
