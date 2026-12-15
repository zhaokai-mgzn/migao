// case_ids: ST-017
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 打印站推送通道判据（issue #9871）：注册/下发/离线/心跳/撤销断开。
 */
@DisplayName("PrintStationChannel 打印站推送通道（issue #9871）")
class PrintStationChannelTest {

    @Test
    void registerAndDispatch_deliversToConnection_offlineReturnsFalse() {
        PrintStationChannel channel = new PrintStationChannel();
        List<String> events = new ArrayList<>();
        channel.register(5L, (event, payload) -> events.add(event + ":" + payload));

        assertThat(channel.isOnline(5L)).isTrue();
        assertThat(channel.dispatch(5L, "job", Map.of("id", 1))).isTrue();
        assertThat(events).containsExactly("job:{id=1}");
        assertThat(channel.dispatch(6L, "job", Map.of())).isFalse();
    }

    @Test
    void dispatch_failingConnection_isTreatedAsOfflineAndRemoved() {
        PrintStationChannel channel = new PrintStationChannel();
        channel.register(5L, (event, payload) -> {
            throw new IllegalStateException("gone");
        });

        assertThat(channel.dispatch(5L, "job", Map.of())).isFalse();
        assertThat(channel.isOnline(5L)).isFalse();
    }

    @Test
    void heartbeat_sendsPingAndDropsDeadConnections() {
        PrintStationChannel channel = new PrintStationChannel();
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
        PrintStationChannel channel = new PrintStationChannel();
        List<String> events = new ArrayList<>();
        channel.register(5L, (event, payload) -> events.add(event));

        channel.disconnect(5L);

        assertThat(events).containsExactly("revoked");
        assertThat(channel.isOnline(5L)).isFalse();
    }
}
