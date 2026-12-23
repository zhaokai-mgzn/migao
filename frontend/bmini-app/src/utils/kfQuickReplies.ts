/**
 * 快捷回复（issue #9760，手机坐席）—— 与 PC `frontend/admin-web/src/config/kf-quick-replies.ts`
 * **逐条同源**（同一套行业话术，文案要能直接发出去）。
 *
 * <p>为什么在 bmini 也落一份：商家小程序是独立构建、不 import admin-web 的 TS。同源由
 * `tests/seat-quick-replies.test.ts` 逐条比对钉住（只改一端 ⇒ 红）。</p>
 */
export interface KfQuickReply {
  group: string
  title: string
  content: string
}

export const KF_QUICK_REPLIES: KfQuickReply[] = [
  { group: '开场', title: '人工已接通', content: '您好，我是本店客服，已经看到您和智能客服的沟通记录，接下来由我为您处理。' },
  { group: '量窗与报价', title: '预约量窗', content: '可以安排师傅上门量窗。麻烦留一下小区名称、楼栋房号和方便上门的时间，我们确认后回复您。' },
  { group: '量窗与报价', title: '报价需要的信息', content: '为了报准确价格，需要确认：窗户宽高、想要的布料/款式、是否需要纱帘和轨道。您方便发一下尺寸吗？' },
  { group: '量窗与报价', title: '上门测量费用', content: '同城上门测量一般免费，具体以小区位置为准；下单后测量费可抵扣货款。' },
  { group: '商品与款式', title: '发款式图', content: '我把近期热销的几款发您看看，您告诉我喜欢的风格（遮光/半遮光/纱帘），我再帮您缩小范围。' },
  { group: '商品与款式', title: '清洗保养', content: '大多数布艺窗帘建议 3-6 个月吸尘一次，局部污渍用中性清洁剂点擦；需要拆洗的话我们可以安排上门。' },
  { group: '订单与物流', title: '查询订单', content: '麻烦提供下单手机号或订单号，我帮您查一下生产/发货进度。' },
  { group: '订单与物流', title: '发货时效', content: '常规款式下单后 3-5 天制作、1-3 天发出；定制款以确认单上的交期为准。' },
  { group: '售后', title: '售后先安抚', content: '给您带来不便很抱歉，我先记录下来。麻烦拍一下问题位置的照片，我这边马上帮您核实处理。' },
  { group: '售后', title: '色差说明', content: '布料批次和屏幕显示会有轻微色差，属于正常范围；如果您觉得影响使用，我帮您申请退换。' },
  { group: '收尾', title: '还有别的问题吗', content: '这个问题先帮您处理到这里，还有其他需要我帮忙的吗？' },
  { group: '收尾', title: '结束语', content: '那就不打扰您了，后续有问题随时在微信里找我们，祝您生活愉快。' },
]
