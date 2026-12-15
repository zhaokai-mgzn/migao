package com.migao.admin.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 打印站推送通道（issue #9871）。
 *
 * <p>本类承载两件事：**本进程内的 SSE 连接表** + **跨实例投递**。后者不是可选项：
 * 2026-12-15 联调实测，测试环境同时有 2 个 admin-api 副本在 nginx 后面 —— 打印站的长连接落在 A，
 * 而建任务/列表请求落到 B ⇒ 内存里查不到连接，任务被判「打印站离线」（实测 3 次里 3 次失败），
 * 而 A 上的心跳照常把 ping 推到客户端。**内存 map 天然不能跨进程**。
 *
 * <p>跨实例的形态（不引入新中间件：仓里已有 Redis）：
 * <ul>
 *   <li>在线键 {@code printstation:online:<id>}（TTL 60s）：连接建立/每次心跳刷新 ⇒ 任何实例都能判在线；</li>
 *   <li>投递频道 {@code printstation:dispatch}：本机没有连接时把它发到频道，**持有连接的那个实例**
 *       收到后写进自己的 SSE（见 {@link #onRemoteMessage(String)}）。</li>
 * </ul>
 *
 * <p>没有 Redis 时（单实例/单测）自动降级为纯内存语义（{@code redis()} 返回 null），
 * 判据见 {@code PrintStationChannelTest}。</p>
 */
@Slf4j
@Component
public class PrintStationChannel {

    /** 跨实例投递频道名（只此一处定义，发布方与订阅方共用）。 */
    public static final String DISPATCH_CHANNEL = "printstation:dispatch";

    /** 在线键前缀：任何实例都可读（TTL = 心跳窗口的 2 倍）。 */
    static final String ONLINE_KEY_PREFIX = "printstation:online:";

    /** 在线键 TTL（心跳 25s ⇒ 60s 容两次丢失）。 */
    static final Duration ONLINE_TTL = Duration.ofSeconds(60);

    /** 一条已建立的打印站连接：把事件发给对端（失败抛运行时异常 ⇒ 视为断线）。 */
    public interface Connection {
        void send(String event, Object payload);
    }

    private final Map<Long, Connection> connections = new ConcurrentHashMap<>();
    private final ObjectProvider<StringRedisTemplate> redisProvider;
    private final ObjectProvider<RedisConnectionFactory> connectionFactoryProvider;
    private final ObjectMapper objectMapper;
    private RedisMessageListenerContainer subscription;

    public PrintStationChannel(ObjectProvider<StringRedisTemplate> redisProvider,
                               ObjectProvider<RedisConnectionFactory> connectionFactoryProvider,
                               ObjectMapper objectMapper) {
        this.redisProvider = redisProvider;
        this.connectionFactoryProvider = connectionFactoryProvider;
        this.objectMapper = objectMapper == null ? new ObjectMapper() : objectMapper;
    }

    public void register(Long stationId, Connection connection) {
        connections.put(stationId, connection);
        markOnline(stationId);
    }

    public void unregister(Long stationId, Connection connection) {
        connections.remove(stationId, connection);
        // 只在本进程确实没有该站的连接时才清在线键（别的实例可能还连着）
        if (!connections.containsKey(stationId)) {
            clearOnline(stationId);
        }
    }

    /** 在线 = 本进程有连接，或**任一实例**有连接（Redis 在线键）。 */
    public boolean isOnline(Long stationId) {
        if (connections.containsKey(stationId)) {
            return true;
        }
        StringRedisTemplate redis = redis();
        if (redis == null) {
            return false;
        }
        try {
            return Boolean.TRUE.equals(redis.hasKey(ONLINE_KEY_PREFIX + stationId));
        } catch (RuntimeException e) {
            log.info("打印站在线键读取失败，按离线处理: stationId={} cause={}", stationId, e.getMessage());
            return false;
        }
    }

    /**
     * 把任务推给某台打印站。
     *
     * @return {@code true} = 已投递（本机直发，或已交给持有连接的那个实例）；{@code false} = 离线
     */
    public boolean dispatch(Long stationId, String event, Object payload) {
        Connection connection = connections.get(stationId);
        if (connection != null) {
            try {
                connection.send(event, payload);
                return true;
            } catch (RuntimeException e) {
                connections.remove(stationId, connection);
                clearOnline(stationId);
                log.info("打印站连接写入失败，按离线处理: stationId={} cause={}", stationId, e.getMessage());
                return false;
            }
        }
        StringRedisTemplate redis = redis();
        if (redis == null || !isOnline(stationId)) {
            return false;
        }
        try {
            Map<String, Object> message = new LinkedHashMap<>();
            message.put("stationId", stationId);
            message.put("event", event);
            message.put("payload", payload);
            redis.convertAndSend(DISPATCH_CHANNEL, objectMapper.writeValueAsString(message));
            return true;
        } catch (Exception e) {
            log.info("打印站跨实例投递失败: stationId={} cause={}", stationId, e.getMessage());
            return false;
        }
    }

    /** 订阅端：别的实例把事件发到频道 ⇒ 本机持有连接时写进 SSE。 */
    @SuppressWarnings("unchecked")
    public void onRemoteMessage(String body) {
        try {
            Map<String, Object> message = objectMapper.readValue(body, Map.class);
            Long stationId = message.get("stationId") == null
                    ? null : Long.valueOf(String.valueOf(message.get("stationId")));
            Connection connection = stationId == null ? null : connections.get(stationId);
            if (connection == null) {
                return;
            }
            connection.send(String.valueOf(message.get("event")), message.get("payload"));
        } catch (Exception e) {
            log.info("打印站跨实例事件处理失败: cause={}", e.getMessage());
        }
    }

    /** 撤销时断开该打印站的连接（先告知再移除）。 */
    public void disconnect(Long stationId) {
        Connection connection = connections.remove(stationId);
        clearOnline(stationId);
        if (connection == null) {
            return;
        }
        try {
            connection.send("revoked", Map.of());
        } catch (RuntimeException ignored) {
            // 对端已断：撤销本身就是要把连接作废，这里不需要再处理
        }
    }

    /** 心跳：nginx 的读超时是 300s，25s 一次 ping 让长连接不会被中间层静默掐断；顺带续在线键。 */
    @Scheduled(fixedDelay = 25_000)
    public void heartbeat() {
        int before = connections.size();
        connections.forEach((id, connection) -> {
            try {
                connection.send("ping", Map.of());
                markOnline(id);
            } catch (RuntimeException e) {
                connections.remove(id, connection);
                clearOnline(id);
            }
        });
        if (connections.size() != before) {
            log.info("打印站心跳清理: {} → {}", before, connections.size());
        }
    }

    /**
     * 订阅跨实例频道（issue #9871）。
     *
     * <p>为什么在 {@code @PostConstruct} 里建容器、而不是再写一个 {@code @Bean}：
     * {@code @ConditionalOnBean(RedisConnectionFactory)} 贴在普通 {@code @Configuration} 上时，
     * 它在**配置类解析期**求值，而 {@code RedisAutoConfiguration} 更晚 ⇒ 条件可能永远是 false
     * ⇒ 生产上「静默没有订阅」（跨实例投递失效且没有任何报错）。在这里取 bean，容器已全部装配完。</p>
     */
    @PostConstruct
    public void startSubscription() {
        RedisConnectionFactory factory;
        try {
            factory = connectionFactoryProvider == null ? null : connectionFactoryProvider.getIfAvailable();
        } catch (RuntimeException e) {
            factory = null;
        }
        if (factory == null) {
            log.info("打印站跨实例投递：无 Redis 连接工厂 ⇒ 单实例模式（纯内存通道）");
            return;
        }
        try {
            RedisMessageListenerContainer container = new RedisMessageListenerContainer();
            container.setConnectionFactory(factory);
            container.addMessageListener(
                    (message, pattern) -> onRemoteMessage(new String(message.getBody(), java.nio.charset.StandardCharsets.UTF_8)),
                    new ChannelTopic(DISPATCH_CHANNEL));
            container.afterPropertiesSet();
            container.start();
            this.subscription = container;
            log.info("打印站跨实例投递已订阅频道 {}", DISPATCH_CHANNEL);
        } catch (Exception e) {
            log.info("打印站跨实例投递订阅失败（降级为单实例模式）: {}", e.getMessage());
        }
    }

    @PreDestroy
    public void stopSubscription() {
        if (subscription != null) {
            try {
                subscription.stop();
            } catch (RuntimeException ignored) {
                // 关闭期失败无需处理：进程即将结束
            }
        }
    }

    private StringRedisTemplate redis() {
        try {
            return redisProvider == null ? null : redisProvider.getIfAvailable();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private void markOnline(Long stationId) {
        StringRedisTemplate redis = redis();
        if (redis == null) {
            return;
        }
        try {
            redis.opsForValue().set(ONLINE_KEY_PREFIX + stationId, String.valueOf(System.currentTimeMillis()), ONLINE_TTL);
        } catch (RuntimeException e) {
            log.info("打印站在线键写入失败: stationId={} cause={}", stationId, e.getMessage());
        }
    }

    private void clearOnline(Long stationId) {
        StringRedisTemplate redis = redis();
        if (redis == null) {
            return;
        }
        try {
            redis.delete(ONLINE_KEY_PREFIX + stationId);
        } catch (RuntimeException e) {
            log.info("打印站在线键清理失败: stationId={} cause={}", stationId, e.getMessage());
        }
    }
}
