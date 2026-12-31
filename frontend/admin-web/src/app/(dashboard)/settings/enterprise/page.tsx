'use client'

/**
 * 企业资料（issue #10828）：从「生产设置」配置目录摘出的配置域，改为「组织管理」下的二级菜单
 * （路径 `/settings/enterprise`，权限码 = 路由守卫码 = 读端点码 `system:manage`）。
 * 收款码（issue #7219）已并入本页（子面板 `PaymentQrcodePanel`）。
 * 页面 effect 直接读 `settingsApi.getSettings()` —— 第一屏读码 = 节点码（判据 12 锚点）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, PageHeader } from '@/components/ui'
import DocHeadersPanel from '@/components/settings/DocHeadersPanel'
import PaymentQrcodePanel from '@/components/settings/PaymentQrcodePanel'
import { settingsApi, uploadApi } from '@/lib/api'
import { readImageDimensions } from '@/lib/image-dimensions'
import { useAuthStore } from '@/store/auth'
import type { SystemSettings } from '@/types'

export default function EnterpriseProfilePage() {
  // #3103: notificationEmail 为僵尸字段（站内信无需邮箱，后端无邮件消费逻辑），已从 UI/类型移除
  const [settings, setSettings] = useState<SystemSettings>({
    companyName: '',
    logo: '',
    notificationEnabled: false,
    batchDispatchEnabled: false,
    code: '',
  })
  const [uploadingLogo, setUploadingLogo] = useState(false)
  // Logo 预览加载失败标记：URL 失效/过期时回退到占位图标
  const [logoPreviewError, setLogoPreviewError] = useState(false)
  const [loadingSettings, setLoadingSettings] = useState(false)
  const [codeEditable, setCodeEditable] = useState(true)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // #5899：已落库基线 —— 字段失焦时用它判「到底改没改」：没改就不发请求（点进点出不写库）
  const savedSnapshot = useRef({ code: '', logo: '' })

  // 加载企业信息
  const loadSettings = useCallback(async () => {
    setLoadingSettings(true)
    try {
      const res = await settingsApi.getSettings()
      if (res.data.data) {
        setSettings({
          companyName: res.data.data.companyName || '',
          logo: res.data.data.logo || '',
          notificationEnabled: !!res.data.data.notificationEnabled,
          // issue #10026：未设置（null/缺字段）⇒ 默认关闭
          batchDispatchEnabled: !!res.data.data.batchDispatchEnabled,
          // #5485：企业编码由既有 GET /api/admin/settings 下发（不新开端点）
          code: res.data.data.code || '',
        })
        // issue #10996：超级管理员且企业编码尚未修改过才可编辑（缺字段按可编辑兼容旧接口）
        setCodeEditable(
          res.data.data.codeEditable !== false && !res.data.data.codeEditUsed
        )
        // Logo 变化时重置预览失败标记
        setLogoPreviewError(false)
        // #5899：记下已落库值（字段失焦判「改没改」的基线）
        savedSnapshot.current.code = res.data.data.code || ''
        savedSnapshot.current.logo = res.data.data.logo || ''
      }
    } catch (error) {
      toast.error('加载设置失败')
    } finally {
      setLoadingSettings(false)
    }
  }, [])


  // #5899：企业基础信息**取消底部「保存」按钮**（保存按钮放置太底端，用户容易忽略）。
  // 改为**字段失焦即落库**（口径与本页既有的即时保存同源：#3119 通知开关 / #3468 简报开关与生成时刻）
  const persistSettings = async (patch: Partial<SystemSettings>, successText: string) => {
    try {
      await settingsApi.updateSettings(patch)
      // #3099: 保存后立即刷新用户信息（企业名/Logo 在 /api/auth/me 内层 user.tenantName/tenantLogo），
      // 否则侧边栏/右上角需刷新页面才同步
      try {
        await useAuthStore.getState().fetchUserInfo()
      } catch {
        // 刷新失败不阻塞保存成功的提示（下次进入应用/刷新页面仍会同步）
      }
      toast.success(successText)
      return true
    } catch (error: any) {
      toast.error(error?.response?.data?.error?.message || '保存失败')
      // #5485：企业编码保存失败（格式/占用/保留字 ⇒ 422）时把输入框拉回已保存的值 ——
      // 别让一个「没生效的编码」留在框里，看起来像是已经改好了
      await loadSettings()
      return false
    }
  }


  // 企业编码（失焦即存；它是**全员登录凭据的后半段** ⇒ 服务端校验理由原样展示并回退）
  const commitCode = async () => {
    if (!codeEditable) return
    const code = (settings.code || '').trim()
    if (!code) {
      toast.error('请输入企业编码')
      await loadSettings()
      return
    }
    if (code === savedSnapshot.current.code) return
    if (await persistSettings({ code }, '企业编码已保存')) {
      savedSnapshot.current.code = code
      setSettings((prev) => ({ ...prev, code }))
      // issue #10996：唯一一次修改机会已使用 ⇒ 立即锁定
      setCodeEditable(false)
    }
  }


  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('仅支持 JPG、PNG、WebP 格式')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('图片大小不能超过 5MB')
      return
    }
    // 分辨率校验：Logo 在侧边栏仅 32×32（预览 64×64，2x retina 即 128px），
    // 过小图片会被放大导致模糊。最小 128×128，建议正方形（展示区按正方形居中裁剪）。
    try {
      const dims = await readImageDimensions(file)
      if (dims.width < 128 || dims.height < 128) {
        toast.error(`图片分辨率过低（${dims.width}×${dims.height}），建议至少 128×128 像素且为正方形`)
        return
      }
    } catch {
      // 读取尺寸失败（环境不支持）时不阻断上传，交由后端格式/大小校验兜底
    }
    setUploadingLogo(true)
    try {
      const res = await uploadApi.uploadImage(file)
      const logoUrl = res.data.data.url
      setSettings((prev) => ({ ...prev, logo: logoUrl }))
      setLogoPreviewError(false)
      // #5899：Logo 不再有「保存」按钮 —— 上传成功即落库（失败由 persistSettings 回退并提示）
      await persistSettings({ logo: logoUrl }, 'Logo 已更新')
    } catch {
      toast.error('Logo 上传失败')
    } finally {
      setUploadingLogo(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }


  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  return (
    <div className="p-6">
      <PageHeader title="企业资料" subtitle="企业名称、企业编码、Logo、单据信息与收款码。" />
      <div
        data-testid="config-domain-panel-enterprise"
        className="bg-white border border-neutral-200 rounded-lg p-6"
      >
        <div className="space-y-6">
          {loadingSettings ? (
            <div className="text-sm text-neutral-500 py-8 text-center">加载中…</div>
          ) : (
            <div className="space-y-6">
              {/* 公司基础信息（issue #10996）：Logo / 公司名称 / 企业编码整合到页面头部 */}
              <section className="border-t border-neutral-100 pt-6" data-testid="company-basic-info">
                <h3 className="text-base font-semibold text-neutral-900 mb-4">公司基础信息</h3>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <div className="shrink-0">
                    <label className="block text-sm font-medium text-neutral-700 mb-1.5">Logo</label>
                    <div className="flex items-center gap-4">
                      <div className="w-16 h-16 bg-neutral-100 rounded-lg flex items-center justify-center border border-neutral-200 overflow-hidden">
                        {settings.logo && !logoPreviewError ? (
                          <Image
                            src={settings.logo}
                            alt="Logo"
                            width={64}
                            height={64}
                            className="w-full h-full object-cover rounded-lg"
                            unoptimized
                            onError={() => setLogoPreviewError(true)}
                          />
                        ) : (
                          <Building2 className="w-8 h-8 text-neutral-400" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            data-write-exit="enterprise"
                            onClick={() => fileInputRef.current?.click()}
                            loading={uploadingLogo}
                          >
                            上传 Logo
                          </Button>
                          {settings.logo && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={async () => {
                                setSettings((prev) => ({ ...prev, logo: '' }))
                                setLogoPreviewError(false)
                                // #5899：移除也即时落库（不再需要点底部「保存」）
                                await persistSettings({ logo: '' }, 'Logo 已移除')
                              }}
                            >
                              移除 Logo
                            </Button>
                          )}
                        </div>
                        <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleLogoUpload} />
                      </div>
                    </div>
                  </div>

                  <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-1.5">
                        公司名称 <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        aria-label="公司名称"
                        data-testid="settings-enterprise-name"
                        disabled
                        className="w-full h-9 px-3 rounded border border-neutral-200 bg-neutral-50 text-sm text-neutral-500 cursor-not-allowed"
                        value={settings.companyName}
                        readOnly
                      />
                      <p className="mt-1 text-xs text-neutral-500">公司名称不允许修改</p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-1.5">企业编码</label>
                      <input
                        type="text"
                        aria-label="企业编码"
                        data-testid="settings-enterprise-code"
                        disabled={!codeEditable}
                        className={
                          codeEditable
                            ? 'w-full h-9 px-3 rounded border border-neutral-300 text-sm placeholder:text-neutral-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15'
                            : 'w-full h-9 px-3 rounded border border-neutral-200 bg-neutral-50 text-sm text-neutral-500 cursor-not-allowed'
                        }
                        placeholder="如 caiyuan"
                        value={settings.code || ''}
                        onChange={(e) => setSettings({ ...settings, code: e.target.value })}
                        onBlur={commitCode}
                      />
                      <p className="mt-1 text-xs text-neutral-500">
                        {codeEditable
                          ? '企业编码仅超级管理员可修改一次，修改后不可再变更'
                          : '企业编码已修改过，后续不可再修改'}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* 单据信息（issue #10373 / #10954）：打印报价单 / 销售单 / 加工单时印在纸上的单据抬头 + 地址 + 电话，
                  可维护多条；打印预览默认用默认抬头并可切换。 */}
              <DocHeadersPanel defaultCompanyName={settings.companyName} />

              <PaymentQrcodePanel />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
