import { Button, Drawer, Grid, Input, Select, Space, Switch } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  describeLabelingError,
  LabelingError,
} from '@/services/labeling';
import {
  type AssistantSample,
  askLabelingAssistant,
  requestAnnotationSuggestion,
} from '@/services/labelingAssistant';
import styles from './annotationWorkspace.less';
import type { AssistantModels } from './useAssistantModels';

export type AssistantEditor = {
  disabled: boolean;
  readEditor: () => { editVersion: number; blocked: boolean; hasWork: boolean };
  prepareSuggestion: (result: Record<string, unknown>) => {
    description: string;
    apply: () => void;
  } | null;
};

type Props = {
  sample: AssistantSample;
  draftRevision: number;
  explicitDone: boolean;
  disabled?: boolean;
  autoSuggest: boolean;
  onAutoSuggestChange: (enabled: boolean) => void;
  consumeAutoSuggestion: () => boolean;
  editor: AssistantEditor;
  models: AssistantModels;
};

const questionLimit = 500;

function errorMessage(error: unknown) {
  if (error instanceof LabelingError && (error.status === 404 || error.status === 501)) {
    return '当前样本的助手接口不可用。';
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return '模型响应超时，请重试。';
  }
  return describeLabelingError(error);
}

export default function AnnotationAssistant(props: Props) {
  const { connectionId } = props.models;
  const disabled = Boolean(props.disabled || props.editor.disabled || !connectionId);
  const { lg: desktop } = Grid.useBreakpoint();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionMessage, setSuggestionMessage] = useState('');
  const [question, setQuestion] = useState('');
  const [askedQuestion, setAskedQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [questionError, setQuestionError] = useState('');
  const [answering, setAnswering] = useState(false);
  const runningSuggestion = useRef<{ controller: AbortController; automatic: boolean } | null>(null);
  const runningQuestion = useRef<AbortController | null>(null);
  const current = useRef(props);

  useLayoutEffect(() => {
    current.current = props;
  }, [props]);

  useLayoutEffect(() => () => {
    runningSuggestion.current?.controller.abort();
    runningQuestion.current?.abort();
  }, []);

  const suggest = useCallback(async (automatic: boolean) => {
    const { sample, draftRevision, explicitDone, editor, models } = current.current;
    const { connectionId } = models;
    if (!connectionId) return;

    const before = editor.readEditor();
    const hasWork = before.hasWork || draftRevision > 0 || explicitDone;
    if (runningSuggestion.current || current.current.disabled || before.blocked ||
        (automatic && (hasWork || before.editVersion > 0))) return;

    const controller = new AbortController();
    runningSuggestion.current = { controller, automatic };
    setSuggesting(true);
    setSuggestionMessage('');
    try {
      const result = await requestAnnotationSuggestion(sample, connectionId, controller.signal);
      if (controller.signal.aborted || current.current.models.connectionId !== connectionId) return;
      const latest = current.current;
      const after = latest.editor.readEditor();
      if (latest.disabled || after.blocked || latest.draftRevision !== draftRevision ||
          latest.explicitDone !== explicitDone || after.editVersion !== before.editVersion) {
        setSuggestionMessage('编辑状态已变化，已保留当前标注。');
        return;
      }
      const suggestion = result && latest.editor.prepareSuggestion(result);
      if (!suggestion) {
        setSuggestionMessage('模型未给出可填入的标注建议。');
        return;
      }
      if (hasWork && !window.confirm('用 AI 建议「' + suggestion.description + '」替换当前标注？')) {
        setSuggestionMessage('建议：' + suggestion.description + '。已保留当前标注。');
        return;
      }
      suggestion.apply();
      setSuggestionMessage('已填入建议：' + suggestion.description + '。');
    } catch (error) {
      if (!controller.signal.aborted && current.current.models.connectionId === connectionId) {
        setSuggestionMessage(errorMessage(error));
        if (error instanceof LabelingError && error.code === 'MODEL_CONNECTION_UNAVAILABLE')
          current.current.models.reload();
      }
    } finally {
      if (runningSuggestion.current?.controller === controller) {
        runningSuggestion.current = null;
        if (!controller.signal.aborted) setSuggesting(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!props.autoSuggest || disabled) return;
    const timer = window.setTimeout(() => {
      if (current.current.autoSuggest && current.current.models.connectionId &&
          current.current.consumeAutoSuggestion()) void suggest(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [props.autoSuggest, disabled, connectionId, suggest]);

  function cancelSuggestion() {
    runningSuggestion.current?.controller.abort();
    runningSuggestion.current = null;
    setSuggesting(false);
  }

  function changeModel(next: string) {
    if (next === connectionId) return;
    cancelSuggestion();
    runningQuestion.current?.abort();
    runningQuestion.current = null;
    setAnswering(false);
    setSuggestionMessage('');
    setAskedQuestion('');
    setAnswer('');
    setQuestionError('');
    props.models.select(next);
  }

  function changeAutoSuggest(enabled: boolean) {
    if (!enabled && runningSuggestion.current?.automatic) cancelSuggestion();
    props.onAutoSuggestChange(enabled);
  }

  async function ask() {
    const text = question.trim();
    if (!text || !connectionId || disabled || runningQuestion.current) return;
    const controller = new AbortController();
    runningQuestion.current = controller;
    setQuestion('');
    setAskedQuestion(text);
    setAnswer('');
    setQuestionError('');
    setAnswering(true);
    try {
      const next = await askLabelingAssistant(props.sample, connectionId, text, controller.signal);
      if (!controller.signal.aborted && current.current.models.connectionId === connectionId) setAnswer(next);
    } catch (error) {
      if (!controller.signal.aborted && current.current.models.connectionId === connectionId) {
        setQuestionError(errorMessage(error));
        setQuestion(text);
        if (error instanceof LabelingError && error.code === 'MODEL_CONNECTION_UNAVAILABLE')
          current.current.models.reload();
      }
    } finally {
      if (runningQuestion.current === controller) {
        runningQuestion.current = null;
        if (!controller.signal.aborted) setAnswering(false);
      }
    }
  }

  const controls = (
    <div className={styles.assistantControls}>
      <Select
        aria-label="助手模型"
        style={{ width: '100%' }}
        value={connectionId}
        options={props.models.options}
        placeholder="选择在线模型"
        loading={props.models.loading}
        disabled={props.models.loading || !props.models.options.length}
        onChange={changeModel}
      />
      {props.models.error ? (
        <div role="status">
          {props.models.error}
          <Button type="link" size="small" onClick={props.models.reload}>重新加载模型</Button>
        </div>
      ) : !props.models.loading && !props.models.options.length && (
        <div role="status">暂无已启用的 OpenAI 兼容模型连接。</div>
      )}
      <div className={styles.assistantSuggestions}>
        <Space wrap>
          <Button type="primary" loading={suggesting} disabled={disabled} onClick={() => void suggest(false)}>
            标注建议
          </Button>
          <label className={styles.assistantAuto}>
            <Switch size="small" checked={props.autoSuggest} onChange={changeAutoSuggest} aria-label="自动建议" />
            自动建议
          </label>
        </Space>
        <div role="status" className={styles.assistantMessage}>{suggestionMessage}</div>
      </div>
      <div className={styles.assistantQuestion}>
        <strong>问答</strong>
        <div role="status" className={styles.assistantAnswer}>
          {askedQuestion && <div><strong>你：</strong>{askedQuestion}</div>}
          {answering ? '正在回答…' : questionError || answer}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void ask(); }}>
          <Space.Compact block>
            <Input
              aria-label="标注问题"
              placeholder="输入一个问题"
              value={question}
              maxLength={questionLimit}
              disabled={disabled || answering}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <Button htmlType="submit" disabled={disabled || !question.trim()} loading={answering}>发送</Button>
          </Space.Compact>
        </form>
      </div>
    </div>
  );

  if (!desktop) return (
    <div>
      <Button onClick={() => setDrawerOpen(true)}>AI 助手</Button>
      <Drawer title="AI 助手" open={drawerOpen} width="min(100vw, 340px)" onClose={() => setDrawerOpen(false)}>
        {controls}
      </Drawer>
    </div>
  );

  if (collapsed) return <div><Button onClick={() => setCollapsed(false)}>AI 助手</Button></div>;
  return (
    <aside aria-label="AI 助手" className={styles.assistantPanel}>
      <div className={styles.assistantHeader}>
        <strong>AI 助手</strong>
        <Button type="text" size="small" onClick={() => setCollapsed(true)}>收起</Button>
      </div>
      {controls}
    </aside>
  );
}
