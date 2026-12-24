import { completePagination, specVersionName } from './presentation';
import {
  ArrowRightOutlined,
  CheckOutlined,
  LeftOutlined,
  LoadingOutlined,
  RightOutlined,
  ScanOutlined,
} from '@ant-design/icons';
import { Alert, Button, Space, Table, Tag, Typography } from 'antd';
import type { CSSProperties } from 'react';
import { useState } from 'react';
import type { AiStageProgress } from '@/services/labelingOwner';
import type { NativeProject, NativeSample } from '@/services/nativeLabeling';
import { formatAiEntityMentions, formatAiRelationMentions } from '@/services/aiCandidateLabel.mjs';
import ui from './aiExecution.less';
import type { DemoResult } from './NativeAi';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import RecordDataEditor from './RecordDataEditor';
import { aiSampleName, useAiSampleImage } from './useAiSampleImage';

const executionStages = [
  { key: 'read', title: '读取样本', detail: '载入本轮选定的样本' },
  { key: 'infer', title: '模型推理', detail: '依据标注规范分析样本' },
  { key: 'generate', title: '生成候选', detail: '保存可供核查的候选结果' },
  { key: 'summarize', title: '汇总结果', detail: '整理候选结果与失败样本' },
] as const;

function SamplePreview({
  sample,
  running,
  isTimeSeries,
  imageUrl,
  loading,
  error,
  name,
  demonstration,
}: {
  sample?: NativeSample;
  running: boolean;
  isTimeSeries: boolean;
  imageUrl: string;
  loading: boolean;
  error?: string;
  name: string;
  demonstration?: boolean;
}) {
  const occurrences = new Map<string, number>();
  const previewRows = sample?.metadata.previewRows?.slice(0, 5).map((row) => {
    const text = row.join('  /  ');
    const occurrence = (occurrences.get(text) ?? 0) + 1;
    occurrences.set(text, occurrence);
    return { key: JSON.stringify([text, occurrence]), text };
  });
  return (
    <div className={ui.sampleCanvas} data-running={running}>
      {demonstration ? (
        <svg
          className={ui.demoIllustration}
          viewBox="0 0 400 220"
          role="img"
          aria-label={isTimeSeries ? '时序样本示意图' : '图片样本示意图'}
        >
          {isTimeSeries ? (
            <path
              d="M40 145L75 133L110 142L145 108L180 120L215 75L250 91L285 62L320 79L365 48"
              fill="none"
              stroke="#79b5d0"
              strokeWidth="3"
            />
          ) : (
            <>
              <rect
                x="65"
                y="35"
                width="270"
                height="150"
                rx="8"
                fill="#a7b9c2"
              />
              <circle cx="155" cy="85" r="30" fill="#e9ece8" />
              <circle cx="245" cy="85" r="30" fill="#e9ece8" />
              <circle cx="155" cy="145" r="30" fill="#e9ece8" />
              <circle cx="245" cy="145" r="30" fill="#e9ece8" />
            </>
          )}
        </svg>
      ) : imageUrl ? (
        <img src={imageUrl} alt={name} />
      ) : (
        <div className={ui.samplePlaceholder}>
          <ScanOutlined />
          <strong>
            {loading ? '正在读取样本' : isTimeSeries ? '时序样本' : '原始样本'}
          </strong>
          <span>
            {error
              ? '样本预览暂不可用，候选结果仍可查看'
              : '本轮所选数据 · AI 执行'}
          </span>
          {previewRows?.length ? (
            <div className={ui.rawRows}>
              {previewRows.map(({ key, text }) => (
                <code key={key}>{text}</code>
              ))}
            </div>
          ) : null}
        </div>
      )}
      {running && <div className={ui.scanLine} aria-hidden="true" />}
      <span className={ui.canvasBadge}>
        {demonstration ? '示例样本' : running ? '分析中' : '原始数据预览'}
      </span>
      <div className={ui.canvasCorners} aria-hidden="true" />
    </div>
  );
}

export default function AiExecutionShowcase({
  project,
  samples,
  results,
  processedSampleCount = results.length,
  progress,
  running,
  modelName,
  executionStatus,
  executionSampleCount = samples.length,
  stageProgress,
  confidenceDescription,
  instructions,
  versionNo,
  specLabels,
  entityLabels,
  onReview,
  demonstration = false,
  onStart,
}: {
  project: NativeProject;
  samples: NativeSample[];
  results: DemoResult[];
  processedSampleCount?: number;
  progress: number;
  running: boolean;
  executionStatus?: string;
  executionSampleCount?: number;
  stageProgress?: AiStageProgress;
  confidenceDescription?: string;
  modelName: string;
  instructions: string;
  versionNo?: number;
  specLabels?: readonly { id: string; name: string }[];
  entityLabels?: readonly { id: string; name: string }[];
  onReview?: () => void;
  demonstration?: boolean;
  onStart?: () => void;
}) {
  const [focusedId, setFocusedId] = useState('');
  const [expandedEntityResults, setExpandedEntityResults] = useState<Set<string>>(() => new Set());
  const focused =
    samples.find((sample) => sample.sampleId === focusedId) || samples[0];
  const focusedIndex = focused ? samples.indexOf(focused) : -1;
  const stripStart = Math.floor(Math.max(focusedIndex, 0) / 6) * 6;
  const candidate = results.find(
    (row) => row.sample.sampleId === focused?.sampleId,
  );
  const success = results.filter((row) => row.status !== '执行失败' && row.status !== '已取消');
  const hasPendingReview = success.some((row) => row.status === '待核查' && row.reviewable);
  const candidateNotes: Record<DemoResult['status'], string> = {
    待核查: '候选已生成，等待需求方核查',
    已确认: '本候选已确认采用',
    需重标: '本候选需重标，等待发布',
    执行失败: '失败原因见上方提示，明细保留对应样本记录',
    已取消: '该样本已取消执行',
    重标已发布: '本候选已发起重标',
    重标执行失败: '本候选对应的重标执行失败',
    重标已取消: '本候选对应的重标执行已取消',
    已被新结果替代: '本候选已被确认的新结果替代',
    已采用其他候选: '该样本已采用其他候选',
  };
  const failures = results.filter((row) => row.status === '执行失败').length;
  const cancelled = results.length - success.length - failures;
  const scored = success.flatMap((row) =>
    row.confidence == null ? [] : [row.confidence],
  );
  const mean = scored.length
    ? scored.reduce((sum, score) => sum + score, 0) / scored.length
    : null;
  const high = scored.filter((score) => score >= 0.8).length;
  const labels = [...new Set(success.map((row) => row.label))];
  const statusText = demonstration
    ? '结果演示'
    : (
        {
          QUEUED: '等待执行',
          RUNNING: '执行中',
          SUCCEEDED: '执行完成',
          PARTIAL: '部分完成',
          FAILED: '执行失败',
          CANCELLED: '已取消',
        } as Record<string, string>
      )[executionStatus || ''] ||
      executionStatus ||
      (running ? '执行中' : '执行已结束');
  const executionSucceeded = demonstration || executionStatus === 'SUCCEEDED';
  const executionPartial = executionStatus === 'PARTIAL';
  const executionQueued = executionStatus === 'QUEUED';
  const completedAllSamples = (count: number) =>
    executionSampleCount > 0 && count >= executionSampleCount;
  const stages = stageProgress && {
    read: {
      complete: completedAllSamples(stageProgress.sampleReadCount),
      started: stageProgress.sampleReadCount > 0,
    },
    infer: {
      complete: completedAllSamples(stageProgress.inferenceCompletedCount),
      started: stageProgress.inferenceRunningCount > 0 || stageProgress.inferenceCompletedCount > 0,
    },
    generate: {
      complete: completedAllSamples(stageProgress.candidateCount),
      started: stageProgress.candidateCount > 0,
    },
    summarize: { complete: stageProgress.resultsSummarized, started: false },
  };
  const isTimeSeries = ['TIME_SERIES', 'TIMESERIES_ANNOTATION'].includes(
    project.taskType,
  );
  const isStructured = project.taskType === 'STRUCTURED';
  const isRelation = project.taskType === 'SEMI_STRUCTURED';
  const isRecord = isStructured || isRelation;
  const candidateHeading = isRelation ? 'AI 候选关系' : isStructured ? 'AI 候选实体' : 'AI 候选标签';
  const image = useAiSampleImage(
    project.projectId,
    focused?.sampleId,
    focused?.mediaType,
    !isTimeSeries && !isRecord && !demonstration,
  );
  const sampleName = (sample: NativeSample): string =>
    (sample.sampleId === focused?.sampleId && image.fileName) ||
    aiSampleName(sample);

  const renderRecordCandidates = (row: DemoResult, surface: 'table' | 'output') => {
    const result = row.entityResult;
    if (!result) return '暂无候选';
    const items = isRelation ? result.relations : result.entities;
    if (!items.length) return <Tag color="blue">{isRelation ? '无关系' : '无实体'}</Tag>;
    const mentions = isRelation
      ? formatAiRelationMentions(result, row.sample.metadata.record, specLabels)
      : formatAiEntityMentions(result.entities, row.sample.metadata.record, specLabels);
    if (!mentions.length) return '实体原文不可用';
    const visibleCount = 4;
    const extraCount = mentions.length - visibleCount;
    const resultKey = `${surface}:${row.resultId || row.sample.sampleId}`;
    const expanded = expandedEntityResults.has(resultKey);
    const renderMentions = (items: typeof mentions) => (
      <Space
        className={surface === 'output' ? ui.outputEntityTags : undefined}
        size={surface === 'output' ? [6, 6] : [0, 4]}
        wrap
      >
        {items.map(({ id, text }) => (
          <Tag key={id} color="blue" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
            {text}
          </Tag>
        ))}
      </Space>
    );
    return (
      <Space direction="vertical" size={4}>
        {renderMentions(mentions.slice(0, visibleCount))}
        {extraCount > 0 && (
          <Button
            type="link"
            size="small"
            aria-expanded={expanded}
            onClick={() => setExpandedEntityResults((current) => {
              const next = new Set(current);
              if (next.has(resultKey)) next.delete(resultKey);
              else next.add(resultKey);
              return next;
            })}
          >
            {expanded ? '收起' : `展开其余 ${extraCount} 个`}
          </Button>
        )}
        {extraCount > 0 && expanded && renderMentions(mentions.slice(visibleCount))}
      </Space>
    );
  };

  return (
    <div className={ui.showcase}>
      {demonstration && (
        <div className={ui.demoNotice} role="note">
          以下为示例数据，仅用于展示结果页面，不会写入当前项目。
        </div>
      )}
      <section className={ui.mission} aria-label="AI 执行">
        <div className={ui.missionTop}>
          <span className={ui.consoleLabel}>
            <span className={ui.liveDot} data-running={running} />
            {statusText}
          </span>
          <span className={ui.modelName}>
            {modelName}
            <b>{specVersionName(versionNo)}</b>
          </span>
        </div>
        <div className={ui.missionBody}>
          <section className={ui.inputPanel}>
            <div className={ui.panelHeading}>
              <span>01 / 样本输入</span>
              <small>{samples.length} 个样本</small>
            </div>
            {(isTimeSeries || isRecord) && focused && !demonstration ? (
              <div
                key={focused.sampleId}
                className={ui.scrollablePreview}
                role="region"
                aria-label="原始样本预览"
                tabIndex={0}
              >
                {isTimeSeries ? (
                  <TimeSeriesWindowEditor
                    path={`/projects/${project.projectId}/samples/${focused.sampleId}/data`}
                    result={candidate?.windowResult}
                    labels={specLabels}
                    readOnly
                  />
                ) : (
                  <RecordDataEditor
                    path={`/projects/${project.projectId}/samples/${focused.sampleId}/data`}
                    mode={isRelation ? 'relation' : 'entity'}
                    result={candidate?.entityResult}
                    resultSchemaId={isRelation ? 'semi-structured-relation-result@1.0.0' : 'structured-entity-result@1.0.0'}
                    entityLabels={entityLabels ?? specLabels}
                    relationLabels={isRelation ? specLabels : undefined}
                    readOnly
                  />
                )}
              </div>
            ) : (
              <SamplePreview
                sample={focused}
                running={running}
                isTimeSeries={isTimeSeries}
                imageUrl={image.url}
                loading={image.loading}
                error={image.error}
                name={focused ? sampleName(focused) : '本轮原始样本'}
                demonstration={demonstration}
              />
            )}
            <div className={ui.sampleCaption}>
              <span title={focused ? sampleName(focused) : ''}>
                {focused ? sampleName(focused) : '暂无样本'}
              </span>
              <small>当前聚焦样本</small>
            </div>
            <nav className={ui.sampleNavigation} aria-label="切换聚焦样本">
              <button
                type="button"
                disabled={focusedIndex <= 0}
                onClick={() => setFocusedId(samples[focusedIndex - 1].sampleId)}
              >
                <LeftOutlined />
                上一张
              </button>
              <span aria-live="polite">
                <strong>{focusedIndex + 1}</strong> / {samples.length}
              </span>
              <button
                type="button"
                disabled={
                  focusedIndex < 0 || focusedIndex >= samples.length - 1
                }
                onClick={() => setFocusedId(samples[focusedIndex + 1].sampleId)}
              >
                下一张
                <RightOutlined />
              </button>
            </nav>
            <div className={ui.sampleStrip}>
              {samples
                .slice(stripStart, stripStart + 6)
                .map((sample, offset) => {
                  const row = results.find(
                    (result) => result.sample.sampleId === sample.sampleId,
                  );
                  return (
                    <button
                      key={sample.sampleId}
                      type="button"
                      title={sampleName(sample)}
                      aria-pressed={sample.sampleId === focused?.sampleId}
                      onClick={() => setFocusedId(sample.sampleId)}
                    >
                      <strong style={isStructured ? { whiteSpace: 'nowrap', flexShrink: 0 } : undefined}>
                        {String(stripStart + offset + 1).padStart(2, '0')}
                      </strong>
                      <span>
                        {row?.status === '执行失败'
                          ? '失败'
                          : row?.status === '已取消' ? '已取消'
                          : row
                            ? isRecord && row.entityResult
                              ? isRelation ? `${row.entityResult.relations.length} 条关系` : `${row.entityResult.entities.length} 个实体`
                              : row.label
                            : '待生成'}
                      </span>
                    </button>
                  );
                })}
            </div>
          </section>

          <section className={ui.enginePanel}>
            <div className={ui.panelHeading}>
              <span>02 / 模型执行</span>
              <small>后台执行</small>
            </div>
            <div className={ui.engineTitle}>
              <ScanOutlined />
              <div>
                <strong>
                  {executionSucceeded && !demonstration ? '候选生成完成' : statusText}
                </strong>
                {(executionSucceeded || executionPartial) && (
                  <span>已生成的候选可在结果明细中查看</span>
                )}
                {running && !executionQueued && (
                  <span>进度按服务器返回的样本处理数更新</span>
                )}
              </div>
            </div>
            <ol className={ui.stageList} aria-label="处理流程" role="list">
              {executionStages.map(({ key, title, detail }) => {
                const stage = stages?.[key];
                const complete = stage?.complete ?? executionSucceeded;
                const active = !complete && running && !executionQueued && stage?.started;
                const waiting = !complete && !active && (executionQueued || (running && stage != null));
                const label = complete ? '完成' : active ? '进行中' : waiting ? '等待' : null;
                return (
                  <li key={key} data-complete={complete} data-active={active}>
                    <span className={ui.stageMarker} aria-hidden="true">
                      {complete && <CheckOutlined />}
                      {active && <LoadingOutlined />}
                    </span>
                    <div>
                      <strong>{title}</strong>
                      <small>{detail}</small>
                    </div>
                    {label && <span className={ui.stageStatus}>{label}</span>}
                  </li>
                );
              })}
            </ol>
            <div className={ui.executionProgress}>
              <div>
                <span>已处理 {processedSampleCount} 个样本</span>
                <strong>
                  {progress}
                  <small>%</small>
                </strong>
              </div>
              <div className={ui.progressTrack}>
                <i style={{ width: `${progress}%` }} />
              </div>
            </div>
          </section>

          <section className={ui.outputPanel} aria-label="当前样本候选结果">
            <div className={ui.panelHeading}>
              <span>03 / 候选输出</span>
              <small>样本 {focusedIndex + 1}</small>
            </div>
            <div className={isRecord ? ui.outputEntities : ui.outputLabel}>
              <span className={ui.outputKicker}>{candidateHeading}</span>
              {isRecord && candidate && candidate.status !== '执行失败' && candidate.status !== '已取消' ? (
                renderRecordCandidates(candidate, 'output')
              ) : (
                <strong className={ui.candidateLabel}>
                  {candidate?.status === '执行失败' || candidate?.status === '已取消'
                    ? candidate.status
                    : candidate?.label || (running ? '等待结果' : '暂无候选')}
                </strong>
              )}
            </div>
            {candidate?.status === '执行失败' && <Alert type="error" showIcon message="当前样本执行失败"
              description={<div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {candidate.reason || '此记录未保存具体失败原因，请展开明细核对执行记录和错误码。'}
              </div>} />}
            <div
              className={ui.confidenceRing}
              style={
                {
                  '--confidence': `${(candidate?.confidence || 0) * 100}%`,
                } as CSSProperties
              }
            >
              <div>
                <strong>
                  {candidate?.confidence != null
                    ? (candidate.confidence * 100).toFixed(1)
                    : '—'}
                  <small>{candidate?.confidence != null ? '%' : ''}</small>
                </strong>
                <span>候选置信度</span>
              </div>
            </div>
            <div className={ui.outputNote}>
              <span />
              {demonstration
                ? '示例候选，仅供界面预览'
                : candidate
                  ? candidateNotes[candidate.status]
                  : '执行过程中将逐步显示候选结果'}
            </div>
            <small className={ui.simulationNote}>
              {candidate?.confidence != null && confidenceDescription
                ? confidenceDescription
                : '模型未提供置信度时显示为未知'}
            </small>
          </section>
        </div>
        <section className={ui.resultSummary} aria-label="本轮结果概览">
          <div>
            <span>本轮样本</span>
            <strong>
              {samples.length}
              <small>个</small>
            </strong>
            <p>{processedSampleCount} 个已处理</p>
          </div>
          <div>
            <span>已生成候选</span>
            <strong>
              {success.length}
              <small>个</small>
            </strong>
            <p>{[failures ? `${failures} 个执行失败` : '', cancelled ? `${cancelled} 个已取消` : '']
              .filter(Boolean).join(' · ') || '候选结果逐样本保留'}</p>
          </div>
          <div>
            <span>平均候选置信度</span>
            <strong>
              {mean == null ? '—' : (mean * 100).toFixed(1)}
              <small>{mean == null ? '' : '%'}</small>
            </strong>
            <p>仅统计有分数的候选</p>
          </div>
          <div>
            <span>高置信度候选</span>
            <strong>
              {high}
              <small>个</small>
            </strong>
            <p>候选置信度 ≥ 80%</p>
          </div>
        </section>
        <div className={ui.missionFooter}>
          <span>执行说明</span>
          <p>{instructions || '使用当前标注规范，生成本轮样本的候选标签。'}</p>
          <span>AI 执行 → 需求方核查</span>
        </div>
      </section>

      <footer className={ui.nextStep}>
        <div>
          <span>下一步 / 需求方核查</span>
          <strong>
            {demonstration
              ? '选择项目样本后，即可创建 AI 执行任务。'
              : running
                ? executionStatus === 'QUEUED'
                  ? '任务已进入队列，等待执行。'
                  : 'AI 正在处理样本。'
                : hasPendingReview
                  ? '请核查已生成的候选结果。'
                  : success.length
                    ? '本轮没有待核查的候选。'
                    : '本轮没有生成候选结果。'}
          </strong>
          {(demonstration || running || hasPendingReview) ? (
            <p>确认采用或筛出待修正样本，再决定下一轮执行方式。</p>
          ) : success.length > 0 && <p>可以查看本轮候选及其核查状态。</p>}
        </div>
        <button
          className={ui.reviewButton}
          type="button"
          disabled={!demonstration && (running || !success.length || !onReview)}
          onClick={demonstration ? onStart : onReview}
        >
          {demonstration ? '前往发布任务' : '前往核查与重标'}
          <ArrowRightOutlined />
        </button>
      </footer>
      <details className={ui.resultDetails}>
        <summary>
          候选结果明细<span>{results.length} 个已处理样本 · 展开查看</span>
        </summary>
        <section className={ui.resultsSection}>
          <div className={ui.resultsHeading}>
            <div>
              <span className={ui.sectionIndex}>RESULTS /</span>
              <h2>每一个候选，都有迹可循</h2>
            </div>
            <span>点击样本名称，切换上方预览</span>
          </div>
          {labels.length > 0 && (
            <div className={ui.labelDistribution}>
              {labels.map((label, index) => {
                const count = success.filter(
                  (row) => row.label === label,
                ).length;
                return (
                  <div key={label}>
                    <span>
                      <i
                        style={{
                          background: [
                            '#2868eb',
                            '#19a58e',
                            '#ce8530',
                            '#8461cc',
                          ][index % 4],
                        }}
                      />
                      {label}
                      <b>{count}</b>
                    </span>
                    <div>
                      <i
                        style={{
                          width: `${(count / success.length) * 100}%`,
                          background: [
                            '#2868eb',
                            '#19a58e',
                            '#ce8530',
                            '#8461cc',
                          ][index % 4],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <Table<DemoResult>
            rowKey={(row) => row.sample.sampleId}
            dataSource={results}
            pagination={completePagination(8, '个样本')}
            locale={{
              emptyText: running
                ? 'AI 正在处理样本，候选结果将在这里逐步出现。'
                : '本轮暂无候选结果。',
            }}
            scroll={{ x: isTimeSeries ? 1280 : 650 }}
            rowClassName={(row) =>
              row.sample.sampleId === focused?.sampleId ? ui.focusedRow : ''
            }
            columns={[
              {
                title: '样本',
                ellipsis: true,
                render: (_, row) => (
                  <button
                    className={ui.sampleLink}
                    type="button"
                    title={sampleName(row.sample)}
                    aria-pressed={row.sample.sampleId === focused?.sampleId}
                    onClick={() => setFocusedId(row.sample.sampleId)}
                  >
                    {sampleName(row.sample)}
                  </button>
                ),
              },
              {
                title: candidateHeading,
                dataIndex: 'label',
                width: 160,
                render: (label: string, row) => {
                  if (row.status === '已取消' || (isRecord && row.status === '执行失败')) return '—';
                  if (!isRecord) return <Tag color="blue">{label}</Tag>;
                  return renderRecordCandidates(row, 'table');
                },
              },
              ...(isTimeSeries ? [{
                title: '判定说明',
                key: 'notes',
                width: 360,
                render: (_value: unknown, row: DemoResult) => {
                  if (row.status === '执行失败' || row.status === '已取消') return '—';
                  const notes = row.windowResult?.notes?.trim() || row.rationale?.trim();
                  if (!notes) return '暂无判定说明';
                  return (
                    <Typography.Paragraph
                      className={ui.tableRationale}
                      ellipsis={{ rows: 3, expandable: 'collapsible',
                        symbol: (expanded: boolean) => expanded ? '收起' : '展开' }}
                    >
                      {notes}
                    </Typography.Paragraph>
                  );
                },
              }] : []),
              {
                title: '候选置信度',
                width: 240,
                render: (_, row) =>
                  row.confidence == null ? (
                    '—'
                  ) : (
                    <div className={ui.tableConfidence}>
                      <div>
                        <i style={{ width: `${row.confidence * 100}%` }} />
                      </div>
                      <strong>{(row.confidence * 100).toFixed(1)}%</strong>
                    </div>
                  ),
              },
              {
                title: '执行状态',
                width: 270,
                render: (_, row) =>
                  row.status === '执行失败' ? (
                    <div>
                      <Tag color="error">执行失败</Tag>
                      {row.reason && (
                        <div style={{ overflowWrap: 'anywhere' }}>
                          {row.reason}
                        </div>
                      )}
                    </div>
                  ) : row.status === '已取消' ? <Tag>已取消</Tag> : (
                    <span className={ui.candidateStatus}>
                      <i />
                      候选已生成
                    </span>
                  ),
              },
            ]}
          />
        </section>
      </details>
    </div>
  );
}
