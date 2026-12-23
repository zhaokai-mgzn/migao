package com.migao.admin.dto.agent;

import lombok.Data;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * Agent 专用商品更新请求。
 * 全部字段 Optional —— null = "不修改此字段"。
 *
 * <p>加工项解耦（issue #4371）：商品不再持有加工项，故本请求**没有**加工项字段，
 * 也没有「加工项走独立 PATCH /{id}/processing-items 端点」这条路径（该端点已删除）。</p>
 */
@Data
public class AgentProductUpdateRequest {

    /** 商品名称，null = 不修改 */
    private String name;

    /** 分类ID（可为名称/UUID/前缀），null = 不修改 */
    private String categoryId;

    /** 基础价格，null = 不修改 */
    private BigDecimal basePrice;

    /**
     * **改前价**（issue #5317，涉钱面）：模型从 {@code product_detail} 带回的"改前是多少"声明。
     *
     * <p>只用于**服务端回查**，<b>从不落库</b>：服务端拿它与 DB 当前 {@code base_price}
     * 按值核对（{@link com.migao.admin.service.AgentWriteValues#sameValue}，与批次
     * {@code oldValue} 同一实现），不符即 422 拒绝。缺席 = 调用方没声明改前价 ⇒ 不核对
     * （工具层 {@code price_preview_required} 已 fail-closed 挡住"无预览直接写"）。</p>
     */
    private BigDecimal beforePrice;

    /** 货号，null = 不修改 */
    private String skuCode;

    /** 商品描述，null = 不修改 */
    private String description;

    /** 品牌，null = 不修改 */
    private String brand;

    /** 计价单位，null = 不修改 */
    private String unit;

    /** 计价方式，null = 不修改 */
    private String pricingType;

    /** 库存数量，null = 不修改 */
    private BigDecimal stock;

    /** 主图 URL 列表，null = 不修改，[] = 清空 */
    private List<String> images;

    /** 详情图 URL 列表，null = 不修改，[] = 清空 */
    private List<String> detailImages;

    /**
     * 颜色列表，null = 不修改。
     * 传了则全量替换（会触发 SKU 重建）。
     */
    private List<String> colors;

    /**
     * 售卖方式列表（**商品级基础属性**，不是 SKU 组合维度），null = 不修改。
     * 传了则全量替换（**不再触发 SKU 重建** —— SKU 组合只有 颜色 × 门幅）。
     */
    private List<String> sellingMethods;

    /** 1 卷 = 多少米（商品货号级基础参数），null = 不修改 */
    private BigDecimal rollLengthM;

    /**
     * 门幅列表，null = 不修改。
     * 传了则全量替换（会触发 SKU 重建）。
     */
    private List<String> doorWidths;

    /** 规格属性，null = 不修改 */
    private Map<String, String> specifications;

    /** 库存扣减模式，null = 不修改 */
    private String stockDeductionMode;

    /** 是否允许退货回补库存（issue #2991，null = 不修改） */
    private Boolean allowReturnRestock;

    /**
     * 商品状态（上下架，issue #3560，null = 不修改）。
     * 值：on_sale（上架）/ off_sale（下架）/ draft / under_review，走状态机校验。
     *
     * 回归背景：product_update 一直在请求体里下发 status，但本 DTO 曾无该字段 + service
     * 从不读取它 → Jackson 静默忽略 → 走 hasUpdate=false 分支返回商品详情（HTTP 200 + success）
     * → 生意管家回「已下架」而 products.status 未变（假成功）。
     */
    private String status;
}
