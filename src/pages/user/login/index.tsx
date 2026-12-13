import { LockOutlined, MobileOutlined, UserOutlined } from '@ant-design/icons';
import {
  LoginForm,
  ProFormCaptcha,
  ProFormCheckbox,
  ProFormText,
} from '@ant-design/pro-components';
import {
  FormattedMessage,
  Helmet,
  history,
  useIntl,
  useModel,
} from '@umijs/max';
import { Alert, App, ConfigProvider, Tabs, theme } from 'antd';
import React, { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import styles from '@/components/PlatformEntry/index.module.less';
import PlatformShowcase from '@/components/PlatformEntry/Showcase';
import { login } from '@/services/ant-design-pro/api';
import { sendSmsCode } from '@/services/ant-design-pro/login';
import { loginErrorMessage } from '@/services/ant-design-pro/loginErrorPresentation.mjs';
import {
  apiMessage,
  isApiSuccess,
  localSmsCode,
} from '@/services/ant-design-pro/smsResponsePresentation.mjs';
import { getPlatformLoginDestination } from '@/utils/loginRedirect';
import { STORAGE_KEYS, storage } from '@/utils/storage';
import Settings from '../../../../config/defaultSettings';

const LoginMessage: React.FC<{
  content: string;
}> = ({ content }) => {
  return (
    <Alert
      style={{
        marginBottom: 24,
      }}
      message={content}
      type="error"
      showIcon
    />
  );
};

const Login: React.FC = () => {
  const [userLoginState, setUserLoginState] = useState<API.LoginResult>({});
  const [loginErrorMsg, setLoginErrorMsg] = useState<string>('');
  const [type, setType] = useState<string>('account');
  const { initialState, setInitialState } = useModel('@@initialState');
  const { message } = App.useApp();
  const intl = useIntl();

  const fetchUserInfo = async () => {
    const userInfo = await initialState?.fetchUserInfo?.();
    if (userInfo) {
      flushSync(() => {
        setInitialState((s) => ({
          ...s,
          currentUser: userInfo,
        }));
      });
    }
  };

  /** 当前平台已有有效会话时，直接返回所选业务入口。 */
  useEffect(() => {
    const token = storage.get(STORAGE_KEYS.TOKEN);
    if (!token) return;
    (async () => {
      const user = await initialState?.fetchUserInfo?.();
      if (user) {
        flushSync(() => {
          setInitialState((s) => ({ ...s, currentUser: user }));
        });
        history.replace(getPlatformLoginDestination());
      }
    })();
  }, []);

  const handleSubmit = async (values: API.LoginParams) => {
    try {
      const payload: API.LoginParams =
        type === 'mobile'
          ? {
              type,
              mobile: values.mobile,
              smsCode: values.captcha,
            }
          : {
              type,
              username: values.username,
              password: values.password,
            };
      // 登录
      // 登录失败由表单统一提示，避免全局处理器重复弹出网络错误。
      const msg = await login(payload, { skipErrorHandler: true });
      // 兼容两种成功标识：status === 'ok'（旧）或 code === 200（后端 code/msg/data）
      const isSuccess =
        (msg as any)?.status === 'ok' || (msg as any)?.code === 200;
      if (isSuccess) {
        setLoginErrorMsg('');
        setUserLoginState({});
        // 登录成功后把 token 写入本地（使用 utils/storage），供 request 拦截器读取
        const token =
          (msg as any)?.data?.token ??
          (msg as any)?.data?.accessToken ??
          (msg as any)?.token;
        if (token) {
          // 勾选自动登录 → localStorage；不勾选 → sessionStorage
          storage.set(STORAGE_KEYS.TOKEN, token, {
            persist: Boolean(values.autoLogin),
          });
        }
        const defaultLoginSuccessMessage = intl.formatMessage({
          id: 'pages.login.success',
          defaultMessage: '登录成功！',
        });
        message.success(defaultLoginSuccessMessage);
        await fetchUserInfo();
        history.replace(getPlatformLoginDestination());
        return;
      }
      console.log(msg);
      // 如果失败去设置用户错误信息
      setLoginErrorMsg(
        (msg as any)?.msg || (msg as any)?.message || '登录失败，请重试！',
      );
      setUserLoginState(msg);
    } catch (error) {
      console.log(error);
      const errMsg = loginErrorMessage(
        error,
        intl.formatMessage({
          id: 'pages.login.failure',
          defaultMessage: '登录失败，请重试！',
        }),
      );
      setLoginErrorMsg(errMsg);
      setUserLoginState({
        status: 'error',
        type,
      });
      message.error(errMsg);
    }
  };
  const { status, type: loginType } = userLoginState;
  const isLabeling = getPlatformLoginDestination() === '/labeling';

  return (
    <ConfigProvider
      theme={{
        algorithm: theme.defaultAlgorithm,
        token: { colorPrimary: '#3765d9' },
      }}
    >
      <main className={styles.page}>
        {/* header标题，来自umijs */}
        <Helmet>
          <title>
            {/* 国际化 locales文件夹*/}
            {intl.formatMessage({
              id: 'menu.login',
              defaultMessage: '登录页',
            })}
            {/* 全局标题配置，有则显示 */}
            {Settings.title && ` - ${Settings.title}`}
          </title>
        </Helmet>

        <PlatformShowcase platform={isLabeling ? 'labeling' : 'training'} />
        <section className={styles.loginPanel} aria-label="登录">
          <div className={styles.panelTop}>
            统一 AI 工作空间<span>欢迎回来</span>
          </div>
          <div className={styles.formWrap}>
            <div className={styles.formHeading}>
              <div className={styles.formEyebrow}>YOUR AI WORKSPACE</div>
              <h2>登录工作空间</h2>
              <p>继续你的探索，让下一个想法成为现实。</p>
            </div>
            <LoginForm
              containerStyle={{
                padding: 0,
                minWidth: 0,
                height: 'auto',
                flex: 'none',
                overflow: 'visible',
              }}
              contentStyle={{ width: '100%', minWidth: 0 }}
              submitter={{
                searchConfig: { submitText: '登录工作空间' },
                submitButtonProps: {
                  icon: (
                    <span className={styles.buttonArrow} aria-hidden="true">
                      ↗
                    </span>
                  ),
                  iconPosition: 'end',
                },
              }}
              initialValues={{
                autoLogin: true,
              }}
              actions={[]}
              onFinish={async (values) => {
                await handleSubmit(values as API.LoginParams);
              }}
            >
              <Tabs
                activeKey={type}
                onChange={setType}
                items={[
                  {
                    key: 'account',
                    label: intl.formatMessage({
                      id: 'pages.login.accountLogin.tab',
                      defaultMessage: '账号密码登录',
                    }),
                  },
                  {
                    key: 'mobile',
                    label: intl.formatMessage({
                      id: 'pages.login.phoneLogin.tab',
                      defaultMessage: '手机验证码登录',
                    }),
                  },
                ]}
              />

              {status === 'error' && loginType === 'account' && (
                <LoginMessage
                  content={
                    loginErrorMsg ||
                    intl.formatMessage({
                      id: 'pages.login.accountLogin.errorMessage',
                      defaultMessage: '用户名/手机号或密码错误',
                    })
                  }
                />
              )}
              {type === 'account' && (
                <>
                  <ProFormText
                    name="username"
                    label="用户名或手机号"
                    fieldProps={{
                      size: 'large',
                      prefix: <UserOutlined />,
                      autoComplete: 'username',
                    }}
                    placeholder={intl.formatMessage({
                      id: 'pages.login.username.placeholder',
                      defaultMessage: '请输入用户名或手机号',
                    })}
                    rules={[
                      {
                        required: true,
                        message: (
                          <FormattedMessage
                            id="pages.login.username.required"
                            defaultMessage="请输入用户名或手机号！"
                          />
                        ),
                      },
                    ]}
                  />
                  <ProFormText.Password
                    name="password"
                    label="密码"
                    fieldProps={{
                      size: 'large',
                      prefix: <LockOutlined />,
                      autoComplete: 'current-password',
                    }}
                    placeholder={intl.formatMessage({
                      id: 'pages.login.password.placeholder',
                      defaultMessage: '请输入密码',
                    })}
                    rules={[
                      {
                        required: true,
                        message: (
                          <FormattedMessage
                            id="pages.login.password.required"
                            defaultMessage="请输入密码！"
                          />
                        ),
                      },
                    ]}
                  />
                </>
              )}

              {status === 'error' && loginType === 'mobile' && (
                <LoginMessage content={loginErrorMsg || '验证码错误'} />
              )}
              {type === 'mobile' && (
                <>
                  <ProFormText
                    fieldProps={{
                      size: 'large',
                      prefix: <MobileOutlined />,
                    }}
                    name="mobile"
                    label="手机号"
                    placeholder={intl.formatMessage({
                      id: 'pages.login.phoneNumber.placeholder',
                      defaultMessage: '手机号',
                    })}
                    rules={[
                      {
                        required: true,
                        message: (
                          <FormattedMessage
                            id="pages.login.phoneNumber.required"
                            defaultMessage="请输入手机号！"
                          />
                        ),
                      },
                      {
                        pattern: /^1[3-9]\d{9}$/,
                        message: (
                          <FormattedMessage
                            id="pages.login.phoneNumber.invalid"
                            defaultMessage="手机号格式错误！"
                          />
                        ),
                      },
                    ]}
                  />
                  <ProFormCaptcha
                    phoneName="mobile"
                    fieldProps={{
                      size: 'large',
                      prefix: <LockOutlined />,
                      maxLength: 6,
                    }}
                    captchaProps={{
                      size: 'large',
                    }}
                    placeholder={intl.formatMessage({
                      id: 'pages.login.captcha.placeholder',
                      defaultMessage: '请输入验证码',
                    })}
                    captchaTextRender={(timing, count) => {
                      if (timing) {
                        return `${count} ${intl.formatMessage({
                          id: 'pages.getCaptchaSecondText',
                          defaultMessage: '获取验证码',
                        })}`;
                      }
                      return intl.formatMessage({
                        id: 'pages.login.phoneLogin.getVerificationCode',
                        defaultMessage: '获取验证码',
                      });
                    }}
                    name="captcha"
                    label="验证码"
                    rules={[
                      {
                        required: true,
                        message: (
                          <FormattedMessage
                            id="pages.login.captcha.required"
                            defaultMessage="请输入验证码！"
                          />
                        ),
                      },
                      {
                        pattern: /^\d{6}$/,
                        message: '验证码为6位数字',
                      },
                    ]}
                    onGetCaptcha={async (phone) => {
                      if (!phone) {
                        message.error('请先输入正确的手机号');
                        return;
                      }
                      const result = await sendSmsCode({
                        phone,
                        purpose: 'LOGIN_REGISTER',
                      });
                      if (isApiSuccess(result)) {
                        const localCode = localSmsCode(result);
                        message.success(
                          localCode
                            ? `本地开发验证码：${localCode}`
                            : '验证码已发送到您的手机，请查收',
                        );
                      } else {
                        const errorMessage = apiMessage(
                          result,
                          '验证码发送失败，请重试',
                        );
                        message.error(errorMessage);
                        // ProFormCaptcha 只会在 Promise resolve 后开始倒计时。
                        throw new Error(errorMessage);
                      }
                    }}
                  />
                </>
              )}
              <div
                style={{
                  marginBottom: 24,
                }}
              >
                <ProFormCheckbox noStyle name="autoLogin">
                  <FormattedMessage
                    id="pages.login.rememberMe"
                    defaultMessage="自动登录"
                  />
                </ProFormCheckbox>
                <a
                  style={{
                    float: 'right',
                  }}
                  href="#/user/forgot-password"
                >
                  <FormattedMessage
                    id="pages.login.forgotPassword"
                    defaultMessage="忘记密码"
                  />
                </a>
              </div>
            </LoginForm>
            <div className={styles.registerPrompt}>
              <FormattedMessage
                id="pages.login.noAccount"
                defaultMessage="还没有账号？"
              />
              <a href="#/user/register" style={{ marginLeft: 8 }}>
                <FormattedMessage
                  id="pages.login.register"
                  defaultMessage="立即注册"
                />
              </a>
            </div>
          </div>
          <footer className={styles.panelFooter}>
            TSSAIPlatform · 数据标注与模型训练
          </footer>
        </section>
      </main>
    </ConfigProvider>
  );
};

export default Login;
