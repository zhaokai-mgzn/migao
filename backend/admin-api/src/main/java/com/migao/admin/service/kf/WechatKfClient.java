package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestTemplate;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 微信客服服务端 API 客户端（issue #9171）。
 *
 * <p>只做「HTTP + JSON + errcode 判定」，不做 token 缓存、不做重试、不碰业务。
 * 超时：connect 2s / read 8s（与设计 §5.2 的 AI 调用预算对齐）。</p>
 */
@Slf4j
public class WechatKfClient {

    static final String DEFAULT_BASE_URL = "https://qyapi.weixin.qq.com";

    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;
    private final String baseUrl;

    public WechatKfClient() {
        this(defaultRestTemplate(), new ObjectMapper(), DEFAULT_BASE_URL);
    }

    WechatKfClient(RestTemplate restTemplate, ObjectMapper objectMapper, String baseUrl) {
        this.restTemplate = restTemplate;
        this.objectMapper = objectMapper;
        this.baseUrl = baseUrl;
    }

    /** 自建应用换 access_token（第三方应用走 suite_access_token + permanent_code，另行封装）。 */
    public String getAccessToken(String corpId, String corpSecret) {
        String url = baseUrl + "/cgi-bin/gettoken?corpid={corpId}&corpsecret={secret}";
        JsonNode node = get(url, corpId, corpSecret);
        check(node);
        String token = node.path("access_token").asText(null);
        if (token == null || token.isBlank()) {
            throw new KfApiException(-1, "gettoken 未返回 access_token");
        }
        return token;
    }

    /** 顾客基础信息（issue #9574）：微信客服只给昵称/头像，**不返回手机号**。 */
    public record KfCustomer(String externalUserid, String nickname, String avatar) {
    }

    /**
     * 批量取顾客昵称/头像（issue #9574）：{@code /cgi-bin/kf/customer/batchget}。
     *
     * <p>单批 ≤100 由调用方保证；只解析 {@code customer_list}，其余字段忽略。</p>
     */
    public Map<String, KfCustomer> batchGetCustomers(String accessToken, List<String> externalUserids) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("external_userid_list", externalUserids);
        JsonNode node = post(accessToken, "/cgi-bin/kf/customer/batchget", body);
        check(node);
        Map<String, KfCustomer> out = new LinkedHashMap<>();
        for (JsonNode item : node.path("customer_list")) {
            String id = item.path("external_userid").asText(null);
            if (id == null || id.isBlank()) {
                continue;
            }
            out.put(id, new KfCustomer(id,
                    item.path("nickname").asText(null),
                    item.path("avatar").asText(null)));
        }
        return out;
    }

    /** 增量拉取消息；has_more 的循环由调用方负责（空 msg_list 也要推进，见设计 §5）。 */
    public JsonNode syncMsg(String accessToken, String openKfId, String cursor, String token, int limit) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("open_kfid", openKfId);
        if (cursor != null && !cursor.isBlank()) {
            body.put("cursor", cursor);
        }
        if (token != null && !token.isBlank()) {
            body.put("token", token);
        }
        body.put("limit", limit);
        JsonNode node = post(accessToken, "/cgi-bin/kf/sync_msg", body);
        check(node);
        return node;
    }

    /** 发送文本；msgid 是幂等键（≤32B，客服账号内唯一），由调用方生成。 */
    public String sendText(String accessToken, String openKfId, String externalUserId,
                           String content, String msgId) {
        Map<String, Object> text = new LinkedHashMap<>();
        text.put("content", content);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("touser", externalUserId);
        body.put("open_kfid", openKfId);
        body.put("msgid", msgId);
        body.put("msgtype", "text");
        body.put("text", text);
        JsonNode node = post(accessToken, "/cgi-bin/kf/send_msg", body);
        check(node);
        return node.path("msgid").asText(msgId);
    }

    /**
     * 上传**临时素材**取 media_id（issue #9628）：`/cgi-bin/media/upload?type=image`。
     *
     * <p>微信侧限制：图片 ≤10MB、png/jpeg/jpg/gif；media_id 3 天有效（客服消息只认临时素材）。
     * 上传成功才有 media_id，失败一律抛 {@link KfApiException}（带企微 errcode，不猜语义）。</p>
     */
    public String uploadMedia(String accessToken, String type, String filename, String mime, byte[] content) {
        org.springframework.util.LinkedMultiValueMap<String, Object> form =
                new org.springframework.util.LinkedMultiValueMap<>();
        org.springframework.core.io.ByteArrayResource resource =
                new org.springframework.core.io.ByteArrayResource(content) {
                    @Override
                    public String getFilename() {
                        return filename == null || filename.isBlank() ? "upload" : filename;
                    }
                };
        HttpHeaders partHeaders = new HttpHeaders();
        if (mime != null && !mime.isBlank()) {
            try {
                partHeaders.setContentType(MediaType.parseMediaType(mime));
            } catch (RuntimeException ignored) {
                /* 非法 mime 交给微信侧判，不在这里编规则 */
            }
        }
        form.add("media", new HttpEntity<>(resource, partHeaders));
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        String url = baseUrl + "/cgi-bin/media/upload?access_token={token}&type={type}";
        String raw;
        try {
            raw = restTemplate.postForObject(url, new HttpEntity<>(form, headers), String.class,
                    accessToken, type);
        } catch (RuntimeException e) {
            throw new IllegalStateException("上传素材失败: type=" + type + ", err=" + e.getMessage(), e);
        }
        JsonNode node = parse(raw);
        check(node);
        String mediaId = node.path("media_id").asText(null);
        if (mediaId == null || mediaId.isBlank()) {
            throw new KfApiException(-1, "media/upload 未返回 media_id");
        }
        return mediaId;
    }

    /** 发图片消息（issue #9628）：msgtype=image + media_id。 */
    public String sendImage(String accessToken, String openKfId, String externalUserId,
                            String mediaId, String msgId) {
        Map<String, Object> image = new LinkedHashMap<>();
        image.put("media_id", mediaId);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("touser", externalUserId);
        body.put("open_kfid", openKfId);
        body.put("msgid", msgId);
        body.put("msgtype", "image");
        body.put("image", image);
        JsonNode node = post(accessToken, "/cgi-bin/kf/send_msg", body);
        check(node);
        return node.path("msgid").asText(msgId);
    }

    /**
     * 欢迎语（issue #9374）：`enter_session` 事件带的一次性 {@code welcome_code}，必须用
     * `/cgi-bin/kf/send_msg_on_event` 回发 —— 微信客服里「顾客进会话时主动说一句」只有这个口子。
     *
     * <p>🔴 <b>code 20 秒内一次性有效</b>，所以调用方直接发、<b>不进 outbox</b>：入队 / 重试 / 补偿
     * 全是必然失败的重复动作，还会白烧「48 小时内 ≤5 条」的预算。失败由调用方记日志。</p>
     */
    public void sendWelcome(String accessToken, String openKfId, String welcomeCode, String content) {
        if (welcomeCode == null || welcomeCode.isBlank()) {
            throw new IllegalArgumentException("welcome_code 为空，无法发送欢迎语 open_kfid=" + openKfId);
        }
        Map<String, Object> text = new LinkedHashMap<>();
        text.put("content", content);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", welcomeCode);
        body.put("msgtype", "text");
        body.put("text", text);
        check(post(accessToken, "/cgi-bin/kf/send_msg_on_event", body));
    }

    /** 变更会话状态：target 2=接待池 / 3=人工 / 4=结束（1 官方未文档化，MVP 不用）。 */
    public JsonNode transServiceState(String accessToken, String openKfId, String externalUserId, int target) {
        return transServiceState(accessToken, openKfId, externalUserId, target, null);
    }

    /**
     * 变更会话状态（issue #9440）：目标状态 3（由人工接待）时企微要求带 {@code servicer_userid}，
     * 否则报「缺少接待人员」。其它目标状态忽略该参数。
     */
    public JsonNode transServiceState(String accessToken, String openKfId, String externalUserId,
                                      int target, String servicerUserid) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("open_kfid", openKfId);
        body.put("external_userid", externalUserId);
        body.put("service_state", target);
        if (servicerUserid != null && !servicerUserid.isBlank()) {
            body.put("servicer_userid", servicerUserid);
        }
        JsonNode node = post(accessToken, "/cgi-bin/kf/service_state/trans", body);
        check(node);
        return node;
    }

    /**
     * 该客服账号下的**接待人员**列表（issue #9455）：只返回 `status=0`（接待中）的成员 userid。
     *
     * <p>🔴 为什么不是"配一个默认客服"：扫码绑定的是**客服账号**（`open_kfid`），不是某个成员；
     * 该账号下绑定哪些接待人员，企微自己就有真值（本接口）。把它做成配置项 = 让人去手工镜像
     * 一份企微已经有的数据 —— 多一个填错/过期的入口，且从"系统能自己知道"退化成"人必须记得"。</p>
     *
     * <p>会话级真值仍优先：会话上的 `servicer_userid`（企微在人工接待时回填）才是"这段归谁"。</p>
     */
    public List<String> listServicers(String accessToken, String openKfId) {
        // 🔴 契约（企微文档 path 94645「获取接待人员列表」）：**GET**，`open_kfid` 走 **query**。
        // 2026-12-03 线上实测：按 POST + JSON body 调 ⇒ 95000「不合法 open_kfid」⇒
        // `servicerCount` 恒 null、手动接管取接待人员失败（#9539）。客户端测试必须钉住方法 + URL。
        JsonNode node = get(baseUrl + "/cgi-bin/kf/servicer/list?access_token={token}&open_kfid={kfid}",
                accessToken, openKfId);
        check(node);
        List<String> out = new ArrayList<>();
        for (JsonNode item : node.path("servicer_list")) {
            // status: 0 = 接待中，1 = 停止接待（后者正是 95014 的来源，不得选中）
            if (item.path("status").asInt(1) != 0) {
                continue;
            }
            String userid = item.path("userid").asText("");
            if (!userid.isBlank()) {
                out.add(userid);
            }
        }
        return out;
    }

    /**
     * 添加接待人员（企微文档 94646；issue #9555）。
     *
     * <p>🔴 为什么必须由**应用**来加：客服账号一旦「正通过自建应用管理」，企微后台的客服账号详情页
     * 就**禁用**接待人员编辑（弹窗：「无法在此编辑接待人员」）。而池中会话（state=2）只有
     * `2→3→4` 一条出口，`2→3` 又必须有接待人员 ⇒ 应用不主动加人，这段会话**谁也结束不了**
     * （2026-12-03 现场：顾客连发 4 条、商家在企微点结束都无效）。</p>
     *
     * @param userIds 企微通讯录 userid（必须在应用可见范围内）
     */
    /** 添加接待人员（企微文档 94646）。 */
    public void addServicers(String accessToken, String openKfId, List<String> userIds) {
        if (userIds == null || userIds.isEmpty()) {
            throw new IllegalArgumentException("userid_list 为空，无法添加接待人员");
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("open_kfid", openKfId);
        body.put("userid_list", userIds);
        check(post(accessToken, "/cgi-bin/kf/servicer/add", body));
    }

    /**
     * 应用可见范围内的成员（userid + name），用于「绑定接待人员」时选人。
     *
     * <p>自建应用默认可读**可见范围内**的通讯录；越权/未开权限时企微返回 errcode，由 {@link #check} 抛出。</p>
     */
    public List<Map<String, String>> listCorpUsers(String accessToken) {
        String url = baseUrl + "/cgi-bin/user/simplelist?access_token={token}"
                + "&department_id=1&fetch_child=1";
        JsonNode node = get(url, accessToken);
        check(node);
        List<Map<String, String>> out = new ArrayList<>();
        for (JsonNode item : node.path("userlist")) {
            String userid = item.path("userid").asText("");
            if (userid.isBlank()) {
                continue;
            }
            out.add(Map.of("userid", userid, "name", item.path("name").asText("")));
        }
        return out;
    }

    /** 客服账号列表（接入自检：确认 open_kfid 确实属于这个 corp）。 */
    public JsonNode listAccounts(String accessToken) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("offset", 0);
        body.put("limit", 100);
        JsonNode node = post(accessToken, "/cgi-bin/kf/account/list", body);
        check(node);
        return node;
    }

    /** 生成客服账号链接（「一店一码」：scene_param ≤128B；返回 url，前端转二维码）。 */
    public String createContactWay(String accessToken, String openKfId, String sceneParam) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("open_kfid", openKfId);
        if (sceneParam != null && !sceneParam.isBlank()) {
            body.put("scene_param", sceneParam);
        }
        JsonNode node = post(accessToken, "/cgi-bin/kf/add_contact_way", body);
        check(node);
        String url = node.path("url").asText(null);
        if (url == null || url.isBlank()) {
            throw new KfApiException(-1, "add_contact_way 未返回 url");
        }
        return url;
    }

    /** 查询会话状态：0 未处理 / 1 智能助手 / 2 排队 / 3 人工 / 4 结束。 */
    public JsonNode getServiceState(String accessToken, String openKfId, String externalUserId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("open_kfid", openKfId);
        body.put("external_userid", externalUserId);
        JsonNode node = post(accessToken, "/cgi-bin/kf/service_state/get", body);
        check(node);
        return node;
    }

    /**
     * 下载媒体（issue #9200）：`/cgi-bin/media/get` 按 media_id 取二进制。
     *
     * <p>🔴 两条必须分清：**真二进制** 与 **微信的 JSON 错误体**。后者 HTTP 也可能是 200，
     * Content-Type 是 `application/json` —— 当字节直接落盘就会把 `{"errcode":40007}`
     * 存成一张坏图片，而且没有任何东西会红。⇒ 先判 Content-Type，再按 errcode 抛。</p>
     */
    public MediaFile getMedia(String accessToken, String mediaId) {
        if (accessToken == null || accessToken.isBlank()) {
            throw new IllegalArgumentException("access_token 为空");
        }
        if (mediaId == null || mediaId.isBlank()) {
            throw new IllegalArgumentException("media_id 为空");
        }
        String url = baseUrl + "/cgi-bin/media/get?access_token={token}&media_id={mediaId}";
        ResponseEntity<byte[]> resp;
        try {
            resp = restTemplate.exchange(url, HttpMethod.GET, null, byte[].class, accessToken, mediaId);
        } catch (Exception e) {
            throw new IllegalStateException("下载媒体失败: mediaId=" + mediaId, e);
        }
        byte[] body = resp.getBody();
        MediaType contentType = resp.getHeaders().getContentType();
        if (body == null || body.length == 0) {
            throw new KfApiException(-1, "下载媒体返回空响应: mediaId=" + mediaId);
        }
        if (contentType != null && MediaType.APPLICATION_JSON.includes(contentType)) {
            JsonNode err = parse(new String(body, java.nio.charset.StandardCharsets.UTF_8));
            check(err);
            throw new KfApiException(-1, "下载媒体返回 JSON 而非二进制: mediaId=" + mediaId);
        }
        String mime = contentType == null ? "application/octet-stream" : contentType.toString();
        return new MediaFile(body, mime);
    }

    /** 媒体下载结果（字节 + 服务端给的 mime）。 */
    public record MediaFile(byte[] bytes, String mime) {
    }

    private JsonNode get(String url, Object... vars) {
        String raw = restTemplate.getForObject(url, String.class, vars);
        return parse(raw);
    }

    private JsonNode post(String accessToken, String path, Map<String, Object> body) {
        String json;
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            json = objectMapper.writeValueAsString(body);
            String raw = restTemplate.postForObject(baseUrl + path + "?access_token={token}",
                    new HttpEntity<>(json, headers), String.class, accessToken);
            JsonNode node = parse(raw);
            int errcode = node.path("errcode").asInt(0);
            if (errcode != 0) {
                // 🔴 issue #9542：企微的错码往往只说「缺哪个字段」，不说「你发了什么」——
                // 2026-12-03 现场 `40058 missing field open_kfid`，光看错码无法判断是「没带」
                // 「带了空串」还是「带了别的账号的 id」。这里把**实际请求体**（不含 access_token，
                // 只有 open_kfid / external_userid 这类标识）与 errcode 一起落日志，归因一次到位。
                log.warn("[kf-client] {} 被拒 errcode={} args={}",
                        path, errcode, maskArgs(body));
            }
            return node;
        } catch (KfApiException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("调用微信客服接口失败: " + path, e);
        }
    }

    /** 请求体参数摘要：只保留「有哪些键 + 值是否为空 + 值本身」，绝不带 access_token（不在 body 里）。 */
    static String maskArgs(Map<String, Object> body) {
        StringBuilder sb = new StringBuilder("{");
        for (Map.Entry<String, Object> e : body.entrySet()) {
            if (sb.length() > 1) {
                sb.append(", ");
            }
            Object v = e.getValue();
            // 接待人员 userid / 客服账号 id 都是企微侧标识（不是凭据），按原值打印才可归因
            sb.append(e.getKey()).append('=').append(v == null ? "<null>" : v);
        }
        return sb.append('}').toString();
    }

    private JsonNode parse(String raw) {
        try {
            return objectMapper.readTree(raw == null ? "{}" : raw);
        } catch (Exception e) {
            throw new IllegalStateException("微信客服返回非 JSON", e);
        }
    }

    private static void check(JsonNode node) {
        int errcode = node.path("errcode").asInt(0);
        if (errcode != 0) {
            throw new KfApiException(errcode, node.path("errmsg").asText(""));
        }
    }

    private static RestTemplate defaultRestTemplate() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2000);
        factory.setReadTimeout(8000);
        return new RestTemplate(factory);
    }
}
