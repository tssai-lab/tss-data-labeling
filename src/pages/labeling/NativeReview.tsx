import { LeftOutlined, ReloadOutlined, RightOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  describeLabelingError,
  labelingJson,
  operationKey,
  post,
} from '@/services/labeling';
import type { NativeProject, NativeSample } from '@/services/nativeLabeling';
import { hasProjectAnswer } from '@/services/projectCompatibility.mjs';
import { formatDisplayDateTime } from '@/utils/formatDateTime';
import AiDemoReview from './AiDemoReview';
import type { DemoResult } from './NativeAi';
import type { ReworkScope } from './publicationFlow';
import ProjectSampleEditor from './ProjectSampleEditor';
import ReviewAudit from './ReviewAudit';
import { reviewStatusName, sampleName } from './resultDisplay';
import ui from './workspaceUi.less';

export default function NativeReview({
  project,
  submissions,
  run: execute,
  refresh,
  rework,
  busy,
  onGuard,
  aiResults,
  confidenceDescription,
  samples,
  onAiResultsChange,
  aiSources = [],
  selectedAiSource,
  onSelectAiSource,
}: {
  project: NativeProject;
  samples: NativeSample[];
  aiResults?: DemoResult[];
  confidenceDescription?: string;
  onAiResultsChange: (results: DemoResult[]) => Promise<void>;
  aiSources?: { value: string; label: string }[];
  selectedAiSource?: string;
  onSelectAiSource?: (id: string) => void;
  submissions: any[];
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void;
  rework: (scope: ReworkScope) => void;
  busy: boolean;
  onGuard: (guard: () => boolean) => void;
}) {
  const [submissionId, setSubmissionId] = useState(''),
    [submission, setSubmission] = useState<any>(),
    [review, setReview] = useState<any>(),
    [sampleId, setSampleId] = useState(''),
    [editing, setEditing] = useState(false),
    [error, setError] = useState(''),
    [reload, setReload] = useState(0);
  const [resultSource, setResultSource] = useState<'AI' | 'HUMAN'>(
    aiResults?.length ? 'AI' : 'HUMAN',
  );
  const [sampleFilter, setSampleFilter] = useState('ALL');
  const guard = useRef<() => boolean>(() => true);
  const run = (action: () => Promise<void>) =>
    guard.current() ? execute(action) : Promise.resolve();
  const selected = submissionId || submissions[0]?.submissionId;
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const reasonKey = `${selected}:${sampleId}`;
  const reason = reasonDrafts[reasonKey] || '';
  const setReason = (value: string) => setReasonDrafts((drafts) => ({ ...drafts, [reasonKey]: value }));
  const clearReason = () => setReasonDrafts((drafts) => {
    const next = { ...drafts };
    delete next[reasonKey];
    return next;
  });
  const locked = !['DRAFT', 'OPEN'].includes(project.status);
  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setError('');
    setSubmission(undefined);
    setEditing(false);
    void Promise.all([
      labelingJson<any>(`/submissions/${selected}`, { signal: abort.signal }),
      labelingJson<any>(`/submissions/${selected}/review`, {
        signal: abort.signal,
      }),
    ])
      .then(([s, r]) => {
        if (!abort.signal.aborted) {
          setSubmission(s);
          setReview(r);
          setSampleId((previous) =>
            s.items.some((row: any) => row.sampleId === previous)
              ? previous
              : s.items[0]?.sampleId || '',
          );
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(describeLabelingError(e));
      });
    return () => abort.abort();
  }, [selected, reload]);
  const item = submission?.items.find(
    (value: any) => value.sampleId === sampleId,
  );
  const reviewed = review?.items.find(
    (value: any) => value.sampleId === sampleId,
  );
  const version = project.specVersions.find(
    (value) => value.specVersionId === submission?.specVersionId,
  );
  const result = reviewed?.action === 'MODIFY' ? reviewed.result : item?.result;
  const reviewFor = (row: any) =>
    row
      ? review?.items.find((value: any) => value.sampleId === row.sampleId)
      : undefined;
  const statusFor = (row: any) => {
    const state = reviewFor(row);
    if (state?.sampleAccepted && !state?.acceptedByThisSubmission) return 'OTHER_ACCEPTED';
    if (['ACCEPT', 'MODIFY'].includes(state?.action) && !state?.sampleAccepted) return 'PENDING';
    return state?.action || 'PENDING';
  };
  const supersededFor = (row: any) => !!reviewFor(row)?.superseded;
  const sampleAccepted = (row: any) => !!reviewFor(row)?.sampleAccepted;
  const acceptedByThisSubmission = (row: any) =>
    !!reviewFor(row)?.acceptedByThisSubmission;
  const canModifySample = (row: any) =>
    !sampleAccepted(row) || acceptedByThisSubmission(row);
  const returnedForRework = (row: any) => statusFor(row) === 'REJECT';
  const reviewLockedForSample = (row: any) =>
    supersededFor(row) || returnedForRework(row);
  const statusLabel = (status?: string, superseded = false) => {
    if (superseded) return '已由重标结果替代';
    return (
      ({
        OTHER_ACCEPTED: '已采用其他结果',
        ACCEPT: '已确认',
        MODIFY: '修订并确认',
        REJECT: '需重标',
        CORRECTION: '待修正',
      }) as Record<string, string>
    )[status || ''] || reviewStatusName(status);
  };
  const hasAnswer = (row: any) => hasProjectAnswer(row.result, !!version?.editorConfig?.completion?.allowEmpty);
  const totalCount = submission?.items.length || 0;
  const answeredCount = submission?.items.filter(hasAnswer).length || 0;
  const acceptedCount =
    submission?.items.filter((row: any) =>
      ['ACCEPT', 'MODIFY'].includes(statusFor(row)),
    ).length || 0;
  const supersededItems = (submission?.items || []).filter(supersededFor);
  const unavailableItems = (submission?.items || []).filter(
    (row: any) => reviewLockedForSample(row) || sampleAccepted(row),
  );
  const reworkItems = (submission?.items || []).filter(
    (row: any) => statusFor(row) === 'REJECT' && !supersededFor(row),
  );
  const visibleItems = (submission?.items || []).filter((row: any) => {
    if (sampleFilter === 'ANSWERED') return hasAnswer(row);
    if (sampleFilter === 'NO_ANSWER') return !hasAnswer(row);
    if (sampleFilter === 'ACCEPTED')
      return ['ACCEPT', 'MODIFY'].includes(statusFor(row));
    if (sampleFilter === 'NEEDS_REVISION') return statusFor(row) === 'REJECT';
    return true;
  });
  const names = new Map(samples.map((sample) => [sample.sampleId, sample]));
  const displaySample = (row: any) => {
    const source = names.get(row.sampleId);
    const name = sampleName({
      ...row,
      displayName: row.displayName || source?.metadata?.displayName,
      sourcePath: row.sourcePath || source?.sourcePath,
    });
    return name.split(/[\\/]/).pop() || name;
  };
  const visibleIndex = visibleItems.findIndex(
    (row: any) => row.sampleId === sampleId,
  );
  const changeSample = (id: string) => {
    if (id !== sampleId && !busy && guard.current()) {
      setSampleId(id);
      setEditing(false);
    }
  };
  const update = async (action: string, items: any[], values?: unknown[]) => {
    await labelingJson(`/submissions/${selected}/review/items`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': operationKey(),
      },
      body: JSON.stringify({
        items: items.map((row) => ({
          sampleId: row.sampleId,
          action,
          reason,
          ...(values ? { result: { result: values } } : {}),
        })),
      }),
    });
    clearReason();
    setEditing(false);
    setReload((v) => v + 1);
    refresh();
  };
  const prepareRework = () => {
    if (!submission || !reworkItems.length) return;
    const ids = reworkItems.map((row: any) => row.sampleId);
    rework({
      ids,
      references: Object.fromEntries(
        ids.map((id: string) => [id, submission.submissionId]),
      ),
      referenceKind: 'HUMAN_SUBMISSION',
      specVersionId: submission.specVersionId,
    });
  };
  return (
    <div className={ui.nativeReview}>
      {(Boolean(aiResults?.length) || aiSources.length > 0) && (
        <Space>
          <Button
            type={resultSource === 'AI' ? 'primary' : 'default'}
            onClick={() => {
              if (guard.current()) setResultSource('AI');
            }}
          >
            AI 候选结果
          </Button>
          {aiSources.length > 0 && (
            <Select
              aria-label="选择 AI 执行来源"
              placeholder="选择模型批次"
              value={selectedAiSource}
              options={aiSources}
              style={{ minWidth: 220 }}
              onChange={(id) => {
                if (guard.current()) {
                  onSelectAiSource?.(id);
                  setResultSource('AI');
                }
              }}
            />
          )}
          <Button
            type={resultSource === 'HUMAN' ? 'primary' : 'default'}
            onClick={() => {
              if (guard.current()) setResultSource('HUMAN');
            }}
          >
            人工提交结果
          </Button>
        </Space>
      )}
      {resultSource === 'AI' && !aiResults?.length ? (
        <Alert type="info" message="该 AI 批次尚无可核查的候选结果" />
      ) : resultSource === 'AI' && aiResults?.length ? (
        <>
          <Alert
            type="info"
            showIcon
            message="AI 候选来自本轮后台执行。核查确认后会保存到项目；未完成的结果不可确认。"
            description={confidenceDescription}
          />
          <AiDemoReview
            projectId={project.projectId}
            showImages={['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(
              project.taskType,
            )}
            results={aiResults}
            onChange={onAiResultsChange}
            readOnly={locked}
          />
        </>
      ) : (
        <>
          {error && <Alert type="error" showIcon message={error} />}
          {!submissions.length ? (
            <Card>
              <Empty description="尚无交回结果。领取并完成标注后，提交结果会显示在这里。" />
            </Card>
          ) : (
            <>
              <div className={ui.reviewSubmission}>
                <div>
                  <strong>核查提交</strong>
                  <span>选择一个提交批次，查看样本结果并处理核查结论。</span>
                </div>
                <Select
                  aria-label="核查提交"
                  value={selected}
                  style={{ minWidth: 320 }}
                  onChange={(id) => {
                    if (guard.current()) {
                      setSubmissionId(id);
                      setEditing(false);
                      setSampleFilter('ALL');
                    }
                  }}
                  options={submissions.map((row) => ({
                    value: row.submissionId,
                    label: `${row.submittedByName || (row.submissionId === submission?.submissionId ? submission?.submittedByName : undefined) || '未知标注人'} · ${formatDisplayDateTime(row.submittedAt)} · ${reviewStatusName(row.reviewStatus)}`,
                    title: `提交编号：${row.submissionId}`,
                  }))}
                />
              </div>
              {!submission ? (
                <Card>
                  <Spin tip="正在读取提交结果">
                    <div style={{ height: 120 }} />
                  </Spin>
                </Card>
              ) : (
                <>
                  <div className={ui.metrics}>
                    {[
                      ['ALL', '全部样本', totalCount],
                      ['ANSWERED', '有答案', answeredCount],
                      ['NO_ANSWER', '无答案', totalCount - answeredCount],
                      ['ACCEPTED', '已确认', acceptedCount],
                    ].map(([key, label, value]) => (
                      <button
                        key={key}
                        type="button"
                        className={ui.metric}
                        aria-pressed={sampleFilter === key}
                        onClick={() =>
                          setSampleFilter((current) =>
                            current === key ? 'ALL' : String(key),
                          )
                        }
                      >
                        <span>{label}</span>
                        <strong>{value}</strong>
                      </button>
                    ))}
                  </div>
                  <div className={ui.resultsTools}>
                    <span>统计基于当前提交 · 点击卡片筛选样本</span>
                    {reworkItems.length > 0 && (
                      <Space wrap>
                        <Tag color="orange">
                          {reworkItems.length} 个样本待修正
                        </Tag>
                        <Button
                          onClick={prepareRework}
                          disabled={locked || busy}
                        >
                          准备重标任务
                        </Button>
                      </Space>
                    )}
                  </div>
                  <div className={ui.nativeReviewGrid}>
                    <Card
                      className={ui.reviewPanel}
                      title="样本列表"
                      extra={
                        <Space wrap>
                          <Select
                            aria-label="按核查状态筛选"
                            size="small"
                            value={sampleFilter}
                            onChange={setSampleFilter}
                            options={[
                              { value: 'ALL', label: '全部状态' },
                              { value: 'ANSWERED', label: '有答案' },
                              { value: 'NO_ANSWER', label: '无答案' },
                              { value: 'ACCEPTED', label: '已确认' },
                              { value: 'NEEDS_REVISION', label: '待修正' },
                            ]}
                          />
                          <Button
                            size="small"
                            aria-label="刷新结果"
                            title="刷新结果"
                            icon={<ReloadOutlined />}
                            disabled={busy}
                            onClick={() => {
                              if (guard.current()) {
                                setReload((value) => value + 1);
                                refresh();
                              }
                            }}
                          />
                        </Space>
                      }
                    >
                      <div className={ui.reviewSampleList}>
                        {visibleItems.map((row: any) => {
                          const action = statusFor(row);
                          const superseded = supersededFor(row);
                          const status = statusLabel(action, superseded);
                          return (
                            <button
                              key={row.sampleId}
                              type="button"
                              className={ui.reviewSample}
                              aria-current={row.sampleId === sampleId}
                              onClick={() => changeSample(row.sampleId)}
                            >
                              <span className={ui.reviewSampleName}>
                                {displaySample(row)}
                              </span>
                              <span className={ui.reviewSampleMeta}>
                                <span>
                                  {hasAnswer(row) ? '有答案' : '无答案'}
                                </span>
                                <Tag
                                  color={
                                    superseded
                                      ? 'default'
                                      : ['ACCEPT', 'MODIFY'].includes(action)
                                        ? 'green'
                                        : action === 'REJECT'
                                          ? 'orange'
                                          : 'blue'
                                  }
                                >
                                  {status}
                                </Tag>
                              </span>
                            </button>
                          );
                        })}
                        {!visibleItems.length && (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="没有符合条件的样本"
                          />
                        )}
                      </div>
                    </Card>
                    <Card
                      className={ui.reviewPanel}
                      title="样本数据预览"
                      extra={item ? displaySample(item) : undefined}
                    >
                      {item && version ? (
                        <ProjectSampleEditor
                          project={project}
                          version={version}
                          key={`${sampleId}:${editing}:${reload}`}
                          sampleId={sampleId}
                          result={result}
                          onGuard={(fn) => {
                            guard.current = fn;
                            onGuard(fn);
                          }}
                          onSave={
                            editing && !locked && canModifySample(item)
                              ? async (savedResult) => {
                                  if (!reason.trim()) throw new Error('请填写本次修订原因');
                                  await labelingJson(
                                    `/submissions/${selected}/review/items`,
                                    {
                                      method: 'PUT',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        'Idempotency-Key': operationKey(),
                                      },
                                      body: JSON.stringify({
                                        items: [
                                          {
                                            sampleId,
                                            action: 'MODIFY',
                                            reason,
                                            result: savedResult,
                                          },
                                        ],
                                      }),
                                    },
                                  );
                                  clearReason();
                                  setEditing(false);
                                  setReload((v) => v + 1);
                                  refresh();
                                }
                              : undefined
                          }
                        />
                      ) : (
                        <Empty description="选择一个样本查看结果" />
                      )}
                      <Space wrap style={{ marginTop: 16 }}>
                        <Button
                          icon={<LeftOutlined />}
                          disabled={busy || visibleIndex <= 0}
                          onClick={() =>
                            changeSample(
                              visibleItems[visibleIndex - 1].sampleId,
                            )
                          }
                        >
                          上一张
                        </Button>
                        <span>
                          {visibleIndex < 0 ? '—' : visibleIndex + 1} /{' '}
                          {visibleItems.length}
                        </span>
                        <Button
                          disabled={
                            busy ||
                            visibleIndex < 0 ||
                            visibleIndex >= visibleItems.length - 1
                          }
                          onClick={() =>
                            changeSample(
                              visibleItems[visibleIndex + 1].sampleId,
                            )
                          }
                        >
                          下一张 <RightOutlined />
                        </Button>
                      </Space>
                    </Card>
                    <Card
                      className={ui.reviewPanel}
                      title="核查详情"
                      extra={
                        item && (
                          <Space wrap>
                            <Tag
                              color={
                                reviewed?.superseded
                                  ? 'default'
                                  : ['ACCEPT', 'MODIFY'].includes(
                                        reviewed?.action,
                                      )
                                    ? 'green'
                                    : reviewed?.action === 'REJECT'
                                      ? 'orange'
                                      : 'blue'
                              }
                            >
                              {statusLabel(
                                statusFor(item),
                                !!reviewed?.superseded,
                              )}
                            </Tag>
                            <Button
                              size="small"
                              disabled={
                                locked ||
                                busy ||
                                reviewLockedForSample(item) ||
                                !canModifySample(item)
                              }
                              onClick={() => {
                                if (guard.current()) setEditing(!editing);
                              }}
                            >
                              {editing ? '取消修订' : '修订结果'}
                            </Button>
                          </Space>
                        )
                      }
                    >
                      <div className={ui.reviewDetails}>
                        <div>
                          <span>标注人</span>
                          <strong>
                            {submission.submittedByName || '未知标注人'}
                          </strong>
                        </div>
                        <div>
                          <span>提交时间</span>
                          <strong>
                            {formatDisplayDateTime(submission.submittedAt)}
                          </strong>
                        </div>
                        <div>
                          <span>当前样本</span>
                          <strong title={item?.sampleId}>
                            {item ? displaySample(item) : '—'}
                          </strong>
                        </div>
                        <div>
                          <span>核查结论</span>
                          <strong>
                            {statusLabel(
                              statusFor(item),
                              !!reviewed?.superseded,
                            )}
                          </strong>
                        </div>
                        {reviewed?.reviewedBy && (
                          <div>
                            <span>
                              {reviewed.action === 'MODIFY'
                                ? '修订人'
                                : '核查人'}
                            </span>
                            <strong title={reviewed.reviewedBy}>
                              {reviewed.reviewedByName || '未知用户'}
                            </strong>
                          </div>
                        )}
                      </div>
                      {reviewed?.superseded && (
                        <Alert
                          style={{ marginTop: 10 }}
                          type="info"
                          showIcon
                          message="该原提交已被重标结果替代，不能再次确认或退回。"
                        />
                      )}
                      {!reviewed?.superseded &&
                        reviewed?.action === 'REJECT' && (
                          <Alert
                            style={{ marginTop: 10 }}
                            type="warning"
                            showIcon
                            message="该提交已标记待重标，不能再确认或修订；请核查重标后的新提交。"
                          />
                        )}
                      {!reviewed?.superseded && sampleAccepted(item) && (
                        <Alert
                          style={{ marginTop: 10 }}
                          type="info"
                          showIcon
                          message={
                            reviewed?.acceptedByThisSubmission
                              ? '该样本已确认。如需改选其他结果，请填写原因并取消确认。'
                              : '该样本已有其他标注结果确认，当前答案不能再次确认。'
                          }
                        />
                      )}
                      <Input.TextArea
                        aria-label="本次操作原因"
                        className={ui.reviewReason}
                        maxLength={500}
                        value={reason}
                        disabled={locked || reviewLockedForSample(item)}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="本次操作原因：修订、待修正或取消确认时必填"
                      />
                      {item && (
                        <Space wrap className={ui.reviewActions}>
                          <Button
                            type="primary"
                            disabled={
                              locked ||
                              busy ||
                              reviewLockedForSample(item) ||
                              sampleAccepted(item)
                            }
                            onClick={() =>
                              void run(() => update('ACCEPT', [item]))
                            }
                          >
                            确认采用
                          </Button>
                          {acceptedByThisSubmission(item) && (
                            <Button disabled={locked || busy || !reason.trim()}
                              onClick={() => Modal.confirm({
                                title: '取消该结果的确认？',
                                content: '样本将恢复待核查，可从已有提交中重新选择确认。已固定成果不变。',
                                okText: '取消确认', cancelText: '返回',
                                onOk: () => run(() => update('CANCEL_ACCEPT', [item])),
                              })}>取消确认</Button>
                          )}
                          <Button
                            danger
                            disabled={
                              locked ||
                              busy ||
                              !reason.trim() ||
                              (sampleAccepted(item) && !acceptedByThisSubmission(item)) ||
                              reviewLockedForSample(item)
                            }
                            onClick={() =>
                              void run(async () => {
                                await update('REJECT', [item]);
                              })
                            }
                          >
                            标记待修正
                          </Button>
                        </Space>
                      )}
                      <details className={ui.reviewPackageActions}>
                        <summary>整包操作</summary>
                        <Space wrap>
                          <Button
                            disabled={
                              locked || busy || unavailableItems.length > 0
                            }
                            onClick={() =>
                              void run(async () => {
                                await post(
                                  `/submissions/${selected}/review/decide`,
                                  { action: 'ACCEPT', reason },
                                  operationKey(),
                                );
                                clearReason();
                                setReload((v) => v + 1);
                                refresh();
                              })
                            }
                          >
                            确认整包结果
                          </Button>
                          <Button
                            danger
                            disabled={
                              locked ||
                              busy ||
                              !reason.trim() ||
                              supersededItems.length > 0
                            }
                            onClick={() =>
                              void run(async () => {
                                await update('REJECT', submission.items);
                              })
                            }
                          >
                            整包标记待修正
                          </Button>
                        </Space>
                      </details>
                      {reviewed?.reviewedAt && (
                        <Typography.Paragraph
                          type="secondary"
                          className={ui.reviewedAt}
                        >
                          {reviewed.action === 'MODIFY'
                            ? '修订时间'
                            : '核查时间'}
                          ：{formatDisplayDateTime(reviewed.reviewedAt)}
                        </Typography.Paragraph>
                      )}
                      <ReviewAudit
                        key={selected}
                        submissionId={selected}
                        revision={reload}
                        labels={[...(version?.labels || []), ...(version?.editorConfig?.entityLabels || [])]}
                      />
                    </Card>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
