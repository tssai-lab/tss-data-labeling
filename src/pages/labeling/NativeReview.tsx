import { LeftOutlined, MenuFoldOutlined, MenuUnfoldOutlined, ReloadOutlined, RightOutlined } from '@ant-design/icons';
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
  Table,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  describeLabelingError,
  labelingJson,
  operationKey,
  post,
} from '@/services/labeling';
import type { NativeProject, NativeSample, NativeSpec } from '@/services/nativeLabeling';
import { hasProjectAnswer } from '@/services/projectCompatibility.mjs';
import { labelingDateTime as formatDisplayDateTime } from './presentation';
import AiDemoReview from './AiDemoReview';
import type { DemoResult } from './NativeAi';
import type { ReworkScope } from './NativePublish';
import ProjectSampleEditor from './ProjectSampleEditor';
import ReviewAudit from './ReviewAudit';
import { completePagination, pageSummary, specVersionName } from './presentation';
import { HelpHint } from './SpecSettingsUi';
import { reviewStatusName, sampleName } from './resultDisplay';
import ui from './workspaceUi.less';

export default function NativeReview({
  project,
  source,
  submissions,
  run: execute,
  refresh,
  rework,
  busy,
  onGuard,
  aiResults,
  aiSpecification,
  confidenceDescription,
  samples,
  onAiResultsChange,
  aiSources = [],
  selectedAiSource,
  onSelectAiSource,
}: {
  project: NativeProject;
  source?: 'AI' | 'HUMAN';
  samples: NativeSample[];
  aiResults?: DemoResult[];
  aiSpecification?: NativeSpec;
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
    [submissionData, setSubmission] = useState<any>(),
    [review, setReview] = useState<any>(),
    [sampleId, setSampleId] = useState(''),
    [editing, setEditing] = useState(false),
    [error, setError] = useState(''),
    [reload, setReload] = useState(0);
  const resultSource = source || (aiResults?.length ? 'AI' : 'HUMAN');
  const [loading, setLoading] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const aiSavingRef = useRef(false);
  const reviewMounted = useRef(true);
  const [sampleFilter, setSampleFilter] = useState('ALL');
  const [sampleListCollapsed, setSampleListCollapsed] = useState(false);
  const guard = useRef<() => boolean>(() => true);
  const run = (action: () => Promise<void>) =>
    guard.current() ? execute(action) : Promise.resolve();
  const selected = submissions.some((row) => row.submissionId === submissionId) ? submissionId : submissions[0]?.submissionId;
  const submission = submissionData?.submissionId === selected ? submissionData : undefined;
  const guardListener = useRef(onGuard);
  guardListener.current = onGuard;
  useEffect(() => {
    reviewMounted.current = true;
    guardListener.current(() => !aiSavingRef.current && guard.current());
    return () => { reviewMounted.current = false; guardListener.current(() => true); };
  }, []);
  useEffect(() => () => { guard.current = () => true; }, [resultSource]);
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
    const abort = new AbortController();
    setError('');
    setSubmission(undefined);
    setReview(undefined);
    setEditing(false);
    if (!selected || resultSource !== 'HUMAN') { setLoading(false); return () => abort.abort(); }
    setLoading(true);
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
      }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [selected, reload, resultSource]);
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
  const hasAnswer = (row: any) => hasProjectAnswer(row.result);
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
  const item = visibleItems.find(
    (value: any) => value.sampleId === sampleId,
  );
  const reviewed = item ? review?.items.find(
    (value: any) => value.sampleId === sampleId,
  ) : undefined;
  const version = project.specVersions.find(
    (value) => value.specVersionId === submission?.specVersionId,
  );
  const result = reviewed?.action === 'MODIFY' ? reviewed.result : item?.result;
  const visibleIds = visibleItems.map((row: any) => row.sampleId).join(',');
  useEffect(() => {
    if (submission && !editing && !visibleItems.some((row: any) => row.sampleId === sampleId)) {
      setSampleId(visibleItems[0]?.sampleId || '');
    }
  }, [visibleIds, selected, sampleId, editing]);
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
  const aiDescription = `AI 候选来自本轮后台执行。核查确认后会保存到项目；未完成的结果不可确认。${confidenceDescription ? ` ${confidenceDescription}` : ''}`;
  const modelSelector = aiSources.length > 0 ? <Select
    aria-label="选择 AI 执行来源" placeholder="选择模型批次" value={selectedAiSource} options={aiSources}
    className={ui.reviewAiSource}
    disabled={aiSaving || busy}
    onChange={(id) => { if (!aiSavingRef.current && !busy && guard.current()) onSelectAiSource?.(id); }}
  /> : undefined;
  return (
    <div className={ui.nativeReview}>
      {resultSource === 'AI' && !aiResults?.length ? (
        <Card title={<Space>候选结果核查<HelpHint text={aiDescription} label="AI 核查说明" /></Space>}
          extra={<Space wrap><span>模型结果</span>{modelSelector}</Space>}>
          <Empty description="该 AI 批次尚无可核查的候选结果" />
        </Card>
      ) : resultSource === 'AI' && aiResults?.length ? (
        <>
          {aiSpecification && aiResults.some((row) => row.status === '需重标' && row.reviewable && row.resultId) && (
            <div className={ui.reviewToolbar}>
              <Tag color="orange">{aiResults.filter((row) => row.status === '需重标' && row.reviewable && row.resultId).length} 个样本待修正</Tag>
              <Button disabled={locked || busy || aiSaving} onClick={() => {
                if (!guard.current()) return;
                const rows = aiResults.filter((row) => row.status === '需重标' && row.reviewable && row.resultId);
                rework({
                  ids: rows.map((row) => row.sample.sampleId),
                  references: Object.fromEntries(rows.map((row) => [row.sample.sampleId, row.resultId!])),
                  referenceKind: 'RESULT_CANDIDATE',
                  specVersionId: aiSpecification.specVersionId,
                });
              }}>准备重标任务</Button>
            </div>
          )}
          <AiDemoReview
            key={selectedAiSource}
            modelSelector={modelSelector}
            description={aiDescription}
            projectId={project.projectId}
            showImages={['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(project.taskType)}
            results={aiResults}
            specification={aiSpecification}
            onChange={onAiResultsChange}
            readOnly={locked || busy}
            onSavingChange={(value) => { aiSavingRef.current = value; if (reviewMounted.current) setAiSaving(value); }}
          />
        </>
      ) : (
        <>
          {error && <Alert type="error" showIcon message={error} action={<Button disabled={loading} onClick={() => setReload((value) => value + 1)}>重试</Button>} />}
          {!submissions.length ? (
            <Card>
              <Empty description="尚无交回结果。领取并完成标注后，提交结果会显示在这里。" />
            </Card>
          ) : (
            <Card className={ui.humanReviewPanel}>
              <div className={ui.reviewBatchRow}>
                <div className={ui.reviewSubmissionHeading}>
                  <strong>核查提交</strong>
                  <HelpHint text="选择规范发布版本和提交批次，查看样本结果并处理核查结论。" label="核查提交说明" />
                </div>
                <div className={ui.reviewBatchControls}>
                <span className={ui.reviewVersionLabel}>规范发布版本：</span>
                <Select
                  aria-label="选择规范发布版本及提交批次"
                  value={selected}
                  onChange={(id) => {
                    if (guard.current()) {
                      setSubmissionId(id);
                      setEditing(false);
                      setSampleFilter('ALL');
                    }
                  }}
                  options={submissions.map((row) => ({
                    value: row.submissionId,
                    label: `${specVersionName(project.specVersions.find((spec) => spec.specVersionId === (row.specVersionId || (row.submissionId === submission?.submissionId ? submission?.specVersionId : undefined)))?.versionNo)} · ${row.submittedByName || (row.submissionId === submission?.submissionId ? submission?.submittedByName : undefined) || '未知标注人'} · ${formatDisplayDateTime(row.submittedAt)} · ${reviewStatusName(row.reviewStatus)}`,
                    title: `提交编号：${row.submissionId}`,
                  }))}
                />
                  {reworkItems.length > 0 && <Space wrap size={8}>
                    <Tag color="orange">{reworkItems.length} 个样本待修正</Tag>
                    <Button onClick={prepareRework} disabled={locked || busy}>准备重标任务</Button>
                  </Space>}
                </div>
              </div>
              {!submission ? (
                loading ? <Spin tip="正在读取提交结果"><div style={{ height: 100 }} /></Spin>
                  : <Empty description={error ? '提交结果加载失败，可点击重试。' : '当前批次没有可核查的提交结果。'} />
              ) : (
                <>
                  <div className={`${ui.nativeReviewGrid} ${sampleListCollapsed ? ui.reviewGridCollapsed : ''}`}>
                    {!sampleListCollapsed && <Card
                      id="review-sample-list" role="region" aria-label="样本列表"
                      className={`${ui.reviewPanel} ${ui.reviewListPanel}`}
                      title="样本列表"
                      extra={<Tooltip title="刷新结果">
                        <Button size="small" aria-label="刷新结果" icon={<ReloadOutlined />} disabled={busy}
                          onClick={() => { if (guard.current()) { setReload((value) => value + 1); refresh(); } }} />
                      </Tooltip>}
                    >
                      <Table<any>
                        className={ui.reviewSampleTable}
                        rowKey="sampleId" size="small" dataSource={visibleItems}
                        pagination={{ ...completePagination(10, '个样本'), current: Math.max(1, Math.floor(visibleIndex / 10) + 1),
                          showTotal: (total, range) => `本批 ${submission.items.length} 个样本 · ${pageSummary(total, 10, range, '个匹配样本')}` }}
                        scroll={{ x: 290, y: 'min(62vh, 590px)' }}
                        rowClassName={(row) => row.sampleId === sampleId ? ui.reviewSelectedRow : ''}
                        onRow={(row) => ({ onClick: () => changeSample(row.sampleId) })}
                        onChange={(pagination, filters, _sorter, extra) => {
                          if (busy || !guard.current()) return;
                          setEditing(false);
                          if (extra.action === 'filter') setSampleFilter(String(filters.status?.[0] || 'ALL'));
                          else if (extra.action === 'paginate') setSampleId(visibleItems[((pagination.current || 1) - 1) * 10]?.sampleId || '');
                        }}
                        locale={{ emptyText: '没有符合条件的样本' }}
                        columns={[
                          { title: '样本', ellipsis: true, render: (_, row) => <div className={ui.reviewTableSample}>
                            <button type="button" className={ui.reviewSampleLink} title={displaySample(row)} disabled={busy}
                              aria-current={row.sampleId === sampleId ? 'true' : undefined}
                              onClick={(event) => { event.stopPropagation(); changeSample(row.sampleId); }}>{displaySample(row)}</button>
                            <Typography.Text type="secondary">{hasAnswer(row) ? '有答案' : '无答案'}</Typography.Text>
                          </div> },
                          { title: '状态', key: 'status', width: 116, filterMultiple: false,
                            filteredValue: sampleFilter === 'ALL' ? null : [sampleFilter],
                            filters: [
                              { text: '有答案', value: 'ANSWERED' },
                              { text: '无答案', value: 'NO_ANSWER' },
                              { text: '已确认', value: 'ACCEPTED' },
                              { text: '待修正', value: 'NEEDS_REVISION' },
                            ],
                            render: (_, row) => {
                              const action = statusFor(row);
                              const superseded = supersededFor(row);
                              return <Tag color={superseded ? 'default' : ['ACCEPT', 'MODIFY'].includes(action) ? 'green' : action === 'REJECT' ? 'orange' : 'blue'}>{statusLabel(action, superseded)}</Tag>;
                            },
                          },
                        ]}
                      />
                    </Card>}
                    <Card
                      className={`${ui.reviewPanel} ${ui.reviewDataPanel}`}
                      title={<Space size={8}>
                        <Tooltip title={sampleListCollapsed ? '展开样本列表' : '折叠样本列表'}>
                          <Button size="small" icon={sampleListCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                            aria-label={sampleListCollapsed ? '展开样本列表' : '折叠样本列表'}
                            aria-expanded={!sampleListCollapsed} aria-controls="review-sample-list"
                            onClick={() => setSampleListCollapsed((value) => !value)} />
                        </Tooltip>
                        <span>样本数据</span>
                      </Space>}
                      extra={item ? displaySample(item) : undefined}
                    >
                      {item && version ? (
                        <ProjectSampleEditor
                          compact
                          project={project}
                          version={version}
                          key={`${sampleId}:${editing}:${reload}`}
                          sampleId={sampleId}
                          result={result}
                          onGuard={(fn) => {
                            guard.current = fn;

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
                        <Empty description={item ? '规范版本未获取，无法展示该样本的标注结果。' : '选择一个样本查看结果'} />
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
                      {item ? <>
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
                      </> : <Empty description="没有符合条件的样本" />}
                    </Card>
                  </div>
                </>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
