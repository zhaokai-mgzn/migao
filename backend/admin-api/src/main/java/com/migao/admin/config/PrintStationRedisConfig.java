package com.migao.admin.config;

import com.migao.admin.service.PrintStationChannel;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;

import java.nio.charset.StandardCharsets;

/**
 * 打印站跨实例投递的订阅端（issue #9871）：多副本下长连接在 A、建任务在 B 时，
 * B 把事件发到 Redis 频道，A 收到后写进自己的 SSE（理由见 {@link PrintStationChannel}）。
 *
 * <p>{@code @ConditionalOnBean(RedisConnectionFactory)}：单测上下文（如
 * {@code SecurityConfigTest}）排除了 Redis 自动配置 ⇒ 这里不建容器，上下文照常起来。</p>
 */
@Configuration
public class PrintStationRedisConfig {

    @Bean
    @ConditionalOnBean(RedisConnectionFactory.class)
    public RedisMessageListenerContainer printStationListenerContainer(
            RedisConnectionFactory connectionFactory, PrintStationChannel printStationChannel) {
        RedisMessageListenerContainer container = new RedisMessageListenerContainer();
        container.setConnectionFactory(connectionFactory);
        container.addMessageListener(
                (message, pattern) -> printStationChannel.onRemoteMessage(
                        new String(message.getBody(), StandardCharsets.UTF_8)),
                new ChannelTopic(PrintStationChannel.DISPATCH_CHANNEL));
        return container;
    }
}
