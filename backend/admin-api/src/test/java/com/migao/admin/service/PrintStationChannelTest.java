// case_ids: ST-017, ST-024
package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 打印站推送通道判据（issue #9871）：注册/下发/离线/心跳/撤销断开。
 */
@DisplayName("PrintStationChannel 打印站推送通道（issue #9871）")
class PrintStationChannelTest {

    /** 无 Redis（单实例/单测）形态：ObjectProvider 拿不到 ⇒ 纯内存语义。 */
    private static PrintStationChannel newChannel() {
        org.springframework.beans.factory.support.DefaultListableBeanFactory beans =
                new org.springframework.beans.factory.support.DefaultListableBeanFactory();
        return new PrintStationChannel(
                beans.getBeanProvider(org.springframework.data.redis.core.StringRedisTemplate.class),
                beans.getBeanProvider(org.springframework.data.redis.connection.RedisConnectionFactory.class),
                new ObjectMapper());
    }

    private static PrintStationChannel withRedis(org.springframework.data.redis.core.StringRedisTemplate redis) {
        @SuppressWarnings("unchecked")
        org.springframework.beans.factory.ObjectProvider<org.springframework.data.redis.core.StringRedisTemplate> p =
                mock(org.springframework.beans.factory.ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(redis);
        org.springframework.beans.factory.support.DefaultListableBeanFactory beans =
                new org.springframework.beans.factory.support.DefaultListableBeanFactory();
        return new PrintStationChannel(p,
                beans.getBeanProvider(org.springframework.data.redis.connection.RedisConnectionFactory.class),
                new ObjectMapper());
    }

    @Test
    void registerAndDispatch_deliversToConnection_offlineReturnsFalse() {
        PrintStationChannel channel = newChannel();
        List<String> events = new ArrayList<>();
        channel.register(5L, (event, payload) -> events.add(event + ":" + payload));

        assertThat(channel.isOnline(5L)).isTrue();
        assertThat(channel.dispatch(5L, "job", Map.of("id", 1))).isTrue();
        assertThat(events).containsExactly("job:{id=1}");
        assertThat(channel.dispatch(6L, "job", Map.of())).isFalse();
    }

    @Test
    void dispatch_failingConnection_isTreatedAsOfflineAndRemoved() {
        PrintStationChannel channel = newChannel();
        channel.register(5L, (event, payload) -> {
            throw new IllegalStateException("gone");
        });

        assertThat(channel.dispatch(5L, "job", Map.of())).isFalse();
        assertThat(channel.isOnline(5L)).isFalse();
    }

    @Test
    void heartbeat_sendsPingAndDropsDeadConnections() {
        PrintStationChannel channel = newChannel();
        List<String> events = new ArrayList<>();
        channel.register(5L, (event, payload) -> events.add(event));
        channel.register(6L, (event, payload) -> {
            throw new IllegalStateException("gone");
        });

        channel.heartbeat();

        assertThat(events).containsExactly("ping");
        assertThat(channel.isOnline(5L)).isTrue();
        assertThat(channel.isOnline(6L)).isFalse();
    }

    @Test
    void disconnect_notifiesRevokedAndRemovesConnection() {
        PrintStationChannel channel = newChannel();
        List<String> events = new ArrayList<>();
        channel.register(5L, (event, payload) -> events.add(event));

        channel.disconnect(5L);

        assertThat(events).containsExactly("revoked");
        assertThat(channel.isOnline(5L)).isFalse();
    }

    /**
     * 跨实例投递（issue #9871，2026-12-15 联调实测）：测试环境有 2 个 admin-api 副本 ——
     * 长连接落在 A、建任务落到 B ⇒ B 的内存 map 里没有连接。此时必须**经 Redis 频道**投递，
     * 而不是直接判「打印站离线」（实测原形态 3/3 失败，A 上的心跳照常推 ping）。
     */
    @Test
    void dispatch_withoutLocalConnection_publishesToRedisWhenStationIsOnlineElsewhere() {
        org.springframework.data.redis.core.StringRedisTemplate redis =
                mock(org.springframework.data.redis.core.StringRedisTemplate.class);
        when(redis.hasKey("printstation:online:7")).thenReturn(true);

        PrintStationChannel channel = withRedis(redis);
        assertThat(channel.dispatch(7L, "job", Map.of("jobId", 3))).isTrue();
        verify(redis).convertAndSend(eq(PrintStationChannel.DISPATCH_CHANNEL), anyString());
    }

    @Test
    void dispatch_withoutLocalConnectionAndNoOnlineKey_isOfflineAndPublishesNothing() {
        org.springframework.data.redis.core.StringRedisTemplate redis =
                mock(org.springframework.data.redis.core.StringRedisTemplate.class);
        when(redis.hasKey(anyString())).thenReturn(false);

        PrintStationChannel channel = withRedis(redis);
        assertThat(channel.dispatch(8L, "job", Map.of())).isFalse();
        verify(redis, never()).convertAndSend(anyString(), anyString());
    }

    @Test
    void onRemoteMessage_deliversOnlyToTheInstanceHoldingTheConnection() {
        PrintStationChannel channel = newChannel();
        List<String> events = new ArrayList<>();
        channel.register(9L, (event, payload) -> events.add(event + ":" + payload));

        channel.onRemoteMessage("{\"stationId\":9,\"event\":\"job\",\"payload\":{\"jobId\":11}}");
        assertThat(events).hasSize(1);
        assertThat(events.get(0)).startsWith("job:");
        assertThat(events.get(0)).contains("11");

        // 本机没有该站的连接 ⇒ 什么都不做（订阅端不许自作主张）
        channel.onRemoteMessage("{\"stationId\":404,\"event\":\"job\",\"payload\":{}}");
        assertThat(events).hasSize(1);
    }
}
