import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
} from 'antd';
import { useEffect, useState } from 'react';
import {
  describeLabelingError,
  labelingJson,
  operationKey,
  post,
} from '@/services/labeling';

type ConnectionSummary = {
  connectionId: string;
  displayName: string;
  modelVersion: string;
  credentialSource?: 'MANAGED' | 'WORKER_ENV' | 'NONE';
};

type ConnectionInput = {
  displayName: string;
  protocol: 'openai-chat' | 'prediction-v1';
  endpoint: string;
  model: string;
  apiKey?: string;
  enableThinking?: boolean;
};

export default function OnlineModelRegistration() {
  const [form] = Form.useForm<ConnectionInput>();
  const [credentialForm] = Form.useForm<{ apiKey: string }>();
  const [rotating, setRotating] = useState<ConnectionSummary>();
  const [credentialError, setCredentialError] = useState('');
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [allowHttp, setAllowHttp] = useState(false);
  const secure =
    window.isSecureContext &&
    (window.location.protocol === 'https:' ||
      ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname));
  const canEnterKey = secure || allowHttp;
  const protocol = Form.useWatch('protocol', form);
  const enteredKey = Form.useWatch('apiKey', form);

  useEffect(() => {
    const controller = new AbortController();
    void labelingJson<ConnectionSummary[]>('/model-connections', {
      signal: controller.signal,
    })
      .then(setConnections)
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(describeLabelingError(failure));
      });
    if (!secure && window.location.protocol === 'http:') {
      void labelingJson<{ allowHttp: boolean }>(
        '/admin/model-connections/credential-entry',
        { signal: controller.signal },
      )
        .then((policy) => {
          if (!controller.signal.aborted)
            setAllowHttp(policy.allowHttp === true);
        })
        .catch(() => {
          if (!controller.signal.aborted) setAllowHttp(false);
        });
    }
    return () => controller.abort();
  }, [secure]);

  async function save(values: ConnectionInput) {
    const apiKey = values.apiKey?.trim() || null;
    if (apiKey && !canEnterKey) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const created = await post<ConnectionSummary>(
        '/admin/model-connections',
        {
          ...values,
          apiKey,
          enableThinking:
            values.protocol === 'openai-chat' ? values.enableThinking : null,
        },
        operationKey(),
      );
      setConnections((list) => [...list, created]);
      form.resetFields();
      setNotice(apiKey ? '连接测试通过，模型已保存。' : '模型连接已保存。');
    } catch (failure) {
      setError(describeLabelingError(failure));
    } finally {
      setBusy(false);
    }
  }

  function closeCredentialForm() {
    credentialForm.resetFields();
    setCredentialError('');
    setRotating(undefined);
  }

  async function replaceCredential({ apiKey }: { apiKey: string }) {
    if (!rotating || !canEnterKey) return;
    setBusy(true);
    setNotice('');
    setError('');
    setCredentialError('');
    try {
      const updated = await post<ConnectionSummary>(
        `/admin/model-connections/${encodeURIComponent(rotating.connectionId)}/credential`,
        { apiKey: apiKey.trim() },
        operationKey(),
      );
      setConnections((list) =>
        list.map((item) =>
          item.connectionId === updated.connectionId ? updated : item,
        ),
      );
      closeCredentialForm();
      setNotice('连接测试通过，新的 API Key 已保存，后续批次将使用新凭据。');
    } catch (failure) {
      setCredentialError(describeLabelingError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function disable(id: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await labelingJson(`/admin/model-connections/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setConnections((list) => list.filter((item) => item.connectionId !== id));
    } catch (failure) {
      setError(describeLabelingError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="在线模型连接" style={{ marginTop: 16 }}>
      {error && <Alert type="error" message={error} showIcon />}
      {notice && <Alert type="success" message={notice} showIcon />}
      {!canEnterKey && (
        <Alert
          type="warning"
          message="请通过 HTTPS 打开标注平台，以配置 API Key。"
          showIcon
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ protocol: 'openai-chat' }}
        onFinish={save}
      >
        <Space wrap align="start">
          <Form.Item
            name="displayName"
            label="显示名称"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            name="protocol"
            label="接口协议"
            rules={[{ required: true }]}
          >
            <Select
              style={{ minWidth: 188 }}
              options={[
                { value: 'openai-chat', label: 'OpenAI 兼容 Chat' },
                { value: 'prediction-v1', label: '自定义预测接口' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="model"
            label="模型 ID"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input maxLength={120} placeholder="qwen3.6-plus" />
          </Form.Item>
          <Form.Item
            name="endpoint"
            label="完整 HTTPS 预测地址"
            rules={[{ required: true }]}
          >
            <Input placeholder="https://…/chat/completions" />
          </Form.Item>
          <Form.Item
            name="apiKey"
            label="API Key"
            rules={[
              { required: protocol !== 'prediction-v1', whitespace: true },
            ]}
          >
            <Input.Password
              autoComplete="off"
              maxLength={2000}
              disabled={!canEnterKey}
            />
          </Form.Item>
          <Form.Item name="enableThinking" label="思考模式">
            <Select
              allowClear
              style={{ minWidth: 135 }}
              options={[
                { value: false, label: '关闭' },
                { value: true, label: '开启' },
              ]}
            />
          </Form.Item>
        </Space>
        <Button
          type="primary"
          htmlType="submit"
          loading={busy}
          disabled={!canEnterKey && protocol !== 'prediction-v1'}
        >
          {enteredKey?.trim() || protocol !== 'prediction-v1'
            ? '测试并保存'
            : '保存模型连接'}
        </Button>
      </Form>
      <Table<ConnectionSummary>
        style={{ marginTop: 16 }}
        rowKey="connectionId"
        size="small"
        dataSource={connections}
        columns={[
          { title: '模型', dataIndex: 'displayName' },
          { title: '模型 ID', dataIndex: 'modelVersion' },
          {
            title: '凭据',
            render: (_, row) =>
              row.credentialSource === 'MANAGED'
                ? '已配置'
                : row.credentialSource === 'WORKER_ENV'
                  ? 'Worker 环境变量'
                  : '未配置',
          },
          {
            title: '操作',
            render: (_, row) => (
              <Space>
                <Button
                  disabled={busy || !canEnterKey}
                  onClick={() => setRotating(row)}
                >
                  更换 API Key
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void disable(row.connectionId)}
                >
                  停用
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal
        open={Boolean(rotating)}
        title={
          rotating ? `更换 API Key · ${rotating.displayName}` : '更换 API Key'
        }
        okText="测试并保存"
        cancelText="取消"
        confirmLoading={busy}
        closable={!busy}
        maskClosable={!busy}
        onCancel={() => {
          if (!busy) closeCredentialForm();
        }}
        onOk={() => credentialForm.submit()}
      >
        {credentialError && (
          <Alert type="error" message={credentialError} showIcon />
        )}
        <Form
          form={credentialForm}
          layout="vertical"
          onFinish={replaceCredential}
        >
          <Form.Item
            name="apiKey"
            label="新的 API Key"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input.Password
              autoComplete="off"
              maxLength={2000}
              disabled={busy}
            />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
