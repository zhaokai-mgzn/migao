package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 件码的 token 载体（V92，切片 ⓪ / issue #4698；设计 §2.3；V273 / issue #10643 起件 = 商品行 + 件类型）。
 *
 * <p>码内容 = <b>单号 + 套号 + 部位</b>（token 化）；<b>工序不进码</b>（工艺一改全车间重打，设计 §2.3 码量论证）。
 * 唯一键 {@code uk_set_part_tokens_part (tenant_id, order_item_id)} ⇒ 同一件重复打印**复用同一 token**
 * （{@code set_id} / {@code set_no} / {@code position_kind} 只是展示快照，不参与件身份）；
 * 撤销语义与既有 {@code processing_orders.qr_token} **逐字同款**：{@code UPDATE … SET token = NULL}。</p>
 *
 * <p>与既有 {@code qr_token} 的关系（设计 §2.6）：**双读、新码优先**；旧码继续有效（不碰、不设强制失效日）。
 * 本实体只映射**解析用到的列**（{@code token} / {@code short_code} / 归属三键 / 部位种类）；
 * {@code print_count} 等打印面列本切片无消费者 ⇒ 不映射（需要时按迁移列补）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("processing_set_part_tokens")
public class ProcessingSetPartToken {

    /** 成品帘部位码（V260 前的唯一形态）。 */
    public static final String KIND_PART = "part";
    /** 余料带回 / 绑带等专属件码（V260 / issue #10438）。 */
    public static final String KIND_OPTION = "option";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String processingOrderId;

    /** 所属套（{@code processing_order_sets.id}）。 */
    private String setId;

    /** 部位 = 一行 {@code order_items}（= 一部位一码的「部位」）。 */
    private String orderItemId;

    /** 部位种类（布帘 / 纱帘 / 帘头；可空 —— 快照缺键时不猜）。 */
    private String positionKind;

    /**
     * 件类型（V260 / issue #10438）：{@link #KIND_PART} 成品帘部位码 /
     * {@link #KIND_OPTION} 余料带回或绑带等专属件码；缺省（存量/测试构造）= part。
     */
    private String pieceKind;

    /** 专属件语义名（{@code piece_kind=option} 时有值，如 余料带回 / 绑带）；part 行为空串。 */
    private String optionName;

    /** 码本体（32 位 UUID 去横线，与既有 {@code qr_token} 同格式）；{@code NULL} = 已撤销。 */
    private String token;

    /**
     * 人可读短码（V99，issue #4802；8 位 Crockford Base32，随机、全局唯一）。
     *
     * <p>与 {@link #token} 是**同一行的两种表示**：{@code token} = 机器标识、
     * {@code shortCode} = 印在纸上的可抄入口（{@code /s/<短码>} ⇒ 服务端 302 换回 token）。
     * {@code NULL} = 尚未分配（本次之前的存量行；V99 不回填）。</p>
     */
    private String shortCode;

    private Integer deleted;

    /** 是否为专属件码（V260 / issue #10438）；存量行 / 测试构造未填 kind 时按 part 读。 */
    public boolean isOptionPiece() {
        return KIND_OPTION.equals(pieceKind);
    }
}
