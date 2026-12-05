package com.migao.admin.service.kf;

/**
 * 会话在企微侧处于 2（待接入池）/ 3（由人工接待）/ 4（已结束）⇒ `kf/send_msg` 必被拒（`95018`）。
 *
 * <p>issue #9494：在**入队前**就拦住 —— 不扣 48h 额度、不写 outbox。改前是先入队、先扣额度，
 * 再由 {@link KfOutboxSender} 拿 95018 落 failed：坐席白等一轮，额度白扣一条。</p>
 *
 * <p>文案与前端 `kfBlockedReason` 同口径（R7：不出现「池」这个实现隐喻），且必须给出**下一步**。</p>
 */
public class KfStateBlockedException extends IllegalStateException {

    private final int state;

    public KfStateBlockedException(int state) {
        super(switch (state) {
            case 2 -> "顾客正在企微那边排队等待人工接入，本平台发不出消息；请先结束本段，"
                    + "顾客下一条消息会重新回到智能客服接待";
            case 4 -> "本段会话已结束（state=4），本平台发不出消息；等顾客下一条消息会开新段";
            default -> "这条会话此刻由企微那边的人工客服接待，本平台发不出消息；请先结束本段，"
                    + "顾客下一条消息会重新回到智能客服接待";
        });
        this.state = state;
    }

    public int getState() {
        return state;
    }
}
