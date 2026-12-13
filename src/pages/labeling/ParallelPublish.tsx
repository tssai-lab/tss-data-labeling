import { labelingDateTime as formatDisplayDateTime } from './presentation';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { completePagination, pageSummary, specVersionName } from './presentation';
import { DisabledAction, HelpHint } from './SpecSettingsUi';
import { usePublicationWizard } from './usePublicationWizard';
import { publicationApi, type GroupExecution, type PublicationReceipt as Receipt } from '@/services/publication';
import { publicationReference, type ReworkScope } from './publicationFlow';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  InputNumber,
  Popover,
  Select,
  Space,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  describeLabelingError,
  labelingJson,
  post,
} from '@/services/labeling';
import {
  type LiveAgent,
  type LiveExecution,
  type LiveResult,
  ownerApi,
} from '@/services/labelingOwner';
import {
  collectPages,
  type NativeProject,
  type NativeSample,
  type NativeSpec,
} from '@/services/nativeLabeling';
import ui from './workspaceUi.less';
import { getProjectSampleStatus } from './sampleReviewStatus.mjs';

type Props = {
  active?: boolean;
  recordId?: string;
  onRecordChange?: (record?: { groupId: string; versionNo: number }) => void;
  rework?: ReworkScope;
  onReturnToReview?: () => void;
  project: NativeProject;
  samples: NativeSample[];
  version?: NativeSpec;
  specVersions: NativeSpec[];
  reviews: any[];
  initialSelection?: string[];
  onVersionChange: (id: string) => void;
  refresh: () => void;
  onExecutions: (
    executions: {
      execution: GroupExecution;
      samples: NativeSample[];
      version: NativeSpec;
      model: string;
    }[],
  ) => void;
  onOpenExecution: (
    execution: LiveExecution,
    samples: NativeSample[],
    version: NativeSpec,
    model: string,
  ) => void;
};

function PackageDistributionTable({ counts, people }: { counts: number[]; people: number }) {
  return <Table
    size="small"
    rowKey="sequence"
    className={ui.packageDistributionTable}
    dataSource={counts.map((count, index) => ({ sequence: index + 1, count, people }))}
    pagination={{ pageSize: 3, showSizeChanger: false, hideOnSinglePage: true,
      showTotal: (total, range) => pageSummary(total, 3, range, '个任务包') }}
    columns={[
      { title: '任务包', dataIndex: 'sequence', render: (value) => `第 ${value} 包` },
      { title: '样本数', dataIndex: 'count' },
      { title: '标注人数', dataIndex: 'people' },
    ]}
  />;
}

export default function ParallelPublish({
  project,
  samples,
  version,
  specVersions,
  reviews,
  initialSelection,
  rework,
  onReturnToReview,
  recordId,
  active = true,
  onRecordChange,
  onVersionChange,
  refresh,
  onExecutions,
  onOpenExecution,
}: Props) {
  const {
    selected, setSelected, human, setHuman, ai, setAi, aiUseReference, setAiUseReference, reopen, setReopen,
    size, setSize, people, setPeople, instructions, setInstructions, chosenAgents, setChosenAgents,
    step, setStep, snapshot, setSnapshot, frozen, setFrozen, frozenAcceptedCount, setFrozenAcceptedCount,
    receipt, setReceipt, busy, error, setError, execute, attemptKey, returnTo,
  } = usePublicationWizard<Receipt>({ projectId: project.projectId, specVersionId: version?.specVersionId, initialSelection, rework });
  const [record, setRecord] = useState<Receipt>();
  const historyRequest = useRef(0);
  useEffect(() => () => { historyRequest.current += 1; }, [active]);
  const viewIdentity = JSON.stringify([project.projectId, active, recordId || null]);
  const currentView = useRef({ identity: viewIdentity, generation: 0 });
  if (currentView.current.identity !== viewIdentity) {
    currentView.current = { identity: viewIdentity, generation: currentView.current.generation + 1 };
  }
  const viewGeneration = currentView.current.generation;
  const isViewCurrent = () => active && currentView.current.generation === viewGeneration;
  async function readForView<T>(action: () => Promise<T>): Promise<T | undefined> {
    try { return await action(); }
    catch (reason) { if (isViewCurrent()) throw reason; return undefined; }
  }
  const shownReceipt = recordId ? (record?.publicationGroupId === recordId ? record : undefined) : receipt;
  const shownVersion = shownReceipt ? specVersions.find((item) => item.specVersionId === shownReceipt.specVersionId) : version;
  const shownSamples = recordId ? samples.filter((item) => record?.sampleIds?.includes(item.sampleId)) : samples.filter((item) => selected.includes(item.sampleId));
  const needsAiReference = !!rework && aiUseReference;
  const [query, setQuery] = useState(''), [status, setStatus] = useState('ALL'),
    [pageSize, setPageSize] = useState(5),
    [selectionPage, setSelectionPage] = useState(1);
  type ModelOption = Pick<
    LiveAgent,
    'agentId' | 'displayName' | 'modelVersion' | 'enabled'
  > & { connectionId?: string; supportsReference?: boolean };
  const [agents, setAgents] = useState<ModelOption[]>([]);
  const [history, setHistory] = useState<
    { publicationGroupId: string; specVersionId: string; createdAt: string }[]
  >([]);
  const returnToSelection = () => returnTo(0);
  const locked = !['DRAFT', 'OPEN'].includes(project.status);
  const [resultSpecs, setResultSpecs] = useState<Map<string, string[]> | null>(null);
  const [statusError, setStatusError] = useState(false);
  const versionIds = (project.specVersions || specVersions)
    .map((spec) => spec.specVersionId).join(',');
  useEffect(() => {
    const controller = new AbortController();
    const ids = versionIds ? versionIds.split(',') : [];
    setResultSpecs(null);
    setStatusError(false);
    void Promise.all(ids.map((id) => collectPages<{ sampleId: string; hasResult: boolean }>(
      `/projects/${project.projectId}/results?specVersionId=${encodeURIComponent(id)}`,
      controller.signal,
    ))).then((pages) => {
      if (controller.signal.aborted) return;
      const map = new Map<string, string[]>();
      pages.forEach((rows, index) => rows.filter((row) => row.hasResult).forEach((row) => {
        map.set(row.sampleId, [...(map.get(row.sampleId) || []), ids[index]]);
      }));
      setResultSpecs(map);
    }).catch(() => { if (!controller.signal.aborted) setStatusError(true); });
    return () => controller.abort();
  }, [project.projectId, versionIds, reviews]);
  const reviewMap = useMemo(() => new Map(samples.map((sample) => [
    sample.sampleId,
    statusError ? 'ERROR' : resultSpecs === null ? 'LOADING' : getProjectSampleStatus(
      resultSpecs.get(sample.sampleId) || [],
      reviews.filter((review) => review.sampleId === sample.sampleId),
    ),
  ])), [samples, reviews, resultSpecs, statusError]);
  const filtered = samples.filter(
    (sample) =>
      (!rework || rework.ids.includes(sample.sampleId)) &&
      [sample.metadata.displayName || '', sample.sourcePath].some((value) =>
        value.toLowerCase().includes(query.trim().toLowerCase()),
      ) &&
      (status === 'ALL' ||
        reviewMap.get(sample.sampleId) === status),
  );
  const eligible = filtered
    .filter((sample) => !['LOADING', 'ERROR'].includes(reviewMap.get(sample.sampleId) || 'LOADING')
      && (reopen || reviewMap.get(sample.sampleId) !== 'ACCEPTED'))
    .map((sample) => sample.sampleId);
  const selectedSet = new Set(selected),
    all = eligible.length > 0 && eligible.every((id) => selectedSet.has(id));
  const selectedSamples = selected
    .map((id) => samples.find((sample) => sample.sampleId === id))
    .filter((sample): sample is NativeSample => !!sample);
  const validSize = size !== null && Number.isInteger(size) && size >= 1 && size <= 1000;
  const validPeople = people !== null && Number.isInteger(people) && people >= 1 && people <= 10;
  const configurationError = !human && !ai ? '请至少选择人工标注或 AI 标注'
    : human && !validSize ? '每包样本数必须为 1～1000 的整数'
    : human && !validPeople ? '每包标注人数必须为 1～10 的整数'
    : ai && !chosenAgents.length ? '请至少选择一个 AI 模型' : '';
  const selectionDisabledReason = busy ? '正在处理操作，请稍候。' : locked ? '当前项目只读，无法发布任务。'
    : !version ? '请先保存标注规范。' : !selected.length ? '请先选择样本。'
    : selected.length > 10000 ? '一次最多发布 10000 个样本。' : !human && !ai ? '请至少选择人工标注或 AI 标注。' : undefined;
  const packageCounts = validSize ? Array.from(
    { length: Math.ceil(selected.length / size!) },
    (_, index) => Math.min(size!, selected.length - index * size!),
  ) : [];
  useEffect(() => {
    const controller = new AbortController();
    labelingJson<typeof history>(
      `/projects/${encodeURIComponent(project.projectId)}/publication-groups`,
      { signal: controller.signal },
    )
      .then(setHistory)
      .catch(() => {});
    return () => controller.abort();
  }, [project.projectId]);
  useEffect(() => {
    if (!ai) return;
    const controller = new AbortController();
    Promise.all([
      ownerApi.agents(controller.signal, project.taskType),
      labelingJson<{ connectionId: string; modelVersion: string; supportsReference?: boolean }[]>(
        '/model-connections',
        { signal: controller.signal },
      ),
    ])
      .then(([existing, connections]) => {
        if (controller.signal.aborted) return;
        const data: ModelOption[] = [
          ...existing.filter((agent) => agent.enabled),
          ...connections.map((connection) => ({
            ...connection,
            agentId: connection.connectionId,
            displayName: connection.modelVersion,
            enabled: true,
            // GitHub's model-connection contract does not declare reference support.
            // Only agents that explicitly advertise it may receive rework references.
            supportsReference: connection.supportsReference,
          })),
        ];
        setAgents(data);
        setChosenAgents((ids) =>
          ids.filter((id) =>
            data.some(
              (agent) =>
                agent.enabled &&
                (!needsAiReference || agent.supportsReference === true) &&
                agent.agentId === id,
            ),
          ),
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(describeLabelingError(e));
      });
    return () => controller.abort();
  }, [ai, project.taskType, project.templateId, project.templateVersion, version?.templateId, version?.templateVersion, rework, needsAiReference]);
  const freeze = () =>
    void execute(async (isCurrent) => {
      if (configurationError) throw new Error(configurationError);
      if (!version) return;
      const rows = await collectPages<LiveResult>(
        `/projects/${encodeURIComponent(project.projectId)}/results?specVersionId=${encodeURIComponent(version.specVersionId)}`,
      );
      if (!isCurrent()) return;
      const byId = new Map(rows.map((row) => [row.sampleId, row]));
      if (selected.some((id) => !byId.has(id)))
        throw new Error('部分样本已发生变化，请刷新后重新选择');
      const items = selected.map((sampleId) => {
        const row = byId.get(sampleId);
        if (!row) throw new Error('部分样本已发生变化，请刷新后重新选择');
        return {
          sampleId,
          resultId: null,
          reviewRevision: row.reviewRevision,
          ...(rework
            ? { reference: publicationReference(rework, sampleId) }
            : {}),
        };
      });
      const body = {
        purpose: 'PUBLISH' as const,
        intent: rework ? ('REWORK' as const) : ('PUBLISH' as const),
        specVersionId: version.specVersionId,
        items,
      };
      const signature = JSON.stringify([project.projectId, body]);
      const scope = await ownerApi.select(project.projectId, body, attemptKey('selection', signature));
      const fixed = await publicationApi.items(scope.selectionId);
      if (!isCurrent()) return;
      if (
        fixed.length !== selected.length ||
        fixed.some((item) => !selectedSet.has(item.sampleId))
      )
        throw new Error('固定范围与选择不一致，请重新选择');
      setFrozenAcceptedCount(
        selected.filter((id) => byId.get(id)?.reviewStatus === 'ACCEPTED')
          .length,
      );
      setFrozen(fixed);
      setSnapshot(scope);
      setStep(2);
    }, '固定发布范围');
  const publish = () =>
    void execute(async (isCurrent) => {
      if (configurationError) throw new Error(configurationError);
      if (!version || !snapshot) return;
      const connectionIds = ai
        ? chosenAgents.filter((id) =>
            agents.some((agent) => agent.connectionId === id),
          )
        : [];
      const body = {
        specVersionId: version.specVersionId,
        selectionId: snapshot.selectionId,
        intent: rework ? 'REWORK' : 'PUBLISH',
        ...(rework && ai ? { aiReferenceMode: needsAiReference ? 'SELECTED' : 'NONE' } : {}),
        human,
        packageSize: size,
        annotatorsPerSample: people,
        agentIds: ai
          ? chosenAgents.filter((id) => !connectionIds.includes(id))
          : [],
        ...(connectionIds.length ? { connectionIds } : {}),
        reopenAccepted: reopen,
        instructions,
      };
      const signature = JSON.stringify([project.projectId, body]);
      const result = await publicationApi.publish(project.projectId, body, attemptKey('publish', signature));
      if (!isCurrent()) return;
      setReceipt(result);
      setHistory((values) => [
        {
          publicationGroupId: result.publicationGroupId,
          specVersionId: result.specVersionId,
          createdAt: result.createdAt || new Date().toISOString(),
        },
        ...values,
      ]);
      onExecutions(
        result.executions.map((execution) => ({
          execution,
          samples: selectedSamples,
          version,
          model:
            execution.agentDisplayName ||
            agents.find((agent) => agent.agentId === execution.agentConfigId)
              ?.displayName ||
            execution.modelVersion,
        })),
      );
      setStep(3);
      refresh();
    }, '联合发布');
  const reload = () =>
    void execute(async (isCurrent) => {
      if (!shownReceipt) return;
      const value = await readForView(() => publicationApi.get(project.projectId, shownReceipt.publicationGroupId));
      if (!value || !isCurrent() || !isViewCurrent()) return;
      if (recordId) setRecord({ ...shownReceipt, ...value });
      else setReceipt({ ...shownReceipt, ...value });
      if (!shownVersion) return;
      onExecutions(
        value.executions.map((execution) => ({
          execution,
          samples: shownSamples,
          version: shownVersion,
          model:
            execution.agentDisplayName ||
            agents.find((agent) => agent.agentId === execution.agentConfigId)
              ?.displayName ||
            execution.modelVersion,
        })),
      );
    });
  const retry = (execution: GroupExecution) =>
    void execute(async (isCurrent) => {
      if (!shownReceipt || !shownVersion) return;
      const fingerprint = `${execution.executionId}:${execution.revision}`;
      await readForView(() => post(
        `/ai-executions/${encodeURIComponent(execution.executionId)}/retries`,
        { baseRevision: execution.revision },
        attemptKey('retry', fingerprint),
      ));
      if (!isCurrent() || !isViewCurrent()) return;
      const value = await readForView(() => publicationApi.get(project.projectId, shownReceipt.publicationGroupId));
      if (!value || !isCurrent() || !isViewCurrent()) return;
      if (recordId) setRecord({ ...shownReceipt, ...value });
      else setReceipt({ ...shownReceipt, ...value });
      if (!shownVersion) return;
      onExecutions(
        value.executions.map((item) => ({
          execution: item,
          samples: shownSamples,
          version: shownVersion,
          model:
            item.agentDisplayName ||
            agents.find((agent) => agent.agentId === item.agentConfigId)
              ?.displayName ||
            item.modelVersion,
        })),
      );
    });
  const openHistory = (groupId: string) =>
    void execute(async (isCurrent) => {
      if (!version || !active) return;
      const request = ++historyRequest.current;
      const value = await readForView(() => publicationApi.get(project.projectId, groupId));
      if (!value || !isCurrent() || !isViewCurrent() || request !== historyRequest.current) return;
      if (value.specVersionId !== version.specVersionId)
        throw new Error('请先选择该发布记录对应的规范版本');
      const modelList = agents;
      const fixedSamples = (value.sampleIds || [])
        .map((id) => samples.find((sample) => sample.sampleId === id))
        .filter((sample): sample is NativeSample => !!sample);
      setRecord(value);
      onRecordChange?.({ groupId, versionNo: version.versionNo });
      onExecutions(
        value.executions.map((execution) => ({
          execution,
          samples: fixedSamples,
          version,
          model:
            execution.agentDisplayName ||
            modelList.find((agent) => agent.agentId === execution.agentConfigId)
              ?.displayName ||
            execution.modelVersion,
        })),
      );
    });
  const names = new Map(
    agents.map((agent) => [agent.agentId, agent.displayName]),
  );
  return (
    <div className={ui.publishFlow}>
      {!recordId && <div className={ui.publishHeading}>
        <div className={ui.publicationTitle}>
          {rework && <Tooltip title="返回核查页面">
            <Button icon={<ArrowLeftOutlined />} aria-label="返回核查页面" disabled={busy || !onReturnToReview} onClick={onReturnToReview} />
          </Tooltip>}
          <h2>{rework ? '重标任务' : '发布任务与执行'}</h2>
          {rework && <HelpHint text="沿用来源规范，只能选择本次待修正样本。人工任务保留旧结果供参考，AI 默认重新推理。" label="重标任务说明" />}
        </div>
        <Steps
          size="small"
          current={Math.min(step, 2)}
          onChange={(target) => {
            if (busy || step === 3 || target >= step || target > 1) return;
            returnTo(target);
          }}
          items={[
            { title: '选择样本', disabled: busy || step === 3 },
            { title: '配置任务', disabled: busy || step < 1 || step === 3 },
            { title: '确认发布', disabled: busy || step < 2 || step === 3 },
          ]}
        />
      </div>}
      {error && <Alert type="error" showIcon message={error} />}
      {!recordId && step === 0 && (
        <Card>
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {!version && <Alert type="warning" message="请先保存标注设置" />}
            <Space wrap>
              <span>本轮规范</span>
              <Select
                aria-label="选择本轮规范"
                value={version?.specVersionId}
                disabled={!specVersions.length || !!rework}
                onChange={onVersionChange}
                options={specVersions.map((item) => ({
                  value: item.specVersionId,
                  label: specVersionName(item.versionNo),
                }))}
              />
              <Checkbox
                checked={human}
                onChange={(e) => setHuman(e.target.checked)}
              >
                人工标注
              </Checkbox>
              <Checkbox checked={ai} onChange={(e) => setAi(e.target.checked)}>
                AI 预标注
              </Checkbox>
              <Checkbox
                checked={reopen}
                onChange={(e) => {
                  setReopen(e.target.checked);
                  if (!e.target.checked)
                    setSelected((ids) =>
                      ids.filter((id) => reviewMap.get(id) !== 'ACCEPTED'),
                    );
                }}
              >
                重新处理已确认样本
              </Checkbox>
            </Space>
            <div className={ui.publicationSearchRow}>
              <Select
                disabled={busy || !!rework || !version || !history.some((item) => item.specVersionId === version.specVersionId)}
                className={ui.publicationHistorySelect}
                aria-label={`查看${specVersionName(version?.versionNo)}规范记录`}
                placeholder={`查看${specVersionName(version?.versionNo)}规范记录`}
                value={undefined}
                onChange={openHistory}
                options={history.filter((item) => item.specVersionId === version?.specVersionId)
                  .map((item) => ({ value: item.publicationGroupId, label: `${specVersionName(version?.versionNo)} · ${formatDisplayDateTime(item.createdAt)}` }))}
              />
              <label className={ui.publicationSearchField}>
                <span>搜索：</span>
                <Input.Search
                  aria-label="搜索样本名称或来源"
                  placeholder="搜索样本名称或来源"
                  allowClear
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setSelectionPage(1); }}
                  onSearch={(value) => { setQuery(value); setSelectionPage(1); }}
                />
              </label>

            </div>
            {selected.length > 10000 && (
              <Alert
                type="warning"
                showIcon
                message="一次最多发布 10000 个样本，请减少选择"
              />
            )}
            <Table<NativeSample>
              size="small"
              rowKey="sampleId"
              dataSource={filtered}
              scroll={{ x: 600 }}
              onChange={(pagination, filters, _sorter, extra) => {
                setStatus(String(filters.reviewStatus?.[0] || 'ALL'));
                setSelectionPage(extra.action === 'filter' ? 1 : pagination.current || 1);
              }}
              pagination={{
                current: selectionPage,
                pageSize,
                showSizeChanger: true,
                pageSizeOptions: [5, 10, 20, 50],
                onShowSizeChange: (_, value) => { setPageSize(value); setSelectionPage(1); },
                hideOnSinglePage: false,
                showTotal: (total, range) => `已选 ${selected.length} 个 · ${pageSummary(total, pageSize, range, '个样本')}`,
              }}
              rowSelection={{
                hideSelectAll: true,
                selectedRowKeys: selected,
                preserveSelectedRowKeys: true,
                columnTitle: (
                  <Checkbox
                    aria-label="全选筛选结果"
                    checked={all}
                    indeterminate={
                      !all && eligible.some((id) => selectedSet.has(id))
                    }
                    disabled={locked || !eligible.length}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...new Set([...selected, ...eligible])]
                          : selected.filter((id) => !eligible.includes(id)),
                      )
                    }
                  />
                ),
                onChange: (ids) => setSelected(ids.map(String)),
                getCheckboxProps: (item) => ({
                  disabled:
                    locked ||
                    ['LOADING', 'ERROR'].includes(reviewMap.get(item.sampleId) || 'LOADING') ||
                    (!reopen && reviewMap.get(item.sampleId) === 'ACCEPTED'),
                }),
              }}
              columns={[
                {
                  title: '样本',
                  render: (_, row) =>
                    row.metadata.displayName || row.sourcePath,
                },
                { title: '来源', render: (_, row) => row.sourcePath || '—' },
                {
                  title: '审核状态',
                  key: 'reviewStatus',
                  filterMultiple: false,
                  filteredValue: status === 'ALL' ? null : [status],
                  filters: [
                    { value: 'NOT_ANNOTATED', text: '未标注' },
                    { value: 'UNREVIEWED', text: '待核查' },
                    { value: 'NEEDS_REVISION', text: '需重标' },
                    { value: 'ACCEPTED', text: '已确认' },
                  ],
                  render: (_, row) =>
                    (
                      ({
                        ACCEPTED: '已确认',
                        NEEDS_REVISION: '需重标',
                        UNREVIEWED: '待核查',
                        NOT_ANNOTATED: '未标注',
                        LOADING: '读取中',
                        ERROR: '读取失败',
                      }) as Record<string, string>
                    )[reviewMap.get(row.sampleId) || ''] || '读取中',
                },
              ]}
            />
            <div className={ui.publishActions}>
              <DisabledAction reason={selectionDisabledReason}><Button
                type="primary"
                disabled={!!selectionDisabledReason}
                onClick={() => returnTo(1)}
              >
                下一步：配置任务
              </Button></DisabledAction>
            </div>
          </Space>
        </Card>
      )}
      {!recordId && step === 1 && (
        <>
          <Card className={ui.taskConfigurationPanel} title="任务配置" extra={<Tag color="blue">总样本数：{selected.length}</Tag>}>
          <div className={`${ui.publishConfig} ${human && ai ? ui.taskConfigurationMixed : ui.taskConfigurationSingle}`}>
            {human && (
              <Card className={ui.taskConfigurationSection} type="inner" title="人工标注">
                <div className={ui.humanPackageControls}>
                  <label htmlFor="publish-package-size">
                    每包样本数{' '}
                    <InputNumber
                      id="publish-package-size"
                      min={1}
                      max={1000}
                      precision={0}
                      value={size}
                      changeOnBlur={false}
                      status={validSize ? undefined : 'error'}
                      onChange={setSize}
                      onInput={(text) => setSize(text.trim() ? Number(text) : null)}
                    />
                  </label>
                  <label htmlFor="publish-annotator-count">
                    每包标注人数{' '}
                    <InputNumber
                      id="publish-annotator-count"
                      min={1}
                      max={10}
                      precision={0}
                      value={people}
                      changeOnBlur={false}
                      status={validPeople ? undefined : 'error'}
                      onChange={setPeople}
                      onInput={(text) => setPeople(text.trim() ? Number(text) : null)}
                    />
                  </label>

                </div>
                <Table
                  className={ui.publicationAllocationTable}
                  size="small"
                  rowKey="number"
                  pagination={{
                    pageSize: 3,
                    showSizeChanger: false,
                    hideOnSinglePage: false,
                    showTotal: (total, range) => `${pageSummary(total, 3, range, '包')} · ${selected.length} 个样本`,
                  }}
                  dataSource={packageCounts.map((count, index) => ({ number: index + 1, count }))}
                  columns={[
                    { title: '包号', dataIndex: 'number' },
                    { title: '个数', dataIndex: 'count' },
                  ]}
                />
              </Card>
            )}
            {ai && (
              <Card className={ui.taskConfigurationSection} type="inner" title="AI 预标注" extra={`已选 ${chosenAgents.length} 个`}>
                {rework && (
                  <div style={{ marginBottom: 12 }}>
                    <Checkbox checked={aiUseReference} disabled={busy} onChange={(event) => setAiUseReference(event.target.checked)}>
                      AI 参考上一轮结果
                    </Checkbox>
                  </div>
                )}
                <Table<ModelOption>
                  rowKey="agentId"
                  size="small"
                  pagination={false}
                  dataSource={agents}
                  rowSelection={{
                    selectedRowKeys: chosenAgents,
                    onChange: (keys) => setChosenAgents(keys.map(String)),
                    getCheckboxProps: (row) => ({ disabled: needsAiReference && row.supportsReference !== true }),
                  }}
                  columns={[
                    { title: '模型', dataIndex: 'displayName' },
                    {
                      title: '模型版本',
                      render: (_, row) =>
                        row.connectionId ? null : row.modelVersion,
                    },
                    {
                      title: '状态',
                      render: (_, row) => needsAiReference && row.supportsReference !== true ? <Tag>{row.supportsReference === false ? '不支持参考结果' : '未声明参考能力'}</Tag> : <Tag color="green">可选</Tag>,
                    },
                  ]}
                  locale={{ emptyText: '暂无已启用的模型' }}
                />
                <Input.TextArea
                  style={{ marginTop: 12 }}
                  value={instructions}
                  maxLength={500}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="任务说明（选填）"
                />
              </Card>
            )}
          </div>

          <div className={ui.publishActions} style={{ marginTop: 16 }}>
            {configurationError && <Typography.Text type="danger" role="alert">{configurationError}</Typography.Text>}
            <Button onClick={() => returnTo(0)}>返回选样</Button>
            <DisabledAction reason={busy ? '正在处理操作，请稍候。' : locked ? '当前项目只读，无法发布任务。' : configurationError || undefined}><Button
              type="primary"
              loading={busy}
              disabled={busy || locked || !!configurationError}
              onClick={freeze}
            >
              下一步：确认发布
            </Button></DisabledAction>
          </div>
          </Card>
        </>
      )}
      {!recordId && step === 2 && snapshot && (
        <Card title="发布预览" extra={<Tag color="blue">{specVersionName(version?.versionNo)}</Tag>}>
          <Table
            size="small"
            rowKey="key"
            scroll={{ x: 600 }}
            pagination={completePagination(3, '项任务来源')}
            dataSource={[
              ...(human ? [{ key: 'human', source: '人工标注', sampleCount: frozen.length, content: `${packageCounts.length} 个任务包` }] : []),
              ...(ai ? chosenAgents.map((id) => ({ key: id, source: names.get(id) || id, sampleCount: frozen.length, content: '1 个 AI 批次' })) : []),
            ]}
            columns={[
              { title: '任务来源', dataIndex: 'source' },
              { title: '样本数', dataIndex: 'sampleCount', width: 130 },
              { title: '发布内容', dataIndex: 'content', render: (value, row) => row.key === 'human' ? (
                <Popover title="任务包分配" trigger={['hover', 'focus', 'click']} content={<PackageDistributionTable counts={packageCounts} people={people ?? 0} />}>
                  <Button type="link" className={ui.packageCountTrigger} aria-label={`${value}，查看分配`}>{value}</Button>
                </Popover>
              ) : value },
            ]}
          />
          {frozenAcceptedCount > 0 && <Alert
            style={{ marginTop: 14 }}
            type="warning"
            showIcon
            message={`包含 ${frozenAcceptedCount} 个已确认样本，发布后将取消其确认状态`}
          />}
          <div className={ui.publishActions} style={{ marginTop: 16 }}>
            <Button disabled={busy} onClick={() => returnTo(1)}>返回修改</Button>
            <DisabledAction reason={busy ? '正在发布任务，请稍候。' : locked ? '当前项目只读，无法发布任务。' : configurationError || undefined}><Button type="primary" loading={busy} disabled={busy || locked || !!configurationError} onClick={publish}>确认发布</Button></DisabledAction>
          </div>
        </Card>
      )}
      {(recordId || step === 3) && shownReceipt && (
        <>
          <Card
            title={<Space wrap>
              <span>{recordId ? '规范记录' : '本轮任务'}</span>
              <Tooltip title={`${shownReceipt.sampleCount} 个样本 · ${specVersionName(shownVersion?.versionNo)} · ${shownReceipt.humanPlan ? '人工标注' : ''}${shownReceipt.humanPlan && shownReceipt.executions.length ? '、' : ''}${shownReceipt.executions.length ? 'AI 预标注' : ''}`}>
                <Tag tabIndex={0} color="blue" className={ui.publicationStatus}>任务已发布</Tag>
              </Tooltip>
            </Space>}
            extra={
              <Space>
                <Button onClick={reload} loading={busy}>
                  刷新状态
                </Button>
                {!recordId && <Button
                  onClick={() => {
                    setReceipt(undefined);
                    setSnapshot(undefined);
                    setSelected([]);
                    setStep(0);
                  }}
                >
                  发布新任务
                </Button>}
              </Space>
            }
          >
            <Space direction="vertical" style={{ width: '100%' }}>
              {recordId && <dl className={ui.publicationRecordMeta}>
                <div><dt>规范版本</dt><dd>{specVersionName(shownVersion?.versionNo)}</dd></div>
                <div><dt>提交时间</dt><dd>{formatDisplayDateTime(shownReceipt.createdAt || history.find((item) => item.publicationGroupId === recordId)?.createdAt)}</dd></div>
                <div><dt>发布人</dt><dd>{shownReceipt.createdByName || '发布人未获取'}</dd></div>
                <div><dt>样本数</dt><dd>{shownReceipt.sampleCount}</dd></div>
                <div><dt>发布类型</dt><dd>{shownReceipt.intent === 'REWORK' ? '重标任务' : '发布任务'}</dd></div>
                <div><dt>发布编号</dt><dd>{shownReceipt.publicationGroupId}</dd></div>
              </dl>}
              {shownReceipt.humanPlan && (
                <div className={ui.publicationPackages}>
                  <div className={ui.publicationPackageSummary}>
                    <Typography.Text strong>人工标注</Typography.Text>
                    <span>{shownReceipt.humanPlan.packages.length} 个任务包</span>
                    <Tag>{shownReceipt.humanStatus || '已发布'}</Tag>
                  </div>
                  <Table
                      rowKey="packageId"
                      size="small"
                      pagination={completePagination(10, '个任务包')}
                      scroll={{ x: 600 }}
                      dataSource={shownReceipt.humanPlan.packages.map((item, index) => ({ ...item, sequence: index + 1 }))}
                      columns={[
                        { title: '任务包', dataIndex: 'sequence', width: 120, render: (value) => `第 ${value} 包` },
                        { title: '样本数', dataIndex: 'sampleCount', width: 100 },
                        { title: '任务包编号', dataIndex: 'packageId', ellipsis: true },
                      ]}
                  />
                </div>
              )}
              {!!shownReceipt.executions.length && <Table<GroupExecution>
                rowKey="executionId"
                size="small"
                pagination={completePagination(10, '个模型')}
                scroll={{ x: 680 }}
                dataSource={shownReceipt.executions}
                columns={[
                  { title: 'AI 模型', render: (_, execution) => execution.agentDisplayName || names.get(execution.agentConfigId) || execution.modelVersion },
                  { title: '执行状态', width: 130, render: (_, execution) => (
                    <Tooltip title={`共 ${execution.sampleCount} 个样本，成功 ${execution.successCount} 个，失败 ${execution.failedCount} 个，待处理 ${execution.pendingCount} 个，取消 ${execution.cancelledCount} 个。`}>
                      <Tag tabIndex={0}>{({ QUEUED: '排队中', RUNNING: '执行中', SUCCEEDED: '已完成', PARTIAL: '部分完成', FAILED: '失败', CANCELLED: '已取消' } as Record<string, string>)[execution.status] || execution.status}</Tag>
                    </Tooltip>
                  ) },
                  { title: '操作', width: 340, render: (_, execution) => <Space wrap>
                    <DisabledAction reason={!shownVersion ? '规范版本未获取，暂时无法打开该执行。' : undefined}>
                      <Button disabled={!shownVersion || busy} onClick={() => shownVersion && onOpenExecution(execution, shownSamples, shownVersion, execution.agentDisplayName || names.get(execution.agentConfigId) || execution.modelVersion)}>查看进度与结果</Button>
                    </DisabledAction>
                    {['PARTIAL', 'FAILED', 'CANCELLED'].includes(execution.status) && <DisabledAction reason={!shownVersion ? '规范版本未获取，暂时无法重试。' : busy ? '正在处理操作，请稍候。' : undefined}><Button disabled={busy || !shownVersion} onClick={() => retry(execution)}>重试失败样本</Button></DisabledAction>}
                  </Space> },
                ]}
              />}

            </Space>
          </Card>
        </>
      )}
    </div>
  );
}
