import request from './request'
import type { ApiResponse } from '@/types'

// 微信客服渠道自助接入（issue #9230）
export interface KfChannelView {
  id: string
  corpId: string
  openKfid: string
  authMode: string
  status: 'active' | 'unauthorized' | 'expired' | 'revoked'
  createdAt?: string
  updatedAt?: string
  /** 接入操作人 = users.id（issue #9577）；null/缺省 = 功能上线前的存量接入（未记录，不伪造） */
  createdBy?: string | null
  /** 接入操作人姓名快照（接入时的 users.nickname / username）；与 createdBy 同生共死 */
  createdByName?: string | null
  /** 该客服账号绑了几名接待人员（issue #9509）；null/缺省 = 读不到（未知 ≠ 0） */
  servicerCount?: number | null
}

export interface KfServicerCandidate {
  userid: string
  name: string
}

export interface KfAccountOption {
  openKfid: string
  name: string
  alreadyBound: boolean
}

export interface KfSetupInfo {
  callbackUrl: string
  callbackToken: string | null
  encodingAesKey: string | null
  trustedIps: string[]
}

export interface KfChannelCreateResult {
  channel: KfChannelView
  verified: boolean
  message: string
}

export const kfApi = {
  /** 接入页要客户复制到企微后台的部署级值（issue #9238）。 */
  getSetupInfo: () =>
    request.get<ApiResponse<KfSetupInfo>>('/api/admin/kf/channels/setup-info'),

  listChannels: () =>
    request.get<ApiResponse<KfChannelView[]>>('/api/admin/kf/channels'),

  /** 用「企业ID + Secret」拉取客服账号列表（让商户勾选，不再手填 open_kfid）。 */
  discoverAccounts: (data: { corpId: string; secret: string }) =>
    request.post<ApiResponse<KfAccountOption[]>>('/api/admin/kf/channels/discover', {
      corp_id: data.corpId,
      secret: data.secret,
    }),
  /** 勾选多个账号 ⇒ 批量接入。 */
  /** 可绑定的成员（应用可见范围）；读不到抛错，不返回空列表冒充「没有人」。 */
  servicerCandidates: (channelId: string) =>
    request.get<ApiResponse<KfServicerCandidate[]>>(
      `/api/admin/kf/channels/${channelId}/servicer-candidates`,
    ),

  /** 绑定兜底接待人（应用托管账号的唯一加人入口，issue #9555）。 */
  bindServicer: (channelId: string, userid: string) =>
    request.post<ApiResponse<{ bound: boolean; userid: string }>>(
      `/api/admin/kf/channels/${channelId}/servicers`,
      { userid },
    ),

  createChannelsBatch: (data: { corpId: string; secret: string; openKfids: string[] }) =>
    request.post<ApiResponse<{ created: unknown[]; failed: string[] }>>('/api/admin/kf/channels/batch', {
      corp_id: data.corpId,
      secret: data.secret,
      open_kfids: data.openKfids,
    }),
  createChannel: (data: { corpId: string; openKfid: string; secret: string }) =>
    request.post<ApiResponse<KfChannelCreateResult>>('/api/admin/kf/channels', {
      corp_id: data.corpId,
      open_kfid: data.openKfid,
      secret: data.secret,
    }),

  /** 删除渠道（仅待自检/已停用且无历史会话时可删；有会话请改用停用）。 */
  deleteChannel: (id: string) =>
    request.delete<ApiResponse<null>>(`/api/admin/kf/channels/${id}`),
  verifyChannel: (id: string) =>
    request.post<ApiResponse<KfChannelView>>(`/api/admin/kf/channels/${id}/verify`),

  disableChannel: (id: string) =>
    request.post<ApiResponse<KfChannelView>>(`/api/admin/kf/channels/${id}/disable`),

  createLink: (id: string, sceneParam?: string) =>
    request.post<ApiResponse<{ url: string }>>(`/api/admin/kf/channels/${id}/link`, {
      scene_param: sceneParam || undefined,
    }),
}
