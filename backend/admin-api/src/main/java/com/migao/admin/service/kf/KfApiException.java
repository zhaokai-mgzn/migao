package com.migao.admin.service.kf;

/** 微信客服接口业务错误（errcode != 0）。 */
public class KfApiException extends RuntimeException {

    private final int errcode;

    public KfApiException(int errcode, String message) {
        super("wecom kf errcode=" + errcode + " msg=" + message);
        this.errcode = errcode;
    }

    public int getErrcode() {
        return errcode;
    }

    /**
     * 凭证类失效（issue #9578）：**只有这一类**可以把渠道判成「授权已过期」。
     *
     * <p>依据 = 企微 access_token / corpid 失效的官方错误码：{@code 40001}（secret 无效 /
     * access_token 不合法）、{@code 40013}（corpid 无效）、{@code 40014}（access_token 无效）、
     * {@code 42001}（access_token 已过期）。业务错（{@code 45009} 接口频率超限、
     * {@code 45015} 48h 窗口外、{@code 95018} 会话被企微人工接待…）**不在此列** ——
     * 那些错不代表授权失效，误判会把渠道置成「已过期」而商户其实什么都没改。</p>
     */
    public boolean isCredentialFailure() {
        return errcode == 40001 || errcode == 40013 || errcode == 40014 || errcode == 42001;
    }
}
