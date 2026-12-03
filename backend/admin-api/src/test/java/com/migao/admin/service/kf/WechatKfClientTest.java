// case_ids: KF-003
package com.migao.admin.service.kf;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class WechatKfClientTest {

    private static final String BASE = "https://qyapi.weixin.qq.com";

    @Test
    @DisplayName("接待人员列表：只取 status=0（接待中），跳过停止接待的成员（issue #9455）")
    void listServicersFiltersStoppedMembers() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        // 契约钉死：GET + open_kfid 走 query（POST + body 会被企微判 95000，issue #9539）
        server.expect(requestTo(BASE + "/cgi-bin/kf/servicer/list?access_token=tok&open_kfid=wk-1"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"errcode\":0,\"servicer_list\":["
                        + "{\"userid\":\"zhangsan\",\"status\":0},"
                        + "{\"userid\":\"lisi\",\"status\":1}]}",
                        MediaType.APPLICATION_JSON));

        assertThat(client.listServicers("tok", "wk-1")).containsExactly("zhangsan");
    }

    @Test
    @DisplayName("gettoken / sync_msg / send_text 正常解析")
    void happyPath() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(startsWith(BASE + "/cgi-bin/gettoken")))
                .andRespond(withSuccess("{\"errcode\":0,\"access_token\":\"tok\",\"expires_in\":7200}",
                        MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "/cgi-bin/kf/sync_msg?access_token=tok"))
                .andExpect(content().string(containsString("\"open_kfid\":\"wk-1\"")))
                .andExpect(content().string(containsString("\"limit\":100")))
                .andRespond(withSuccess("{\"errcode\":0,\"has_more\":0,\"msg_list\":[]}",
                        MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "/cgi-bin/kf/send_msg?access_token=tok"))
                .andExpect(content().string(containsString("\"msgid\":\"m-1\"")))
                .andExpect(content().string(containsString("\"content\":\"你好\"")))
                .andRespond(withSuccess("{\"errcode\":0,\"msgid\":\"m-1\"}", MediaType.APPLICATION_JSON));

        assertThat(client.getAccessToken("corp", "secret")).isEqualTo("tok");
        assertThat(client.syncMsg("tok", "wk-1", null, null, 100).path("has_more").asInt()).isZero();
        assertThat(client.sendText("tok", "wk-1", "wm-1", "你好", "m-1")).isEqualTo("m-1");

        server.verify();
    }

    @Test
    @DisplayName("errcode != 0 ⇒ 抛 KfApiException（带 errcode）")
    void apiError() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(startsWith(BASE + "/cgi-bin/kf/service_state/get")))
                .andRespond(withSuccess("{\"errcode\":95014,\"errmsg\":\"user not activated\"}",
                        MediaType.APPLICATION_JSON));

        assertThatThrownBy(() -> client.getServiceState("tok", "wk-1", "wm-1"))
                .isInstanceOfSatisfying(KfApiException.class, e -> assertThat(e.getErrcode()).isEqualTo(95014));
        server.verify();
    }

    @Test
    @DisplayName("接入自检：账号列表 + 生成客服链接")
    void onboardingApis() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(BASE + "/cgi-bin/kf/account/list?access_token=tok"))
                .andRespond(withSuccess("{\"errcode\":0,\"account_list\":[{\"open_kfid\":\"wk-1\"}]}",
                        MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "/cgi-bin/kf/add_contact_way?access_token=tok"))
                .andExpect(content().string(containsString("\"scene_param\":\"tenant:1\"")))
                .andRespond(withSuccess("{\"errcode\":0,\"url\":\"https://kf.example/q\"}",
                        MediaType.APPLICATION_JSON));

        assertThat(client.listAccounts("tok").path("account_list").get(0).path("open_kfid").asText())
                .isEqualTo("wk-1");
        assertThat(client.createContactWay("tok", "wk-1", "tenant:1"))
                .isEqualTo("https://kf.example/q");
        server.verify();
    }

    @Test
    @DisplayName("send_msg_on_event — 欢迎语按 one-time code 原样发送（issue #9374）")
    void sendsWelcomeOnEvent() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(BASE + "/cgi-bin/kf/send_msg_on_event?access_token=tok"))
                .andExpect(content().string(
                        "{\"code\":\"wc-1\",\"msgtype\":\"text\","
                                + "\"text\":{\"content\":\"您好，我是智能客服，有什么可以帮您？\"}}"))
                .andRespond(withSuccess("{\"errcode\":0}", MediaType.APPLICATION_JSON));

        client.sendWelcome("tok", "wk-1", "wc-1", "您好，我是智能客服，有什么可以帮您？");
        server.verify();
    }

    @Test
    @DisplayName("send_msg_on_event — code 失效 ⇒ 抛 KfApiException（一次性 code，重试无意义）")
    void welcomeCodeExpired() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(BASE + "/cgi-bin/kf/send_msg_on_event?access_token=tok"))
                .andRespond(withSuccess("{\"errcode\":42001,\"errmsg\":\"welcome_code expired\"}",
                        MediaType.APPLICATION_JSON));

        assertThatThrownBy(() -> client.sendWelcome("tok", "wk-1", "wc-expired", "hi"))
                .isInstanceOfSatisfying(KfApiException.class, e -> assertThat(e.getErrcode()).isEqualTo(42001));
        server.verify();
    }


    @Test
    @DisplayName("被拒时请求摘要必须带 open_kfid 的真实值（40058 归因靠这一条，不能只写「有字段」）")
    void errorArgsShowOpenKfidValue() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("open_kfid", "wk-1");
        body.put("external_userid", "wm-1");
        body.put("service_state", 4);

        assertThat(WechatKfClient.maskArgs(body))
                .contains("open_kfid=wk-1")
                .contains("external_userid=wm-1")
                .contains("service_state=4");

        Map<String, Object> withNull = new LinkedHashMap<>();
        withNull.put("open_kfid", null);
        // null 必须**显式**打出来：空的与没带是两种原因，日志里必须能分辨
        assertThat(WechatKfClient.maskArgs(withNull)).contains("open_kfid=<null>");
    }

    @Test
    @DisplayName("添加接待人员：POST /cgi-bin/kf/servicer/add，body 带 open_kfid + userid_list（issue #9555）")
    void addServicersPostsUseridList() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(BASE + "/cgi-bin/kf/servicer/add?access_token=tok"))
                .andExpect(content().string(containsString("\"open_kfid\":\"wk-1\"")))
                .andExpect(content().string(containsString("\"userid_list\":[\"zhaoxp\"]")))
                .andRespond(withSuccess("{\"errcode\":0}", MediaType.APPLICATION_JSON));

        client.addServicers("tok", "wk-1", List.of("zhaoxp"));
        server.verify();
    }

    @Test
    @DisplayName("通讯录成员：解析 simplelist 的 userid/name（选人用）")
    void listCorpUsersParsesSimpleList() {
        RestTemplate rt = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        WechatKfClient client = new WechatKfClient(rt, new ObjectMapper(), BASE);

        server.expect(requestTo(startsWith(BASE + "/cgi-bin/user/simplelist")))
                .andRespond(withSuccess("{\"errcode\":0,\"userlist\":["
                        + "{\"userid\":\"zhaoxp\",\"name\":\"赵小佩\"}]}",
                        MediaType.APPLICATION_JSON));

        assertThat(client.listCorpUsers("tok"))
                .containsExactly(Map.of("userid", "zhaoxp", "name", "赵小佩"));
    }
}
