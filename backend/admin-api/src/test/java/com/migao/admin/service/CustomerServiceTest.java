// case_ids: CU-001, CU-002, CU-003, CU-004, CU-005, CU-014, OR-084

package com.migao.admin.service;

import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.*;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.*;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * CustomerService 单元测试
 */
@ExtendWith(MockitoExtension.class)
class CustomerServiceTest {

    @InjectMocks
    private CustomerService customerService;

    @Mock
    private CustomerProfileMapper customerProfileMapper;

    @Mock
    private CustomerTagMapper customerTagMapper;

    @Mock
    private CustomerSegmentMapper customerSegmentMapper;

    @Mock
    private CustomerSegmentMemberMapper customerSegmentMemberMapper;

    @Mock
    private OrderMapper orderMapper;

    @Mock
    private SessionMapper sessionMapper;

    @Mock
    private SessionMessageMapper sessionMessageMapper;

    /** issue #7711：建档/补空/合并收口到身份收敛服务 —— 本文件只验证**编排**（参数原样下传）。 */
    @Mock
    private CustomerProfileIdentityService identityService;

    /** issue #7711：订单路径按 userId 解析 openid（非 final 字段 ⇒ Mockito 字段注入）。 */
    @Mock
    private UserIdentityMapper userIdentityMapper;

    private CustomerProfile testProfile;
    private CustomerTag testTag;

    @BeforeEach
    void setUp() {
        testProfile = CustomerProfile.builder()
                .id("cust-001")
                .tenantId(1L)
                .wechatOpenid("openid_123")
                .wechatNickname("测试客户")
                .phone("13800138000")
                .vipLevel("normal")
                .customerStatus("active")
                .lifecycleStage("new")
                .sourceChannel("wechat_mini")
                .totalOrders(0)
                .totalConsumption(BigDecimal.ZERO)
                .registeredAt(OffsetDateTime.now())
                .build();

        testTag = CustomerTag.builder()
                .id("tag-001")
                .tenantId(1L)
                .name("VIP客户")
                .color("#FF0000")
                .tagType("manual")
                .hitCount(0)
                .build();
    }

    // ======================== 客户列表查询测试 ========================

    @Test
    @DisplayName("分页查询客户列表 - 默认分页")
    void getCustomerPage_DefaultPagination() {
        // given
        Page<CustomerProfile> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testProfile));
        mockPage.setTotal(1);

        when(customerProfileMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<CustomerProfile> result = customerService.getCustomerPage(1, 20, null, null, null, 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTotal()).isEqualTo(1);
        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getWechatNickname()).isEqualTo("测试客户");
    }

    @Test
    @DisplayName("分页查询客户列表 - 带筛选条件")
    void getCustomerPage_WithFilters() {
        // given
        Page<CustomerProfile> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testProfile));
        mockPage.setTotal(1);

        when(customerProfileMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<CustomerProfile> result = customerService.getCustomerPage(
                1, 10, "wechat_mini", "normal", "测试", 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getItems()).hasSize(1);
        verify(customerProfileMapper).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("分页查询客户列表 - 空结果")
    void getCustomerPage_EmptyResult() {
        // given
        Page<CustomerProfile> emptyPage = new Page<>(1, 20);
        emptyPage.setRecords(List.of());
        emptyPage.setTotal(0);

        when(customerProfileMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(emptyPage);

        // when
        PageResponse<CustomerProfile> result = customerService.getCustomerPage(1, 20, null, null, null, 1L);

        // then
        assertThat(result.getTotal()).isEqualTo(0);
        assertThat(result.getItems()).isEmpty();
    }

    // ======================== 客户详情测试 ========================

    /**
     * 客户列表 tags 与详情同口径（#3665，冒烟报告 B2）。
     *
     * 背景：list 接口把 customer_profiles.tags（JSONB 标签 ID 数组）原样序列化下发，
     * 而 detail 接口返回解析后的标签对象数组 —— 前端类型契约声明 CustomerTag[]（对象），
     * 列表页只能靠页内容忍把 ID 反查成对象（空 chip + React key 警告）。
     * 本用例锁定契约：列表 tags 必须与详情同形态（对象数组，含 id/name），且不得就地污染实体。
     */
    @Test
    @DisplayName("分页查询客户列表 - tags 解析为标签对象数组（与详情同口径，不再是字符串 ID）")
    void getCustomerPage_TagsResolvedToObjects() {
        // given: 档案里存的是标签 ID 数组（customer_profiles.tags JSONB 原始形态）
        testProfile.setTags(List.of("tag-1", "tag-2"));
        CustomerTag tag1 = CustomerTag.builder().id("tag-1").name("VIP").color("#EF4444").build();
        CustomerTag tag2 = CustomerTag.builder().id("tag-2").name("定制").color("#48618f").build();
        CustomerTag unlinked = CustomerTag.builder().id("tag-3").name("未关联").color("#10B981").build();

        Page<CustomerProfile> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testProfile));
        mockPage.setTotal(1);

        when(customerProfileMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class))).thenReturn(mockPage);
        when(customerTagMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(tag1, tag2, unlinked));

        // when
        PageResponse<CustomerProfile> result = customerService.getCustomerPage(1, 10, null, null, null, 1L);

        // then
        CustomerProfile item = result.getItems().get(0);
        assertThat(item.getTags())
                .as("列表 tags 必须是数组（修复前为字符串 ID 数组）")
                .isInstanceOf(List.class);

        @SuppressWarnings("unchecked")
        List<CustomerTag> listTags = (List<CustomerTag>) item.getTags();
        assertThat(listTags)
                .as("列表 tags 必须解析为标签对象数组（含 id/name），与详情同口径")
                .hasSize(2)
                .allSatisfy(tag -> assertThat(tag).isInstanceOf(CustomerTag.class));
        assertThat(listTags).extracting(CustomerTag::getId).containsExactlyInAnyOrder("tag-1", "tag-2");
        assertThat(listTags).extracting(CustomerTag::getId).doesNotContain("tag-3");
        assertThat(listTags).extracting(CustomerTag::getName).containsExactlyInAnyOrder("VIP", "定制");
        assertThat(listTags).allSatisfy(tag -> assertThat(tag.getName()).isNotBlank());

        // 详情 tags 同形态（与列表同一实现 resolveCustomerTags，不各写一套）
        testProfile.setTags(List.of("tag-1"));
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        Map<String, Object> detail = customerService.getCustomerDetail("cust-001");
        assertThat(detail.get("tags"))
                .as("详情 tags 形态必须与列表一致")
                .isInstanceOf(List.class)
                .asList()
                .allSatisfy(t -> assertThat(t).isInstanceOf(CustomerTag.class));
    }

    @Test
    @DisplayName("分页查询客户列表 - 无标签客户 tags 为空数组（不返回 null、不报错）")
    void getCustomerPage_NoTags_ReturnsEmptyList() {
        // given: 档案 tags 为 null（未打标）
        testProfile.setTags(null);
        Page<CustomerProfile> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testProfile));
        mockPage.setTotal(1);

        when(customerProfileMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class))).thenReturn(mockPage);

        // when
        PageResponse<CustomerProfile> result = customerService.getCustomerPage(1, 10, null, null, null, 1L);

        // then
        assertThat(result.getItems().get(0).getTags()).isEqualTo(List.of());
        verify(customerTagMapper, never()).selectList(any());
    }

    @Test
    @DisplayName("查询客户详情 - 成功")
    void getCustomerDetail_Success() {
        // given
        testProfile.setTags(List.of("tag-1", "tag-2"));
        CustomerTag tag1 = CustomerTag.builder().id("tag-1").name("VIP").color("#EF4444").build();
        CustomerTag tag2 = CustomerTag.builder().id("tag-2").name("定制").color("#48618f").build();
        CustomerTag tag3 = CustomerTag.builder().id("tag-3").name("未关联").color("#10B981").build();
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerTagMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(tag1, tag2, tag3));
        when(orderMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());
        Session testSession = Session.builder()
                .id("sess-1")
                .customerId("cust-001")
                .channel("wechat_mini")
                .aiEnabled(false)
                .createdAt(OffsetDateTime.now())
                .build();
        when(sessionMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(testSession));
        SessionMessage lastMsg = SessionMessage.builder()
                .id("msg-1")
                .sessionId("sess-1")
                .role("user")
                .content("我想看遮光窗帘")
                .build();
        when(sessionMessageMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(lastMsg);

        // when
        Map<String, Object> detail = customerService.getCustomerDetail("cust-001");

        // then
        assertThat(detail).isNotNull();
        assertThat(detail).containsKey("profile");
        assertThat(detail).containsKey("tags");
        assertThat(detail).containsKey("orders");
        assertThat(detail).containsKey("sessions");
        assertThat(detail.get("profile")).isEqualTo(testProfile);
        // tags 只返回客户已关联的标签（tag-1/tag-2），不返回未关联的 tag-3
        @SuppressWarnings("unchecked")
        List<CustomerTag> detailTags = (List<CustomerTag>) detail.get("tags");
        assertThat(detailTags).extracting(CustomerTag::getId).containsExactlyInAnyOrder("tag-1", "tag-2");
        assertThat(detailTags).extracting(CustomerTag::getId).doesNotContain("tag-3");
        // sessions 附带最后一条消息
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> detailSessions = (List<Map<String, Object>>) detail.get("sessions");
        assertThat(detailSessions).hasSize(1);
        assertThat(detailSessions.get(0)).containsEntry("lastMessage", "我想看遮光窗帘");
        assertThat(detailSessions.get(0)).containsEntry("isAI", false);
    }

    // ======================== 客户打标测试 ========================

    @Test
    @DisplayName("给客户添加标签 - 成功写入档案 tags")
    void addTagToCustomer_Success() {
        // given
        testProfile.setTags(null);
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerTagMapper.selectById("tag-9")).thenReturn(CustomerTag.builder().id("tag-9").name("新标签").build());
        when(customerProfileMapper.updateById(any(CustomerProfile.class))).thenReturn(1);

        // when
        customerService.addTagToCustomer("cust-001", "tag-9");

        // then
        assertThat(testProfile.getTags()).isNotNull();
        assertThat((List<String>) testProfile.getTags()).containsExactly("tag-9");
        verify(customerProfileMapper).updateById(testProfile);
    }

    @Test
    @DisplayName("给客户添加标签 - 重复标签不重复添加")
    void addTagToCustomer_Duplicate() {
        // given
        testProfile.setTags(List.of("tag-1"));
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerTagMapper.selectById("tag-1")).thenReturn(CustomerTag.builder().id("tag-1").name("已有").build());

        // when
        customerService.addTagToCustomer("cust-001", "tag-1");

        // then
        assertThat((List<String>) testProfile.getTags()).containsExactly("tag-1");
        verify(customerProfileMapper, never()).updateById(any(CustomerProfile.class));
    }

    @Test
    @DisplayName("移除客户标签 - 成功从档案 tags 删除")
    void removeTagFromCustomer_Success() {
        // given
        testProfile.setTags(List.of("tag-1", "tag-2"));
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerProfileMapper.updateById(any(CustomerProfile.class))).thenReturn(1);

        // when
        customerService.removeTagFromCustomer("cust-001", "tag-1");

        // then
        assertThat((List<String>) testProfile.getTags()).containsExactly("tag-2");
        verify(customerProfileMapper).updateById(testProfile);
    }

    @Test
    @DisplayName("移除客户标签 - 标签不存在时幂等")
    void removeTagFromCustomer_NotExist() {
        // given
        testProfile.setTags(List.of("tag-2"));
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);

        // when
        customerService.removeTagFromCustomer("cust-001", "tag-9");

        // then
        assertThat((List<String>) testProfile.getTags()).containsExactly("tag-2");
        verify(customerProfileMapper, never()).updateById(any(CustomerProfile.class));
    }

    @Test
    @DisplayName("查询客户详情 - 客户不存在")
    void getCustomerDetail_NotFound() {
        // given
        when(customerProfileMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> customerService.getCustomerDetail("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ======================== 更新客户档案测试 ========================

    @Test
    @DisplayName("更新客户档案 - 成功")
    void updateCustomer_Success() {
        // given
        CustomerProfile updateData = CustomerProfile.builder()
                .phone("13900139000")
                .wechatNickname("新昵称")
                .vipLevel("vip1")
                .build();

        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerProfileMapper.updateById(any(CustomerProfile.class))).thenReturn(1);

        // when
        CustomerProfile result = customerService.updateCustomer("cust-001", updateData);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getPhone()).isEqualTo("13900139000");
        assertThat(result.getWechatNickname()).isEqualTo("新昵称");
        assertThat(result.getVipLevel()).isEqualTo("vip1");
        verify(customerProfileMapper).updateById(any(CustomerProfile.class));
    }

    @Test
    @DisplayName("更新客户档案 - 客户不存在")
    void updateCustomer_NotFound() {
        // given
        CustomerProfile updateData = CustomerProfile.builder().phone("13900139000").build();
        when(customerProfileMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> customerService.updateCustomer("nonexistent", updateData))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    @Test
    @DisplayName("更新客户档案 - 仅更新非空字段")
    void updateCustomer_PartialUpdate() {
        // given
        CustomerProfile updateData = CustomerProfile.builder()
                .gender("male")
                .regionProvince("广东")
                .build();

        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerProfileMapper.updateById(any(CustomerProfile.class))).thenReturn(1);

        // when
        CustomerProfile result = customerService.updateCustomer("cust-001", updateData);

        // then
        assertThat(result.getGender()).isEqualTo("male");
        assertThat(result.getRegionProvince()).isEqualTo("广东");
        // 原有字段保持不变
        assertThat(result.getPhone()).isEqualTo("13800138000");
    }

    @Test
    @DisplayName("#10465 客户默认收款方式：合法值归一落库、空串清空、非法值 422")
    void updateCustomer_defaultPaymentMethodSetClearInvalid() {
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerProfileMapper.updateById(any(CustomerProfile.class))).thenReturn(1);

        CustomerProfile saved = customerService.updateCustomer("cust-001", CustomerProfile.builder()
                .defaultPaymentMethod("bank_transfer").defaultPaymentMethodRemark(" 郑州银行 ").build());
        assertThat(saved.getDefaultPaymentMethod()).isEqualTo("bank_transfer");
        assertThat(saved.getDefaultPaymentMethodRemark()).isEqualTo("郑州银行");

        CustomerProfile cleared = customerService.updateCustomer("cust-001", CustomerProfile.builder()
                .defaultPaymentMethod("").build());
        assertThat(cleared.getDefaultPaymentMethod()).isNull();
        assertThat(cleared.getDefaultPaymentMethodRemark()).isNull();

        assertThatThrownBy(() -> customerService.updateCustomer("cust-001", CustomerProfile.builder()
                .defaultPaymentMethod("unknown").build()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("收款方式");
    }

    @Test
    @DisplayName("#10797/#10801 客户水洗唛抬头：合法值落库、未传不改、空串清空、含空格/不可见字符 400")
    void updateCustomer_washLabelTitleSetClearAndUntouched() {
        when(customerProfileMapper.selectById("cust-001")).thenReturn(testProfile);
        when(customerProfileMapper.updateById(any(CustomerProfile.class))).thenReturn(1);

        CustomerProfile saved = customerService.updateCustomer("cust-001", CustomerProfile.builder()
                .washLabelTitle("亿家专属布艺").build());
        assertThat(saved.getWashLabelTitle()).isEqualTo("亿家专属布艺");

        // 未传（null）⇒ 不改既有值
        CustomerProfile untouched = customerService.updateCustomer("cust-001", CustomerProfile.builder()
                .gender("male").build());
        assertThat(untouched.getWashLabelTitle()).isEqualTo("亿家专属布艺");

        // 空串 ⇒ 清空为未配置
        CustomerProfile cleared = customerService.updateCustomer("cust-001", CustomerProfile.builder()
                .washLabelTitle("").build());
        assertThat(cleared.getWashLabelTitle()).isEmpty();

        // #10801：含空格 / 全角空格 / 换行 / 零宽字符 ⇒ 400，且不落库（不做静默 trim）
        for (String invalid : new String[]{"客户 专属布艺", "客户专属布艺 ", "客户\u3000专属", "客户\n专属", "客户\u200B专属"}) {
            assertThatThrownBy(() -> customerService.updateCustomer("cust-001", CustomerProfile.builder()
                    .washLabelTitle(invalid).build()))
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("水洗唛抬头");
        }
    }

    // ======================== 标签管理测试 ========================

    @Test
    @DisplayName("创建客户标签 - 成功")
    void createTag_Success() {
        // given
        CustomerTag newTag = CustomerTag.builder()
                .name("新标签")
                .tenantId(1L)
                .color("#00FF00")
                .build();

        when(customerTagMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);
        when(customerTagMapper.insert(any(CustomerTag.class))).thenReturn(1);

        // when
        CustomerTag result = customerService.createTag(newTag);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getName()).isEqualTo("新标签");
        assertThat(result.getTagType()).isEqualTo("manual");
        assertThat(result.getHitCount()).isEqualTo(0);
        verify(customerTagMapper).insert(any(CustomerTag.class));
    }

    @Test
    @DisplayName("创建客户标签 - 名称已存在")
    void createTag_DuplicateName() {
        // given
        CustomerTag newTag = CustomerTag.builder()
                .name("VIP客户")
                .tenantId(1L)
                .build();

        when(customerTagMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testTag);

        // when & then
        assertThatThrownBy(() -> customerService.createTag(newTag))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("标签名称已存在");
    }

    @Test
    @DisplayName("删除客户标签 - 成功")
    void deleteTag_Success() {
        // given
        when(customerTagMapper.selectById("tag-001")).thenReturn(testTag);
        when(customerTagMapper.deleteById("tag-001")).thenReturn(1);

        // when
        customerService.deleteTag("tag-001");

        // then
        verify(customerTagMapper).deleteById("tag-001");
    }

    @Test
    @DisplayName("删除客户标签 - 标签不存在")
    void deleteTag_NotFound() {
        // given
        when(customerTagMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> customerService.deleteTag("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ======================== 创建客户档案测试 ========================

    @Test
    @DisplayName("创建客户档案 - 成功，设置默认值")
    void createCustomer_Success() {
        // given
        CustomerProfile newProfile = CustomerProfile.builder()
                .tenantId(1L)
                .wechatNickname("新客户")
                .phone("13900139000")
                .sourceChannel("wechat_mini")
                .build();

        // issue #7257：写面收口到 CustomerProfileWriter（findFirstByPhone → insertIgnoreByPhone）
        when(customerProfileMapper.findFirstByPhone(eq(1L), anyString())).thenReturn(null);
        when(customerProfileMapper.insertIgnoreByPhone(any(CustomerProfile.class))).thenReturn(1);

        // when
        CustomerProfile result = customerService.createCustomer(newProfile);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getId()).as("id 由写面生成").isNotBlank();
        assertThat(result.getVipLevel()).isEqualTo("normal");
        assertThat(result.getCustomerStatus()).isEqualTo("active");
        assertThat(result.getLifecycleStage()).isEqualTo("new");
        assertThat(result.getTotalOrders()).isEqualTo(0);
        assertThat(result.getTotalConsumption()).isEqualByComparingTo(java.math.BigDecimal.ZERO);
        verify(customerProfileMapper).insertIgnoreByPhone(any(CustomerProfile.class));
        verify(customerProfileMapper, never()).insert(any(CustomerProfile.class));
    }

    @Test
    @DisplayName("创建客户档案 - 手机号重复")
    void createCustomer_DuplicatePhone() {
        // given
        CustomerProfile newProfile = CustomerProfile.builder()
                .tenantId(1L)
                .phone("13800138000")
                .wechatNickname("新客户")
                .build();

        when(customerProfileMapper.findFirstByPhone(eq(1L), anyString())).thenReturn(testProfile);

        // when & then
        assertThatThrownBy(() -> customerService.createCustomer(newProfile))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("该手机号已存在客户档案");
    }

    // ======================== 从会话创建客户测试 ========================

    @Test
    @DisplayName("从会话创建客户 - 委托身份收敛，种子照旧（渠道 / 订单数 0）")
    void createFromSession_delegatesToIdentityService() {
        CustomerProfile created = createdProfile("cust-new", "openid_new", "wechat_mini", 0);
        when(identityService.ensure(eq(1L), isNull(), eq("openid_new"),
                any(CustomerProfileIdentityService.ProfileSeed.class), eq(true))).thenReturn(created);

        // when：未授权手机号 ⇒ 手机号参数为 null（改前行为逐字不变）
        CustomerProfile result = customerService.createFromSession(1L, "openid_new", "新客户昵称",
                "wechat_mini", null);

        // then
        assertThat(result).isSameAs(created);
        ArgumentCaptor<CustomerProfileIdentityService.ProfileSeed> seed =
                ArgumentCaptor.forClass(CustomerProfileIdentityService.ProfileSeed.class);
        verify(identityService).ensure(eq(1L), isNull(), eq("openid_new"), seed.capture(), eq(true));
        assertThat(seed.getValue().nickname()).isEqualTo("新客户昵称");
        assertThat(seed.getValue().sourceChannel()).isEqualTo("wechat_mini");
        assertThat(seed.getValue().totalOrders()).isZero();
    }

    @Test
    @DisplayName("从会话创建客户 - 已绑定手机号 ⇒ 手机号一并下传（与代录下单那条认成同一人）")
    void createFromSession_passesBoundPhone() {
        CustomerProfile existing = createdProfile("cust-001", "openid_123", "wechat_mini", 0);
        when(identityService.ensure(eq(1L), eq("13800138000"), eq("openid_123"),
                any(CustomerProfileIdentityService.ProfileSeed.class), eq(true))).thenReturn(existing);

        CustomerProfile result = customerService.createFromSession(1L, "openid_123", "测试客户",
                "wechat_mini", "13800138000");

        assertThat(result.getId()).isEqualTo("cust-001");
        verify(identityService).ensure(eq(1L), eq("13800138000"), eq("openid_123"),
                any(CustomerProfileIdentityService.ProfileSeed.class), eq(true));
    }

    // ======================== 从订单创建客户测试 ========================

    @Test
    @DisplayName("从订单创建客户 - 收货人/地址/物流一并交给档案（补空不覆盖由身份服务保证）")
    void createFromOrder_fillsOrderContactIntoProfile() {
        CustomerProfile profile = createdProfile("cust-order", "13600136000", "order", 1);
        when(identityService.ensure(eq(1L), eq("13600136000"), isNull(),
                any(CustomerProfileIdentityService.ProfileSeed.class), eq(true))).thenReturn(profile);

        CustomerProfile result = customerService.createFromOrder(1L, "李四", "13600136000",
                "浙江省杭州市", "express", "顺丰", null);

        assertThat(result).isSameAs(profile);
        ArgumentCaptor<CustomerProfileIdentityService.ProfileSeed> seed =
                ArgumentCaptor.forClass(CustomerProfileIdentityService.ProfileSeed.class);
        verify(identityService).ensure(eq(1L), eq("13600136000"), isNull(), seed.capture(), eq(true));
        assertThat(seed.getValue().sourceChannel()).isEqualTo("order");
        assertThat(seed.getValue().totalOrders()).isEqualTo(1);
        verify(identityService).fillOrderContact(profile, 1L, "李四", "13600136000",
                "浙江省杭州市", "express", "顺丰");
    }

    @Test
    @DisplayName("从订单创建客户 - 带 userId ⇒ 先解析该用户 openid（C 端自助下单不再建第二条档案）")
    void createFromOrder_resolvesOpenidFromUserId() {
        ReflectionTestUtils.setField(customerService, "userIdentityMapper", userIdentityMapper);
        when(userIdentityMapper.selectOne(any())).thenReturn(UserIdentity.builder()
                .userId("user-c-1").tenantId(1L).openid("openid_from_user")
                .identityType("mini_program").deleted(0).build());
        CustomerProfile profile = createdProfile("cust-order", "13600136000", "order", 1);
        when(identityService.ensure(eq(1L), eq("13600136000"), eq("openid_from_user"),
                any(CustomerProfileIdentityService.ProfileSeed.class), eq(true))).thenReturn(profile);

        customerService.createFromOrder(1L, "李四", "13600136000", "浙江省杭州市",
                "express", "顺丰", "user-c-1");

        verify(identityService).ensure(eq(1L), eq("13600136000"), eq("openid_from_user"),
                any(CustomerProfileIdentityService.ProfileSeed.class), eq(true));
    }

    @Test
    @DisplayName("从订单创建客户 - 手机号为空，跳过建档（也不补任何列）")
    void createFromOrder_EmptyPhone() {
        // when：手机号为空
        CustomerProfile result = customerService.createFromOrder(1L, "王五", "", "地址", null, null, null);

        // then
        assertThat(result).isNull();
        verify(identityService, never()).ensure(anyLong(), any(), any(), any(), anyBoolean());
        verify(identityService, never()).fillOrderContact(any(), anyLong(), any(), any(), any(), any(), any());
    }

    /** 身份服务返回的档案（本文件只测编排，不测建档细节）。 */
    private static CustomerProfile createdProfile(String id, String identity, String channel, int totalOrders) {
        CustomerProfile profile = CustomerProfile.builder()
                .id(id)
                .tenantId(1L)
                .wechatNickname("李四")
                .vipLevel("normal")
                .customerStatus("active")
                .lifecycleStage("new")
                .sourceChannel(channel)
                .totalOrders(totalOrders)
                .totalConsumption(BigDecimal.ZERO)
                .registeredAt(OffsetDateTime.now())
                .build();
        if (identity.startsWith("openid")) {
            profile.setWechatOpenid(identity);
        } else {
            profile.setPhone(identity);
        }
        return profile;
    }
}
