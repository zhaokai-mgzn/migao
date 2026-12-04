package com.migao.admin.waybill;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.TenantWaybillAccount;
import com.migao.admin.exception.BusinessException;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.mapper.TenantWaybillAccountMapper;
import com.migao.admin.service.kf.SecretCipher;
import org.springframework.dao.DuplicateKeyException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 面单账号（每租户 / 每承运商一行；issue #9573 P1a）。
 *
 * <p>🔴 <b>凭据面三条硬约束</b>：</p>
 * <ol>
 *   <li><b>只存密文</b>：凭据 Map → JSON → {@link SecretCipher}（AES-256-GCM）→
 *       {@code credential_ciphertext}（格式 {@code v1:<keyId>:<b64>}）；</li>
 *   <li><b>读面只给掩码摘要</b>：{@link #list} 返回的 {@link AccountSummary} 里<b>没有</b>密文、
 *       也没有明文 —— 前端拿不到任何能还原凭据的东西；</li>
 *   <li><b>主密钥缺失 = 422，不是启动失败</b>：主密钥取 {@code migao.waybill.secret-key:}
 *       （env {@code MIGAO_WAYBILL_SECRET_KEY}），空 ⇒ <b>保存时</b>抛
 *       {@code WAYBILL_SECRET_NOT_CONFIGURED}（422）。这样「还没配密钥」的部署能正常起来，
 *       只是不能存账号 —— 启动期炸会把一个可修复的配置缺失变成整站不可用。</li>
 * </ol>
 *
 * <p>⚠️ 凭证变更会**重置回 unverified**：换了一套凭据就必须重新验证，
 * 沿用旧「已验证」= 拿没验过的账号去取号。</p>
 */
@Slf4j
@Service
public class TenantWaybillAccountService {

    /** 错误码：主密钥未配置（保存/读取凭据时 422，不是 500）。 */
    public static final String SECRET_NOT_CONFIGURED = "WAYBILL_SECRET_NOT_CONFIGURED";

    /** 当前密文格式版本（{@code SecretCipher} 的 VERSION；轮换主密钥时据此识别历史密文）。 */
    public static final String KEY_VERSION = "v1";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final TenantWaybillAccountMapper mapper;
    private final String secretKey;

    public TenantWaybillAccountService(
            TenantWaybillAccountMapper mapper,
            @Value("${migao.waybill.secret-key:}") String secretKey) {
        this.mapper = mapper;
        this.secretKey = secretKey;
    }

    /**
     * 读面摘要（**掩码**）：只含身份与状态，**绝不含密文 / 明文 / 凭据键名**。
     */
    public record AccountSummary(
            String carrierCode,
            String provider,
            String accountKind,
            String status,
            OffsetDateTime verifiedAt) {
    }

    /**
     * 录入 / 更新某承运商的面单账号（upsert）。
     *
     * @param credentials 凭据键值（如 apiKey / apiSecret / customerCode）；**必须非空**
     * @throws BusinessException 422：承运商未登记 / 不允许 manual / 凭据为空 / 主密钥未配置
     */
    public AccountSummary upsert(Long tenantId, String carrierCode, String provider, String accountKind,
                                 Map<String, Object> credentials) {
        String code = carrierCode == null ? "" : carrierCode.trim();
        if (code.isEmpty() || CarrierCatalogue.MANUAL_CODE.equals(code) || !CarrierCatalogue.registered(code)) {
            throw new BusinessException("WAYBILL_CARRIER_UNKNOWN",
                    "承运商「" + carrierCode + "」未登记，无法录入面单账号",
                    422,
                    "请在「企业基础设置 → 物流取号」里选择已登记的承运商（如顺丰速运 / 德邦快递）；"
                            + "手填单号（manual）不需要账号。");
        }
        Map<String, Object> safeCredentials = credentials == null ? Map.of() : credentials;
        Map<String, Object> nonBlank = new LinkedHashMap<>();
        safeCredentials.forEach((k, v) -> {
            if (k != null && !k.isBlank() && v != null && !String.valueOf(v).isBlank()) {
                nonBlank.put(k, v);
            }
        });
        if (nonBlank.isEmpty()) {
            throw new BusinessException("WAYBILL_CREDENTIALS_MISSING",
                    "请填写承运商「" + displayOf(code) + "」的面单账号凭据",
                    422,
                    "凭据至少需要一项（如 apiKey / apiSecret）；凭据只保存在服务端，不会回显。");
        }

        String ciphertext = cipher().encrypt(toJson(nonBlank));
        OffsetDateTime now = OffsetDateTime.now();
        TenantWaybillAccount existing = mapper.selectActiveByTenantAndCarrier(tenantId, code);
        if (existing == null) {
            TenantWaybillAccount row = TenantWaybillAccount.builder()
                    .tenantId(tenantId)
                    .carrierCode(code)
                    .provider(blankToNull(provider))
                    .accountKind(blankToNull(accountKind))
                    .credentialCiphertext(ciphertext)
                    .keyVersion(KEY_VERSION)
                    .status(TenantWaybillAccount.STATUS_UNVERIFIED)
                    .createdAt(now)
                    .updatedAt(now)
                    .deleted(0)
                    .build();
            try {
                mapper.insert(row);
            } catch (DuplicateKeyException race) {
                // 并发对手先插入同一 (tenant_id, carrier_code) ⇒ 回读并收敛为更新（同一账号最终仍只有一行）。
                TenantWaybillAccount raced = mapper.selectActiveByTenantAndCarrier(tenantId, code);
                if (raced == null) {
                    throw race;
                }
                raced.setProvider(blankToNull(provider));
                raced.setAccountKind(blankToNull(accountKind));
                raced.setCredentialCiphertext(ciphertext);
                raced.setKeyVersion(KEY_VERSION);
                raced.setStatus(TenantWaybillAccount.STATUS_UNVERIFIED);
                raced.setVerifiedAt(null);
                raced.setLastError(null);
                raced.setUpdatedAt(now);
                mapper.updateById(raced);
                return summary(raced);
            }
            log.info("面单账号已录入: tenantId={}, carrierCode={}, provider={}, status=unverified",
                    tenantId, code, row.getProvider());
            return summary(row);
        }
        existing.setProvider(blankToNull(provider));
        existing.setAccountKind(blankToNull(accountKind));
        existing.setCredentialCiphertext(ciphertext);
        existing.setKeyVersion(KEY_VERSION);
        // 凭据变了 ⇒ 必须重新验证（不许沿用旧的 verified）
        existing.setStatus(TenantWaybillAccount.STATUS_UNVERIFIED);
        existing.setVerifiedAt(null);
        existing.setLastError(null);
        existing.setUpdatedAt(now);
        mapper.updateById(existing);
        log.info("面单账号已更新（重置为 unverified）: tenantId={}, carrierCode={}", tenantId, code);
        return summary(existing);
    }

    /** 本租户全部账号的**掩码摘要**（顺序稳定：按 carrierCode）。 */
    public List<AccountSummary> list(Long tenantId) {
        List<AccountSummary> out = new ArrayList<>();
        for (TenantWaybillAccount row : mapper.selectActiveByTenant(tenantId)) {
            out.add(summary(row));
        }
        out.sort((a, b) -> String.valueOf(a.carrierCode()).compareTo(String.valueOf(b.carrierCode())));
        return List.copyOf(out);
    }

    /** 软删某承运商账号（可重新录入）；不存在 ⇒ 404。 */
    public void delete(Long tenantId, String carrierCode) {
        TenantWaybillAccount existing = require(tenantId, carrierCode);
        // 🔴 逻辑删除必须用显式列 SET：MyBatis-Plus 的 updateById 会把逻辑删除列从 SET 里剔除
        // （issue #4608），实体 setter 的 deleted=1 不会落库 ⇒ 删了跟没删一样。
        mapper.update(null, new LambdaUpdateWrapper<TenantWaybillAccount>()
                .eq(TenantWaybillAccount::getId, existing.getId())
                .eq(TenantWaybillAccount::getTenantId, tenantId)
                .set(TenantWaybillAccount::getDeleted, 1)
                .set(TenantWaybillAccount::getUpdatedAt, OffsetDateTime.now()));
        log.info("面单账号已删除: tenantId={}, carrierCode={}", tenantId, existing.getCarrierCode());
    }

    /** 标记验证通过（P1a 的 verify 端点只对「真的能取号」的承运商调用；真实探测在 P1b）。 */
    public AccountSummary markVerified(Long tenantId, String carrierCode) {
        TenantWaybillAccount existing = require(tenantId, carrierCode);
        existing.setStatus(TenantWaybillAccount.STATUS_VERIFIED);
        existing.setVerifiedAt(OffsetDateTime.now());
        existing.setLastError(null);
        existing.setUpdatedAt(OffsetDateTime.now());
        mapper.updateById(existing);
        log.info("面单账号验证通过: tenantId={}, carrierCode={}", tenantId, existing.getCarrierCode());
        return summary(existing);
    }

    /** 标记验证失败（原因只放错误摘要，**不放凭据**）。 */
    public AccountSummary markInvalid(Long tenantId, String carrierCode, String error) {
        TenantWaybillAccount existing = require(tenantId, carrierCode);
        existing.setStatus(TenantWaybillAccount.STATUS_INVALID);
        existing.setVerifiedAt(null);
        existing.setLastError(error == null ? null : error.length() > 500 ? error.substring(0, 500) : error);
        existing.setUpdatedAt(OffsetDateTime.now());
        mapper.updateById(existing);
        log.warn("面单账号验证失败: tenantId={}, carrierCode={}", tenantId, existing.getCarrierCode());
        return summary(existing);
    }

    /** 本租户已验证通过的承运商 code 列表（就绪门禁的**唯一**数据源）。 */
    public List<String> verifiedCarriers(Long tenantId) {
        List<String> out = new ArrayList<>();
        for (TenantWaybillAccount row : mapper.selectActiveByTenant(tenantId)) {
            if (TenantWaybillAccount.STATUS_VERIFIED.equals(row.getStatus())) {
                out.add(row.getCarrierCode());
            }
        }
        return List.copyOf(out);
    }

    /** 该承运商是否有活跃账号（供 verify 端点给「未录入」的可行动文案）。 */
    public boolean exists(Long tenantId, String carrierCode) {
        return mapper.selectActiveByTenantAndCarrier(tenantId, carrierCode) != null;
    }

    private TenantWaybillAccount require(Long tenantId, String carrierCode) {
        TenantWaybillAccount existing = mapper.selectActiveByTenantAndCarrier(tenantId, carrierCode);
        if (existing == null) {
            throw BusinessException.notFound("面单账号",
                    "该承运商还没有录入面单账号，请先在「企业基础设置 → 物流取号」录入并验证。");
        }
        return existing;
    }

    /** 延迟构造（**不在启动期炸**）：主密钥为空 ⇒ 保存时 422 + 可行动文案。 */
    private SecretCipher cipher() {
        if (secretKey == null || secretKey.isBlank()) {
            throw new BusinessException(SECRET_NOT_CONFIGURED,
                    "物流取号主密钥未配置，无法保存面单账号凭据",
                    422,
                    "请平台运维配置环境变量 MIGAO_WAYBILL_SECRET_KEY（与加密口令同口径的随机长串）后重试；"
                            + "当前无法加密保存，所以不落库（绝不把凭据明文存下来）。");
        }
        return new SecretCipher(secretKey, "default");
    }

    private AccountSummary summary(TenantWaybillAccount row) {
        return new AccountSummary(row.getCarrierCode(), row.getProvider(), row.getAccountKind(),
                row.getStatus(), row.getVerifiedAt());
    }

    private static String toJson(Map<String, Object> credentials) {
        try {
            return JSON.writeValueAsString(credentials);
        } catch (JsonProcessingException e) {
            throw new BusinessException("WAYBILL_CREDENTIALS_INVALID",
                    "面单账号凭据格式非法，无法序列化", 422,
                    "请用「键: 值」形式提交凭据（值用字符串）；不要把文件 / 二进制塞进凭据。");
        }
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static String displayOf(String code) {
        Carrier carrier = CarrierCatalogue.find(code);
        return carrier != null ? carrier.displayName() : code;
    }
}
