package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.ProcessingOrder;
import com.migao.admin.entity.ProcessingOrderSet;
import com.migao.admin.entity.ProcessingPositionOperation;
import com.migao.admin.mapper.ProcessingOrderSetMapper;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.worker.WorkerIdentity;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * 扫码报工主闭环（切片 ②，issue #4698；设计 {@code docs/design/set-code-and-scan-loop.md} §4 / §5）。
 *
 * <p><b>A 模式</b>（扫码语义 = <b>开工 / 领活</b>，2026-09-21 用户裁定① / issue #4967）：工人扫一次码 ⇒ 本类</p>
 * <ol>
 *   <li><b>幂等占位</b>（外层，{@code X-Client-Request-Id}）—— 与 {@link ProductionService#report}
 *       逐字同款：占位 → 执行 → 落快照；失败 ⇒ 释放占位（不把键永久占死）；</li>
 *   <li><b>解析 + 推断</b>（{@link ProductionScanService#resolve}，切片 ① 的**同一份**实现 ——
 *       本类不重写解析/选择）：token ⇒（套，部位）+ 唯一待做工序或全部候选（issue #9851）；</li>
 *   <li>🔴 <b>未确定工序 ⇒ 拒绝记账</b>（切片 ① 类注释的约定 + 设计 §3.3 / §5.3⑤）：
 *       推断零道 / 多道 / 旧码降级（需选套选部位）⇒ 抛 {@code NO_PENDING_OPERATION} /
 *       {@code SET_ALREADY_COMPLETED} / {@code SET_HAS_NO_OPERATIONS}（本套零关联工序行，
 *       issue #4871）/ {@code SCAN_NEEDS_SELECTION}，<b>一个字节都不写</b>
 *       {@code production_work_logs}（红证见 {@code ProductionScanCompleteServiceTest}）；</li>
 *   <li><b>一次事务</b>（{@link ProductionService#applyScanComplete}，跨 bean 调用 ⇒ 代理生效）：
 *       报工明细 + CAS（{@code done_qty}/{@code status}）+ {@code done_at} + <b>{@code started_at} /
 *       {@code worker_id} / {@code worker_name}（领活时刻与领活人，#4967）</b> + **全部工序完成** ⇒
 *       加工单 {@code completed}（#4961：判据不再是「必完全绿」），要么全成要么全不成；</li>
 *   <li>回执带「本道完成 + 本套进度 + <b>剩余待报候选</b>」⇒ 工人显式选择下一笔（不再按顺序推断）。</li>
 * </ol>
 *
 * <h2>🔴 2026-09-21 语义改判（issue #4967，用户逐字裁定①）</h2>
 * <p>原文的前提是「<b>先生产 → 做完扫一次</b>（报工 = 完工）」，而真实车间是
 * 「<b>先扫码领活 → 再生产；完工不扫</b>」（用户逐字：「我选 1，但是工人都是先扫码报工后再真实进行生产，
 * 不是先生产再扫码报工」）。本次只改<b>语义 / 文案 / 落码</b>：</p>
 * <ul>
 *   <li>🔴 <b>记账时点不变</b> —— 仍是扫码那一次推进 {@code done_qty} + 记计件（不把记账搬到「完工」，
 *       那需要一个新的完工信号 = 回到 C 模式，用户未选）；</li>
 *   <li>{@code started_at} / {@code worker_id} / {@code worker_name} 由「C 模式预留」<b>转正</b>
 *       为默认路径写入（列 V92 已建 ⇒ <b>不新增迁移</b>）；</li>
 *   <li>按钮 / 页面文案由【完成】改为【开工】/【领活】；</li>
 *   <li>解析响应**追加** {@code set_overview}（本套 → 部位 → 工序明细）⇒ 工人扫一次就看到
 *       「这一套还有哪几道没做」（交付物 2，单一口径在解析面，页面不再自己聚合）。</li>
 * </ul>
 *
 * <p>🔴 <b>改判交叉引用（2026-10-14，issue #6868 文案口径统一包；用户同日逐字裁定②「工人屏全部统一到『报』」，
 * 承接裁定①「扫码领活改成扫码报工」）：上面那条「按钮 / 页面文案由【完成】改为【开工】/【领活】」里的
 * <b>可见文案已再次改判为【报工】</b>（工人屏统一到「报」）—— 该条只记录 #4967 当时的形态，
 * 现行口径以 <b>frontend/bmini-app/report-h5/src/render.mjs</b> 的可见字面量与
 * <b>frontend/bmini-app/report-h5/tests/worker-h5-page.test.mjs</b> 的断言为准。
 * 本类（记账侧）<b>行为与语义一字未动</b>：记账时点 / {@code started_at} / {@code done_at} / {@code done_qty} /
 * 计件、端点、请求体、幂等键全部不变 —— 2026-10-14 改的只是<b>工人可见的文案词</b>。</p>
 *
 * <p>⚠️ <b>边界（如实登记，不粉饰）</b>：{@code done_at} 今天记的是<b>领活</b>时点（<b>名不副实</b>）
 * ⇒ 设计 §6 的「卡在哪」判据降级为「领了没做」；且最后一道必完工序<b>被领活</b>时加工单即
 * {@code completed} ⇒ 系统上的「完工」早于真实完工、{@code 完工 → 发货} 会提前放行
 * （用户已知悉并接受）。</p>
 *
 * <p><b>为什么是新端点（而不是复用既有 {@code .../report}）</b>：既有端点的 URL 里**强制**给了
 * {@code orderId} + {@code operationId} ⇒「哪道工序」是**客户端**决定的；A 模式把这件事交给系统
 * （推断 + 一键改），若复用就得让前端先解析再报工（两次请求），而「未确定」这个态在客户端无处安放
 * —— 设计 §4.2 方案 A 已定：**新增**入口、**不改** {@code report}（含不加 {@code @Transactional}）。
 * 路径走 {@code /api/worker/**}：工人身份由服务端从 session 解（issue #4733），且工人到不了
 * {@code /api/admin/**}。</p>
 *
 * <p><b>与设计的偏离（照实登记）</b>：</p>
 * <ul>
 *   <li>数量默认取<b>剩余应做</b>（应做 − 已报），不是设计 §4.1 字面的「应做数量」：既有
 *       {@code assertWithinPlannedQty} 对超上限是**拒绝不 clamp**（issue #4116 §5-3 的刻意口径），
 *       照字面默认「应做」会让「报了 6/11 米」的续报**一提交就 422**（与切片 ① 登记的「部分报工
 *       仍可继续」直接冲突）。首次报工两者相同（剩余 = 应做）。</li>
 *   <li>回执的「剩余候选」是**尽力而为**（{@code next_operation} / {@code next_alternatives}）：
 *       报工已提交后再解析一次；解析抛错只记 warn 并给 {@code null}，**绝不**让已提交的报工
 *       变成失败响应 —— 那会让调用方释放幂等键重试，把一次报工记两遍（静默重复计件）。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProductionScanCompleteService {

    /**
     * 幂等端点标识（诊断用；与 Controller 路径逐字一致 —— 改路径必须同改此处）。
     * 与 {@link ProductionService#ENDPOINT_REPORT} 是**两个**端点 ⇒ 同键跨端点复用会在
     * {@code client_request_keys.endpoint} 留证。
     */
    public static final String ENDPOINT_SCAN_COMPLETE = "POST /api/worker/production/scan/complete";

    private final ProductionScanService scanService;
    private final ProductionService productionService;
    private final ClientRequestIdService clientRequestIdService;
    /**
     * 工人档案（issue #7749 / #9822）：只读「这位工人绑定的工序集合」，与扫码读面**同一份**来源
     * （{@code users.worker_operations}）—— 写路径如果另算一套，就会出现「屏上是 A、记的是 B」。
     */
    private final WorkerAdminService workerAdminService;

    /**
     * 成品入库（issue #7845）：**打包**工序报工成功那一次 ⇒ 这一件（套 × 部位）进成品仓。
     *
     * <p>字段注入（{@code @RequiredArgsConstructor} 的构造签名被既有测试直接装配，不能加参数）；
     * 未接线（切片测试 / 老上下文）⇒ 回执不带 {@code finished_inbound}，报工行为一字不变。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private FinishedGoodsService finishedGoodsService;

    /**
     * 部位码表（issue #10352）：旧码（加工单级 {@code /o/}）选完套 + 部位后，请求里只有加工单级
     * token，成品入库需要按「套 × 部位」解析出这一件真正的部位码；字段注入（构造签名不动）。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.migao.admin.mapper.ProcessingSetPartTokenMapper setPartTokenMapper;

    /** 套件 Mapper（issue #10365）：旧码免选时用 scan 的套号反查 setId，再用 setId+部位换部位码入库。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProcessingOrderSetMapper orderSetMapper;

    /**
     * 扫码<b>开工（领活）</b>—— A 模式闭环的唯一写入口（issue #4967 起语义 = 开工 / 领活，
     * 记账时点与实现一字未变）。
     *
     * @param body             {@code token}（必填）+ 可选 {@code operation_id}（一键改）、
     *                         {@code qty} / {@code qualified_qty} / {@code work_type}
     * @param tenantId         当前租户
     * @param clientRequestId  幂等键（{@code X-Client-Request-Id}）；缺失/空白 ⇒ 原路径逐字不变
     * @param identity         🔴 由**服务端**从工人 session 解出（body 里的 worker_id/worker_name
     *                         一个字节都不读 —— 那是工资凭证的根，见 issue #4733）
     * @return 报工结果（{@link ProductionService#applyScanComplete} 的键）+ 套号/部位/本套进度/剩余候选
     */
    public Map<String, Object> complete(Map<String, Object> body, Long tenantId,
                                        String clientRequestId, WorkerIdentity identity) {
        // ① 先占位：同键重复请求**不执行**（不落明细、不累加、不推进完工判定）
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_SCAN_COMPLETE)) {
            Map<String, Object> replayed = productionService.replayFirstResult(tenantId, clientRequestId);
            log.info("[扫码完成幂等] 同键重复请求：跳过执行，回放首次结果 tenantId={}", tenantId);
            return replayed;
        }
        Map<String, Object> result;
        try {
            result = doComplete(body, tenantId, identity);
        } catch (RuntimeException e) {
            // 执行失败（校验/推断不确定/超上限/并发冲突/DB 错误）⇒ 释放占位，同 report 的取舍
            clientRequestIdService.discard(tenantId, clientRequestId);
            throw e;
        }
        // 落结果快照（同键后续请求回放它）——**在 try 之外**：快照写失败时**不得**释放占位
        // —— 报工已经落库，宁可让同键请求 fail-closed 报错（30 分钟后由陈旧占位回收自愈），
        // 也不能把一条已生效的报工重新开放执行（释放占位 ⇒ 同键重试被当成首次 ⇒ 再记一笔）。
        // issue #4814：本行原先落在 try 内 ⇒ 快照写失败会走 catch 的 discard，与上面这句以及
        // 类注释的「失败 ⇒ 释放占位」相冲突；按**记账已生效**这一事实收口到 fail-closed。
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        return result;
    }

    /** 解析 → 工序确定性校验 → 事务记账 → 回执（占位成功后才执行）。 */
    private Map<String, Object> doComplete(Map<String, Object> body, Long tenantId, WorkerIdentity identity) {
        String token = ProductionService.str(body == null ? null : body.get("token"));
        if (!StringUtils.hasText(token)) {
            throw BusinessException.validationError("扫码内容不能为空（token 缺失）");
        }
        String pickedOperationId = ProductionService.str(body == null ? null : body.get("operation_id"));
        // 🔴 旧码收口（issue #4794）：工人从降级清单里选的（套 + 部位）。**只加不改** ——
        // 两个键都不给 ⇒ 下面那条「旧码降级 ⇒ 422 SCAN_NEEDS_SELECTION」一字不动。
        // ⚠️ **新码路径不读**这两个键（码已给出套 × 部位）⇒ 对已有新码零影响。
        String setId = ProductionService.str(body == null ? null : body.get("set_id"));
        String orderItemId = ProductionService.str(body == null ? null : body.get("order_item_id"));
        // 工人档案上绑定的工序集合（issue #9822）：读面与写面**同一个**判据，屏上选中的是它、记的也是它。
        List<String> workerOperations = boundOperationsOf(identity);

        // 解析 + 推断 = 切片 ① 的**同一份**实现（新码优先，未命中回落既有四形态）
        Map<String, Object> scan = scanService.resolve(token, pickedOperationId, setId, orderItemId, tenantId,
                workerOperations);

        // 🔴 旧码降级形态（设计 §2.6）：只到加工单级 ⇒ 必须由工人选套 + 选部位。
        // **绝不默认取第 1 套** —— 默认 = 把进度/计件静默记到错的套上（正是要治的病）。
        // 本切片不提供选择交互（切片 ⑤）⇒ fail-closed 拒绝，并指路既有逐道报工入口。
        if (ProductionScanService.GRANULARITY_ORDER.equals(scan.get("granularity"))) {
            throw new BusinessException("SCAN_NEEDS_SELECTION",
                    "这是加工单级旧码（不含套号/部位），无法确定本次做的是哪一樘窗的哪个部位 ⇒ 拒绝记账",
                    422,
                    "请在工序列表里按部位逐道报工（旧码不默认取第 1 套：那会把进度记到错的窗上）；"
                            + "重新打印带套号 + 部位的新任务卡即可恢复一次扫码完工");
        }

        // 🔴 硬约束：工序必须确定（设计 §3.3 / §5.3⑤）。切片 ① 已保证「绝不产出非唯一确定的工序」，
        // 本类是**记账侧**的那一半：operation 为空（本套零关联工序行 / 无待做工序 / 本套已完成）
        // ⇒ 拒绝，不猜、不静默取第一道。
        @SuppressWarnings("unchecked")
        Map<String, Object> operationView = (Map<String, Object>) scan.get("operation");
        if (operationView == null) {
            // 🔴 绑定工人（issue #7749 / #9822）：他们的工序在本件没有 / 已做完 / 多道待选 ⇒ 给**说人话**的拒绝。
            // 走下面那条「推断不出待做工序」会把责任说成「系统推断不出来」，而真相是「这不是你的活」。
            if (!workerOperations.isEmpty()) {
                String names = com.migao.admin.worker.WorkerOperations.describe(workerOperations);
                String state = String.valueOf(scan.get("worker_operation_state"));
                if ("select".equals(state)) {
                    // ≥2 道都有活（issue #9822）：服务端**不猜**，必须由工人在屏上显式选一道。
                    throw new BusinessException("WORKER_OPERATION_AMBIGUOUS",
                            "你绑定了多道工序（" + names + "），本件有不止一道活 ⇒ 请先在屏上选一道再报工"
                                    + "（本次未记账）",
                            422,
                            "点屏上「选工序」里的任意一道（只列你绑定的工序）后重试；"
                                    + "不选就报工会把计件记到猜的那道，所以在选之前系统不记账");
                }
                boolean done = "done".equals(state);
                throw new BusinessException("WORKER_OPERATION_NOT_PENDING",
                        "你的工序是「" + names + "」——本件"
                                + (done ? "的这道工序已经做完了" : "没有这道工序")
                                + "，本次没有可报的活（未记账）",
                        409,
                        done ? "这一件你不用再报了；换一件扫，或让管理员在「工人档案」里改你绑定的工序"
                                : "这一件不用你报；如确实该你做这道，请让管理员在「工人档案」里改绑定工序");
            }
            // 🔴 多道待做、未绑定（issue #9851）：系统不再按顺序猜「下一道」，必须显式选一道。
            if (scan.get("alternatives") instanceof List<?> candidates && !candidates.isEmpty()) {
                throw new BusinessException("OPERATION_SELECTION_REQUIRED",
                        "本件还有 " + candidates.size() + " 道待做工序，请先选一道再报工（本次未记账）",
                        422,
                        "在屏上「选工序」里点这次真正做的那一道后重试；不选就报工会把计件记到猜的那道");
            }
            // 🔴 「本套一行工序都没关联」≠「本套做完了」（issue #4871）：`completed` 键 = `chosen == null`
            // —— 这两态**共用**同一个值（`ProductionScanService#setPositionView`）⇒ 只读 `completed`
            // 会把「存量单的工序行 set_id/set_no 全 NULL、挂不上套」说成「工序都已完成」= **假陈述**。
            // 判据 = 解析面**已算好并透传**的 `set_progress.total`（不在这里重查库 = 不造第二份口径）：
            //   `total == 0` ⇒ 本套零关联工序行（存量数据未回填）⇒ **自己的码 + 诚实措辞 + 指路**；
            //   `total >  0` ⇒ 真「都已完成」⇒ 下面那条（码 / 状态码 / 文案**一字不动**）。
            // 取不到 total（旧码降级形态 `set_progress` 为 null = 判不出是哪一套）⇒ **未知，不猜**
            // ⇒ 走原有分支，绝不据此断言「零关联工序行」。
            if (totalSetOperations(scan) == 0) {
                throw new BusinessException("SET_HAS_NO_OPERATIONS",
                        "本套（" + scan.get("set_no") + "）没有关联工序行（存量数据未回填）"
                                + "⇒ 没有可报的工序（本次未记账）",
                        409,
                        "请按部位逐道报工（生产 → 加工单 → 工序列表）；或重新实例化本单以补挂工序的套归属");
            }
            if (Boolean.TRUE.equals(scan.get("completed"))) {
                throw new BusinessException("SET_ALREADY_COMPLETED",
                        "本套（" + scan.get("set_no") + "）的工序都已完成，没有可报的工序（本次未记账）",
                        409,
                        "请勿重复提交；若实际还有活没干，请先在「生产 → 工序库」补该部位的工序");
            }
            throw new BusinessException("NO_PENDING_OPERATION",
                    "本套（" + scan.get("set_no") + "）的该部位没有待做工序 ⇒ 工序未确定，不得记账",
                    422,
                    "请刷新本单工序进度后重试；若确认还有活，请在「生产 → 工序库」补齐该部位的工序"
                            + "（系统不猜工序：计件记到猜的那道会发错工资）");
        }

        String operationId = String.valueOf(operationView.get("operation_id"));
        String workTypeForPiece = ProductionService.str(body == null ? null : body.get("work_type"), "normal");
        if (!ProductionService.WORK_TYPES.contains(workTypeForPiece)) {
            throw BusinessException.validationError("work_type 仅支持 normal/rework/scrap");
        }
        if (ProductionScanService.isVirtualPieceOperation(operationId)) {
            return completeVirtualPiece(token, scan, operationView, workTypeForPiece, identity, tenantId,
                    setId, orderItemId, workerOperations);
        }
        String orderId = String.valueOf(scan.get("order_id"));
        // 定位（与既有报工**同一份**判据）：订单 → 活跃加工单 → 活跃工序实例（三重校验）
        Order order = productionService.resolveOrder(orderId, tenantId);
        ProcessingOrder po = productionService.requireActiveProcessingOrder(order, tenantId);
        ProcessingPositionOperation op = productionService.requireActiveOperation(po.getId(), operationId, tenantId);
        // 🔴 「质检」工序没有报工动作（issue #7186）：与逐道报工**同一份**判据（不复制第二套文案）。
        DocumentOperationLinkage.rejectManualReport(op);

        // 数量：默认 = 剩余应做（首次报工 = 应做数量；见类注释的偏离登记）
        BigDecimal qty = ProductionService.bd(body == null ? null : body.get("qty"), null);
        if (qty == null) {
            qty = plannedRemaining(op);
            if (qty.signum() <= 0) {
                // 读到这里仍是 pending、但数量已满 = 并发/刚被别人报满（CAS 也会拦，这里给更准的话）
                throw new BusinessException("OPERATION_ALREADY_ADVANCED",
                        "工序「" + op.getOperationName() + "」已报满（本次未重复计件）",
                        409,
                        "请下拉刷新本加工单工序进度后再确认是否仍需报工");
            }
        }
        if (qty.signum() <= 0) {
            throw BusinessException.validationError("qty 必须大于 0");
        }
        Object rawQualified = body == null ? null : body.get("qualified_qty");
        BigDecimal qualifiedQty = rawQualified == null ? qty : ProductionService.bd(rawQualified, qty);
        if (qualifiedQty.signum() < 0) {
            throw BusinessException.validationError("qualified_qty 不能为负");
        }
        String workType = ProductionService.str(body == null ? null : body.get("work_type"), "normal");
        if (!ProductionService.WORK_TYPES.contains(workType)) {
            throw BusinessException.validationError("work_type 仅支持 normal/rework/scrap");
        }

        // ② 一次事务（跨 bean 调用 ⇒ @Transactional 代理生效）：明细 + CAS + done_at + 完工判定
        //    + 裁剪批次核对（issue #7647）：同事务 ⇒ 批次账写失败则本次报工整体回滚。
        //    `batch_no` 只在「工序名恰好=裁剪且该 SKU 按批次入库」时被消费（判定在
        //    `ProductionService#cuttingBatchItem`，本类不复制第二份）；其余工序一个字节都不读。
        String cuttingBatchNo = ProductionService.str(body == null ? null : body.get("batch_no"));
        Map<String, Object> result = productionService.applyScanComplete(
                order, po, op, qty, qualifiedQty, workType, identity, tenantId, cuttingBatchNo);

        // ③ 一屏闭环回执：本道完成 + 本套（套号/部位/进度）+ 剩余待报候选
        result.put("set_no", scan.get("set_no"));
        result.put("position", scan.get("position"));
        // 本套工序总览（issue #4967 交付物 2）：**原样透传解析面的那一份**（`resolve` 已算好）
        // ⇒ 工人领活成功后**无需再请求一次**就看到「这一套还有哪几道没做」，
        // 且与扫码那一次看到的是**同一份**口径（不在回执里另算一遍 = 不造第二份聚合）。
        result.put("set_overview", scan.get("set_overview"));
        result.put("rerouted", Boolean.TRUE.equals(operationView.get("rerouted")));
        enrichRemainingOperations(result, token, setId, orderItemId, tenantId, workerOperations);
        // ④ 打包工序 ⇒ 成品入库（issue #7845）：用户 2026-10-26 逐字「只有打包工序绑定了成品帘入库…
        //    扫码后除了自动报工，还需要生成成品入库单」「打包扫码报工时就需要确认质检结果和成品入库&打入库标签」。
        // issue #10365：旧码「整单只有一套×一个部位」时，resolve() 会免选直接给部位级视图（H5 不带
        // set_id）⇒ 成品入库要从 scan 的套号反查这一件的部位码，不能只认请求体里的 setId。
        String finishedSetId = StringUtils.hasText(setId) ? setId
                : resolveSetIdFromScan(po, scan, tenantId);
        attachFinishedInbound(result, order, op, scan, token, finishedSetId, identity, tenantId, workType);
        return result;
    }

    /**
     * 从已解析的 scan 反查这一件的 setId（issue #10365）：只认「当前活跃加工单 + 套号 + 未删」。
     * 查不到/映射未接线 ⇒ null（保持旧行为，不猜）。
     */
    /**
     * 件级虚拟工序报工（V260 / issue #10438）：专属件（余料带回 / 已报完工序后的绑带）
     * **没有可重复计的路线工序**，这一步只做一件事实 —— 把这一件送进成品仓并回下入库标签。
     *
     * <p>与打包工序的入库不同：失败必须整体失败（不能「报成功了但没有入库」——这一步没有别的落库，
     * 失败即未发生，调用方可以重试）；幂等由入库入口「已在库 ⇒ 直接返回既有」兜住。</p>
     */
    private Map<String, Object> completeVirtualPiece(String token, Map<String, Object> scan,
                                                     Map<String, Object> operationView, String workType,
                                                     WorkerIdentity identity, Long tenantId, String setId,
                                                     String orderItemId, List<String> workerOperations) {
        if (finishedGoodsService == null) {
            throw new BusinessException("FINISHED_INBOUND_UNAVAILABLE",
                    "成品入库服务未就绪，本次未登记专属件（未报工成功）", 503,
                    "请联系管理员检查服务装配后重试");
        }
        if (!"normal".equals(workType)) {
            throw BusinessException.validationError("专属件只支持正常报工（返工 / 报废不生成成品入库单）");
        }
        String orderId = String.valueOf(scan.get("order_id"));
        Order order = productionService.resolveOrder(orderId, tenantId);
        String operator = identity == null ? null
                : (StringUtils.hasText(identity.workerName()) ? identity.workerName() : identity.workerId());
        Map<String, Object> inbound = finishedGoodsService.receiveByScanReport(tenantId, order, token, operator);
        if (inbound == null) {
            throw new BusinessException("FINISHED_INBOUND_MISSING_TOKEN",
                    "这张专属件码没能生成成品入库单（本次未报工成功）", 409,
                    "请让管理员检查该专属件码是否属于本订单后重试");
        }
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("operation_id", operationView.get("operation_id"));
        result.put("done_qty", 1);
        result.put("status", "done");
        result.put("order_completed", false);
        result.put("worker_name", identity == null ? null : identity.workerName());
        result.put("identity_source", identity == null ? null : identity.source());
        result.put("set_no", scan.get("set_no"));
        result.put("position", scan.get("position"));
        result.put("set_overview", scan.get("set_overview"));
        result.put("rerouted", false);
        result.put("finished_inbound", inbound);
        enrichRemainingOperations(result, token, setId, orderItemId, tenantId, workerOperations);
        return result;
    }

    private String resolveSetIdFromScan(ProcessingOrder po, Map<String, Object> scan, Long tenantId) {
        if (orderSetMapper == null || po == null || scan == null) {
            return null;
        }
        String setNo = ProductionService.str(scan.get("set_no"));
        if (!StringUtils.hasText(setNo)) {
            return null;
        }
        ProcessingOrderSet set = orderSetMapper.selectOne(new LambdaQueryWrapper<ProcessingOrderSet>()
                .eq(ProcessingOrderSet::getTenantId, tenantId)
                .eq(ProcessingOrderSet::getProcessingOrderId, po.getId())
                .eq(ProcessingOrderSet::getSetNo, setNo)
                .eq(ProcessingOrderSet::getDeleted, 0)
                .last("LIMIT 1"));
        return set == null ? null : set.getId();
    }

    /**
     * 回执里的「成品入库」块（issue #7845）—— **只对打包工序、只对正常报工**生成。
     *
     * <p>🔴 三条纪律：</p>
     * <ol>
     *   <li><b>不改变报工结论</b>：报工已落库，入库失败**绝不**变成失败响应（否则调用方会释放幂等键
     *       重试 ⇒ 同一笔报工记两遍）；失败只写 {@code finished_inbound_error} 并留 warn（同
     *       {@link #enrichRemainingOperations} 的取舍），订单打包动作会补剩余；</li>
     *   <li><b>只绑打包</b>：判据 = {@link FinishedGoodsService#isPackOperation}（关键词与授权判据同一常量）；</li>
     *   <li><b>返工 / 报废不入库</b>：那两笔是「这件没做好」，进成品仓会把不合格品算成可发货库存。</li>
     * </ol>
     */
    private void attachFinishedInbound(Map<String, Object> result, Order order,
                                       ProcessingPositionOperation op, Map<String, Object> scan,
                                       String token, String setId, WorkerIdentity identity, Long tenantId,
                                       String workType) {
        result.put("finished_inbound", null);
        boolean optionPiece = com.migao.admin.entity.ProcessingSetPartToken.KIND_OPTION
                .equals(scan.get("piece_kind"));
        if (finishedGoodsService == null
                || (!FinishedGoodsService.isPackOperation(op.getOperationName()) && !optionPiece)) {
            return;
        }
        if (!"normal".equals(workType)) {
            result.put("finished_inbound_skipped", "这一笔不是「正常」报工（返工 / 报废）⇒ 不入成品库");
            return;
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> position = (Map<String, Object>) scan.get("position");
        String itemId = position == null ? null : ProductionService.str(position.get("order_item_id"));
        if (!StringUtils.hasText(itemId)) {
            // 旧码降级 / 套级回落：没有「这一件」⇒ 没有可入库的颗粒度（不猜、不按订单行凑）
            result.put("finished_inbound_skipped", "这次报工没有指定部位（套级 / 旧码）⇒ 不入成品库");
            return;
        }
        String operator = identity == null ? null
                : (StringUtils.hasText(identity.workerName()) ? identity.workerName() : identity.workerId());
        // 旧码（加工单级 token）+ 选套选部位（issue #10352）：加工单级 token 不是部位码，
        // 直接拿它入库会解析不到 → 成品入库卡不出现；按「套 × 部位」换成这一件的部位码再入库。
        String inboundKey = token;
        if (!optionPiece && StringUtils.hasText(setId) && setPartTokenMapper != null) {
            com.migao.admin.entity.ProcessingSetPartToken part =
                    setPartTokenMapper.selectBySetPart(tenantId, setId, itemId);
            if (part != null && StringUtils.hasText(part.getToken())) {
                inboundKey = part.getToken();
            }
        }
        try {
            Map<String, Object> inbound = finishedGoodsService.receiveByScanReport(tenantId, order, inboundKey, operator);
            result.put("finished_inbound", inbound);
            if (inbound == null) {
                result.put("finished_inbound_error", "这件没有可入库的成品码（没有生成成品入库单）");
            }
        } catch (RuntimeException e) {
            log.warn("[扫码完成] 成品入库没生成（本次报工已成功落库，库存以打包/发货时点补齐）: "
                    + "tenant={}, orderId={}, error={}", tenantId, order.getId(), e.getMessage());
            result.put("finished_inbound_error", "成品入库单没生成成功：请让管理员在「库存 → 成品入库」核对后补单");
        }
    }

    /**
     * 回执里的「剩余待报候选」（issue #9851：不再按顺序给「下一道」）。
     *
     * <p>🔴 <b>尽力而为</b>：此时报工**已经提交**，解析失败绝不能变成失败响应 —— 那会让调用方
     * 释放幂等键并重试，把一次报工记两遍（静默重复计件）。故只记 warn + 显式给 {@code null}
     * （键都在，值是 null = 未知，不是「没有待做工序」）。</p>
     */
    private void enrichRemainingOperations(Map<String, Object> result, String token, String setId,
                                           String orderItemId, Long tenantId, List<String> workerOperations) {
        try {
            Map<String, Object> next = scanService.resolve(token, null, setId, orderItemId, tenantId,
                    workerOperations);
            result.put("set_progress", next.get("set_progress"));
            result.put("set_completed", next.get("completed"));
            result.put("next_operation", next.get("operation"));
            result.put("next_alternatives", next.get("alternatives"));
            // 🔴 下一屏的批次判据（issue #7647）也必须**来自这次重解析**，不能沿用上一屏的；
            //    多道待做 ⇒ 无唯一 operation ⇒ 三个键按不需要处理（键恒在）。
            result.put("next_batch_required", Boolean.TRUE.equals(next.get("batch_required")));
            result.put("next_batch_no", next.get("batch_no"));
            result.put("next_batch_candidates", next.get("batch_candidates"));
            // 报工后的本套工序总览（issue #10337 F-05）：上面的「透传解析面那一份」是**报工前**的快照，
            // 工人报完后页头已说「都已报工」而列表行仍是「待报工」——回执必须以这次重解析的为准。
            result.put("set_overview", next.get("set_overview"));
        } catch (RuntimeException e) {
            log.warn("[扫码完成] 剩余待报候选解析失败（本次报工已成功落库，仅缺该提示）: error={}",
                    e.getMessage());
            result.put("set_progress", null);
            result.put("set_completed", null);
            result.put("next_operation", null);
            result.put("next_alternatives", List.of());
            // 解析失败 ⇒ 「下一屏要不要批次」**未知** ⇒ 按不需要处理（宁可不显示，也不摆一个没人能填的必填框）；
            // 真报上去缺批次时服务端仍会 422 并给出可行动文案。
            result.put("next_batch_required", Boolean.FALSE);
            result.put("next_batch_no", null);
            result.put("next_batch_candidates", java.util.List.of());
        }
    }

    /**
     * 本套**活跃工序实例总数**（解析面的 {@code set_progress.total}，issue #4871）。
     *
     * <p>🔴 <b>只读解析面那一份</b>（{@code ProductionScanService#setPositionView} 已算好并透传）——
     * 在记账侧再查一次库就是第二份口径（两处迟早不同）。</p>
     *
     * @return {@code ≥ 0} = 总数；<b>{@code -1} = 未知</b>（旧码降级形态的 {@code set_progress}
     *         为 {@code null}：判不出是哪一套）⇒ 调用方<b>不得</b>据此断言「零关联工序行」（不猜）
     */
    private static int totalSetOperations(Map<String, Object> scan) {
        Object progress = scan.get("set_progress");
        Object total = progress instanceof Map<?, ?> view ? view.get("total") : null;
        return total instanceof Number number ? number.intValue() : -1;
    }

    /**
     * 这位工人档案上绑定的逻辑工序集合（issue #9822）；未绑定 / 档案读不到 ⇒ 空列表
     * （= 待做多道时由工人显式选择，issue #9851）。
     */
    private List<String> boundOperationsOf(WorkerIdentity identity) {
        if (identity == null) {
            return List.of();
        }
        var worker = workerAdminService.findOwnedWorker(identity.workerId());
        return worker == null
                ? List.of()
                : com.migao.admin.worker.WorkerOperations.storedList(worker.getWorkerOperations());
    }

    /** 剩余应做数量 = 应做 − 已报（下限 0；`qty`/`done_qty` 为 NULL 按 0 读，与 isDone 同口径）。 */
    private static BigDecimal plannedRemaining(ProcessingPositionOperation op) {
        BigDecimal planned = op.getQty() == null ? BigDecimal.ZERO : op.getQty();
        BigDecimal done = op.getDoneQty() == null ? BigDecimal.ZERO : op.getDoneQty();
        BigDecimal remaining = planned.subtract(done);
        return remaining.signum() < 0 ? BigDecimal.ZERO : remaining;
    }
}
