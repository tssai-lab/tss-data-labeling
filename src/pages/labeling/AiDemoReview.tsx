import {
  App,
  Button,
  Card,
  Image,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ReactNode } from 'react';
import { pageSummary } from './presentation';
import { DisabledAction, HelpHint } from './SpecSettingsUi';
import { useEffect, useId, useRef, useState } from 'react';
import { describeLabelingError, operationKey } from '@/services/labeling';
import { formatAiRelationMentions } from '@/services/aiCandidateLabel.mjs';
import type { NativeProject, NativeSample, NativeSpec } from '@/services/nativeLabeling';
import ProjectSampleEditor from './ProjectSampleEditor';
import RecordDataEditor from './RecordDataEditor';
import type { DemoResult } from './NativeAi';
import { aiSampleName, useAiSampleImage } from './useAiSampleImage';
import ui from './workspaceUi.less';

function ReviewImage({
  projectId,
  sample,
}: {
  projectId: string;
  sample: NativeSample;
}) {
  const image = useAiSampleImage(
    projectId,
    sample.sampleId,
    sample.mediaType,
    true,
  );
  const name = image.fileName || aiSampleName(sample);
  return (
    <Space>
      {image.url ? (
        <Image
          src={image.url}
          alt={name}
          width={64}
          height={48}
          style={{ objectFit: 'contain' }}
        />
      ) : (
        <Typography.Text type="secondary">
          {image.loading ? '加载中…' : '原图不可用'}
        </Typography.Text>
      )}
      <Typography.Text title={name}>{name}</Typography.Text>
    </Space>
  );
}

export default function AiDemoReview({
  projectId,
  showImages,
  specification,
  results,
  onChange,
  readOnly = false,
  modelSelector,
  description,
  onSavingChange,
  project,
  onRevise,
  onGuard,
  onOpenRework,
}: {
  projectId: string;
  showImages: boolean;
  specification?: NativeSpec;
  results: DemoResult[];
  onChange: (results: DemoResult[]) => Promise<void>;
  readOnly?: boolean;
  modelSelector?: ReactNode;
  description?: string;
  onSavingChange?: (saving: boolean) => void;
  project?: NativeProject;
  onRevise?: (row: DemoResult, result: Record<string, unknown>, reason: string, key: string) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
  onOpenRework?: (executionId: string) => void;
}) {
  const { message } = App.useApp();
  const thresholdId = useId();
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const mounted = useRef(true);
  const savingListener = useRef(onSavingChange);
  savingListener.current = onSavingChange;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewSampleId, setPreviewSampleId] = useState<string>();
  const preview = results.find(
    (row) => row.sample.sampleId === previewSampleId && row.entityResult,
  );
  const isRelation = specification?.taskType === 'SEMI_STRUCTURED' ||
    results.some((row) => row.entityResult?.schemaVersion === 'semi-structured-relation-result@1.0.0');
  const [reason, setReason] = useState('');
  const [reviewDialog, setReviewDialog] = useState<'cancel' | 'rework'>();
  const [revision, setRevision] = useState<{ sampleId: string; editing: boolean }>();
  const revisionGuard = useRef<() => boolean>(() => true);
  const guardListener = useRef(onGuard);
  guardListener.current = onGuard;
  useEffect(() => {
    if (!revision?.editing) return;
    guardListener.current?.(() => !saveLock.current && revisionGuard.current());
    return () => guardListener.current?.(() => true);
  }, [revision?.editing]);
  const revisionAttempt = useRef<{ signature: string; key: string } | undefined>(undefined);
  const revisionRow = results.find((row) => row.sample.sampleId === revision?.sampleId);
  const canRevise = !!project && !!onRevise && !!specification &&
    specification.schemaVersion !== 'label-studio-v1' &&
    (showImages || ['energy-time-series', 'structured-entity-extraction', 'semi-structured-relation-annotation'].includes(specification.templateId || ''));
  const [lower, setLower] = useState('0.5');
  const [upper, setUpper] = useState('0.8');
  const acceptedCount = results.filter((row) => row.status === '已确认').length;
  const selectedResults = results.filter(
    (row) =>
      selectedIds.includes(row.sample.sampleId) &&
      row.reviewable &&
      (row.status === '待核查' || row.status === '已确认'),
  );
  const allPending = selectedResults.length > 0 && selectedResults.every((row) => row.status === '待核查');
  const allAccepted = selectedResults.length > 0 && selectedResults.every((row) => row.status === '已确认');
  const cancelling = reviewDialog === 'cancel';
  useEffect(() => {
    const eligible = new Set(results.filter((row) =>
      row.reviewable && (row.status === '待核查' || row.status === '已确认'),
    ).map((row) => row.sample.sampleId));
    setSelectedIds((ids) => {
      const next = ids.filter((id) => eligible.has(id));
      return next.length === ids.length ? ids : next;
    });
  }, [results]);
  const disabledReason = readOnly ? '当前项目只读或正在处理其他操作。' : saving ? '正在保存核查结果，请稍候。'
    : undefined;
  const pendingDisabled = disabledReason ?? (allPending ? undefined : '请只勾选待核查的样本。');
  const cancelDisabled = disabledReason ?? (allAccepted ? undefined : '请只勾选已确认的样本。');
  async function saveReview(status: '已确认' | '需重标' | '待核查', rows: DemoResult[]) {
    if (readOnly || saveLock.current || !rows.length || (status !== '已确认' && !reason.trim())) return;
    const ids = new Set(rows.map((row) => row.sample.sampleId));
    saveLock.current = true;
    savingListener.current?.(true);
    setSaving(true);
    try {
      await onChange(
        results.map((row) =>
          ids.has(row.sample.sampleId)
            ? {
                ...row,
                status,
                reason: status === '已确认' ? undefined : reason.trim(),
              }
            : row,
        ),
      );
      if (!mounted.current) return;
      setSelectedIds([]);
      setReason('');
      setReviewDialog(undefined);
    } catch (error) {
      if (mounted.current) message.error(describeLabelingError(error));
    } finally {
      saveLock.current = false;
      if (mounted.current) setSaving(false);
      savingListener.current?.(false);
    }
  }
  function bandOf(confidence: number | null): string {
    if (confidence == null) return '—';
    if (confidence >= Number(upper)) return '高';
    if (confidence >= Number(lower)) return '中';
    return '低';
  }
  async function saveRevision(result: Record<string, unknown>) {
    if (revisionRow?.status !== '待核查' || !onRevise || readOnly || saveLock.current)
      throw new Error('当前候选不可修改，请刷新后重试');
    const note = reason.trim();
    if (!note) throw new Error('请填写修订原因');
    const signature = JSON.stringify([revisionRow.resultId, revisionRow.reviewRevision, result, note]);
    if (revisionAttempt.current?.signature !== signature)
      revisionAttempt.current = { signature, key: operationKey() };
    saveLock.current = true;
    savingListener.current?.(true);
    setSaving(true);
    try {
      await onRevise(revisionRow, result, note, revisionAttempt.current.key);
      if (mounted.current) setRevision(undefined);
    } finally {
      saveLock.current = false;
      if (mounted.current) setSaving(false);
      savingListener.current?.(false);
    }
  }
  function closeRevision() {
    if (!saveLock.current && revisionGuard.current()) setRevision(undefined);
  }
  return (
    <Card
      className={`${ui.aiExecutionCard} ${ui.aiDemoResultsCard}`}
      title={<Space>候选结果核查{description && <HelpHint text={description} label="AI 核查说明" />}</Space>}
      extra={<Space wrap className={ui.aiReviewControls}>
        <span>模型结果</span>
        {modelSelector}
        <DisabledAction reason={pendingDisabled}><Button type="primary" disabled={!!pendingDisabled}
          loading={saving && !reviewDialog && !revision}
          onClick={() => void saveReview('已确认', selectedResults)}>确认</Button></DisabledAction>
        <DisabledAction reason={cancelDisabled}><Button disabled={!!cancelDisabled}
          onClick={() => { setReason(''); setReviewDialog('cancel'); }}>取消确认</Button></DisabledAction>
        <DisabledAction reason={pendingDisabled}><Button disabled={!!pendingDisabled}
          onClick={() => { setReason(''); setReviewDialog('rework'); }}>重标</Button></DisabledAction>
      </Space>}
    >
      <Table<DemoResult>
        rowKey={(row) => row.sample.sampleId}
        size="small"
        dataSource={results}
        pagination={{ pageSize: 8, showSizeChanger: false, hideOnSinglePage: false,
          showTotal: (total, range) => `已选 ${selectedResults.length} 个 · ${acceptedCount} 个已确认 · ${pageSummary(total, 8, range, '个样本')}` }}
        scroll={{ x: 700 }}
        rowSelection={{
          selectedRowKeys: selectedIds,
          onChange: (keys) => setSelectedIds(keys.map(String)),
          getCheckboxProps: (row) => ({
            disabled:
              readOnly || saving || !row.reviewable || (row.status !== '待核查' && row.status !== '已确认'),
          }),
        }}
        columns={[
          {
            title: '样本',
            render: (_, row) =>
              showImages ? (
                <ReviewImage projectId={projectId} sample={row.sample} />
              ) : row.entityResult ? (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0, maxWidth: '100%' }}
                  title={aiSampleName(row.sample)}
                  onClick={() => setPreviewSampleId(row.sample.sampleId)}
                >
                  <Typography.Text ellipsis>{aiSampleName(row.sample)}</Typography.Text>
                </Button>
              ) : (
                aiSampleName(row.sample)
              ),
            ellipsis: true,
          },
          {
            title: isRelation ? 'AI 候选关系' : 'AI 候选标签',
            dataIndex: 'label',
            render: (value: string, row) => (
              <Space direction="vertical" size={2}>
                {isRelation && row.entityResult?.relations.length ? (
                  formatAiRelationMentions(row.entityResult, row.sample.metadata.record, specification?.labels)
                    .map(({ id, text }) => <span key={id}>{text}</span>)
                ) : (
                  <strong className={ui.aiDemoLabel}>{value}</strong>
                )}
                {row.rationale && (
                  <details>
                    <summary>判断依据</summary>
                    <Typography.Text type="secondary">
                      {row.rationale}
                    </Typography.Text>
                  </details>
                )}
              </Space>
            ),
          },
          {
            title: '置信度',
            dataIndex: 'confidence',
            render: (value: number | null) =>
              value == null ? (
                '—'
              ) : (
                <span className={ui.aiDemoConfidence}>
                  {(value * 100).toFixed(1)}%
                </span>
              ),
          },
          {
            title: '置信度分档',
            render: (_, row) => {
              const band = bandOf(row.confidence);
              return band === '—' ? (
                band
              ) : (
                <Tag
                  color={
                    band === '高' ? 'green' : band === '中' ? 'gold' : 'orange'
                  }
                >
                  {band}
                </Tag>
              );
            },
          },
          {
            title: '核查状态',
            dataIndex: 'status',
            render: (value: DemoResult['status'], row) => {
              const reworkExecutionId = row.reworkExecutionId;
              if (value === '需重标' || reworkExecutionId) {
                const color = value === '已被新结果替代' ? 'green'
                  : value === '重标执行失败' ? 'red'
                    : value === '重标已取消' || value === '已采用其他候选' ? 'default' : 'orange';
                return (
                  <Space direction="vertical" size={2}>
                    <Tag color={color}>{value}</Tag>
                    {row.reason && (
                      <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>
                        {row.reason}
                      </Typography.Text>
                    )}
                    {reworkExecutionId && onOpenRework && (
                      <Button type="link" size="small" disabled={saving} onClick={() => onOpenRework(reworkExecutionId)}>
                        查看重标执行
                      </Button>
                    )}
                  </Space>
                );
              }
              return value === '已确认' ? (
                <Space wrap>
                  <Tag color="green">已确认</Tag>
                  {row.revisedResult && (
                    <Button type="link" size="small" disabled={saving}
                      onClick={() => setRevision({ sampleId: row.sample.sampleId, editing: false })}>
                      查看修订结果
                    </Button>
                  )}
                </Space>
              ) : value === '执行失败' ? (
                <Tag color="red">执行失败</Tag>
              ) : value === '已取消' || value === '已采用其他候选' ? (
                <Tag>{value}</Tag>
              ) : (
                <Space wrap>
                  <Tag color="blue">待核查</Tag>
                  {canRevise && row.reviewable && row.resultId && row.annotationResult && !readOnly && (
                    <Button type="link" size="small" disabled={saving} onClick={() => {
                      setReason('');
                      revisionAttempt.current = undefined;
                      setRevision({ sampleId: row.sample.sampleId, editing: true });
                    }}>修改</Button>
                  )}
                </Space>
              );
            },
          },
        ]}
      />
      <Modal open={!!reviewDialog}
        title={cancelling ? '取消所选样本的确认？' : '重标原因'}
        okText={cancelling ? '取消确认' : '确认重标'} cancelText="返回"
        confirmLoading={saving} closable={!saving} maskClosable={!saving}
        okButtonProps={{ disabled: readOnly || !reason.trim() || (cancelling ? !allAccepted : !allPending) }}
        cancelButtonProps={{ disabled: saving }}
        onCancel={() => { if (!saving) setReviewDialog(undefined); }}
        onOk={() => {
          if (cancelling && allAccepted) {
            void saveReview('待核查', selectedResults);
          } else if (reviewDialog === 'rework' && allPending) {
            void saveReview('需重标', selectedResults);
          }
        }}>
        {cancelling && <p>所选 {selectedResults.length} 个样本将恢复待核查。已固定的成果快照会保留。</p>}
        <Input.TextArea aria-label={cancelling ? '取消确认原因' : '重标原因'}
          placeholder={cancelling ? '请填写取消确认原因' : '请填写本次重标原因'} autoSize={{ minRows: 3, maxRows: 6 }}
          maxLength={300} showCount value={reason} disabled={saving}
          onChange={(event) => setReason(event.target.value)} />
      </Modal>
      {revision && revisionRow && project && specification && (
        <Modal open width={960}
          footer={revision.editing ? <Button disabled={saving} onClick={closeRevision}>取消修改</Button> : null}
          closable={!saving} maskClosable={false}
          title={revision.editing ? '修改 AI 候选' : '查看修订结果'}
          onCancel={closeRevision}>
          {revision.editing && (
            <Input.TextArea aria-label="修订原因" placeholder="请填写修订原因" rows={2}
              maxLength={500} showCount value={reason} disabled={saving}
              onChange={(event) => setReason(event.target.value)} />
          )}
          <ProjectSampleEditor
            key={revision.sampleId}
            project={project}
            version={specification}
            sampleId={revision.sampleId}
            result={revision.editing ? revisionRow.annotationResult : revisionRow.revisedResult}
            confirmRevision={revision.editing}
            onSave={revision.editing ? saveRevision : undefined}
            onGuard={(guard) => { revisionGuard.current = guard; }}
            compact
          />
        </Modal>
      )}
      {preview?.entityResult && (
        <Modal
          open
          title={aiSampleName(preview.sample)}
          footer={null}
          width={900}
          onCancel={() => setPreviewSampleId(undefined)}
        >
          <RecordDataEditor
            path={`/projects/${projectId}/samples/${preview.sample.sampleId}/data`}
            mode={isRelation ? 'relation' : 'entity'}
            result={preview.entityResult}
            resultSchemaId={preview.entityResult.schemaVersion}
            entityLabels={specification?.editorConfig?.entityLabels ?? specification?.labels}
            relationLabels={isRelation ? specification?.labels : undefined}
            readOnly
          />
        </Modal>
      )}
      <details>
        <summary>置信度分档阈值</summary>
        <Space wrap style={{ marginTop: 12 }}>
          <label htmlFor={`${thresholdId}-lower`}>
            低阈值{' '}
            <Input
              id={`${thresholdId}-lower`}
              aria-label="低置信度阈值"
              value={lower}
              onChange={(event) => setLower(event.target.value)}
              style={{ width: 90 }}
            />
          </label>
          <label htmlFor={`${thresholdId}-upper`}>
            高阈值{' '}
            <Input
              id={`${thresholdId}-upper`}
              aria-label="高置信度阈值"
              value={upper}
              onChange={(event) => setUpper(event.target.value)}
              style={{ width: 90 }}
            />
          </label>
          <Typography.Text type="secondary">
            阈值只改变本页分档显示，不会自动确认结果。
          </Typography.Text>
        </Space>
      </details>
    </Card>
  );
}
