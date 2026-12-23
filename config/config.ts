// https://umijs.org/config/

import { join } from 'node:path';
import { defineConfig } from '@umijs/max';
import defaultSettings from './defaultSettings';
import proxy from './proxy';

import routes from './routes';

const { REACT_APP_ENV = 'dev', REACT_APP_HISTORY_MODE = 'hash' } = process.env;

/**
 * @name 使用公共路径
 * @description 部署时的路径，如果部署在非根目录下，需要配置这个变量
 * @doc https://umijs.org/docs/api/config#publicpath
 */
const PUBLIC_PATH: string = '/';

const config: ReturnType<typeof defineConfig> = defineConfig({
  /**
   * @name 开启 hash 模式
   * @description 让 build 之后的产物包含 hash 后缀。通常用于增量发布和避免浏览器加载缓存。
   * @doc https://umijs.org/docs/api/config#hash
   */
  hash: true,
  define: {
    'process.env.LABELING_PLATFORM_URL':
      process.env.LABELING_PLATFORM_URL ||
      // 开发入口使用当前站点，点击门户卡片后继续加载本地前端。
      (process.env.NODE_ENV === 'production'
        ? 'http://47.111.225.144:8001/#/labeling'
        : REACT_APP_HISTORY_MODE === 'browser' ? '/labeling' : '/#/labeling'),
    'process.env.TRAINING_PLATFORM_URL':
      process.env.TRAINING_PLATFORM_URL || 'http://47.111.225.144/#/dashboard',
    'process.env.LABELING_GAP_MOCK':
      process.env.NODE_ENV !== 'production' &&
      process.env.LABELING_GAP_MOCK === 'true'
        ? 'true'
        : 'false',
    // Agent 安全平台经门户同源反代（/agent-security/），不直接暴露 8090；可在构建时覆盖。
    'process.env.AGENT_SECURITY_URL':
      process.env.AGENT_SECURITY_URL || 'http://47.111.225.144/agent-security/',
  },

  history: {
    type: REACT_APP_HISTORY_MODE === 'browser' ? 'browser' : 'hash',
  },

  publicPath: PUBLIC_PATH,

  favicons: ['/estun-logo.svg'],

  /**
   * @name 兼容性设置
   * @description 设置 ie11 不一定完美兼容，需要检查自己使用的所有依赖
   * @doc https://umijs.org/docs/api/config#targets
   */
  // targets: {
  //   ie: 11,
  // },
  /**
   * @name 路由的配置，不在路由中引入的文件不会编译
   * @description 只支持 path，component，routes，redirect，wrappers，title 的配置
   * @doc https://umijs.org/docs/guides/routes
   */
  // umi routes: https://umijs.org/docs/routing
  routes,
  /**
   * @name 主题的配置
   * @description 虽然叫主题，但是其实只是 less 的变量设置
   * @doc antd的主题设置 https://ant.design/docs/react/customize-theme-cn
   * @doc umi 的 theme 配置 https://umijs.org/docs/api/config#theme
   */
  // theme: { '@primary-color': '#1DA57A' }
  /**
   * @name moment 的国际化配置
   * @description 如果对国际化没有要求，打开之后能减少js的包大小
   * @doc https://umijs.org/docs/api/config#ignoremomentlocale
   */
  ignoreMomentLocale: true,
  /**
   * @name 代理配置
   * @description 可以让你的本地服务器代理到你的服务器上，这样你就可以访问服务器的数据了
   * @see 要注意以下 代理只能在本地开发时使用，build 之后就无法使用了。
   * @doc 代理介绍 https://umijs.org/docs/guides/proxy
   * @doc 代理配置 https://umijs.org/docs/api/config#proxy
   */
  proxy: proxy[REACT_APP_ENV as keyof typeof proxy] ?? proxy.dev,
  /**
   * @name 快速热更新配置
   * @description 一个不错的热更新组件，更新时可以保留 state
   */
  fastRefresh: true,
  //============== 以下都是max的插件配置 ===============
  /**
   * @name 数据流插件
   * @@doc https://umijs.org/docs/max/data-flow
   */
  model: {},
  /**
   * 一个全局的初始数据流，可以用它在插件之间共享数据
   * @description 可以用来存放一些全局的数据，比如用户信息，或者一些全局的状态，全局初始状态在整个 Umi 项目的最开始创建。
   * @doc https://umijs.org/docs/max/data-flow#%E5%85%A8%E5%B1%80%E5%88%9D%E5%A7%8B%E7%8A%B6%E6%80%81
   */
  initialState: {},
  /**
   * @name layout 插件
   * @doc https://umijs.org/docs/max/layout-menu
   */
  title: '东南大学 AI 平台',
  layout: {
    locale: true,
    ...defaultSettings,
    // 开发阶段禁用登录跳转，设为 false 不重定向到登录页
    loginPath: false,
  },
  /**
   * @name moment2dayjs 插件
   * @description 将项目中的 moment 替换为 dayjs
   * @doc https://umijs.org/docs/max/moment2dayjs
   */
  moment2dayjs: {
    preset: 'antd',
    plugins: ['duration'],
  },
  /**
   * @name 国际化插件
   * @doc https://umijs.org/docs/max/i18n
   */
  locale: {
    // default zh-CN
    default: 'zh-CN',
    antd: true,
    // default true, when it is true, will use `navigator.language` overwrite default
    baseNavigator: true,
  },
  /**
   * @name antd 插件
   * @description 内置了 babel import 插件
   * @doc https://umijs.org/docs/max/antd#antd
   */
  antd: {
    appConfig: {},
    configProvider: {
      theme: {
        cssVar: true,
        components: {
          Card: { borderRadiusLG: 16, headerFontSize: 16 },
          Table: {
            headerBg: '#f4f7fb',
            headerColor: '#536781',
            rowHoverBg: '#f1f6ff',
            cellPaddingBlock: 14,
          },
          Button: { primaryShadow: '0 4px 12px #3765d91c', fontWeight: 500 },
          Tabs: { itemSelectedColor: '#3765d9', inkBarColor: '#3765d9' },
          Modal: { borderRadiusLG: 18 },
        },
        token: {
          fontFamily:
            "'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
          colorPrimary: '#3765d9',
          colorInfo: '#3765d9',
          colorText: '#172b45',
          colorTextSecondary: '#718096',
          colorBgLayout: '#f3f6fb',
          colorBorder: '#dce3ec',
          colorBorderSecondary: '#e8edf4',
          borderRadius: 10,
          controlHeight: 38,
          controlHeightLG: 46,
        },
      },
    },
  },
  /**
   * @name 网络请求配置
   * @description 它基于 axios 和 ahooks 的 useRequest 提供了一套统一的网络请求和错误处理方案。
   * @doc https://umijs.org/docs/max/request
   */
  request: {},
  /**
   * @name 权限插件
   * @description 基于 initialState 的权限插件，必须先打开 initialState
   * @doc https://umijs.org/docs/max/access
   */
  access: {},
  /**
   * @name <head> 中额外的 script
   * @description 配置 <head> 中额外的 script
   */
  headScripts: [
    // 解决首次加载时白屏的问题
    { src: join(PUBLIC_PATH, 'scripts/loading.js'), async: true },
  ],
  //================ pro 插件配置 =================
  presets: ['umi-presets-pro'],
  // openAPI 和 mock 配置已移除（不需要）
  /**
   * @name 是否开启 mako
   * @description 使用 mako 极速研发
   * @doc https://umijs.org/docs/api/config#mako
   */
  mako: {},
  esbuildMinifyIIFE: true,
  requestRecord: {},
  exportStatic: {},
});

export default config;
