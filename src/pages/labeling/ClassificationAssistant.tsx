import { Button, Drawer, Grid, Input, Space, Switch } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  describeLabelingError,
  LabelingError,
} from '@/services/labeling';
import {
  type AssistantSample,
  askLabelingAssistant,
  requestClassificationSuggestion,
} from '@/services/labelingAssistant';
import styles from './annotationWorkspace.less';
import type { ClassificationAssistantEditor } from './ClassificationEditorAdapter';

type Props = {
  sample: AssistantSample;
  labels: ReadonlyArray<{ id: string; name: string }>;
  disabled: boolean;
  autoSuggest: boolean;
  onAutoSuggestChange: (enabled: boolean) => void;
  consumeAutoSuggestion: () => boolean;
  readEditor: () => ClassificationAssistantEditor;
  applyLabel: (labelId: string) => void;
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

export default function ClassificationAssistant(props: Props) {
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
    const { sample } = current.current;
    const before = current.current.readEditor();
    if (runningSuggestion.current || before.blocked ||
        (automatic && (before.hasWork || before.editVersion > 0))) return;

    const controller = new AbortController();
    runningSuggestion.current = { controller, automatic };
    setSuggesting(true);
    setSuggestionMessage('');
    try {
      const labelId = await requestClassificationSuggestion(sample, controller.signal);
      if (controller.signal.aborted) return;
      if (labelId === null) {
        setSuggestionMessage('模型未给出分类建议。');
        return;
      }
      const label = current.current.labels.find((item) => item.id === labelId);
      if (!label) throw new Error('模型建议的标签不属于当前标注规范');

      const after = current.current.readEditor();
      if (after.blocked || after.revision !== before.revision ||
          after.editVersion !== before.editVersion) {
        setSuggestionMessage('建议：' + label.name + '。编辑状态已变化，保留当前标注。');
        return;
      }
      if (before.hasWork && !window.confirm('用 AI 建议「' + label.name + '」替换当前分类？')) {
        setSuggestionMessage('建议：' + label.name + '。已保留当前标注。');
        return;
      }
      current.current.applyLabel(labelId);
      setSuggestionMessage('建议：' + label.name + '。已填入分类选项。');
    } catch (error) {
      if (!controller.signal.aborted) setSuggestionMessage(errorMessage(error));
    } finally {
      if (runningSuggestion.current?.controller === controller) {
        runningSuggestion.current = null;
        if (!controller.signal.aborted) setSuggesting(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!props.autoSuggest || props.disabled) return;
    const timer = window.setTimeout(() => {
      const editor = current.current.readEditor();
      if (current.current.autoSuggest && current.current.consumeAutoSuggestion() &&
          !editor.blocked && !editor.hasWork && editor.editVersion === 0) {
        void suggest(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [props.autoSuggest, props.disabled, suggest]);

  function changeAutoSuggest(enabled: boolean) {
    if (!enabled && runningSuggestion.current?.automatic) {
      runningSuggestion.current.controller.abort();
      runningSuggestion.current = null;
      setSuggesting(false);
    }
    props.onAutoSuggestChange(enabled);
  }

  async function ask() {
    const text = question.trim();
    if (!text || props.disabled || runningQuestion.current) return;
    const controller = new AbortController();
    runningQuestion.current = controller;
    setQuestion('');
    setAskedQuestion(text);
    setAnswer('');
    setQuestionError('');
    setAnswering(true);
    try {
      const next = await askLabelingAssistant(props.sample, text, controller.signal);
      if (!controller.signal.aborted) setAnswer(next);
    } catch (error) {
      if (!controller.signal.aborted) {
        setQuestionError(errorMessage(error));
        setQuestion(text);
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
      <div className={styles.assistantSuggestions}>
        <Space wrap>
          <Button type="primary" loading={suggesting} disabled={props.disabled} onClick={() => void suggest(false)}>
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
              disabled={props.disabled || answering}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <Button htmlType="submit" disabled={props.disabled || !question.trim()} loading={answering}>发送</Button>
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
