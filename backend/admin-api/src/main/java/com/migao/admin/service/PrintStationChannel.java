package com.migao.admin.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 打印站的**推送通道**（issue #9871）：打印站持一条 SSE 长连接（agent → server 出站），
 * 服务器有任务时沿这条连接直接推给它 —— <b>不是轮询，也不是数据库队列</b>。
 *
 * <p>连接对象抽象成 {@link Connection}（不依赖 SseEmitter）⇒ 派发/离线/心跳/撤销断开
 * 都能在单测里用假连接验证。</p>
 */
@Slf4j
@Component
public class PrintStationChannel {

    /** 一条已建立的打印站连接：把事件发给对端（失败抛运行时异常 ⇒ 视为断线）。 */
    public interface Connection {
        void send(String event, Object payload);
    }

    private final Map<Long, Connection> connections = new ConcurrentHashMap<>();

    public void register(Long stationId, Connection connection) {
        connections.put(stationId, connection);
    }

    public void unregister(Long stationId, Connection connection) {
        connections.remove(stationId, connection);
    }

    public boolean isOnline(Long stationId) {
        return connections.containsKey(stationId);
    }

    /**
     * 把任务推给某台打印站。
     *
     * @return {@code true} = 已写入连接；{@code false} = 离线（或写失败被判定为断线）
     */
    public boolean dispatch(Long stationId, String event, Object payload) {
        Connection connection = connections.get(stationId);
        if (connection == null) {
            return false;
        }
        try {
            connection.send(event, payload);
            return true;
        } catch (RuntimeException e) {
            connections.remove(stationId, connection);
            log.info("打印站连接写入失败，按离线处理: stationId={} cause={}", stationId, e.getMessage());
            return false;
        }
    }

    /** 撤销时断开该打印站的连接（先告知再移除）。 */
    public void disconnect(Long stationId) {
        Connection connection = connections.remove(stationId);
        if (connection == null) {
            return;
        }
        try {
            connection.send("revoked", Map.of());
        } catch (RuntimeException ignored) {
            // 对端已断：撤销本身就是要把连接作废，这里不需要再处理
        }
    }

    /** 心跳：nginx 的读超时是 300s，25s 一次 ping 让长连接不会被中间层静默掐断。 */
    @Scheduled(fixedDelay = 25_000)
    public void heartbeat() {
        int before = connections.size();
        connections.forEach((id, connection) -> {
            try {
                connection.send("ping", Map.of());
            } catch (RuntimeException e) {
                connections.remove(id, connection);
            }
        });
        if (connections.size() != before) {
            log.info("打印站心跳清理: {} → {}", before, connections.size());
        }
    }
}
