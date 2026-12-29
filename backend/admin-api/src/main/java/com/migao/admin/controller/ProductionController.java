package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.TenantOwnedResource;
import com.migao.admin.worker.WorkerIdentity;
import com.migao.admin.service.ClientRequestIdService;
import com.migao.admin.service.OrderLogisticsWriter;
import com.migao.admin.service.OrderLifecycleService;
import com.migao.admin.service.OrderService;
import com.migao.admin.service.OrderShipmentService;
import com.migao.admin.service.OrderStatusTransitions;
import com.migao.admin.service.ProcessingOrderService;
import com.migao.admin.service.ProductionOperationCommandService;
import com.migao.admin.service.ProductionOperationDefinitionService;
import com.migao.admin.service.ProductionOperationPositionCommandService;
import com.migao.admin.service.ProductionOperationQueryService;
import com.migao.admin.service.ProductionInstanceRepricingService;
import com.migao.admin.service.ProcessingFeeCombinationCommandService;
import com.migao.admin.service.ProcessingFeeQueryService;
import com.migao.admin.service.ProductionRoutingCommandService;
import com.migao.admin.service.ProductionRoutingReadService;
import com.migao.admin.service.ProductionScanService;
import com.migao.admin.service.ProductionOptionCatalogService;
import com.migao.admin.service.ProductionService;
import com.migao.admin.service.ProductionStuckPointService;
import com.migao.admin.service.ProductionTodoService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 生产报工 Controller（issue #3995，M4-G-2）
 *
 * 加工单工序实例化（含二维码 token）/ 工序查询 / 扫码报工 / 计件汇总
 * + 工序库与工艺路线只读查询（issue #4116 P0-2）
 * + 存量单补工序 / 二维码撤销 / 打印计数 / 工序库写面 / 计件工资报表（issue #4202/#4204/#4205）。
 * 真值源：docs/curtain-production-rules.md §1 打印物 / §2 工序库 / §3 工艺路线 / §4 计件 / §5 扫码报工闭环。
 *
 * <p><b>权限口径（本批新增端点逐条声明，见 issue #4104 的控制器级错配台账）</b>：
 * 类级 {@code order:list} 是读口径；**写**端点用方法级 {@code processing:manage} 覆盖
 * （方法级优先，见 {@code PermissionInterceptor.resolveRequirePermission}）。
 * ⚠️ <b>issue #5291</b>：两个**只读**端点（{@code /operations-catalog}、{@code /routings}）改挂生产域
 * **读**码 {@code production:view}（与「工艺配置」节点、Agent 侧 {@code operation_catalog_query} 同码）
 * —— 它们此前用方法级 {@code processing:manage}，只因当时该域没有读码。
 * 🔴 <b>issue #5699（P4）</b>：「工艺配置」页第一屏的**配置族读端点**
 *（{@code /operation-positions}、{@code /route-rules}、{@code /route-rule-options}）与
 * 「加工项管理」页第一屏的两个加工费读端点（{@code /processing-fee-combinations}、
 * {@code /processing-fee-gaps}）按**子菜单粒度**收敛到各自页面的那**一个**码
 *（前者 {@code production:view}、后者亦 {@code production:view}）—— 用户的裁定是
 *「权限粒度到子菜单即可，页内功能不作为权限边界」⇒ 同一子菜单下的端点必须同码，
 * 否则就是判据 12 要治的「菜单看得见、点进去 403」。两个码的持有岗位集合逐值相同 ⇒ **零 delta**；
 * 加工费组合那两个端点此前是**类级** {@code order:list}（授权面 25 个端点）⇒ 这是一处**收窄**，
 * 逐条差量见 P4 的 D1/D2/D3 表。
 * 🔴 <b>issue #5675</b>：{@code /piecework/summary} 改挂本**读**码 ——
 * 它是「计件工资」页的**第一屏读端点**，而该页的菜单节点码（{@code menu.ts}）与前端路由守卫
 * 都已是读码 {@code production:view}；同一份工资聚合也早已在 Agent 侧
 * （{@code /api/admin/agent/production/piecework}，issue #5291 改挂同一读码）可读
 * ⇒ 改前那处不一致的**形态 = 菜单节点码 ≠ 该页第一屏读端点码**：节点 / 路由守卫 / Agent 侧都按读码
 * 放行，只有这个端点仍要管理码 ⇒ 具备「菜单看得见、点进去 403」的显形条件。
 * **可见性零变化**：三个来源（种子 / V129 回填 / `RoleService` 回退）里
 * 持读码的岗位集合与持管理码的岗位集合**逐值相等**（admin + operator）⇒ 改它不放宽也不收窄任何岗位。
 * ⚠️ <b>归因更正（#5675 收口包独立复核）</b>：本段原写「#5291 的**漏改**的第三个只读端点」—— 该归因
 * **已证伪**，故改按形态归因。它的来源是 {@code RegistrationService} 读码目录里过宽的一句（原写
 * 「四个页面的读端点同批改挂本码」，已同批改准）；而 #5291 自己的类注记（本节上一条）逐字只写
 * 「**两个**只读端点」，且工艺配置页第一屏的配置族读端点今天仍由方法级 {@code processing:manage}
 * 把守 —— 那是有断言记录的族级决定
 * （{@code ProductionRoutingReadControllerTest#endpointsDeclareManagePermission}：{@code routeRules} /
 * {@code operationPositions} 必须声明管理码，理由逐字「价目与规则是生产配置面」）⇒ 不存在「第三个漏改」。
 * 🔴 <b>issue #5699（I4）</b>：四个**真写**端点（{@code /instantiate} 建加工单 · {@code /operations/{}/report}
 * 报工 · {@code /print} 打印计数 · {@code /ship} 发货）此前**只由类级读码 {@code order:list}** 把守 ⇒ 现在
 * **逐条补方法级写码** {@code production:execute}。**打印计数**此前那句「故意沿用类级 {@code order:list}」的
 * 理由（打印按钮对客服/销售/财务可见）由**授权**承接 —— 读码 `order:list` 授了 4 个岗位
 * （客服 · 运营 · 销售 · 财务），该写码已同批授予这四个岗位 ⇒ 收窄为零；
 * 新码**只**挂这四个端点（别处一律不挂）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/production")
@RequiredArgsConstructor
@RequirePermission("order:list")
public class ProductionController {

    private final ProductionService productionService;
    private final ProductionOperationQueryService productionOperationQueryService;
    private final ProductionOperationCommandService productionOperationCommandService;
    private final ProductionRoutingCommandService productionRoutingCommandService;
    private final ProcessingOrderService processingOrderService;
    /** 生命周期族的实现点（issue #8681，P2-1e 第六批）：门面 {@code shipWithLogistics} 转发已退休，本控制器直连实现点。 */
    private final OrderLifecycleService orderLifecycleService;

    /** 特殊选项目录配置面（V258，issue #10393）：字段注入，既有 standalone 测试装配不动。 */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionOptionCatalogService productionSpecialOptionService;

    /** 统一进度服务（V279，issue #10813）：后台撤销报工。字段注入以不动既有构造装配。 */
    @org.springframework.beans.factory.annotation.Autowired
    private com.migao.admin.service.ProductionProgressService productionProgressService;

    /**
     * 幂等键单一实现（issue #6157）：本控制器的 {@code /ship} 与工人侧三条写面**共用**它
     * （同一张 {@code client_request_keys} 表，不新造第二套）。
     *
     * <p>与下面几条同款用**字段注入而不是构造参数**：本类构造签名被
     * {@code ProductionControllerTest} / {@code ProductionRoutingReadControllerTest} 显式装配，
     * 加参数会把既有测试的装配都改一遍 —— 而本单的改动面**不应**扩到那里
     * （同 #4308 / #4500 / #4587 的「不复制第二份装配」口径）。Spring 生产装配下该依赖一定非 null
     * （同包 {@code @Service}）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ClientRequestIdService clientRequestIdService;

    /**
     * 发货单写面 owner（issue #6171）：{@code /ship} 收口时把这次发货记成一张**可查的发货单**
     * （{@code order_shipments} + {@code order_shipment_items}，实发数量 = 订单未发余量）。
     *
     * <p>为什么经 owner 而不是在本类里拼列：{@code order_shipment_items} 的真值 owner 是
     * {@link OrderShipmentService}（见其类注释）—— 第二条路自己拼一次列 = 同一真值两处投影。</p>
     *
     * <p>用字段注入而不是构造参数：同 {@link #clientRequestIdService} 的理由（不动既有 6 参构造，
     * 否则 {@code ProductionControllerTest} 的每一处装配都要改）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private OrderShipmentService orderShipmentService;

    /**
     * 订单读面（**只读**，issue #6171）：{@link #assertShippableOrder} 用它取「订单在不在 /
     * 属不属于本租户 / 处不处于可发货状态」—— 这三条要在**任何写之前**判掉（零写前置）。
     *
     * <p>只注入 Mapper（**不**注入服务）：本类只做一次只读的 {@code selectById}。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private com.migao.admin.mapper.OrderMapper orderMapper;

    /**
     * 取号运单绑定（issue #9573 P1a）：发货时可选用 {@code waybillOrderId} 把「取号时落下的运单」
     * 与这次发货对上（{@code created} ⇒ {@code shipped} + 回填发货单 id）。
     *
     * <p>用字段注入而不是构造参数：同 {@link #orderMapper} 的理由（不动既有 6 参构造）。
     * 不传 {@code waybillOrderId} ⇒ 手填路径**逐字不变**（取号始终可选）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private com.migao.admin.service.WaybillBindingService waybillBindingService;

    /**
     * 加工费组合定价（V68，issue #4386）：读面（列表 / 缺口）+ 写面（新建 / 改价 / 停用）。
     *
     * <p>用字段注入而不是构造参数：本类构造签名被 {@code ProductionControllerTest} 的
     * standaloneSetup 显式装配（6 个参数），加参数会把该测试的每一处装配都改一遍 ——
     * 而本单的改动面**不应**扩到既有测试（同 #4308 的「不复制第二份装配」口径）。
     * Spring 生产装配下这两条一定非 null（同包 {@code @Service}）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProcessingFeeQueryService processingFeeQueryService;
    @org.springframework.beans.factory.annotation.Autowired
    private ProcessingFeeCombinationCommandService processingFeeCombinationCommandService;

    /**
     * 新模型只读面（issue #4500：部位价目矩阵 + 规则区）。
     *
     * <p>同上面两个字段的理由用字段注入：本类构造签名被 {@code ProductionControllerTest} /
     * {@code ProductionRoutingReadControllerTest} 显式装配，加构造参数会把既有测试的装配全改一遍
     * —— 而本单的改动面**不应**扩到既有测试（同 #4308 的「不复制第二份装配」口径）。
     * Spring 生产装配下该依赖一定非 null（同包 {@code @Service}）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionRoutingReadService productionRoutingReadService;

    /**
     * 部位价目矩阵**写面**（issue #4587 ② = 母单 #4586 包A）：格内改价 / 改做不做。
     *
     * <p>与上面两条同款用字段注入：本类构造签名被 {@code ProductionControllerTest} 的 standaloneSetup
     * 显式装配（6 个参数），加参数会把既有测试的每一处装配都改一遍 —— 而本单的改动面不应扩到那里。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionOperationPositionCommandService productionOperationPositionCommandService;

    /**
     * 新工序定义读 / 写面（V249，issue #10181）：生产装配下所有工序目录与价目端点走它；
     * 保留字段注入（required=false）以不扩既有 standalone 测试装配（Spring 生产装配必非 null）。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProductionOperationDefinitionService productionOperationDefinitionService;

    /**
     * 扫码解析 + 工序推断（切片 ①，issue #4698）。
     *
     * <p>与上面几条同款用字段注入：本类构造签名被 {@code ProductionControllerTest} 的 standaloneSetup
     * 显式装配（6 个参数），加参数会把既有测试的装配全改一遍 —— 而本单的改动面不应扩到那里。
     * Spring 生产装配下该依赖一定非 null（同包 {@code @Service}）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionScanService productionScanService;

    /**
     * 「卡在哪」的判据与报表（切片 ③，issue #4776；设计 §6）。
     *
     * <p>与上面几条同款用字段注入：本类构造签名被 {@code ProductionControllerTest} 的 standaloneSetup
     * 显式装配（6 个参数），加参数会把既有测试的装配全改一遍 —— 而本单的改动面不应扩到那里。
     * Spring 生产装配下该依赖一定非 null（同包 {@code @Service}）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionStuckPointService productionStuckPointService;

    /**
     * 生产待办聚合（「今天要处理的 N 件事」，issue #5641）。
     *
     * <p>同上面几条的理由用字段注入：本类构造签名被 {@code ProductionControllerTest} 的
     * standaloneSetup 显式装配（6 个参数），加构造参数会把既有测试的每一处装配都改一遍 ——
     * 而本单的改动面**不应**扩到那里（同 #4308 的「不复制第二份装配」口径）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionTodoService productionTodoService;

    /**
     * 未定价实例的**显式补价路径**（issue #4709 C）：只补 {@code NULL}、已有价一律不动、进度不清零。
     *
     * <p>同上面几个字段的理由用字段注入：本类构造签名被 {@code ProductionControllerTest} 的
     * standaloneSetup 显式装配（6 个参数），加构造参数会把既有测试的装配全改一遍 ——
     * 而本单的改动面**不应**扩到那里（同 #4308 的「不复制第二份装配」口径）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired
    private ProductionInstanceRepricingService productionInstanceRepricingService;

    /**
     * 实例化工序 + 生成加工单二维码 token
     * POST /api/admin/production/orders/{orderId}/instantiate
     * body: {"positions":[{"position_name":"布帘","operations":[{seq,operation,group,unit,qty,
     *        unit_price,factor,is_start_marker}]}]}
     * （🔴 `is_must_finish` **已退场**（#4961）：服务端派生路径不再带该键；payload 里残留的该键
     * 被**忽略且不落库** —— 实例列保留为历史载体。）
     *
     * <p>⚠️ {@code unit_price} 为 {@code null}（或缺键）= <b>未定价</b>（V90，issue #4696）⇒
     * 实例快照落 {@code NULL}（**不折 0 元**）；{@code 0} 是<b>显式定价为 0 元</b>，仍是有价。
     * 服务端派生路径（{@code derivePositionPayload}）同样**不回落**工序库行价。</p>
     *
     * <p><b>positions 可选</b>（issue #4202）：缺省/空数组 ⇒ 服务端**按订单派生**
     * （复用生成加工单的工序库路线解析，见 {@link ProcessingOrderService#derivePositionPayload}）。
     * 存量单（生成于「生成即实例化」之前，工序实例与 qr_token 双空）由此获得恢复路径；
     * 对已有实例的单仍是**幂等空操作**（不重插行、不清零 done_qty、token 复用）。</p>
     */
    @AuditLog(action = "instantiate", resourceType = "production")
    @PostMapping("/orders/{orderId}/instantiate")
    @RequirePermission(value = "production:manage", legacy = {"production:execute"})
    public ApiResponse<Map<String, Object>> instantiate(@PathVariable String orderId,
                                                        @RequestBody(required = false) Map<String, Object> body) {
        return ApiResponse.success(productionService.instantiate(
                orderId, withDerivedPositions(orderId, body), TenantContext.getTenantId()));
    }

    /**
     * positions 缺省/空 ⇒ 按订单派生（issue #4202）。显式传入（非空数组）时原样透传，
     * 服务层仍保留「positions 不能为空」的兜底校验（直接调服务层的调用方不会落空实例）。
     */
    private Map<String, Object> withDerivedPositions(String orderId, Map<String, Object> body) {
        Object raw = body == null ? null : body.get("positions");
        if (raw instanceof List<?> positions && !positions.isEmpty()) {
            return body;
        }
        return Map.of("positions",
                processingOrderService.derivePositionPayload(orderId, TenantContext.getTenantId()));
    }

    /**
     * **发货**（issue #4347 §二.2，用户裁定「发货下放到工人扫码端」）。
     * POST /api/admin/production/orders/{orderId}/ship
     * body: {@code {trackingNo, logisticsCompany?, shippingMethod?, logisticsType?, shipperName?}}
     *
     * <p><b>请求体契约（issue #6983 扩写，白名单 fail-closed）</b>：发货页
     * （{@code frontend/admin-web/src/app/(dashboard)/orders/[id]/ship/ShipOrder.tsx}）
     * 收敛到本端点后，页面采集的五件事都有落点 ——
     * {@code trackingNo} 运单号 / {@code logisticsCompany} 承运商 /
     * {@code shippingMethod} 发货方式（{@code logistics} 物流发货 · {@code none} 无需物流）/
     * {@code logisticsType} 物流类型（{@code express} 快递 · {@code logistics} 物流专线）/
     * {@code shipperName} 发货人（发货单纸面「经手人」）。
     * <ul>
     *   <li><b>已知键</b> = 上面五个；出现别的键 ⇒ <b>422 并具名报出</b>（改前是静默丢弃 ——
     *       拼错一个键就变成「2xx 但少记一半」，见 {@link #assertShipBody}）；</li>
     *   <li><b>发货方式</b>非空且 ∉ {logistics, none} ⇒ 422（缺席/空串不拒绝 —— 老调用方只发前两个键）；</li>
     *   <li><b>「无需物流」成立</b>：{@code shippingMethod=none} ⇒ 运单号与承运商都允许为空
     *       （都落空串）。其余形态沿用原有的「运单号必填 + 承运商必填」两条校验
     *       （工人扫码端口径：「没有单号的发货在车间不可核对」）—— 判定本体在
     *       {@link OrderLifecycleService#shipWithLogistics(String, String, String, OrderLogisticsWriter.ShippingDetails)}，
     *       本端点与状态端点**同一份**，不复制。</li>
     * </ul></p>
     *
     * <p><b>为什么是一个原子端点而不是复用两个管理端点</b>：
     * {@code PUT /orders/{id}/logistics} 只记物流**不流转状态**、也**不建发货单**，
     * {@code PUT /orders/{id}/status} 只流转**不记单号** ⇒ 商家发一次货要调两次，中间失败就是
     * 「有单号但没发货」或「发货了没单号」的静默不一致，且 {@code order_shipments} 永远是空的
     * （issue #6983 实测：全表长期 0 行）。发货是**一个动作**，就该是一个入口。</p>
     *
     * <p><b>权限 = 写码 {@code production:execute}</b>（issue #5699 的 **I4**）：发货是**写**动作
     * （流转订单状态 + 落单号），此前只由**类级读码** {@code order:list} 把守 ⇒「写动作由读码把守」
     * （判据 5 的射程只有工具层 ⇒ 端点层这一族此前没有判据看得见）。该写码只把守本控制器的
     * **四个真写端点**（建加工单 / 报工 / 打印 / 发货），并已授予**今日持 {@code order:list} 的四个岗位**
     * （客服 · 运营 · 销售 · 财务）⇒ 有效权限集合**逐值不变**。</p>
     *
     * <p><b>守卫不复制</b>：含加工项订单必须有 completed 加工单这条判定在
     * {@link OrderLifecycleService#shipWithLogistics} 内部（与 {@code updateOrderStatus} 路径**同一份**），
     * 本端点只做转发。</p>
     *
     * <p>🔴 <b>幂等（issue #6157）</b>：本端点此前**完全不认</b> {@code X-Client-Request-Id}
     * —— 同键两次调用**都生效**、运单号被第二次 payload 覆写（实测 7777 → 8888 → 9999），
     * 而 {@code client_request_keys} **0 行**。发货是**涉物流凭证**的写动作，客户端超时重试
     * （HTTP 25s / 工具 30s 窗口客观存在，正是 issue #4037 的立项理由）会把单号静默改写。
     * 修法 = <b>复用</b> {@link ClientRequestIdService}（工人侧那条路同一份实现、同一张表，
     * **不新造第二套**）：占位在调服务**之前**、成功写快照、失败丢弃占位（否则一次失败会把该键占死）。</p>
     *
     * <p>🔴 <b>写序与事务边界是契约的一部分（issue #6181）</b>：本端点是商家发货**整条路**的事务 owner，
     * 三步 = ① {@link #assertShippableOrder}（订单存在 / 归属本租户 / 处于可发货状态 —— <b>零写</b>）
     * ② {@link OrderLifecycleService#shipWithLogistics}（记物流 + 原子流转 {@code shipped}）
     * ③ {@link OrderShipmentService#recordMerchantShipment}（落可查的发货单，数量 = 未发余量，
     * 且**由 ② 的返回值显式告知本次是否真的流转过**）。</p>
     * <p>⚠️ <b>为什么本方法必须 {@code @Transactional}</b>：② 与 ③ 若各自成事务，③ 抛错时 ② 已提交
     * ⇒ 留下「订单已 {@code shipped} + 物流已写 + 单没建 + 返回错误」的部分写入。历史实测（issue #6181）
     * 正是这个形态：③ 自己又用「当前状态是否可发货」判了一次，而那时状态已被 ② 改成 {@code shipped}
     * ⇒ 发货**一律 422**，状态与物流却已经写下去了。⇒ 单一事务边界是**原子性的唯一承载**：
     * 状态流转 + 物流 + 发货单要么全成、要么全不成（判据见
     * {@code com.migao.admin.shipment.ShipmentInvariantGuardTest} 的「事务边界 ⇄ 三步写序」组）。</p>
     */
    @org.springframework.transaction.annotation.Transactional(rollbackFor = Exception.class)
    @AuditLog(action = "ship", resourceType = "production")
    @PostMapping("/orders/{orderId}/ship")
    @RequirePermission(value = "production:manage", legacy = {"production:execute"})
    public ApiResponse<Map<String, Object>> ship(
            @PathVariable String orderId,
            @RequestBody Map<String, String> body,
            @RequestHeader(value = ClientRequestIdService.HEADER, required = false) String clientRequestId) {
        Long tenantId = TenantContext.getTenantId();
        if (!clientRequestIdService.claim(tenantId, clientRequestId,
                OrderShipmentService.ENDPOINT_SHIP_ADMIN)) {
            return ApiResponse.success(replayIfCompleted(tenantId, clientRequestId));
        }
        Map<String, Object> result;
        try {
            result = new java.util.LinkedHashMap<>(shipAtomic(orderId, body, tenantId));
        } catch (RuntimeException e) {
            // 失败必须释放占位，否则该键被永久占死（此后所有重试都被误判为「重复」）
            clientRequestIdService.discard(tenantId, clientRequestId);
            throw e;
        }
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        return ApiResponse.success(result);
    }

    /**
     * 商家发货的**三步写序**（issue #6181）—— 由 {@link #ship} 在**同一个事务**里调用。
     *
     * <p>顺序本身是契约：① 零写前置 ⇒ ② 流转 + 物流 ⇒ ③ 建发货单。把 ③ 放在 ② 之后是**有意**的
     * ——「有发货单但订单没发货」在结构上不可能出现；而 ③ 抛错会把 ② 一起回滚（同一事务）。</p>
     *
     * @return 交给 {@code ClientRequestIdService} 的结果快照（含 {@code shipment_no} / {@code shipment_source}）
     */
    private Map<String, Object> shipAtomic(String orderId, Map<String, String> body, Long tenantId) {
        // ① 零写前置：订单存在 / 归属本租户 / 处于可发货状态 —— 任何写之前判掉
        assertShippableOrder(orderId, tenantId);
        // ①′ 请求体零写前置（issue #6983）：只接受已知键（拼错的键 ⇒ 422，不静默丢弃）
        //     + 发货方式白名单 fail-closed —— 同样在任何写之前。
        OrderLogisticsWriter.ShippingDetails details = assertShipBody(body);
        // ② 记物流 + 原子流转 shipped（加工单守卫在服务内部，与状态端点同一份）
        OrderService.OrderShipmentOutcome outcome = orderLifecycleService.shipWithLogistics(orderId,
                body == null ? null : body.get("trackingNo"),
                body == null ? null : body.get("logisticsCompany"),
                details);
        Map<String, Object> result = outcome.result();
        // ③ 落可查的发货单 —— 🔴 传的是 ② **本次是否真的流转过**（issue #6181 要求 2），
        //    不是「当前状态」（状态已被 ② 写成 shipped，谓词区分不了「刚流转的」与「本来就已发货」）。
        com.migao.admin.entity.OrderShipment shipment = orderShipmentService.recordMerchantShipment(
                orderId, body == null ? null : body.get("trackingNo"),
                body == null ? null : body.get("logisticsCompany"),
                tenantId, outcome.transitioned());
        result.put("shipment_no", shipment.getShipmentNo());
        result.put("shipment_source", shipment.getSource());
        // ④ 取号运单绑定（issue #9573 P1a）：**只在传了** waybillOrderId 时发生 ——
        //    不传 ⇒ 手填路径逐字不变（取号始终可选）。在 ③ 之后、同一事务内：
        //    绑定失败会把 ②③ 一起回滚，不会留下「发货了但运单还挂在 created」。
        String waybillOrderId = body == null ? null : body.get("waybillOrderId");
        if (waybillOrderId != null && !waybillOrderId.isBlank()) {
            waybillBindingService.bind(tenantId, waybillOrderId.trim(), orderId,
                    body.get("trackingNo"), body.get("logisticsCompany"), shipment.getId());
        }
        return result;
    }

    /**
     * 发货请求体的**零写前置**（issue #6983）：已知键白名单 + 发货方式白名单，都在任何写之前判掉。
     *
     * <h2>为什么需要「已知键」这一层</h2>
     * <p>本端点此前用 {@code Map<String,String>} 只读 {@code trackingNo} / {@code logisticsCompany}
     * ⇒ 其余键（含拼错的 {@code trackingNO} / {@code shipper}）被**静默丢弃**：请求 2xx、
     * 而发货人/物流类型/发货方式根本没落库。商家发货页收敛到本端点后，页面采集的字段就靠这条
     * 兜底 —— 宁可 422 说清楚，也不要「看起来成功、其实少记了一半」。</p>
     *
     * <h2>白名单（fail-closed，取值口径与 {@code OrderController.updateLogistics} 逐字同口径）</h2>
     * <ul>
     *   <li>已知键 = {@code trackingNo} / {@code logisticsCompany} / {@code shippingMethod} /
     *       {@code logisticsType} / {@code shipperName} / {@code waybillOrderId}（可选，issue #9573）；</li>
     *   <li>{@code shippingMethod} 非空且 ∉ {logistics, none} ⇒ 422（缺席/空串不拒绝 ——
     *       「没这句话」≠「说了个坏值」，老调用方只发前两个键）；</li>
     *   <li>「物流发货 ⇒ 运单号必填」的**收窄**（{@code shippingMethod=none} + 空运单号合法）
     *       在 {@code OrderLifecycleService.shipWithLogistics} 里，与状态端点**同一份**判定，此处不复制。</li>
     * </ul>
     *
     * @return 交给服务层的三个可选字段（一次构造，避免调用点漏传其中一个 = 静默不覆盖）
     */
    private OrderLogisticsWriter.ShippingDetails assertShipBody(Map<String, String> body) {
        if (body == null) {
            return null;
        }
        // waybillOrderId（issue #9573 P1a）：**可选**的取号绑定键 —— 不传则手填路径逐字不变。
        java.util.Set<String> known = java.util.Set.of(
                "trackingNo", "logisticsCompany", "shippingMethod", "logisticsType", "shipperName",
                "waybillOrderId");
        java.util.List<String> unknown = body.keySet().stream().filter(key -> !known.contains(key)).toList();
        if (!unknown.isEmpty()) {
            throw com.migao.admin.exception.BusinessException.validationError(String.format(
                    "不支持的字段: %s（本端点只接受 %s）", String.join(", ", unknown), known));
        }
        return new OrderLogisticsWriter.ShippingDetails(
                body.get("shipperName"), body.get("logisticsType"), body.get("shippingMethod"));
    }

    /**
     * 商家发货的**零写前置**（issue #6171）：订单存在 + 归属本租户 + 处于可发货/已发货状态
     * （{@link OrderShipmentService#SHIPPABLE_FROM}，与工人路**同一份**状态集合）。
     *
     * <p>为什么要在控制器里先判一次：这一步负责把「订单不存在 / 跨租户 / 状态不可发货」变成
     * **任何写之前**的 4xx；否则会先写物流再被服务层拒绝 —— 在单事务下虽然会回滚，
     * 但「拒绝 = 零写」这条口径就不再有结构保证。加工单守卫 / 物流 / 状态流转仍在服务层
     * （本方法**不复制**它们，只读一次订单）。</p>
     *
     * <p>🔴 <b>{@code shipped} 也在放行之列</b>（与 {@code OrderLifecycleService.shipWithLogistics} 逐字同口径）：
     * 已发货后本路是**补记 / 纠正物流**的合法路径（不流转状态）。若这里把 {@code shipped} 拦掉，
     * issue #6181 要求 ② 的「换新幂等键重复调用**不得**出现『状态变了却 422』」就会以另一种形式复发
     * —— 重复调用拿到 422，而订单确实已经发货。⇒ 拦的是**真正不可发货**的状态
     * （cancelled / completed 等），不是「已经发过货」；pending 自 issue #10458 起允许发货。</p>
     */
    private void assertShippableOrder(String orderId, Long tenantId) {
        com.migao.admin.entity.Order order = orderMapper.selectById(orderId);
        if (order == null || tenantId == null || !tenantId.equals(order.getTenantId())) {
            throw com.migao.admin.exception.BusinessException.notFound("订单");
        }
        String status = order.getStatus();
        if (!OrderShipmentService.SHIPPABLE_FROM.contains(status) && !OrderStatusTransitions.SHIPPED.equals(status)) {
            throw com.migao.admin.exception.BusinessException.validationError(String.format(
                    "当前状态（%s）不可发货：仅 %s 可发货",
                    com.migao.admin.service.OrderStatusTransitions.label(status),
                    OrderShipmentService.SHIPPABLE_FROM.stream()
                            .map(com.migao.admin.service.OrderStatusTransitions::label).toList()));
        }
    }

    /**
     * 同键第二次请求的回放（issue #6157）：回放首次成功的结果快照 + 打 {@code replayed} 标记。
     *
     * <p>占位在飞（首次执行未提交完）时 {@code replay} 自带 fail-closed 语义（异常 + 可行动提示），
     * 不返回空结果、也不静默当首次 —— 与工人侧同口径。</p>
     */
    private Map<String, Object> replayIfCompleted(Long tenantId, String clientRequestId) {
        Map<String, Object> snapshot = clientRequestIdService
                .replay(tenantId, clientRequestId, Map.class)
                .orElseThrow(() -> new com.migao.admin.exception.BusinessException(
                        "REQUEST_IN_PROGRESS",
                        "同一 X-Client-Request-Id 的发货请求正在处理中，本次未重复发货",
                        409,
                        "请勿重复提交；请稍后刷新本单发货状态确认是否已发货"));
        Map<String, Object> replayable = new java.util.LinkedHashMap<>(snapshot);
        replayable.put(OrderShipmentService.REPLAYED_KEY, Boolean.TRUE);
        log.info("[发货幂等] 商家路同键重复请求：跳过执行，回放首次结果 orderId={}",
                replayable.get("order_id"));
        return replayable;
    }

    /**
     * 撤销加工单二维码 token（issue #4202，真值源 §1「token 化、可撤销」）
     * POST /api/admin/production/orders/{orderId}/qr-token/revoke
     *
     * <p>撤销后 qr_token 置空 ⇒ 已打印的码立即失效；再次 instantiate 时重新生成。</p>
     */
    @AuditLog(action = "revoke_qr_token", resourceType = "production")
    @PostMapping("/orders/{orderId}/qr-token/revoke")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> revokeQrToken(@PathVariable String orderId) {
        return ApiResponse.success(
                productionService.revokeQrToken(orderId, TenantContext.getTenantId()));
    }

    /**
     * **重新生成**已撤销的加工单二维码（issue #4287 —— 撤销的**恢复半边**）
     * POST /api/admin/production/orders/{orderId}/qr-token/regenerate
     *
     * <p>撤销后 qr_token 与每张部位码都被置空 ⇒ 此前**没有任何入口**能再发码（商家撤销后印不出
     * 可扫的任务卡）。本端点把那个缺口补上：重新发码（新码 ≠ 已作废的旧码）。</p>
     *
     * <p>权限与 {@code /qr-token/revoke} **同口径**（方法级 {@code processing:manage}）：
     * 两者都是会动作废/重发纸件的写操作。</p>
     *
     * <p>🔴 <b>与 {@code /instantiate} 的区别（本单硬约束）</b>：本端点**只**补码 ——
     * 不碰工序实例、不清 {@code done_qty}、不走工序签名比较。{@code instantiate} 的幂等判据含单价，
     * 工序库改价后一点「重新生成」就会软删旧实例、把 {@code done_qty} 清零 ⇒ 静默清掉该单的计件工资
     * （计件 = Σ 合格数 × 单价 × 系数）⇒ **不得**复用它实现本入口。</p>
     */
    @AuditLog(action = "regenerate_qr_token", resourceType = "production")
    @PostMapping("/orders/{orderId}/qr-token/regenerate")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> regenerateQrToken(@PathVariable String orderId) {
        return ApiResponse.success(
                productionService.regenerateQrToken(orderId, TenantContext.getTenantId()));
    }

    /**
     * 记录一次任务卡打印（issue #4202 边角修复：print_count 此前零写方）
     * POST /api/admin/production/orders/{orderId}/print
     *
     * <p>权限 = **写**码 {@code production:execute}（issue #5699 的 **I4**）：打印计数是**写**动作
     * （{@code print_count} 落库）⇒ 由写码把守。⚠️ 与「方法级覆盖」同批补的是**岗位授权** ——
     * 打印按钮今天对客服/销售/财务可见 ⇒ 该写码已授予这四个岗位（有效权限集合逐值不变）。</p>
     */
    @AuditLog(action = "print", resourceType = "production")
    @PostMapping("/orders/{orderId}/print")
    @RequirePermission("production:execute")
    public ApiResponse<Map<String, Object>> printOrder(@PathVariable String orderId) {
        return ApiResponse.success(
                processingOrderService.recordPrint(orderId, TenantContext.getTenantId()));
    }

    /**
     * 加工单工序树 + 进度
     * GET /api/admin/production/orders/{orderId}/operations
     */
    @GetMapping("/orders/{orderId}/operations")
    public ApiResponse<Map<String, Object>> operations(@PathVariable String orderId) {
        return ApiResponse.success(productionService.getOperations(orderId, TenantContext.getTenantId()));
    }

    /**
     * 扫码解析 + 工序推断（**只读**，切片 ① / issue #4698；设计 §2.3 / §2.6 / §3）
     * GET /api/admin/production/scan?token=…&amp;operation_id=…
     *
     * <p>把「找部位 + 找工序」两步从工人手里拿走（今天 ≥4 步 ⇒ 一次扫码 = 1 步）：</p>
     * <ul>
     *   <li><b>新码</b>（{@code processing_set_part_tokens}，带套带部位）⇒ 返回
     *       {@code granularity="set_position"} + {@code (set_no, position)} + **系统推断的下一道待做工序**
     *       （部位级优先 → 套级回落 {@code rerouted=true}），{@code needs_selection} 为空
     *       —— 部位由码给出，**工人不选**；</li>
     *   <li><b>旧码</b>（既有四形态 qr_token / processing_order_no / order_no / order_id）⇒ 降级形态
     *       {@code granularity="order"} + {@code needs_selection:["set","position"]} + 可选清单
     *       —— 🔴 <b>绝不默认取第 1 套</b>（{@code set_no}/{@code position}/{@code operation} 一律 null）；</li>
     *   <li>{@code operation_id} 可选 = 工人「一键改」（必须属于本次扫码的部位/套，否则 422）。</li>
     * </ul>
     *
     * <p><b>本端点不写库</b>（报工主闭环 = 切片 ②）：它只返回一屏所需数据。
     * 硬约束「工序必须确定」在本层体现为<b>拒绝产出非唯一确定的工序</b>
     * （{@code seq} 重复 ⇒ 422 {@code OPERATION_AMBIGUOUS}，不静默取第一道）。</p>
     */
    @GetMapping("/scan")
    public ApiResponse<Map<String, Object>> scan(
            @RequestParam(name = "token") String token,
            @RequestParam(name = "operation_id", required = false) String operationId) {
        return ApiResponse.success(productionScanService.resolve(
                token, operationId, TenantContext.getTenantId()));
    }

    /**
     * 「卡在哪」卡点报表（**只读**，切片 ③ / issue #4776；设计 §6.1 行① / §6.3）
     * GET /api/admin/production/stuck-points?processing_order_id=…
     *
     * <p><b>A 模式只查「没开工」那一种</b>（裁定②-3，设计 §6 开头逐字：「『卡在哪』<b>在 A 模式下的
     * 口径 = 只有『没开工』那一种</b>」）—— 判据 = 没开工 + 立即前道已完成 + 等待超阈值；
     * 「上道几点完成、等了多久」都可答（D8）。B/C 模式的卡点（「开了没完」）**不在本片**
     * （§6.1 行②仅 C；§8 A3「C 只作预留」）。</p>
     *
     * <p>🔴 「卡了多久」取**前道 {@code done_at}**，<b>绝不用 {@code updated_at}</b>（§6.1 逐字点名
     * 它会被任何更新污染 ⇒ 会静默给出错数）。阈值 = S3 全局默认常量（可配
     * {@code migao.production.stuck-point.wait-threshold-hours}），响应带 {@code threshold_source}
     * ⇒「阈值从哪来」可解释（§6.4；S1 历史中位数属 §8 A2 待裁定，本片不发明）。</p>
     *
     * <p>权限沿用类级 {@code order:list}（读口径；与 {@code /operations}、{@code /piecework} 同款）。</p>
     *
     * @param processingOrderId 可选：只看某一个加工单（缺省 = 本租户全部活跃加工单）
     */
    @GetMapping("/stuck-points")
    public ApiResponse<Map<String, Object>> stuckPoints(
            @RequestParam(name = "processing_order_id", required = false) String processingOrderId) {
        return ApiResponse.success(productionStuckPointService.report(
                processingOrderId, TenantContext.getTenantId()));
    }

    /**
     * 生产概览（**待办优先**，issue #5641）：一屏回答「今天要处理的 N 件事」，数字退第二屏。
     * GET /api/admin/production/todo-overview
     *
     * <p>响应形状与四类口径见 {@link ProductionTodoService}。要点：每一类待办都**直接消费既有判据**
     * （「卡在哪」= {@link ProductionStuckPointService}，含其阈值与 {@code threshold_source} 透传；
     * 「待发货」= {@code OrderService} 的发货守卫）—— 本端点**不新增任何判据**，
     * 第一屏条数与第二屏计数取自**同一份 list**。</p>
     *
     * <p><b>权限 = 方法级 {@code production:view}</b>（生产域**读**码，issue #5291 设立：与
     * 「作业看板 / 工艺配置 / 计件工资」菜单节点、Agent 侧生产读面同码）。这里**不新增权限码**
     * （新增要迁移 + 全租户回填，属过度建设）也不沿用类级 {@code order:list} —— 本端点是
     * <b>生产口径</b>而非订单口径，且无权限必须**拒绝**（403）而不是静默返回空列表。</p>
     */
    @GetMapping("/todo-overview")
    @RequirePermission("production:view")
    public ApiResponse<Map<String, Object>> todoOverview() {
        return ApiResponse.success(productionTodoService.overview(TenantContext.getTenantId()));
    }

    /**
     * 扫码报工（推进工序进度 + 记录个人计件）
     * POST /api/admin/production/orders/{orderId}/operations/{operationId}/report
     * body: {worker_id, worker_name, qty, qualified_qty, work_type(normal/rework/scrap)}
     *
     * <p>幂等键（issue #4116 §5-1）：请求头 {@code X-Client-Request-Id} 非空时按
     * {@code (tenantId, 键)} 去重 —— 同一键只真正报工一次，重复到达回放首次结果
     * （响应多一个 {@code replayed:true}）。无键 ⇒ 原路径逐字不变（向后兼容未升级的调用方）。
     * 与下单/建工单复用**同一套** {@link ClientRequestIdService}（同一张表、同一种占位语义）。</p>
     */
    /**
     * 撤销报工（V279，issue #10813）。
     *
     * <p>body：{@code work_log_ids}（必填，显式流水 id，不接受「撤销全部」）+ {@code reason}（必填）
     * + {@code reverse_stock}（裁剪工序必填：true = 回冲批次库存，false = 保留消耗）。</p>
     */
    @AuditLog(action = "revoke_report", resourceType = "production")
    @PostMapping("/orders/{orderId}/operations/{operationId}/work-logs/revoke")
    @RequirePermission(value = "production:manage", legacy = {"production:execute"})
    public ApiResponse<Map<String, Object>> revokeWorkLogs(
            @PathVariable String orderId,
            @PathVariable String operationId,
            @RequestBody Map<String, Object> body) {
        if (productionProgressService == null) {
            throw new BusinessException("PROGRESS_UNAVAILABLE", "撤销报工暂不可用：服务未接线", 503,
                    "请确认后端版本后再试");
        }
        List<String> logIds = new java.util.ArrayList<>();
        Object raw = body == null ? null : body.get("work_log_ids");
        if (raw instanceof List<?> rows) {
            for (Object row : rows) {
                if (row != null && StringUtils.hasText(String.valueOf(row))) {
                    logIds.add(String.valueOf(row));
                }
            }
        }
        String reason = asText(body, "reason");
        Boolean reverseStock = null;
        Object rawReverse = body == null ? null : body.get("reverse_stock");
        if (rawReverse instanceof Boolean b) {
            reverseStock = b;
        } else if (rawReverse instanceof String text && StringUtils.hasText(text)) {
            reverseStock = Boolean.parseBoolean(text.trim());
        }
        return ApiResponse.success(productionProgressService.revoke(orderId, operationId, logIds,
                reason, TenantContext.getTenantId(), currentUserId(), "admin_revoke", reverseStock));
    }

    /** 当前登录用户 id（只从服务端安全上下文取）。 */
    private String currentUserId() {
        var authentication = org.springframework.security.core.context.SecurityContextHolder
                .getContext().getAuthentication();
        if (authentication != null
                && authentication.getPrincipal() instanceof com.migao.admin.security.SecurityUser user) {
            return user.getUserId();
        }
        return null;
    }

    @AuditLog(action = "report", resourceType = "production")
    @PostMapping("/orders/{orderId}/operations/{operationId}/report")
    @RequirePermission(value = "production:manage", legacy = {"production:execute"})
    public ApiResponse<Map<String, Object>> report(
            @PathVariable String orderId,
            @PathVariable String operationId,
            @RequestBody(required = false) Map<String, Object> body,
            @RequestHeader(value = ClientRequestIdService.HEADER, required = false) String clientRequestId) {
        // 商家侧报工（issue #4733）：**显式**沿用既有 body 口径 —— 来源被标注为 client_body 并落
        // worker_report_audits。取舍：本单不改变商家侧既有行为（逐条断言见 ProductionServiceTest），
        // 但「谁都能填」这件事从此在数据上**可见**，不再静默。工人身份请走 /api/worker/**（服务端解）。
        return ApiResponse.success(productionService.report(
                orderId, operationId, body, TenantContext.getTenantId(), clientRequestId,
                WorkerIdentity.fromClientBody(
                        asText(body, "worker_id"), asText(body, "worker_name"))));
    }

    /** body 取文本（商家侧报工身份口径，与 ProductionService.str 同语义：空白 ⇒ null）。 */
    private static String asText(Map<String, Object> body, String key) {
        if (body == null || body.get(key) == null) {
            return null;
        }
        String value = String.valueOf(body.get(key));
        return value.isBlank() ? null : value;
    }

    /**
     * 加工单计件汇总（内部计件工资，per 工序；与对外加工费两套账分离）
     * GET /api/admin/production/orders/{orderId}/piecework
     *
     * <p><b>未定价显式可见</b>（V90，issue #4696）：响应追加 {@code unpriced}
     * （{@code {qty, operations:[{operation,logical_name,qty}], hint}}）——
     * <b>未定价 ≠ ¥0.00</b>：未定价工序的报工**不进** {@code total}（更不得按 0 计件），
     * 但数量与工序名必须列出来，并给可行动 hint（定价入口）。
     * 既有键名/含义/顺序一字不动（只加键）。</p>
     */
    @GetMapping("/orders/{orderId}/piecework")
    public ApiResponse<Map<String, Object>> piecework(@PathVariable String orderId) {
        return ApiResponse.success(productionService.piecework(orderId, TenantContext.getTenantId()));
    }

    /**
     * 计件工资报表（按人/按期，issue #4205；真值源 §4「工资报表 = 报工事件聚合」）
     * GET /api/admin/production/piecework/summary?period=YYYY-MM[&worker_name=]
     *
     * <p>返回 {@code {period,total,per_worker:[{worker_name,amount,qty}],
     * per_operation:[{operation,amount,qty}], unpriced:{qty,operations,hint}}}；聚合算法与
     * per-order 计件**同一份**（{@code ProductionService.aggregate}）⇒ 两处的 {@code unpriced}
     * 块恒等（不会两套口径漂移）。{@code period} 在服务层校验（缺失/非法 ⇒ 422
     * 可行动错误，而不是 400 参数缺失）。</p>
     *
     * <p><b>未定价显式可见</b>（V90，issue #4696）：见 {@link #piecework(String)} ——
     * 未定价的报工不进 {@code total}，但必须在报表上列出来 + 给定价入口。</p>
     */
    // issue #5675：本端点是「计件工资」页的**第一屏读端点**（页面挂载即 GET 它）⇒ 码必须与
    // 该页菜单节点（`frontend/admin-web/src/config/menu.ts` 的「计件工资」= production:view）
    // 及前端路由守卫同码。改前是 processing:manage —— 归因是**「节点码 ≠ 该页第一屏读端点码」这一形态**；
    // ⚠️ 原写「#5291 漏改的第三个只读端点」，该说法经 #5675 收口包独立复核**已证伪**（理由见本类类注记的
    // 「⚠️ 归因更正」段：`ProductionRoutingReadControllerTest#endpointsDeclareManagePermission` 钉住的
    // 族级管理码不是漏的）⇒ 按形态归因，不按「漏」归因。
    // 判据：tests/unit_ci_workflows/test_agent_permission_parity.py 的判据 12（菜单节点码 ≡
    // 页面第一屏读端点码）+ 前端 frontend/bmini-app/tests/admin-surfaces-guard.test.ts 判据 5。
    @GetMapping("/piecework/summary")
    @RequirePermission("production:view")
    public ApiResponse<Map<String, Object>> pieceworkSummary(
            @RequestParam(required = false) String period,
            @RequestParam(name = "worker_name", required = false) String workerName) {
        return ApiResponse.success(productionService.pieceworkSummary(
                period, workerName, TenantContext.getTenantId()));
    }

    /**
     * <b>按当前价重算未定价工序实例</b>（显式补价路径，issue #4709 C，P1）
     * POST /api/admin/production/orders/{orderId}/repricing
     *
     * <p><b>为什么需要它</b>：商家在部位价目矩阵里补了价，而**已实例化**的旧单快照仍是
     * {@code NULL}（未定价）⇒ 工人那批活的钱算不出来；重新实例化**不是**可用路径
     * （{@code null} 与 {@code 0} 同签名 ⇒ 不触发；{@code null → 非 0} 触发但会软删重插 +
     * 报工进度清零）。</p>
     *
     * <p><b>口径（三条红线，逐条由 SQL 谓词/SET 子句机械保证）</b>：
     * ① <b>只补 {@code NULL}</b> —— {@code unit_price > 0} 或 {@code = 0}（显式定价 0 元）的行
     * **一律不动**（谓词 {@code AND unit_price IS NULL}）；② <b>不碰报工进度与系数</b> ——
     * {@code done_qty} / {@code status} / {@code factor} 不在 SET 子句里；③ <b>不碰历史报工</b> ——
     * {@code production_work_logs} 的 {@code unit_price} / {@code factor} 一字不动。
     * 只影响**之后的**报工（金额在报工那一刻固化，不追溯）。</p>
     *
     * <p>响应：{@code {order_id, processing_order_id, batch_id, filled, already_priced,
     * still_unpriced, filled_operations:[{operation,logical_name,position,unit_price}],
     * still_unpriced_operations:[...], hint}}。{@code batch_id} = 本次动作的留痕批次
     * （{@code filled=0} 时为 {@code null}），可交给回滚端点撤销。**幂等**：重复调用第二次
     * {@code filled=0}，不产生新账行。</p>
     */
    @AuditLog(action = "reprice", resourceType = "production")
    @PostMapping("/orders/{orderId}/repricing")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> repriceUnpricedInstances(@PathVariable String orderId) {
        return ApiResponse.success(productionInstanceRepricingService
                .repriceUnpricedInstances(orderId, TenantContext.getTenantId()));
    }

    /**
     * 回滚一次补价动作（issue #4709 C）
     * POST /api/admin/production/repricing/{batchId}/rollback
     *
     * <p>把该批次补上的实例行还原成「未定价」（{@code unit_price = NULL}）。判据**只来自账本**
     * （这正是留痕的必要性）：逐行 CAS「当前值 == 账本记录的那次补价」⇒ 商家自己定的价、
     * 之后被改过或已重新实例化的行**永远**不被回滚。**幂等**：重复回滚 ⇒ {@code reverted=0}。
     * 响应 {@code {batch_id, reverted, skipped, hint}}。</p>
     */
    @AuditLog(action = "rollback_repricing", resourceType = "production")
    @PostMapping("/repricing/{batchId}/rollback")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> rollbackRepricing(@PathVariable String batchId) {
        return ApiResponse.success(productionInstanceRepricingService
                .rollback(batchId, TenantContext.getTenantId()));
    }

    // ══════════════════════════ 工序库 / 工艺路线（只读消费者，issue #4116 P0-2）══════════════════════════

    /**
     * 工序库（按分组/排序的工序目录，含计件单价与开始标记；{@code is_must_finish} 键**保留但恒 false**，#4961）
     * GET /api/admin/production/operations-catalog
     *
     * <p>{@code include_disabled=true}（issue #9825）⇒ 停用工序也返回（每项带 {@code status}），
     * 供商家管理面显式标出「已停用」；默认 false = 只回活跃工序，既有消费者行为不变。</p>
     */
    // issue #5291：这两个**读**端点改挂生产域读码 `production:view`
    //（Agent 侧 operation_catalog_query 同码；写面端点一律不变）。
    @GetMapping("/operations-catalog")
    @RequirePermission("production:view")
    public ApiResponse<Map<String, Object>> operationsCatalog(
            @RequestParam(name = "include_disabled", defaultValue = "false") boolean includeDisabled) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.catalog(TenantContext.getTenantId(), includeDisabled)
                : productionOperationQueryService.catalog(TenantContext.getTenantId(), includeDisabled));
    }

    /**
     * 工艺路线模板（**具名主线 + 适用帘种 + 默认标记**，P2b / issue #4459 起为新结构）
     * GET /api/admin/production/routings
     *
     * <p>响应形态：{@code {total, routings:[{id, name, is_default, positions, mainline, status}]}}。
     * 旧形态（{@code {curtain_type, craft, operations}} 的 9 条展开快照）已随 P2b 退场
     * —— 前端由 P3（#4433）适配。</p>
     */
    @GetMapping("/routings")
    @RequirePermission("production:view")
    public ApiResponse<Map<String, Object>> routings() {
        return ApiResponse.success(
                productionOperationQueryService.routings(TenantContext.getTenantId()));
    }

    // ══════════════════════════ 工序库写面（issue #4204 P1）══════════════════════════

    /**
     * 更新工序（商家改单价/停用/排序的唯一入口）
     * PUT /api/admin/production/operations/{id}
     * body: {unit_price?, is_start_marker?, status?, unit?, group_name?, sort_order?,
     *        scope?}
     *
     * <p>{@code scope}（V67，issue #4384 A1）= 工序作用域：{@code position} 部位级 / {@code set} 套级
     * （**每樘窗一次**）。用户裁定「套级先按每樘窗一次实现，打卷是否每帘一次**留成可配**」
     * ⇒ 这一档由本端点开放给商家改；取值校验在服务层（闭词表，非法值 422 + 可读理由）。</p>
     *
     * <p><b>{@code name} 不在可写字段里</b>（issue #4641）：body 里出现 {@code name} ⇒ **422 +
     * {@code error.details} 逐条**，而**不是**静默忽略 —— 本端点不支持改名（工序名是工序库唯一索引
     * 与矩阵/路线引用的入口名），静默忽略会让调用方以为改成功了。
     * 同款口径：{@code is_must_finish} **已退场**（#4961）⇒ 出现即 **422 + 可行动 hint**
     * （恒 false 的列，接受它只会让调用方以为「设上了必完」）。</p>
     *
     * <p>改价同一事务写两处：{@code production_operations.unit_price}（新单实例化取值源）
     * + {@code production_operation_price_versions} 追加一行（当前价 = 最新版本行）。
     * 实例快照 {@code processing_position_operations.unit_price} **不动**：调价只影响新报工，
     * 历史报工按当时价（真值源 §4）。</p>
     */
    @PutMapping("/operations/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> updateOperation(@PathVariable String id,
                                                            @RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.update(id, body, TenantContext.getTenantId())
                : productionOperationCommandService.update(id, body, TenantContext.getTenantId()));
    }

    /**
     * **软删工序**（issue #4587 ③ = 母单 #4586 包A）
     * DELETE /api/admin/production/operations/{id}
     *
     * <p>软删 {@code deleted=1}（不物理删：历史报工/工序实例仍引用它）。三条护栏**一次报全**
     * （422 + {@code error.details}）：① 被活跃路线主线引用（按逻辑名或变体名命中，给路线名）；
     * ② 被活跃 {@code production_route_rules} 的 {@code operation} 命中（issue #9851：规则无锚点，
     * 给触发名）；③ 被矩阵行引用（该变体对应的**全部** {@code (逻辑名, 部位)} 格中任一
     * {@code applicable=true}，给部位）。已软删 ⇒ <b>200 幂等 no-op</b>。</p>
     *
     * <p>⚠️ 本端点**行为一字不变**（不含「一键摘格」）—— 一键语义在
     * {@link #detachAndDeleteOperation(String)}（独立端点，issue #4665）。</p>
     */
    @DeleteMapping("/operations/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> deleteOperation(@PathVariable String id) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.delete(id, TenantContext.getTenantId(), false)
                : productionOperationCommandService.delete(id, TenantContext.getTenantId()));
    }

    /**
     * **一键「设为不做并删除」**（issue #4665 A；用户实测「无法删除，而且没有地方设置做于不做」）
     * DELETE /api/admin/production/operations/{id}/detach-and-delete
     *
     * <p>删除的前置（把受影响的矩阵格设为不做、引用它的适用条件规则）**系统自己做**：同一事务里先摘格
     * （{@code applicable=false} + 价清空）、软删目标/锚点指向它的活跃规则，再软删工序 +
     * **级联软删矩阵行**（#4665 C：删干净），响应多三个键 {@code detached_positions} /
     * {@code deleted_positions} / {@code deleted_rules}（各摘/删了几个格、几条规则，如实报数）。</p>
     *
     * <p><b>护栏不放宽</b>：护栏①主线<b>照样拦</b>（主线涉及车间顺序，必须人工确认），
     * 且<b>先判护栏、后摘格/删规则</b> ⇒ 被拦时一格都不摘、一条规则都不删；护栏②（活跃规则）与
     * 护栏③（矩阵格是「做」）变成可一键满足（issue #9847）。</p>
     *
     * <p><b>为什么是独立端点而不是给 {@code DELETE /{id}} 加查询参数</b>：`DELETE /{id}` 那条路径下
     * 另有一个既有软删写面（{@code tests/unit_ci_workflows/test_logic_delete_write_shape.py} 的锚点
     * 按**第一个名为 {@code delete} 的方法**取体，issue #4608 的显式写列守卫）—— 把一键语义塞进
     * 同一方法会让护栏判据与守卫锚点纠缠。独立端点 = 两条路径各自可 grep、各自可单测。</p>
     */
    @DeleteMapping("/operations/{id}/detach-and-delete")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> detachAndDeleteOperation(@PathVariable String id) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.delete(id, TenantContext.getTenantId(), true)
                : productionOperationCommandService.deleteDetaching(id, TenantContext.getTenantId()));
    }

    /**
     * 新增工序（issue #4308 交付物 4：商家建自己的路线前必须能先建工序）
     * POST /api/admin/production/operations
     * body: {name, group_name?, unit?, unit_price, position?, is_start_marker?, sort_order?,
     *        scope?}
     * （🔴 `is_must_finish` **不在可写字段里**（#4961）：带上它 ⇒ **422 + 可行动 hint**，不静默忽略。）
     *
     * <p>{@code scope} 缺省 = {@code position}（部位级，与 V67 列默认值同口径）——
     * **不默认 set**：默认套级会把商家新建的每道工序都静默去重（issue #4384 A1）。</p>
     *
     * <p>单价版本账**同事务写首行**（使「当前价 = 最新版本行」对新工序同样成立）。</p>
     */
    @PostMapping("/operations")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> createOperation(@RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.create(body, TenantContext.getTenantId())
                : productionOperationCommandService.create(body, TenantContext.getTenantId()));
    }

    // ══════════════════════════ 工艺路线写面（issue #4308 P1）══════════════════════════

    /**
     * 新建工艺路线（{@code mainline} 可缺省 = 初版空主线）
     * POST /api/admin/production/routings
     * body: {name, mainline?, positions?, is_default?, status?}
     *
     * <p><b>P2b / issue #4459 形态变更</b>：写面从旧 {@code production_routings}
     * （{@code {curtain_type, craft, operations}} 展开快照）切到
     * {@code production_route_templates}（{@code {name, mainline, positions, is_default}}）。
     * 工艺不再参与选路（它只触发 {@code production_route_rules}）。</p>
     *
     * <p>响应形态与 {@code GET /routings} 的单项**同构**（前端同一个 TS 类型渲染两者）。</p>
     */
    @PostMapping("/routings")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> createRouting(@RequestBody Map<String, Object> body) {
        return ApiResponse.success(
                productionRoutingCommandService.createRouting(body, TenantContext.getTenantId()));
    }

    /**
     * 改工艺路线（issue #4308 交付物 2；路线是计件工资与完工判定的唯一输入）
     * PUT /api/admin/production/routings/{id}
     * body: {name?, is_default?, mainline?, positions?, status?}（**部分更新**：只写出现的字段）
     *
     * <p><b>P2b / issue #4459 的 body 扩展与护栏（全部有红证）</b>：
     * <b>改名只改 {@code name}</b>（不给 mainline 就不动序列）/ <b>{@code is_default} 恰一条</b>
     * （置 true 时同事务把既有默认降级）/ <b>{@code is_default:false} ⇒ 422</b>
     * （取消默认 ⇒ 该租户零默认 ⇒ 建单全 fail-closed）/ <b>停用默认路线 ⇒ 422</b> /
     * 主线护栏（#4961 起**四条**：空主线拒 / 引用工序库中不存在的工序拒 / 重复工序拒 /
     * 工序名非空。“至少一道必完工序”已于 #4961 退场 —— 完工口径换成「全部工序全绿」）/
     * 序列真的变了才落版本账（{@code production_routing_versions}）。
     * 失败统一 **HTTP 422 + {@code error.details:[{field,message}]} 逐条理由**（一次报全）。</p>
     */
    @PutMapping("/routings/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> updateRouting(@PathVariable String id,
                                                          @RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionRoutingCommandService.updateRouting(
                id, body, TenantContext.getTenantId()));
    }

    /**
     * 删工艺路线（**软删** {@code deleted=1}；P2b / issue #4459 新增）
     * DELETE /api/admin/production/routings/{id}
     *
     * <p><b>护栏</b>：删默认 ⇒ 422（删了就是零默认 ⇒ 建单全 fail-closed）/ 删最后一条 ⇒ 422。
     * 软删而非物理删：派生读 {@code deleted=0 AND status=active}，软删后立刻不参与选路，
     * 而「谁在何时删掉哪条路线」是排查工序错配的唯一证据。</p>
     */
    @DeleteMapping("/routings/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> deleteRouting(@PathVariable String id) {
        return ApiResponse.success(
                productionRoutingCommandService.deleteRouting(id, TenantContext.getTenantId()));
    }

    /**
     * 改**特殊选项**的对客单价（元/套，issue #4567：用户走查「特殊选项有单价，但数据不全，
     * 新增工序也无法增加特殊选项配置单价」）
     * PUT /api/admin/production/route-rules/{id}/customer-unit-price
     * body: {customer_unit_price}（元/套；{@code null} / 空串 = 显式改回**未定价**）
     *
     * <p><b>为什么单开一个端点而不是并进 {@code PUT /routings/{id}}</b>：这一列挂的是
     * {@code trigger_kind='option'} 的**规则行**（不是路线），而「按套收费」是对客售价账 ——
     * 与路线的车间路由语义、与工序库的**计件**单价是三件事（设计 §4.1 两套账不互读）。
     * 并进路线写面会让「谁改了价」在审计上不可分辨。</p>
     *
     * <p><b>护栏</b>：行不存在 / 非本租户 ⇒ 404；{@code trigger_kind != 'option'} ⇒ 422
     * （只有特殊选项按套计价）；价非数值 / 负数 / 超过两位小数 ⇒ 422。失败统一
     * {@code error.details:[{field,message}]} 逐条理由。**只写这一列**，不碰计件系数 {@code factor}。</p>
     */
    @PutMapping("/route-rules/{id}/customer-unit-price")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> updateRuleCustomerUnitPrice(@PathVariable String id,
                                                                       @RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionRoutingCommandService.updateRuleCustomerUnitPrice(
                id, body, TenantContext.getTenantId()));
    }

    // ══════════════════ 信号映射：读面暂留 / 写面**已退役**（issue #4452）══════════════════
    /**
     * 信号映射列表（**存量单兜底表**的数据源 —— issue #4452 起它不再是新单的判据）。
     * GET /api/admin/production/route-signals
     *
     * <p><b>为什么读面暂留而写面退役</b>：`production_route_signals` 降级为「存量单兜底」
     * （表不删 —— 存量单仍需派生），读面留着便于排查历史单的派生来源；
     * 而 `POST/PUT/DELETE` 三个写面**已删除**（404）—— 让商家继续往兜底表里加行，
     * 只会让「已经不该被读的判据」继续增长（issue #4452：部位改走 {@code componentRole} 受控枚举、
     * 工艺改走加工项的显式声明 {@code processing_items.craft_hint}）。</p>
     */
    @GetMapping("/route-signals")
    public ApiResponse<Map<String, Object>> routeSignals() {
        return ApiResponse.success(productionOperationQueryService.routeSignalList(TenantContext.getTenantId()));
    }

    // ══════════════════ 异常订单清单（issue #4452 交付物 ④）══════════════════

    /**
     * **异常订单清单**：{@code route_source ∈ {default, partial}} 的加工单逐条可见
     * （加工单号 + 实际使用键 + 请求键 + 可行动文案）。
     *
     * <p>信号映射退场后，「部位/工艺是猜的或没填」必须有**可观测面** —— 否则退场只是把静默错配
     * 从「猜错」换成「悄悄落默认」。{@code missing_route}（库里缺路线）不在本清单，
     * 由 {@code GET /routing-gaps} 承担。</p>
     *
     * GET /api/admin/production/orders/routing-anomalies
     */
    @GetMapping("/orders/routing-anomalies")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> routingAnomalies() {
        return ApiResponse.success(
                processingOrderService.routingAnomalies(TenantContext.getTenantId()));
    }

    // ══════════════════════════ 缺口可查（issue #4308 交付物 5 / P4）══════════════════════════

    /**
     * 路线缺口：① 有活跃工序但未进任何活跃路线（真值源下 4 道，且**有意挂起等客户输入**，
     * 见 issue #4261 ⇒ 每条带 {@code pending_confirmation}）② 库里没有路线的信号组合。
     * GET /api/admin/production/routing-gaps
     */
    @GetMapping("/routing-gaps")
    public ApiResponse<Map<String, Object>> routingGaps() {
        return ApiResponse.success(
                productionOperationQueryService.routingGaps(TenantContext.getTenantId()));
    }

    // ══════════════════════ 加工费组合定价（V68，issue #4386）══════════════════════

    /**
     * 加工费组合定价列表（选配特征集合 → 加工费单价 元/米）
     * GET /api/admin/production/processing-fee-combinations
     *
     * <p>用户裁定（2026-09-19）：「不是每个加工项收取一个费用，而且通常是组合」——
     * 本表是商家**配置时**自行组合并定价的写面，也是下单侧按选配结果取价的匹配表。</p>
     */
    // issue #5699（P4）：本端点与 {@code /processing-fee-gaps} 是「加工项管理」页**第一屏**的读端点
    // ⇒ 与菜单节点码 / 前端路由守卫同码 {@code production:view}（判据 12「节点码 ≡ 该页第一屏读码」）。
    // 此前沿用**类级**读码 {@code order:list}（授权面 25 个端点），而本次收敛只支撑本页 2 个端点
    // —— 授权面与理由不匹配正是 P4 的 D2 判据；写端点（POST/PUT/DELETE 本族）仍为方法级
    // {@code processing:manage}，一字未动。
    @RequirePermission("production:view")
    @GetMapping("/processing-fee-combinations")
    public ApiResponse<Map<String, Object>> processingFeeCombinations() {
        return ApiResponse.success(processingFeeQueryService.combinations(TenantContext.getTenantId()));
    }

    /**
     * 新建加工费组合定价
     * POST /api/admin/production/processing-fee-combinations
     * body: {items: ["韩褶","打孔","定型"], unit_price, sort_order?, source?, status?}
     *
     * <p><b>护栏（全部有红证）</b>：组合非空 / 特征名合法且不重复 / unit_price ≥ 0 /
     * source 在词表内 / composition_key **归一化后落库**（与书写顺序无关）；撞已有组合 ⇒ **409**。
     * 失败统一 **HTTP 422 + {@code error.details:[{field,message}]} 逐条理由**（一次报全）。</p>
     */
    @PostMapping("/processing-fee-combinations")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> createProcessingFeeCombination(
            @RequestBody Map<String, Object> body) {
        return ApiResponse.success(processingFeeCombinationCommandService.createCombination(
                body, TenantContext.getTenantId()));
    }

    /**
     * 改加工费单价 / 状态（部分更新）
     * PUT /api/admin/production/processing-fee-combinations/{id}
     * body: {unit_price?, status?, source?, sort_order?}
     *
     * <p>单价**真的变了**才追加 {@code processing_fee_combination_versions} 一行
     * （同值重复提交 = 幂等空操作）。</p>
     */
    @PutMapping("/processing-fee-combinations/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> updateProcessingFeeCombination(
            @PathVariable String id, @RequestBody Map<String, Object> body) {
        return ApiResponse.success(processingFeeCombinationCommandService.updateCombination(
                id, body, TenantContext.getTenantId()));
    }

    /**
     * 停用加工费组合（**软删语义**：status=disabled，行保留可回溯）
     * DELETE /api/admin/production/processing-fee-combinations/{id}
     */
    @DeleteMapping("/processing-fee-combinations/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> disableProcessingFeeCombination(@PathVariable String id) {
        return ApiResponse.success(processingFeeCombinationCommandService.disableCombination(
                id, TenantContext.getTenantId()));
    }

    /**
     * **加工费缺口**：订单里实际出现过、但「加工费组合」里查不到价的选配组合。
     *
     * <p>与 {@code GET /production/routing-gaps} 同构：把「只会在顾客下单后才发现漏配价」
     * 变成商家在配置阶段就能看见的待办。**不发明任何默认价** —— 缺口就是缺口。</p>
     */
    @RequirePermission("production:view")
    @GetMapping("/processing-fee-gaps")
    public ApiResponse<Map<String, Object>> processingFeeGaps() {
        return ApiResponse.success(processingFeeQueryService.feeGaps(TenantContext.getTenantId()));
    }

    // ══════════════════════════ 新模型读面（issue #4500 = 母单 #4423 的 P2c，P3 前置）══════════════════════════
    //
    // 两个**只读**端点：P3（#4433）的「部位价目矩阵」与「统一规则区」的数据面。写面（改价/增删规则）
    // 留 v1b（与「商家配置面 v1b」同批）。语义与排序判据在 ProductionRoutingReadService。

    /**
     * 部位价目矩阵（28 逻辑工序 × 3 部位 = **84 格**）
     * GET /api/admin/production/operation-positions
     *
     * <p>响应 {@code data} = {@code [{operation, position, unit_price, applicable}]}，按
     * {@code (operation, position)} 稳定排序。{@code applicable=false} = 该部位**明确不做**
     * （{@code unit_price=null}）—— 与「没定价」可区分（前端两态渲染）。</p>
     */
    // issue #5699（P4）：与下面两个读端点同批收敛到「工艺配置」页的**页面码** {@code production:view}
    //（该页第一屏 6 个读端点此前跨两个码 ⇒ 判据 12 的多码页台账）。两个码的持有岗位集合
    //（种子 / 回退两来源）逐值相同 ⇒ 对所有角色的可见面与可做面**零 delta**；写端点（PUT 本端点）不变。
    @GetMapping("/operation-positions")
    @RequirePermission("production:view")
    public ApiResponse<List<Map<String, Object>>> operationPositions() {
        return ApiResponse.success(
                productionRoutingReadService.operationPositions(TenantContext.getTenantId()));
    }

    /**
     * 工艺项**两层分区**（issue #4676 = 设计 {@code docs/design/public-operations-and-craft-ui.md} §4.2）
     * GET /api/admin/production/operation-layers
     *
     * <p>分区判据 = **既有** {@code scope}（**不新造概念**）：{@code scope='set'} ⇒ {@code delivery}
     * （打包发货：打包 / 打卷 / 装袋 / 发货，**一列价**）；其余 ⇒ {@code operations}（工序，按部位）。
     * 响应 {@code data} = {@code {operations:[10 键矩阵行], delivery:[9 键一列价行]}}。</p>
     *
     * <p>⚠️ <b>「一列价」是显式规则（设计 §4.5 方案 A），不是「删格」</b>：{@code delivery} 行的价
     * 由该工序**全部矩阵格**的价聚合 —— 全同 ⇒ {@code priced}；有 {@code NULL}（**含零格**）
     * ⇒ {@code unpriced}（**≠ ¥0.00**）；不同 ⇒ {@code multiple_prices} + {@code different_price_count}
     * （**不静默取第一个**）。删格会让交付工序在缺格的部位单里静默消失（少一道活、少一笔计件钱）。</p>
     *
     * <p>🔴 <b>issue #4937 / O1</b>：聚合**不再按 {@code applicable} 过滤**，且原第 4 态
     * {@code no_applicable_position} <b>退场</b>（部位维已退场，「没有部位做」这句话不成立）
     * ⇒ 零格判 {@code unpriced}。{@code applicable_positions} 键**保留**（9 键契约）但恒为 {@code []}。</p>
     *
     * <p>{@code operations} 段的每行与 {@code GET /operation-positions} **同形**（同一个
     * {@code positionView}）⇒ 前端同一份渲染代码；本端点只是**多给一层分区 + 一列价聚合**，
     * 不替代原端点（抽屉的 {@code PUT /operation-positions/{id}} 仍按格的 {@code id} 寻址）。</p>
     */
    @GetMapping("/operation-layers")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> operationLayers() {
        return ApiResponse.success(
                productionRoutingReadService.operationLayers(TenantContext.getTenantId()));
    }

    /**
     * 新建一道工序的价目行（issue #9845）
     * POST /api/admin/production/operation-positions
     * body: {logical_name: string, unit_price?: number|null}
     *
     * <p><b>用途</b>：工序库里有这道工序、但没有任何价目行（如「配料」）—— 补一行
     * {@code position='通用'}（V102 塌缩终态）、默认未定价（{@code unit_price=null}，**≠ 0 元**）。
     * 同一 (租户, 逻辑名) 已有未删价目行 ⇒ <b>422</b>（不静默造第二行）；工序库里没有这道工序 ⇒ <b>422</b>。
     * 响应与 {@code GET /operation-positions} 的<b>单行同构</b>（前端同一个类型渲染）。</p>
     */
    @PostMapping("/operation-positions")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> createOperationPosition(@RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.createPriceRow(body, TenantContext.getTenantId())
                : productionOperationPositionCommandService.create(body, TenantContext.getTenantId()));
    }

    /**
     * 矩阵格**就地改价**（issue #4587 ② = 母单 #4586 包A；去部位化 = issue #4937 / O1）
     * PUT /api/admin/production/operation-positions/{id}
     * body: {unit_price?: number|null}
     *
     * <p><b>部分更新</b>：只写 body 里出现的键；**可写键是显式枚举的**（当前只有 `unit_price`），
     * 词表外的键一律 <b>422 逐键点名 + 给出合法键</b>，且**写库前**拦截（issue #6127）：
     * 显式 {@code unit_price=null} = 改回「**未定价**」（**≠ 0 元**）；数值 = 有价
     * （{@code 0} 就是**有价 0 元**，与「未定价」在数据上可区分）。</p>
     *
     * <p>⚠️ <b>读面键集 ≠ 写面可写键集</b>（issue #6127）：客户端把 {@code GET /operation-positions}
     * 行里的键（{@code position} / {@code applicable} / {@code group} …）**回传**到写面是常见误用 ——
     * 改前那是 <b>HTTP 200 + 静默 no-op</b>（商家以为改了部位归属，而库里一字未动），现在一律 422。</p>
     *
     * <p>🔴 <b>{@code applicable} 已退场</b>（部位适用性，issue #4937 / O1）：body 里出现该字段
     * ⇒ <b>422 + 可行动 hint</b>（「部位适用性已退场，不再受理该字段」），<b>拒绝</b>而**不静默忽略**
     * —— 静默 no-op 会让调用方以为改成了「不做」，而那一格照旧参与实例化（工人按错工序拿钱，
     * 且没有任何报错）。</p>
     *
     * <p><b>这一屏的价是给工人的「计件单价」</b>（报工工资 = 数量 × 计件单价），**不是对客加工费**
     * —— 对客那两本账在别处：基础加工费 = 加工项组合费用（元/米），特殊选项 =
     * {@code PUT /route-rules/{id}/customer-unit-price}（元/套）。三本账不得互读、不得混。</p>
     *
     * <p>校验失败 ⇒ 422 + {@code error.details} 逐条（负价 / 超两位小数 / 含已退场字段 /
     * **可写词表外的键**）；
     * 行不存在 / 跨租户 / 已软删 ⇒ 404。价**真的变了**才同事务向 V86 账表追加一行（改价必须留痕）。
     * 响应与 {@code GET /operation-positions} 的**单行同构**（前端同一个类型渲染）。</p>
     */
    @PutMapping("/operation-positions/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> updateOperationPosition(@PathVariable String id,
                                                                    @RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.updatePrice(id, body, TenantContext.getTenantId())
                : productionOperationPositionCommandService.update(id, body, TenantContext.getTenantId()));
    }

    /**
     * DELETE /api/admin/production/operation-positions/{id}
     *
     * <p><b>残留价目行的清理出口</b>（issue #9830 / #9837）：只有「它挂的那道工序已经不在工序库里」
     * 的行才允许删（判据 = 读面 {@code positionRowView} 解析不到 {@code variant_operation_id}，
     * 含已停用的工序同样解析得到 ⇒ 一律不许从这里删）。仍在库里的工序 ⇒ <b>422 + 可行动 hint</b>，
     * 一行都不落库；行不存在 / 跨租户 / 已软删 ⇒ 404。</p>
     *
     * <p>软删（{@code deleted=1} + {@code updated_at}），不物理删 —— 与删工序同口径，可回溯。</p>
     */
    @DeleteMapping("/operation-positions/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> deleteOperationPosition(@PathVariable String id) {
        return ApiResponse.success(productionOperationDefinitionService != null
                ? productionOperationDefinitionService.deletePriceRow(id, TenantContext.getTenantId())
                : productionOperationPositionCommandService.deleteOrphan(id, TenantContext.getTenantId()));
    }

    /**
     * 规则区（工艺变体 ∪ 特殊选项 = **26 条**）
     * GET /api/admin/production/route-rules
     *
     * <p>响应 {@code data} = 规则数组（每项 8 键，见 {@code ProductionRoutingReadService#ruleView}），
     * 按 {@code id} 稳定排序（issue #9851 起规则无优先级）。只返回路线编排档（{@code insert}/{@code remove}）：计件系数档（{@code action='factor'}）
     * 不在此端点（P3 统一规则区不呈现系数）。{@code customer_unit_price}（元/套）只对
     * {@code trigger_kind='option'} 有意义，{@code null} = 未定价（**≠ 0 元**）。
     * {@code operation} / {@code logical_name} 成对给出**逻辑工序名**（issue #4642 读时归一，
     * 存量变体名行不再上屏）。</p>
     */
    @GetMapping("/route-rules")
    @RequirePermission("production:view")
    public ApiResponse<List<Map<String, Object>>> routeRules() {
        return ApiResponse.success(
                productionRoutingReadService.routeRules(TenantContext.getTenantId()));
    }

    /**
     * 条件工序规则创建弹窗的**触发值取值域**（issue #4616）
     * GET /api/admin/production/route-rule-options
     *
     * <p>用户裁定：「现在的问题是**没有入口往条件工序规则中添加新的工艺和加工项**」。入口一开，
     * 弹窗的「触发值」必须**按类型从对应词表取**（不手输）—— 手输一个词表里没有的名字 =
     * 建一条永远不命中的规则（商家以为配了、加工单上却没有）。</p>
     *
     * <p>响应：{@code {crafts:[…], processing_items:[…]}} —— 活跃工艺词表（{@code production_crafts}，
     * 此前**没有任何读端点**）+ 活跃加工项目录。特殊选项名**不在此列**（可新建，没有第二份词表）。</p>
     */
    @GetMapping("/route-rule-options")
    @RequirePermission("production:view")
    public ApiResponse<Map<String, Object>> routeRuleOptions() {
        return ApiResponse.success(
                productionRoutingReadService.triggerOptions(TenantContext.getTenantId()));
    }

    /**
     * 新建**条件工序规则**（issue #4616 起**通用化**；issue #4570 建立本端点）
     * POST /api/admin/production/route-rules
     *
     * <p>请求体：{@code {trigger_kind?, trigger_value, action?, operation, position?,
     * customer_unit_price?}}（issue #9851：{@code after_operation}/{@code priority} 即使传入也被忽略，
     * 路线是无序工序集合）。</p>
     *
     * <ul>
     *   <li>{@code trigger_kind} ∈ <b>闭词表</b> {@code craft}（工艺）/ {@code option}（特殊选项）/
     *       {@code processing_item}（加工项）；<b>缺省 = {@code option}</b>（老调用方/老 bundle
     *       行为一字不变 —— 反向护栏）；{@code shaped} 是表结构预留、无种子行 ⇒ 收到即 422；</li>
     *   <li>{@code trigger_value} <b>必须存在于对应词表</b>（craft ⇒ 活跃工艺词表；processing_item ⇒
     *       加工项目录；option ⇒ 可新建）⇒ 不存在/已停用 ⇒ <b>422</b> 逐条理由；</li>
     *   <li>{@code customer_unit_price}（元/套）<b>只允许 {@code trigger_kind='option'}</b>
     *       —— craft / 加工项按工序单价**计件**（给工人），两套账不互读，带价 ⇒ 422；</li>
     *   <li>{@code action} ∈ {@code insert}/{@code remove}（缺省 {@code insert}）；{@code operation} =
     *       <b>逻辑工序名</b>（必须在该租户工序库里存在）；</li>
     *   <li>同一条「kind + 触发值 + 动作 + 目标工序」已存在 ⇒ <b>409</b>。</li>
     * </ul>
     *
     * <p>「工序」那半（新建一道工序 + 计件单价）走 {@code POST /production/operations}，
     * <b>两本账不混</b>。</p>
     */
    @PostMapping("/route-rules")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> createRouteRule(@RequestBody Map<String, Object> request) {
        return ApiResponse.success(
                productionRoutingCommandService.createRouteRule(request, TenantContext.getTenantId()));
    }

    /**
     * **软删条件工序规则**（issue #4587 ④ = 母单 #4586 包A）
     * DELETE /api/admin/production/route-rules/{id}
     *
     * <p>软删 {@code deleted=1}（不物理删：规则是排查工序顺序错的唯一线索）。**无硬护栏** ——
     * 规则只影响「插/删一道工序」，删错了重加即可。不存在 / 跨租户 / 已软删 ⇒ 404；
     * 响应 {@code {id, deleted:true}}。</p>
     */
    @DeleteMapping("/route-rules/{id}")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> deleteRouteRule(@PathVariable String id) {
        return ApiResponse.success(
                productionRoutingCommandService.deleteRouteRule(id, TenantContext.getTenantId()));
    }

    /**
     * 特殊选项配置列表（V258，issue #10393）：按语义名合并布/纱派生族。
     * GET /api/admin/production/special-options
     *
     * <p>每项：{@code key}（展示名）/ {@code names}（全部 join key）/ {@code customer_unit_price}
     * （null = 未定价或组内多价）/ {@code price_mixed} / {@code order_enabled} /
     * {@code wash_label_print}。只读面，前端配置面板与订单页/水洗唛共用这一份目录。</p>
     */
    @GetMapping("/special-options")
    @RequirePermission("production:view")
    public ApiResponse<List<Map<String, Object>>> specialOptions() {
        return ApiResponse.success(
                productionSpecialOptionService.list(TenantContext.getTenantId()));
    }

    /**
     * 新增特殊选项（issue #10435）
     * POST /api/admin/production/special-options
     *
     * <p>可写字段：{@code name}（必填，语义名；布/纱族自动展开为派生键两行）、
     * {@code customer_unit_price}（≥ 0 且最多两位小数，空 = 未定价）、
     * {@code order_enabled}（默认 true）、{@code wash_label_print}（默认 false）。
     * 同名有效选项已存在 ⇒ 409；校验失败 ⇒ 422 逐条理由。返回新增后的分组视图。</p>
     */
    @AuditLog(action = "create_special_option", resourceType = "production")
    @PostMapping("/special-options")
    @RequirePermission("processing:manage")
    public ApiResponse<Map<String, Object>> createSpecialOption(@RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionSpecialOptionService.create(
                TenantContext.getTenantId(), body));
    }

    /**
     * 删除特殊选项（issue #10435）
     * DELETE /api/admin/production/special-options/{id}（{@code id} = 语义名）
     *
     * <p>整组软删，同时软删引用它的路线规则与适用条件（避免下一次同步把选项复活）。
     * 历史订单不受影响。不存在 / 跨租户 / 已软删 ⇒ 404；响应 {@code {key, deleted:true}}。</p>
     */
    @AuditLog(action = "delete_special_option", resourceType = "production")
    @DeleteMapping("/special-options/{id}")
    @RequirePermission("processing:manage")
    @TenantOwnedResource("special-option")
    public ApiResponse<Map<String, Object>> deleteSpecialOption(@PathVariable String id) {
        return ApiResponse.success(productionSpecialOptionService.delete(
                TenantContext.getTenantId(), id));
    }

    /**
     * 改特殊选项配置（部分更新，V258，issue #10393）
     * PUT /api/admin/production/special-options/{id}（{@code id} = 语义名，如「余料带回」）
     *
     * <p>{@code id} 是语义名，整组一起改。可写字段：
     * {@code order_enabled} / {@code wash_label_print}（布尔）、{@code customer_unit_price}
     * （≥ 0 且最多两位小数，null/空串 = 未定价）。对客价会同步写回该选项的全部现存路线规则，
     * 避免下一次规则同步用旧价覆盖；不存在/跨租户 ⇒ 404；非法字段/值 ⇒ 422 逐条理由。</p>
     */
    @AuditLog(action = "update_special_option", resourceType = "production")
    @PutMapping("/special-options/{id}")
    @RequirePermission("processing:manage")
    @TenantOwnedResource("special-option")
    public ApiResponse<Map<String, Object>> updateSpecialOption(@PathVariable String id,
                                                                @RequestBody Map<String, Object> body) {
        return ApiResponse.success(productionSpecialOptionService.update(
                TenantContext.getTenantId(), id, body));
    }
}
