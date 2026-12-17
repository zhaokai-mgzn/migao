package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.worker.WorkerOperations;
import com.migao.admin.worker.WorkerPages;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 工人档案建号／列表（issue #4869）—— **首个工人怎么建出来**。
 *
 * <p><b>要治的形态</b>：工人档案的定义是 {@code users.worker_no IS NOT NULL AND role='worker'}
 * （V98 的部分唯一索引 {@code uk_users_tenant_worker_no}），而改前**全仓零写入方**
 * ⇒ 「工号 + PIN 登录」（#4733，已落码且已可用）在真实部署里<b>永远没有可登录的对象</b>。
 * 本类补的就是那个唯一的写入方。</p>
 *
 * <p><b>为什么不复用 {@code UserService.createUser}</b>：那条路径是**员工**语义 ——
 * 强制 {@code phone} 非空、写 {@code position}／权限快照、关联 {@code user_roles}、
 * 可置强制改密。工人**不是员工**：没有菜单权限、没有登录用户名、不进管理后台
 * ⇒ 塞进员工语义只会让两侧都失真（「看起来像员工」正是本单要避免的）。</p>
 *
 * <p><b>四条硬约束（每条都有断言，见 {@code WorkerAdminServiceTest}）</b>：</p>
 * <ol>
 *   <li><b>零商家权限</b>：只落 {@code role=worker}，{@code permissions}／{@code username}／
 *       {@code must_change_password} 一律不设；本类**结构上没有**任何角色/权限写入依赖
 *       （不注入 {@code RoleService}／{@code RoleMapper}／{@code UserRoleMapper}）⇒ 写不出
 *       {@code user_roles} 行；「能不能进管理后台」由 {@code SecurityConfig} 的
 *       {@code ADMIN_API_REJECTED_ROLES}（含 {@code worker}）拒绝，**不在这里另造判定**；</li>
 *   <li><b>工号租户内唯一，冲突 fail-closed</b>：先查后插 + 唯一索引撞车兜底，两种路径都是
 *       **409 + 说清是哪个工号 + 给出出口**（不是 500、更不是静默建第二个）；</li>
 *   <li><b>PIN 走 BCrypt</b>，与登录侧 {@code passwordEncoder.matches} 同一套编码；</li>
 *   <li><b>归属租户</b>：{@code tenant_id} 取当前租户上下文，读取面靠既有租户拦截器隔离
 *       ⇒ 别个租户用同一工号也查不到这一行。</li>
 * </ol>
 *
 * <p><b>为什么 PIN 限定 4~12 位数字</b>：工人端 PIN 输入框是数字键盘
 * （{@code frontend/bmini-app/report-h5/src/render.mjs} 的 {@code inputmode="numeric"}）⇒ 建一个含字母的
 * PIN 等于建一个**登不进的账号**，必须在建号时就拒（fail-closed，而不是等工人报障）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WorkerAdminService {

    /**
     * 工人角色码 —— 与 {@code WorkerSessionService.WORKER_ROLE} **同一字面量**。
     *
     * <p>三处必须一致（建号 / 登录 / 门禁拒绝集合），任一处漂移都是事故：写错了 ⇒ 建出来的档案
     * 登录侧不认（工人登不进）；或门禁不拒（工人可进管理后台）。
     * 判据 = {@code WorkerAdminServiceTest#workerRoleLiteralIsSingleSource} +
     * {@code AdminApiWorkerRoleGateTest#workerArchiveRoleIsDeniedAtTheGate}。</p>
     */
    public static final String WORKER_ROLE = "worker";

    /** PIN 形态：工人端是数字键盘 ⇒ 只认数字；4~12 位（6 位为主流，下界防「1 位 PIN」）。 */
    private static final Pattern PIN_PATTERN = Pattern.compile("\\d{4,12}");

    /** 工号长度上限（与 {@code users.worker_no VARCHAR(64)} 同宽）。 */
    private static final int MAX_WORKER_NO_LENGTH = 64;

    /** 姓名长度上限（与 {@code users.nickname VARCHAR(128)} 同量级，留足余量）。 */
    private static final int MAX_NAME_LENGTH = 64;

    /**
     * 绑定工序名长度上限（与 V195 的 {@code VARCHAR(64)} 同宽；V235 的 JSONB 不强制长度，
     * 但**同一个名字**在迁移前的列宽就是 64 ⇒ 继续按它校验，避免写入一个旧版本读不回来的值）。
     */
    private static final int MAX_OPERATION_NAME_LENGTH = 64;

    /** 一个工人最多绑定的工序数（issue #9822；唯一一处，读侧展示不复制这个上限）。 */
    private static final int MAX_WORKER_OPERATIONS = WorkerOperations.MAX_OPERATIONS;

    /**
     * 随机 PIN 位数（issue #6432）：6 位。
     *
     * <p>取值理由：与登录失败保护（{@code LoginFailureGuard}：连续失败锁 15 分钟）配合，
     * 10^6 的枚举空间在锁定窗口内走不完；再长则工人在 PAD 上照抄容易出错。</p>
     */
    private static final int RANDOM_PIN_LENGTH = 6;

    /** 随机 PIN 源（凭据 ⇒ {@code SecureRandom}，不用可预测的 {@code Random} / 时间戳）。 */
    private static final SecureRandom PIN_RANDOM = new SecureRandom();

    private final UserMapper userMapper;
    private final PasswordEncoder passwordEncoder;

    /**
     * 逻辑工序目录（issue #7749）：这里只借它的**归并口径**做写侧校验 ——
     * 「档案能绑的工序」必须与下拉选项（{@code GET /api/admin/workers/operations}）**同一份**，
     * 否则会出现「下拉里没有、接口能存」的静默脏数据。
     */
    private final ProductionOperationQueryService productionOperationQueryService;

    /**
     * 建一个工人档案（**本单的核心交付**）。
     *
     * @param workerNo 工号（租户内唯一；由管理员对着纸质工牌录入，首尾空白规整后落库）
     * @param name     工人姓名（报工页页头「当前工人：张三」显示的就是它）
     * @param pin      PIN（明文，仅用于 BCrypt 编码，不落日志；工人端数字键盘 ⇒ 4~12 位数字）
     * @return 新建的档案（{@code passwordHash} 已清空，与 {@code UserService.createUser} 同口径）
     * @throws BusinessException 422 入参非法 / 409 工号已被占用（两种都是**明确拒绝**）
     */
    public User createWorker(String workerNo, String name, String pin) {
        return createWorker(workerNo, name, pin, null, null);
    }

    /**
     * 建一个工人档案 + 可选的**工人端页面收窄**（issue #6788）。
     *
     * @param workerPages 工人端页面收窄（{@code null} = 未收窄 = 全部页面 —— 默认，零回归）；
     *                    非法键 / 非数组 / 重复键 ⇒ 422 + 逐条理由（**不静默忽略**）
     * @see #createWorker(String, String, String)
     */
    public User createWorker(String workerNo, String name, String pin, Object workerPages) {
        return createWorker(workerNo, name, pin, workerPages, null);
    }

    /**
     * 建一个工人档案（含**绑定的逻辑工序集合**，issue #9822；单值口径 #7749 的扩展）。
     *
     * @param workerOperations 工序名数组（如 {@code ["韩褶","打孔"]}）**或**单值字符串（旧调用方兼容，
     *                         归一成单元素数组）；{@code null} / 空白 / 空数组 = 不绑定（默认，零回归）。
     *                         逐项 trim + 去重；每项必须在本租户活跃工序库里按逻辑名存在；
     *                         超过 {@value #MAX_WORKER_OPERATIONS} 项 / 任一项非法 ⇒ 422 + 可行动出口
     *                         （{@code error.details} 逐条，**不静默存**）
     * @see #createWorker(String, String, String, Object)
     */
    @Transactional(rollbackFor = Exception.class)
    public User createWorker(String workerNo, String name, String pin, Object workerPages,
                             Object workerOperations) {
        return createWorker(workerNo, name, pin, workerPages, workerOperations, null);
    }

    /**
     * 建一个工人档案（含**岗位**，issue #8337）—— 菜单**以岗位为源**。
     *
     * <p>口径（用户 2026-11-01 逐字「通常每个工序或者每个工人只能操作 1-3 个菜单，根据工人岗位来定菜单的」）：</p>
     * <ul>
     *   <li>给了岗位、**没给** {@code workerPages} ⇒ 按 {@link WorkerPages#defaultPagesFor} 带出
     *       该岗位的默认菜单（建号即可用，管理员不必手工勾一遍）；</li>
     *   <li>给了岗位、**也给了** {@code workerPages} ⇒ <b>显式集合优先</b>（管理员可覆盖岗位默认，
     *       项数不受限制）—— 「可再微调」那半句就是这条；</li>
     *   <li>没给岗位 ⇒ 与今天一字不差（{@code null} = 未收窄 = 全部页面，存量兼容）。</li>
     * </ul>
     *
     * <p>岗位落 {@code users.position}（那张表的「纯展示字段」；工人档案此前从不写它）。
     * 🔴 它**不是权限**：只决定默认菜单取哪一组；授权判据仍是 {@code /api/worker/**} 的 403。</p>
     *
     * @param workerPosition 岗位码（{@link WorkerPages#positions()} 闭词表；{@code null} / 空白 = 未设岗位）
     * @throws BusinessException 422 岗位不在闭词表（**不静默存**，否则菜单会「按岗位带出」成默认集）
     */
    @Transactional(rollbackFor = Exception.class)
    public User createWorker(String workerNo, String name, String pin, Object workerPages,
                             Object workerOperations, String workerPosition) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }

        String no = workerNo == null ? "" : workerNo.trim();
        if (no.isEmpty()) {
            throw BusinessException.validationError("工号不能为空");
        }
        if (no.length() > MAX_WORKER_NO_LENGTH) {
            throw BusinessException.validationError("工号不能超过 " + MAX_WORKER_NO_LENGTH + " 个字符");
        }
        String workerName = name == null ? "" : name.trim();
        if (workerName.isEmpty()) {
            throw BusinessException.validationError("工人姓名不能为空");
        }
        if (workerName.length() > MAX_NAME_LENGTH) {
            throw BusinessException.validationError("工人姓名不能超过 " + MAX_NAME_LENGTH + " 个字符");
        }
        String normalizedPin = pin == null ? "" : pin.trim();
        if (!PIN_PATTERN.matcher(normalizedPin).matches()) {
            throw BusinessException.validationError(
                    "PIN 必须是 4~12 位数字（工人端 PIN 输入框是数字键盘，含字母的 PIN 工人打不出来）");
        }

        assertWorkerNoAvailable(no);

        // 岗位（issue #8337）：闭词表校验；空白 = 未设岗位（存量/零回归）
        String normalizedPosition = validateWorkerPosition(workerPosition);
        // 工人端页面收窄（issue #6788）：null = 未收窄（= 全部页面）。与 `users.permissions`
        // **不是同一格** —— 那是商家 RBAC 权限快照，工人页面码永不写进去（V141/V152 红线）。
        // 岗位给了、页面没给 ⇒ 按岗位带出默认菜单（issue #8337 的「建号即可用」）
        Object effectivePages = workerPages != null || normalizedPosition == null
                ? workerPages
                : WorkerPages.defaultPagesFor(normalizedPosition);
        List<String> restrictedPages = validateWorkerPages(effectivePages);
        // 绑定的工序集合（issue #9822 / #7766）：空 = 不设工序（出入库/仓库等岗位本来就无工序；
        // 生产工人留空则保持「系统推断 + 工序选择器」的旧行为）
        List<String> normalizedOperations = validateWorkerOperations(tenantId, workerOperations);

        // 刻意**不**设：phone（工人不用手机号登录）／username（那是员工登录名，V128）／
        // permissions（工人零菜单权限）／mustChangePassword（工人没有可改的密码语义，
        // 置 true 会让这个账号被强制改密流程永久锁死）。
        // `position` **不是**授权字段（见上面 updateWorkerPosition 的说明）：只承载岗位 → 默认菜单。
        User worker = User.builder()
                .tenantId(tenantId)
                .workerNo(no)
                .nickname(workerName)
                .role(WORKER_ROLE)
                .passwordHash(passwordEncoder.encode(normalizedPin))
                .status("active")
                .workerPages(WorkerPages.storedJson(restrictedPages))
                .workerOperations(WorkerOperations.storedJson(normalizedOperations))
                .position(normalizedPosition)
                .build();

        try {
            userMapper.insert(worker);
        } catch (DuplicateKeyException e) {
            // 数据库唯一索引是**并发下的兜底**（两个请求同时通过应用层校验时挡不住）
            throw duplicateWorkerNo(no);
        }

        log.info("[工人档案] 建号成功：tenantId={}, workerNo={}, workerId={}, position={}",
                tenantId, no, worker.getId(), normalizedPosition);
        worker.setPasswordHash(null);
        return worker;
    }

    /**
     * 重置工人 PIN（issue #6432）—— **管理员唯一的兜底出口**（工人忘记 PIN 时原无路可走）。
     *
     * <p><b>为什么是「重置」而不是「查看」</b>：PIN 落库是 BCrypt 哈希（见 {@link #createWorker}），
     * **不可逆** ⇒ 原值谁都读不出来（存量档案更只有哈希，即便今天改成可逆存储也恢复不了）。
     * 因此出口 = 「设一个新 PIN（可随机）+ 明文展示一次」，与员工域既有
     * {@code PUT /api/admin/users/{id}/reset-password} 的能力形态一致，且**不降级存储安全面**。</p>
     *
     * <p><b>三条硬约束</b>：① <b>只认工人档案</b>（{@code role=worker} ∧ {@code worker_no} 非空）
     * —— 拿员工 id 调本方法必须 fail-closed，绝不能成为「改任意用户密码」的第二条路；
     * ② <b>租户隔离</b>（别租户的行查不到即拒）；③ 形态复用建号同一条 {@link #PIN_PATTERN}，
     * **随机值也过同一条**（不可能生成一个登不进的 PIN）。</p>
     *
     * @param workerId 工人档案 id
     * @param pin      新 PIN（明文；仅用于 BCrypt 编码，不落日志）；null / 空白 ⇒ 服务端随机生成
     * @return 新 PIN 明文（**唯一一次**下发面；库里落的是 BCrypt 哈希）
     * @throws BusinessException 422 形态非法 / 404 目标不是本租户的工人档案
     */
    @Transactional(rollbackFor = Exception.class)
    public String resetPin(String workerId, String pin) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }
        if (workerId == null || workerId.isBlank()) {
            throw BusinessException.validationError("工人档案 ID 不能为空");
        }

        String normalizedPin = pin == null ? "" : pin.trim();
        if (normalizedPin.isEmpty()) {
            normalizedPin = randomPin();
        }
        if (!PIN_PATTERN.matcher(normalizedPin).matches()) {
            throw BusinessException.validationError(
                    "PIN 必须是 4~12 位数字（工人端 PIN 输入框是数字键盘，含字母的 PIN 工人打不出来）");
        }

        // 目标限定工人档案（fail-closed）：查不到 / 不是工人 / 不是本租户 ⇒ 一律拒绝，且零写入
        User worker = findOwnedWorker(workerId);
        if (worker == null) {
            throw BusinessException.notFound("工人档案",
                    "请在「工人档案」列表里按工号找到这位工人，再点「重置 PIN」");
        }

        // 只更新 password_hash（部分更新：工号 / 姓名 / 状态 / 权限一律不动）
        User update = new User();
        update.setId(worker.getId());
        update.setPasswordHash(passwordEncoder.encode(normalizedPin));
        userMapper.updateById(update);
        log.info("[工人档案] PIN 已重置：tenantId={}, workerNo={}, workerId={}",
                tenantId, worker.getWorkerNo(), worker.getId());
        return normalizedPin;
    }

    /**
     * 设这位工人的**工人端页面收窄**（issue #6788）—— 用户 2026-10-13 裁定：不同岗位的工人只看见自己有份的功能。
     *
     * <p><b>为什么不是「权限」</b>：页面集决定「菜单/入口显不显」（{@code frontend/bmini-app/report-h5} 的
     * {@code effectivePages}），<b>不是</b>准入 —— 工人 session 的 {@code permissions} 恒为 {@code []}、
     * 可达面恒为 {@code /api/worker/**}。所以本方法只写 {@code users.worker_pages}，
     * **一字不动** {@code users.permissions}。</p>
     *
     * <p>口径（issue #6828 起单层）：实际下发 = 本列 —— 非空数组 = 只给这几页；
     * {@code null} ⇒ 清回收窄 = 全部页面（默认）。</p>
     *
     * @param workerPages {@code null} = 清回收窄（= 全部页面）；非空数组 = 收窄到这几页
     *                    （空数组 ⇒ 422，见 {@link WorkerPages#validateRestriction}）
     * @return 落库后的档案视图（{@code passwordHash} 已清空）
     * @throws BusinessException 422 页面键非法（逐条理由）· 404 目标不是本租户的工人档案
     */
    @Transactional(rollbackFor = Exception.class)
    public User updateWorkerPages(String workerId, Object workerPages) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }
        List<String> restrictedPages = validateWorkerPages(workerPages);

        // 目标限定工人档案（fail-closed）：查不到 / 不是工人 / 不是本租户 ⇒ 一律拒绝，且零写入
        User worker = findOwnedWorker(workerId);
        if (worker == null) {
            throw BusinessException.notFound("工人档案",
                    "请在「工人档案」列表里按工号找到这位工人，再设置他的工人端菜单");
        }

        // 只更新 worker_pages —— 与建号/重置 PIN 同款的部分更新（别的列一律不动）。
        // 🔴 **必须走显式 set**：MyBatis-Plus 的默认更新策略是 NOT_NULL ⇒ 「把 null 塞进实体再 updateById」
        // 生成的 SQL 里根本没有这一列（静默不生效，接口却回 200「不限制」）。
        String stored = WorkerPages.storedJson(restrictedPages);
        userMapper.update(null, new LambdaUpdateWrapper<User>()
                .eq(User::getId, worker.getId())
                .eq(User::getTenantId, tenantId)
                .set(User::getWorkerPages, stored));
        log.info("[工人档案] 工人端菜单已更新：tenantId={}, workerNo={}, workerPages={}",
                tenantId, worker.getWorkerNo(), restrictedPages == null ? "全部页面" : restrictedPages);
        worker.setWorkerPages(stored);
        worker.setPasswordHash(null);
        return worker;
    }

    /**
     * 设/清这位工人的**岗位**，并按岗位重新带出默认菜单（issue #8337）。
     *
     * <p>用户 2026-11-01 逐字「通常每个工序或者每个工人只能操作 1-3 个菜单，根据工人岗位来定菜单的」
     * ⇒ 岗位是**默认菜单的源**：改了岗位，菜单跟着变（这正是 issue 里「岗位一调整，历史工人菜单
     * 不会跟着变」的反面）。管理员之后仍可逐人微调（{@link #updateWorkerPages}，项数不受限制）。</p>
     *
     * <p>三态：</p>
     * <ul>
     *   <li>合法岗位码 ⇒ 落 {@code users.position} + {@code users.worker_pages} = 该岗位默认集；</li>
     *   <li>{@code null} / 空白 ⇒ <b>清岗位</b>，菜单同时回到「未收窄」（= 全部页面，与建号不传岗位一致）；</li>
     *   <li>不在闭词表 ⇒ 422 + 可行动出口（**不静默存**：存了个拼错的岗位，默认菜单会静默回落全部）。</li>
     * </ul>
     *
     * <p>🔴 岗位**不是权限**：它只决定默认菜单取哪一组。工人 session 的 {@code permissions} 恒为
     * {@code []}、可达面恒为 {@code /api/worker/**} —— 本方法**一字不动**授权面（不写
     * {@code users.permissions}、不写 {@code user_roles}）。</p>
     *
     * @return 落库后的档案视图（{@code passwordHash} 已清空）
     * @throws BusinessException 422 岗位非法 · 404 目标不是本租户的工人档案
     */
    @Transactional(rollbackFor = Exception.class)
    public User updateWorkerPosition(String workerId, String workerPosition) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }
        String normalizedPosition = validateWorkerPosition(workerPosition);
        // 岗位 → 默认菜单（issue #8337）；清岗位 ⇒ 回到「未收窄」（全部页面）
        List<String> derivedPages = normalizedPosition == null
                ? null
                : WorkerPages.defaultPagesFor(normalizedPosition);

        // 目标限定工人档案（fail-closed）：查不到 / 不是工人 / 不是本租户 ⇒ 一律拒绝，且零写入
        User worker = findOwnedWorker(workerId);
        if (worker == null) {
            throw BusinessException.notFound("工人档案",
                    "请在「工人档案」列表里按工号找到这位工人，再设置他的岗位");
        }

        // 两列一起显式 set（岗位 + 按岗位带出的菜单）。**必须走显式 set**：MyBatis-Plus 的默认
        // 更新策略是 NOT_NULL ⇒ 「把 null 塞进实体再 updateById」的 SQL 里根本没有这一列
        // （清岗位 / 清菜单都会静默不生效，接口却回 200）。
        String stored = WorkerPages.storedJson(derivedPages);
        userMapper.update(null, new LambdaUpdateWrapper<User>()
                .eq(User::getId, worker.getId())
                .eq(User::getTenantId, tenantId)
                .set(User::getPosition, normalizedPosition)
                .set(User::getWorkerPages, stored));
        log.info("[工人档案] 岗位已更新：tenantId={}, workerNo={}, position={}, pages={}",
                tenantId, worker.getWorkerNo(),
                normalizedPosition == null ? "未设岗位" : normalizedPosition, derivedPages);
        worker.setPosition(normalizedPosition);
        worker.setWorkerPages(stored);
        worker.setPasswordHash(null);
        return worker;
    }

    /**
     * 改工人**姓名**（issue #9911）—— 只改展示名 `users.nickname`。
     *
     * <p>🔴 刻意**不动**：工号（登录键 + 历史单据外键）、`position`、`workerPages`、
     * `workerOperations`、`permissions`、`status`。也不**回填**已生成的报工 / 计件单据里的
     * 姓名快照 —— 那是已发工资凭据，改了等于篡改。</p>
     *
     * <p>校验与建档同口径（{@link #MAX_NAME_LENGTH}，空 / 纯空白 ⇒ 422，零写入）；
     * 目标限定本租户工人档案（{@link #findOwnedWorker}，fail-closed）。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public User updateWorkerName(String workerId, String name) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }
        String workerName = name == null ? "" : name.trim();
        if (workerName.isEmpty()) {
            throw BusinessException.validationError("工人姓名不能为空");
        }
        if (workerName.length() > MAX_NAME_LENGTH) {
            throw BusinessException.validationError("工人姓名不能超过 " + MAX_NAME_LENGTH + " 个字符");
        }
        User worker = findOwnedWorker(workerId);
        if (worker == null) {
            throw BusinessException.notFound("工人档案",
                    "请在「工人档案」列表里按工号找到这位工人，再修改他的姓名");
        }
        if (workerName.equals(worker.getNickname())) {
            // 幂等：值没变就不写库（不算一次变更，也不留下无意义的审计写）
            worker.setPasswordHash(null);
            return worker;
        }
        // 显式 set 单列：其它列一格不动（与 updateWorkerPosition 同一范式）
        userMapper.update(null, new LambdaUpdateWrapper<User>()
                .eq(User::getId, worker.getId())
                .eq(User::getTenantId, tenantId)
                .set(User::getNickname, workerName));
        log.info("[工人档案] 姓名已更新：tenantId={}, workerNo={}", tenantId, worker.getWorkerNo());
        worker.setNickname(workerName);
        worker.setPasswordHash(null);
        return worker;
    }

    /**
     * 校验岗位码（issue #8337 的闭词表在 {@link WorkerPages#positions()}）。
     *
     * @return 归一后的岗位码；{@code null} = 未设岗位（合法终态：存量工人与「不按岗位配」的新工人都走这条）
     */
    private static String validateWorkerPosition(String workerPosition) {
        String normalized = workerPosition == null ? "" : workerPosition.trim();
        if (normalized.isEmpty()) {
            return null;
        }
        if (!WorkerPages.isPosition(normalized)) {
            throw BusinessException.validationError(
                    "没有这个工人岗位：" + normalized,
                    List.of(BusinessException.detail("workerPosition",
                            "可选岗位：" + WorkerPages.positions() + "（每个岗位带一组默认菜单，"
                                    + "选好岗位后菜单会自动带出）")),
                    "选一个岗位（裁剪 / 车位 / 仓管 / 发货）后重试：菜单会按岗位带出默认项；"
                            + "不想按岗位配就留空（= 不设岗位，菜单沿用逐人勾选）");
        }
        return normalized;
    }

    /**
     * 设/清这位工人**绑定的工序集合**（issue #9822；单值口径 #7749 的扩展）。
     *
     * <p>绑定后，工人扫码报工时由 {@code ProductionScanService} 只在**本集合**里给候选：
     * 恰好 1 道 ⇒ 自动选中（工人屏不出选择器）；≥2 道 ⇒ 候选只含他绑定的那几道，由工人在屏上选；
     * 空 ⇒ 保持「系统推断 + 选择器」的旧行为 —— 出入库 / 仓库等岗位本来就没有工序（#7766），
     * 留空是**合法终态**，不是「还没配完」。</p>
     *
     * @param workerOperations 工序名数组（如 {@code ["韩褶","打孔"]}）**或**单值字符串（旧调用方兼容）；
     *                          {@code null} / 空白 / 空数组 = <b>清空绑定</b>（= 回到旧行为）。
     *                          逐项 trim + 去重；不在本租户活跃工序库里 / 超过上限 ⇒ 422 + 可行动出口，零写入。
     * @return 落库后的档案视图（{@code passwordHash} 已清空）
     * @throws BusinessException 422 工序非法 · 404 目标不是本租户的工人档案
     */
    @Transactional(rollbackFor = Exception.class)
    public User updateWorkerOperation(String workerId, Object workerOperations) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }
        List<String> normalizedOperations = validateWorkerOperations(tenantId, workerOperations);

        // 目标限定工人档案（fail-closed）：查不到 / 不是工人 / 不是本租户 ⇒ 一律拒绝，且零写入
        User worker = findOwnedWorker(workerId);
        if (worker == null) {
            throw BusinessException.notFound("工人档案",
                    "请在「工人档案」列表里按工号找到这位工人，再设置他做的工序");
        }

        // 只更新 worker_operations —— 与 updateWorkerPages 同款的部分更新（别的列一律不动）。
        // 🔴 **必须走显式 set**：MyBatis-Plus 默认更新策略是 NOT_NULL ⇒ 「把 null 塞进实体再 updateById」
        // 的 SQL 里根本没有这一列（清空绑定会静默不生效，接口却回 200）。
        String stored = WorkerOperations.storedJson(normalizedOperations);
        userMapper.update(null, new LambdaUpdateWrapper<User>()
                .eq(User::getId, worker.getId())
                .eq(User::getTenantId, tenantId)
                .set(User::getWorkerOperations, stored));
        log.info("[工人档案] 绑定工序已更新：tenantId={}, workerNo={}, workerOperations={}",
                tenantId, worker.getWorkerNo(),
                normalizedOperations.isEmpty() ? "不设工序" : WorkerOperations.describe(normalizedOperations));
        worker.setWorkerOperations(stored);
        worker.setPasswordHash(null);
        return worker;
    }

    /**
     * 校验 + 归一工人绑定的工序集合（issue #9822 / #7766）。
     *
     * <p><b>入参两形都认</b>（兼容旧调用方，只归一成集合，**不**留两套校验）：
     * {@code List<?>}（新形态）或 {@code String}（旧单值 ⇒ 单元素数组）。</p>
     *
     * <p><b>归一规则</b>：逐项 trim、丢空白项、按首次出现顺序去重。归一后为空 ⇒ {@code List.of()}
     * = 不设工序（合法终态：出入库 / 仓库等岗位）。</p>
     *
     * <p><b>拒绝规则</b>（全部 422 + {@code error.details} 逐条，零写入）：</p>
     * <ul>
     *   <li>元素不是文本 / 入参既不是数组也不是文本；</li>
     *   <li>超过 {@value #MAX_WORKER_OPERATIONS} 项（**不静默截断** —— 截断等于偷偷改管理员的配置）；</li>
     *   <li>名字超过 {@value #MAX_OPERATION_NAME_LENGTH} 个字符；</li>
     *   <li>不在本租户**活跃工序库**里按逻辑名存在（判据在
     *       {@link ProductionOperationQueryService#hasLogicalOperation}，与下拉选项同一份归并口径）。</li>
     * </ul>
     *
     * @return 有序去重的逻辑工序名；空列表 = 不设工序
     */
    private List<String> validateWorkerOperations(Long tenantId, Object raw) {
        List<String> rawNames = new ArrayList<>();
        if (raw instanceof String single) {
            rawNames.add(single);
        } else if (raw instanceof List<?> list) {
            int index = 1;
            for (Object item : list) {
                if (!(item instanceof String name)) {
                    throw BusinessException.validationError(
                            "工序列表里有非文本项（第 " + index + " 项）",
                            List.of(BusinessException.detail("workerOperations",
                                    "第 " + index + " 项不是工序名（文本）—— 每项都要是工序库里的逻辑名")),
                            "按「工序单价」里的工序名逐项填写；不设工序就整项留空");
                }
                rawNames.add(name);
                index++;
            }
        } else if (raw != null) {
            throw BusinessException.validationError(
                    "工序必须是工序名（文本）或工序名数组",
                    List.of(BusinessException.detail("workerOperations",
                            "期望形态：\"workerOperations\":[\"韩褶\",\"打孔\"]（或旧单值 \"workerOperation\":\"韩褶\"）")),
                    "按数组提交；只想绑一道就传单元素数组（旧单值字符串也兼容）");
        }

        LinkedHashSet<String> normalized = new LinkedHashSet<>();
        for (String rawName : rawNames) {
            String name = rawName == null ? "" : rawName.trim();
            if (!name.isEmpty()) {
                normalized.add(name);
            }
        }
        if (normalized.isEmpty()) {
            return List.of();
        }
        if (normalized.size() > MAX_WORKER_OPERATIONS) {
            throw BusinessException.validationError(
                    "一个工人最多绑定 " + MAX_WORKER_OPERATIONS + " 道工序（你填了 " + normalized.size() + " 道）",
                    List.of(BusinessException.detail("workerOperations",
                            "只留这位工人真会做的几道（车间屏上要能一眼选对）；多出来的请拆成另一份档案")),
                    "删到 " + MAX_WORKER_OPERATIONS + " 道以内再保存；不设工序就整项留空");
        }

        List<ApiResponse.ErrorDetail> details = new ArrayList<>();
        List<String> offending = new ArrayList<>();
        for (String name : normalized) {
            if (name.length() > MAX_OPERATION_NAME_LENGTH) {
                offending.add(name);
                details.add(BusinessException.detail("workerOperations",
                        "「" + name + "」超过 " + MAX_OPERATION_NAME_LENGTH + " 个字符"));
            } else if (!productionOperationQueryService.hasLogicalOperation(tenantId, name)) {
                offending.add(name);
                details.add(BusinessException.detail("workerOperations",
                        "工序库里没有这道工序：" + name));
            }
        }
        if (!details.isEmpty()) {
            throw BusinessException.validationError(
                    "以下工序不能绑定：" + String.join("、", offending),
                    details,
                    "可选项 = 本企业隔离工序库里的活跃工序（与「工人档案」下拉里的工序同一份）："
                            + "先在「企业基础设置 → 工序单价」里建好/启用这些工序，再回来绑定；"
                            + "出入库 / 仓库等岗位不需要工序，选「不设工序」即可");
        }
        return List.copyOf(normalized);
    }

    /**
     * 校验 + 归一工人端页面收窄（闭词表 {@link WorkerPages#ALL}）。
     *
     * <p>{@code null} = 未收窄（合法，= 全部页面）· 未知键 / 非字符串项 / 重复键 / <b>空数组</b>
     * ⇒ 422 + {@code error.details} 逐条理由，本次写入整体不生效。</p>
     */
    private static List<String> validateWorkerPages(Object raw) {
        WorkerPages.Validation check = WorkerPages.validateRestriction(raw);
        if (!check.ok()) {
            List<ApiResponse.ErrorDetail> details = new ArrayList<>(check.errors().size());
            for (Map.Entry<String, String> error : check.errors()) {
                details.add(BusinessException.detail(error.getKey(), error.getValue()));
            }
            throw BusinessException.validationError(
                    "工人端菜单有 " + details.size() + " 处不合法", details,
                    "按逐条理由修正后重试；建号时选岗位可带出该岗位的默认菜单（之后仍可逐人微调）；"
                            + "留空 = 不限制（工人端看到全部页面）");
        }
        return check.pages();
    }

    /**
     * 本租户的工人档案（**归属认定的唯一判据**）：查不到 / 不是工人 / 不是本租户 ⇒ {@code null}。
     *
     * <p>两个调用方读的是**同一份**判据，不是两套：① {@code @TenantOwnedResource("worker")} 的
     * 归属认定（{@code TenantResourceOwnership}，在 MVC 参数解析**之前**发生 —— issue #6158/#6167
     * 的次序要求）；② {@link #resetPin} 落库前的「只认工人档案」（服务层）。</p>
     */
    public User findOwnedWorker(String workerId) {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null || workerId == null || workerId.isBlank()) {
            return null;
        }
        User worker = userMapper.selectById(workerId);
        if (worker == null || !WORKER_ROLE.equals(worker.getRole())
                || !StringUtils.hasText(worker.getWorkerNo())
                || !tenantId.equals(worker.getTenantId())) {
            return null;
        }
        return worker;
    }

    /** 随机 PIN：{@code SecureRandom} + 固定位数（**保留前导零**），产物必过 {@link #PIN_PATTERN}。 */
    private static String randomPin() {
        int bound = (int) Math.pow(10, RANDOM_PIN_LENGTH);
        return String.format("%0" + RANDOM_PIN_LENGTH + "d", PIN_RANDOM.nextInt(bound));
    }

    /**
     * 列工人档案（分页）—— 与员工列表**分开**：工人不混进员工列表
     * （{@code UserService.getUserPage} 已显式排除 {@code role=worker}）。
     *
     * @param keyword 关键词（工号 / 姓名 —— 管理员手上有的往往就是工牌上那串工号）
     * @param status  状态（active / disabled；停用/启用复用 {@code PUT /api/admin/users/{id}/status}）
     */
    public PageResponse<User> listWorkers(long page, long size, String keyword, String status) {
        LambdaQueryWrapper<User> wrapper = new LambdaQueryWrapper<>();
        // 工人档案 = role=worker（worker_no 非空是同一件事的另一种说法，见 V98 的列注释）
        wrapper.eq(User::getRole, WORKER_ROLE);
        if (StringUtils.hasText(status)) {
            wrapper.eq(User::getStatus, status.trim());
        }
        if (StringUtils.hasText(keyword)) {
            String kw = keyword.trim();
            wrapper.and(w -> w.like(User::getWorkerNo, kw).or().like(User::getNickname, kw));
        }
        wrapper.orderByDesc(User::getCreatedAt);

        Page<User> resultPage = userMapper.selectPage(new Page<>(page, size), wrapper);
        // 脱敏：绝不把 PIN 的哈希下发到浏览器（与员工列表同口径）
        resultPage.getRecords().forEach(u -> u.setPasswordHash(null));
        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(),
                resultPage.getRecords());
    }

    /** 工号可用性（应用层先查一次 ⇒ 冲突时给得出「是哪个工号」；并发仍由唯一索引兜底）。 */
    private void assertWorkerNoAvailable(String workerNo) {
        User existing = userMapper.selectOne(new LambdaQueryWrapper<User>()
                .eq(User::getWorkerNo, workerNo)
                .last("LIMIT 1"));
        if (existing != null) {
            throw duplicateWorkerNo(workerNo);
        }
    }

    /** 工号冲突：**说清是哪个工号 + 给出可执行出口**（fail-closed，不静默改号、不覆盖已有档案）。 */
    private BusinessException duplicateWorkerNo(String workerNo) {
        return BusinessException.conflict(
                "工号已被占用：" + workerNo + "（工号在您的企业内必须唯一）",
                "换一个工号；若这位工人已有档案，请在「工人档案」列表里按工号找到它"
                        + "（停用的档案可重新启用），不要重复建号 —— 重复建号会把报工记到两个身份上");
    }
}
