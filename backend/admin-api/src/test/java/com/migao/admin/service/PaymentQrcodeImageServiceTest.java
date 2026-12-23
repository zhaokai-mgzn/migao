// case_ids: UI-135
package com.migao.admin.service;

import com.migao.admin.config.OssConfig;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/**
 * 收款码内联服务（issue #10169）：只有本仓 OSS 域的 https 图会被取成 data URL；
 * 非可信域 / 非图片 / 取不到一律 null（调用方保留原 URL，不报错）。
 */
class PaymentQrcodeImageServiceTest {

    private OssConfig ossConfig;
    private RestTemplate restTemplate;
    private MockRestServiceServer server;
    private PaymentQrcodeImageService service;

    @BeforeEach
    void setUp() {
        ossConfig = new OssConfig();
        ossConfig.setEndpoint("oss-cn-hangzhou.aliyuncs.com");
        ossConfig.setUrlPrefix("https://cdn.example.com/");
        restTemplate = new RestTemplate();
        server = MockRestServiceServer.createServer(restTemplate);
        service = new PaymentQrcodeImageService(ossConfig, restTemplate);
    }

    @Test
    @DisplayName("阿里云 OSS 域 https 图 ⇒ data URL（字节原样、mime 取响应）")
    void inlinesTrustedOssImage() {
        byte[] png = new byte[]{(byte) 0x89, 0x50, 0x4e, 0x47};
        server.expect(requestTo("https://bucket.oss-cn-hangzhou.aliyuncs.com/qr.png"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(png, MediaType.IMAGE_PNG));

        String dataUrl = service.dataUrl("https://bucket.oss-cn-hangzhou.aliyuncs.com/qr.png");

        assertThat(dataUrl).isEqualTo("data:image/png;base64," + Base64.getEncoder().encodeToString(png));
        server.verify();
    }

    @Test
    @DisplayName("配置的 CDN 前缀域 ⇒ 也允许内联（OSS_URL_PREFIX 是自定义域时）")
    void inlinesConfiguredCdnHost() {
        byte[] jpg = new byte[]{1, 2, 3};
        server.expect(requestTo("https://cdn.example.com/pay/qr.jpg"))
                .andRespond(withSuccess(jpg, MediaType.IMAGE_JPEG));

        assertThat(service.dataUrl("https://cdn.example.com/pay/qr.jpg"))
                .isEqualTo("data:image/jpeg;base64," + Base64.getEncoder().encodeToString(jpg));
        server.verify();
    }

    @Test
    @DisplayName("非可信域 / 非 https ⇒ null，一次请求都不发（不发 SSRF）")
    void rejectsUntrustedHostWithoutRequest() {
        assertThat(service.dataUrl("https://evil.example.com/qr.png")).isNull();
        assertThat(service.dataUrl("http://bucket.oss-cn-hangzhou.aliyuncs.com/qr.png")).isNull();
        assertThat(service.dataUrl("http://169.254.169.254/latest/meta-data/")).isNull();
        // 别的阿里云 OSS 桶也不行（不是本仓 endpoint / url-prefix ⇒ 不发请求）
        assertThat(service.dataUrl("https://other-bucket.oss-cn-shanghai.aliyuncs.com/qr.png")).isNull();
        server.verify();
    }

    @Test
    @DisplayName("响应不是图片 / 空地址 / 非法 URI ⇒ null（不把非图数据塞进 data URL）")
    void returnsNullForNonImageOrInvalidUrl() {
        server.expect(requestTo("https://bucket.oss-cn-hangzhou.aliyuncs.com/qr.png"))
                .andRespond(withSuccess("not an image", MediaType.TEXT_PLAIN));
        assertThat(service.dataUrl("https://bucket.oss-cn-hangzhou.aliyuncs.com/qr.png")).isNull();
        assertThat(service.dataUrl("")).isNull();
        assertThat(service.dataUrl("not a uri")).isNull();
        server.verify();
    }
}
