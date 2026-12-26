package com.migao.admin.service;

import com.migao.admin.exception.BusinessException;

import java.util.Set;

/**
 * 订单收款方式词表与归一（issue #10357）。
 *
 * <p>直接复用财务流水的支付方式词表（wechat / alipay / bank_transfer / cash / other）；
 * 其中银行转账 / 其他允许带一条备注（哪家银行 / 自定义说明，≤64 字）。
 * NULL / 空白 = 未采集（不猜、不回填）。建单 / 改单 / 确认收款三条写路径都只走
 * {@link #normalize(String, String)} 这一处。</p>
 */
public final class OrderPaymentMethod {

    public static final String WECHAT = "wechat";
    public static final String ALIPAY = "alipay";
    public static final String BANK_TRANSFER = "bank_transfer";
    public static final String CASH = "cash";
    public static final String OTHER = "other";

    private static final Set<String> VALUES = Set.of(WECHAT, ALIPAY, BANK_TRANSFER, CASH, OTHER);
    /** 只有银行转账 / 其他保留备注（其余方式传了备注也丢弃，避免同一事实两处存储） */
    private static final Set<String> REMARK_METHODS = Set.of(BANK_TRANSFER, OTHER);
    private static final int REMARK_MAX_LENGTH = 64;

    public record Value(String method, String remark) {
    }

    private OrderPaymentMethod() {
    }

    /** 是否为登记过的收款方式枚举值 */
    public static boolean isAllowed(String method) {
        return method != null && VALUES.contains(method.trim());
    }

    /**
     * 导出/列表展示用的中文文案（银行转账带备注：{@code 银行转账（郑州银行）}；其他有空备注原样；
     * 未指定/未知 ⇒ {@code null}，由调用方决定怎么展示未采集）。
     */
    public static String displayText(String method, String remark) {
        if (!isAllowed(method)) {
            return null;
        }
        Value v = normalize(method, remark);
        String label = switch (v.method()) {
            case WECHAT -> "微信";
            case ALIPAY -> "支付宝";
            case BANK_TRANSFER -> "银行转账";
            case CASH -> "现金";
            case OTHER -> "其他";
            default -> v.method();
        };
        if (v.remark() == null) {
            return label;
        }
        if (OTHER.equals(v.method())) {
            return v.remark();
        }
        return label + "（" + v.remark() + "）";
    }

    /**
     * 归一一条收款方式输入：空 ⇒ (null, null)；未登记值 ⇒ 422；银行 / 其他 ⇒ 保留去空白后的备注（可空）；
     * 其余方式 ⇒ 丢弃备注。
     */
    public static Value normalize(String method, String remark) {
        String m = method == null ? "" : method.trim();
        if (m.isEmpty()) {
            return new Value(null, null);
        }
        if (!VALUES.contains(m)) {
            throw BusinessException.validationError(
                    "收款方式不合法（可选：微信 / 支付宝 / 银行转账 / 现金 / 其他）");
        }
        if (!REMARK_METHODS.contains(m)) {
            return new Value(m, null);
        }
        String r = remark == null ? "" : remark.trim();
        if (r.isEmpty()) {
            return new Value(m, null);
        }
        if (r.length() > REMARK_MAX_LENGTH) {
            throw BusinessException.validationError("收款备注不能超过 64 个字符");
        }
        return new Value(m, r);
    }
}
