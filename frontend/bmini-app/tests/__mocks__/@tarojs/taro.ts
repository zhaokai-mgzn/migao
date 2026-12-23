/**
 * Mock @tarojs/taro
 *
 * 为测试环境提供 Taro API 的 mock 实现
 */

const storage: Record<string, any> = {}

const Taro = {
  // Storage
  getStorageSync: jest.fn((key: string) => storage[key] ?? ''),
  setStorageSync: jest.fn((key: string, value: any) => {
    storage[key] = value
  }),
  removeStorageSync: jest.fn((key: string) => {
    delete storage[key]
  }),
  getStorage: jest.fn(),
  setStorage: jest.fn(),
  removeStorage: jest.fn(),

  // Navigation
  navigateTo: jest.fn(() => Promise.resolve()),
  redirectTo: jest.fn(() => Promise.resolve()),
  switchTab: jest.fn(() => Promise.resolve()),
  navigateBack: jest.fn(() => Promise.resolve()),
  reLaunch: jest.fn(() => Promise.resolve()),
  // 底栏自绘（issue #6574）：原生条由端侧收起 —— 自绘底栏挂载时必须调它
  hideTabBar: jest.fn(() => Promise.resolve()),

  // Request
  request: jest.fn(() => Promise.resolve({ statusCode: 200, data: {} })),

  // UI
  showToast: jest.fn(),
  hideToast: jest.fn(),
  showLoading: jest.fn(),
  hideLoading: jest.fn(),
  showModal: jest.fn(() => Promise.resolve({ confirm: true, cancel: false })),
  showActionSheet: jest.fn(() => Promise.resolve({ tapIndex: 0 })),
  pageScrollTo: jest.fn(() => Promise.resolve()),

  // Login
  login: jest.fn(() => Promise.resolve({ code: 'mock_wx_code' })),

  // 当前页面实例（issue #5052 实现 PR）：落地页深链读的就是 `router.params.code`
  // （h5 路由 query 与**小程序页面参数**共用这一侧）⇒ 默认无参，具体用例用
  // `mockReturnValue` 注入 `{ router: { params: { code: '…' } } }`。
  getCurrentInstance: jest.fn(() => ({ router: { path: '', params: {} } })),
  // issue #7879：小程序冷启动的进入参数（A 档「扫普通链接二维码打开小程序」读 query.q；
  // B 档小程序码读 query.scene）。默认空 ⇒ 解析器返回「不去任何页」。
  getEnterOptionsSync: jest.fn(() => ({ query: {}, scene: 0 })),
  scanCode: jest.fn(() => Promise.resolve({ result: '' })),

  // 媒体（拍照入库 issue #5052 P3）：h5 里 `chooseImage` / `uploadFile` 都是**真实实现**
  // （chooseImage → chooseMedia → `<input type=file>`；uploadFile → XHR + FormData）
  // ⇒ mock 也照「可用」给（默认空结果），具体用例用 `mockResolvedValueOnce` 注入返回。
  chooseImage: jest.fn(() => Promise.resolve({ tempFilePaths: [], tempFiles: [] })),
  uploadFile: jest.fn(() => Promise.resolve({ statusCode: 200, data: '{}', errMsg: 'uploadFile:ok' })),

  // 录音（issue #5650）：本 mock 故意返回**可用**录音器 —— 微信小程序侧真实如此；
  // h5 侧 `Taro.getRecorderManager` 是 `temporarilyNotSupport('getRecorderManager')` 的 stub，
  // 故若哪天 h5 分支漏了，能力探测会拿到「可用」⇒ tests/h5-platform-runtime.test.ts 当场判红。
  getRecorderManager: jest.fn(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    onStop: jest.fn(),
    onError: jest.fn(),
  })),
  getUserInfo: jest.fn(() => Promise.resolve({
    userInfo: { nickName: 'TestUser', avatarUrl: '' },
  })),

  // 隐私授权（issue #9011）：B 端小程序申报的三类（照片 / 摄像头 / 麦克风）对应的接入面。
  // ⚠️ 真实现里 h5 把这两个 API 实现成 `temporarilyNotSupport(...)` 的 stub（**函数存在但非真实现**）
  // ⇒ 平台分支必须按编译目标判（`src/utils/privacy.ts` 的 `isH5()`），测试用 `process.env.TARO_ENV` 注入那一态。
  onNeedPrivacyAuthorization: jest.fn(),
  openPrivacyContract: jest.fn(),

  // System
  getSystemInfoSync: jest.fn(() => ({
    platform: 'devtools',
    system: 'iOS 14.0',
    screenWidth: 375,
    screenHeight: 812,
    windowWidth: 375,
    windowHeight: 812,
    statusBarHeight: 44,
    pixelRatio: 3,
  })),

  // Events
  eventCenter: {
    on: jest.fn(),
    off: jest.fn(),
    trigger: jest.fn(),
  },

  // 页面生命周期
  useDidShow: jest.fn(),
  useDidHide: jest.fn(),
  useReady: jest.fn(),
  usePullDownRefresh: jest.fn(),

  // Env
  ENV_TYPE: {
    WEAPP: 'WEAPP',
    SWAN: 'SWAN',
    ALIPAY: 'ALIPAY',
    TT: 'TT',
    WEB: 'WEB',
  },
  getEnv: jest.fn(() => 'WEAPP'),

  // 下拉刷新
  startPullDownRefresh: jest.fn(),
  stopPullDownRefresh: jest.fn(),

  // 辅助：清理 storage（供测试用）
  __clearStorage: () => {
    Object.keys(storage).forEach(k => delete storage[k])
  },
  __getStorage: () => ({ ...storage }),
}

export const useDidShow = jest.fn()
export const useDidHide = jest.fn()
export const useReady = jest.fn()
export const usePullDownRefresh = jest.fn()

export default Taro
module.exports = Taro
module.exports.default = Taro
module.exports.useDidShow = useDidShow
module.exports.useDidHide = useDidHide
module.exports.useReady = useReady
module.exports.usePullDownRefresh = usePullDownRefresh
