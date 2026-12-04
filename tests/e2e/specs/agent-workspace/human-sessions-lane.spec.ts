// case_ids: KF-056
import { test, expect } from '../../fixtures'

/**
 * 在线接待工作台的「切段不串台」旅程（issue #9574，验收自 #9575 的真实登录截图）。
 *
 * <p>fixture 模式：只 mock 工作台自己的三类 API（坐席 / 人工会话 / AI 会话）；认证由
 * `tests/e2e/fixtures.ts` 统一 mock。判据 = 选中人工会话 → 切 AI 段 ⇒ 中间回到空态，
 * 上一条人工会话的接待人/结束按钮**不再可见**（否则坐席会对着 AI 段操作另一条会话）。</p>
 */

const SESSION = {
  id: 's-1',
  customerId: null,
  customerName: null,
  employeeId: null,
  employeeName: null,
  aiSessionId: 'ai-session-1',
  status: 'waiting',
  priority: 1,
  reason: 'AI 回复不可投递',
  queuePosition: 0,
  messageCount: 1,
  startedAt: '2026-12-04T08:00:00+08:00',
  createdAt: '2026-12-04T08:00:00+08:00',
  channel: 'wechat_kf',
  sendStatus: 'accepted',
  kfState: 1,
  budgetUsed: 0,
  budgetLimit: 5,
  budgetWindowExpiresAt: '2026-12-06T08:00:00+08:00',
  externalUserid: 'wmABC12345',
  openKfid: 'kf-1',
}

const DETAIL = {
  ...SESSION,
  messages: [
    {
      id: 'm-1',
      senderType: 'customer',
      senderId: 'wmABC12345',
      senderName: '微信顾客',
      contentType: 'text',
      content: '你好，想问下窗帘',
      isInternal: false,
      createdAt: '2026-12-04T08:00:00+08:00',
    },
  ],
  customerPhone: null,
  customerAvatarUrl: null,
  aiContext: null,
}

test.describe('在线接待工作台 · 切段与顾客昵称', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/admin/agent-sessions/me', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { id: 'seat-1', name: '管理员', status: 'online', activeCount: 0, maxConcurrent: 5 },
        }),
      }),
    )
    // 详情必须在列表之前注册，否则 /agent-sessions/s-1 会被列表路由吃掉（或反之）
    await page.route('**/api/admin/agent-sessions/s-1', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: DETAIL }),
      }),
    )
    await page.route(/\/api\/admin\/agent-sessions\?/, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { total: 1, page: 1, size: 50, items: [SESSION] },
        }),
      }),
    )
    await page.route(/\/api\/admin\/kf\/sessions\/ai/, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              sessionId: 'ai-1',
              openKfid: 'kf-1',
              externalUserid: 'wmXYZ67890',
              externalName: '张女士',
              state: 1,
              lastMsgAt: '2026-12-04T09:00:00+08:00',
            },
          ],
        }),
      }),
    )
    await page.route(/\/api\/admin\/kf\/stats/, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            days: 7,
            sessions: 2,
            humanSessions: 1,
            aiResolvedRate: 0.5,
            avgFirstResponseSeconds: 60,
            transferRate: 0.5,
          },
        }),
      }),
    )
  })

  test('选中人工会话后切 AI 段：详情回到空态，AI 行用企微昵称', async ({ page }) => {
    await page.goto('/agent-workspace/human-sessions')
    await expect(page.getByTestId('kf-lane-waiting')).toBeVisible()

    await page.getByTestId('kf-session-s-1').click()
    await expect(page.getByTestId('kf-detail-owner')).toBeVisible()

    await page.getByTestId('kf-lane-ai').click()

    // 切段后不能再挂着上一条人工会话的详情（否则按钮会操作错会话）
    await expect(page.getByTestId('kf-detail-owner')).toHaveCount(0)
    await expect(page.getByText('选择左侧会话开始接待')).toBeVisible()
    // AI 行显示企微昵称，而不是「微信顾客 · 尾号」
    await expect(page.getByText('张女士')).toBeVisible()
  })
})
