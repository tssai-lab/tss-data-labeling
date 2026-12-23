import { pageSummary } from './presentation';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Drawer,
  Form,
  Image,
  Input,
  Select,
  Space,
  Spin,
  Table,
  Typography,
} from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { imageImportAdapter } from '@/services/archiveImport.mjs';
import {
  describeLabelingError,
  labelingBlob,
  labelingJson,
  operationKey,
  post,
  sampleBlob,
} from '@/services/labeling';
import {
  categoryOf,
  collectPages,
  type CsvTimeSeriesMapping,
  type CsvTimeSeriesMappingState,
  type InputResource,
  type NativeProject,
  type NativeSample,
  type NativeSpec,
} from '@/services/nativeLabeling';
import ArchiveImportPanel from './ArchiveImportPanel';
import styles from './index.less';
import ProjectSampleEditor from './ProjectSampleEditor';
import SampleQuotaHint from './SampleQuotaHint';
import LoadingFeedback from './LoadingFeedback';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import { labelingDateTime as formatDisplayDateTime } from './presentation';
import { getProjectSampleStatus } from './sampleReviewStatus.mjs';

type RawInputPreview = {
  task?: { id: string; data: Record<string, unknown> };
  resources?: {
    field: string;
    resourceId: string;
    url: string;
    mediaType: string;
  }[];
  sourcePath: string;
  displayName?: string;
  rawData?: unknown;
  record?: unknown;
  series?: unknown;
  source?: { sourceTaskId?: string };
};

const recordSourceCollator = new Intl.Collator('zh-CN', { numeric: true });

function compareRecordSourceOrder(left: InputResource, right: InputResource): number {
  const sourceOrder = recordSourceCollator.compare(
    left.metadata.sourcePath || left.sourcePath,
    right.metadata.sourcePath || right.sourcePath,
  );
  if (sourceOrder) return sourceOrder;
  // 同一文件的解析记录在前，原始文件在最后，仅作来源追溯。
  const originalOrder = Number(left.metadata.inputFormat === 'original-record-file-v1')
    - Number(right.metadata.inputFormat === 'original-record-file-v1');
  if (originalOrder) return originalOrder;
  const sheetOrder = recordSourceCollator.compare(left.metadata.sheet || '', right.metadata.sheet || '');
  if (sheetOrder) return sheetOrder;
  const rowNumber = (resource: InputResource): number => {
    const value = resource.metadata.sourceRow;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value : Number.POSITIVE_INFINITY;
  };
  const leftRow = rowNumber(left);
  const rightRow = rowNumber(right);
  if (leftRow < rightRow) return -1;
  if (leftRow > rightRow) return 1;
  // 缺少行号或同名文件重复导入时，仍使用固定的次序，避免刷新后跳动。
  return recordSourceCollator.compare(left.batchId, right.batchId)
    || recordSourceCollator.compare(left.sourcePath, right.sourcePath)
    || recordSourceCollator.compare(left.resourceId, right.resourceId);
}

function formatPreviewTime(value?: number): string {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime())
    ? '—'
    : formatDisplayDateTime(date.toISOString());
}

function RawSamplePreview({
  projectId,
  sampleId,
  taskType,
}: {
  projectId: string;
  sampleId: string;
  taskType: string;
}) {
  const [preview, setPreview] = useState<RawInputPreview>();
  const [images, setImages] = useState<{ field: string; url: string }[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const objectUrls: string[] = [];
    setLoading(true);
    setError('');
    setPreview(undefined);
    setImages([]);
    if (['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(taskType)) {
      void sampleBlob(projectId, sampleId, controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          objectUrls.push(url);
          setImages([{ field: 'image', url }]);
          setPreview({ sourcePath: sampleId });
        })
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) setError(describeLabelingError(reason));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
      return () => {
        controller.abort();
        objectUrls.forEach(URL.revokeObjectURL);
      };
    }
    const usesPluginInput = ['TIME_SERIES', 'TIMESERIES_ANNOTATION', 'STRUCTURED', 'SEMI_STRUCTURED'].includes(taskType);
    const inputPath = usesPluginInput
      ? `/projects/${projectId}/samples/${sampleId}/data`
      : `/projects/${projectId}/samples/${sampleId}/native-input`;
    void labelingJson<RawInputPreview>(inputPath, { signal: controller.signal })
      .then(async (data) => {
        if (usesPluginInput) {
          setPreview({
            ...data,
            sourcePath: data.sourcePath || data.source?.sourceTaskId || sampleId,
            rawData: data.record ?? data.series ?? data.task?.data ?? data,
          });
          return;
        }
        const imageResources = (data.resources || []).filter((resource) =>
          resource.mediaType.startsWith('image/'),
        );
        const loadedImages = await Promise.all(
          imageResources.map(async (resource) => {
            const blob = await labelingBlob(
              resource.url.replace('/api/labeling/v1', ''),
              controller.signal,
            );
            const url = URL.createObjectURL(blob);
            objectUrls.push(url);
            return { field: resource.field, url };
          }),
        );
        if (controller.signal.aborted) return;
        setPreview({ ...data, rawData: data.task?.data || {} });
        setImages(loadedImages);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(describeLabelingError(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      objectUrls.forEach(URL.revokeObjectURL);
    };
  }, [projectId, sampleId, taskType]);

  if (error) return <Alert type="error" showIcon message={error} />;
  if (loading || !preview)
    return (
      <Spin tip="正在读取原始样本">
        <div style={{ minHeight: 120 }} />
      </Spin>
    );

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message="这是原始数据预览。保存标注规范后，才能选择样本并发布标注任务。"
      />
      <Typography.Text type="secondary">
        {preview.displayName || preview.sourcePath}
      </Typography.Text>
      {images.map((image) => (
        <div key={`${image.field}:${image.url}`}>
          <Typography.Text strong>{image.field}</Typography.Text>
          <div style={{ marginTop: 8 }}>
            <Image
              src={image.url}
              alt={image.field}
              style={{ maxHeight: 520 }}
            />
          </div>
        </div>
      ))}
      <Typography.Title level={5}>原始样本数据</Typography.Title>
      <pre style={{ maxHeight: 520, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
        {JSON.stringify(preview.rawData ?? preview.task?.data ?? {}, null, 2)}
      </pre>
      {(preview.resources || []).some(
        (resource) => !resource.mediaType.startsWith('image/'),
      ) && (
        <Typography.Text type="secondary">
          此样本还引用了{' '}
          {
            (preview.resources || []).filter(
              (resource) => !resource.mediaType.startsWith('image/'),
            ).length
          }{' '}
          个数据文件；字段和文件信息已包含在上方原始数据中。
        </Typography.Text>
      )}
    </Space>
  );
}

export default function NativeDataPreparation({
  project,
  samples,
  resources,
  loadingProgress,
  refresh,
  onMappingComplete,
  run,
  busy,
  onGuard,
  version,
  reviews = [],
}: {
  version?: NativeSpec;
  reviews?: { sampleId: string; specVersionId: string; status: string }[];
  project: NativeProject;
  samples: NativeSample[];
  resources: InputResource[];
  loadingProgress?: { samples: number; resources: number };
  refresh: () => void;
  onMappingComplete: () => void;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
  onGuard?: (guard: () => boolean) => void;
}) {
  const adapter = useMemo(
    () => imageImportAdapter(project.projectId, labelingJson),
    [project.projectId],
  );
  const [resourceId, setResourceId] = useState(''),
    [time, setTime] = useState(''),
    [channels, setChannels] = useState<string[]>([]),
    [groups, setGroups] = useState<string[]>([]),
    [timeType, setTimeType] = useState<'number' | 'timestamp'>('number'),
    [zone, setZone] = useState('Asia/Shanghai'),
    [field, setField] = useState('series'),
    [unit, setUnit] = useState('');
  const [importOpen, setImportOpen] = useState(!samples.length),
    [query, setQuery] = useState(''),
    [previewId, setPreviewId] = useState('');
  const [previewExpanded, setPreviewExpanded] = useState(true);
  const [status, setStatus] = useState('ALL');
  const activeVersion = version || project.specVersions[0];
  const reviewsBySample = useMemo(() => {
    const grouped = new Map<
      string,
      { specVersionId: string; status: string }[]
    >();
    reviews.forEach((row) => {
      const sampleReviews = grouped.get(row.sampleId) || [];
      sampleReviews.push({
        specVersionId: row.specVersionId,
        status: row.status,
      });
      grouped.set(row.sampleId, sampleReviews);
    });
    return grouped;
  }, [reviews]);
  const [resultSpecsBySample, setResultSpecsBySample] = useState<Map<
    string,
    Set<string>
  > | null>(null);
  const [resultStatusError, setResultStatusError] = useState(false);
  const specVersionIds = project.specVersions
    .map((spec) => spec.specVersionId)
    .join(',');
  useEffect(() => {
    const controller = new AbortController();
    setResultStatusError(false);
    const versionIds = specVersionIds ? specVersionIds.split(',') : [];
    if (!versionIds.length) {
      setResultSpecsBySample(new Map());
      return () => controller.abort();
    }
    setResultSpecsBySample(null);
    void Promise.all(
      versionIds.map((specVersionId) =>
        collectPages<{
          sampleId: string;
          hasResult: boolean;
        }>(
          `/projects/${
            project.projectId
          }/results?specVersionId=${encodeURIComponent(specVersionId)}`,
          controller.signal,
        ),
      ),
    )
      .then((pages) => {
        if (!controller.signal.aborted) {
          const resultSpecs = new Map<string, Set<string>>();
          pages.forEach((rows, index) => {
            rows.forEach((row) => {
              if (!row.hasResult) return;
              const versions =
                resultSpecs.get(row.sampleId) || new Set<string>();
              versions.add(versionIds[index]);
              resultSpecs.set(row.sampleId, versions);
            });
          });
          setResultSpecsBySample(resultSpecs);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setResultStatusError(true);
      });
    return () => controller.abort();
  }, [project.projectId, specVersionIds, reviews]);
  const reviewState = (
    id: string,
  ):
    | 'ACCEPTED'
    | 'NEEDS_REVISION'
    | 'UNREVIEWED'
    | 'NOT_ANNOTATED'
    | 'LOADING'
    | 'ERROR' => {
    if (resultStatusError) return 'ERROR';
    if (resultSpecsBySample === null) return 'LOADING';
    const resultSpecs = resultSpecsBySample.get(id) || new Set<string>();
    return getProjectSampleStatus(
      Array.from(resultSpecs),
      reviewsBySample.get(id) || [],
    );
  };
  const visibleSamples = samples.filter(
    (row) =>
      `${row.metadata.displayName || ''} ${row.sourcePath}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (status === 'ALL' || reviewState(row.sampleId) === status),
  );
  const previewIndex = visibleSamples.findIndex(
    (row) => row.sampleId === previewId,
  );
  const previousCount = useRef(samples.length);
  useEffect(() => {
    if (previousCount.current === 0 && samples.length > 0) setImportOpen(false);
    previousCount.current = samples.length;
  }, [samples.length]);
  const [selectedResources, setSelectedResources] = useState<React.Key[]>([]);
  const [samplePageSize, setSamplePageSize] = useState(20);
  const [resourcePageSize, setResourcePageSize] = useState(20);
  const [sampleGeneration, setSampleGeneration] = useState<{
    created: number;
    skipped: number;
  } | null>(null);
  const [curvePreviewCount, setCurvePreviewCount] = useState<number | null>(null);
  const [csvMappingError, setCsvMappingError] = useState('');
  const [csvMappings, setCsvMappings] = useState<Record<string, CsvTimeSeriesMappingState>>({});
  const resourceSnapshot = useMemo(
    () =>
      JSON.stringify(
        resources
          .map((row) => ({
            resourceId: row.resourceId,
            contentSha256: row.contentSha256,
            columns: row.metadata.columns || row.metadata.inputFields || [],
            rowCount: row.metadata.rowCount || 0,
            previewRows: row.metadata.previewRows || [],
          }))
          .sort((a, b) => a.resourceId.localeCompare(b.resourceId)),
      ),
    [resources],
  );
  const [confirmedResourceSnapshot, setConfirmedResourceSnapshot] =
    useState('');
  const parseConfirmed =
    Boolean(resourceSnapshot) && confirmedResourceSnapshot === resourceSnapshot;
  const totalParsedRows = resources.reduce(
    (total, row) => total + (row.metadata.rowCount || 0),
    0,
  );
  const parsedFields = Array.from(
    new Set(
      resources.flatMap(
        (row) => row.metadata.columns || row.metadata.inputFields ||
          (row.metadata.record && typeof row.metadata.record === 'object' ? Object.keys(row.metadata.record) : []),
      ),
    ),
  );
  const imageResources = resources.filter((row) =>
    row.mediaType.startsWith('image/'),
  );
  const imageResourceCount = imageResources.length;
  const csvResources = resources.filter((row) => row.mediaType === 'text/csv');
  const hasCsvResources = csvResources.length > 0;
  const csvRows = csvResources.reduce(
    (total, resource) => total + (resource.metadata.rowCount || 0),
    0,
  );
  const csvColumns = Array.from(new Set(
    csvResources.flatMap((resource) => resource.metadata.columns || []),
  ));
  const isImagePlugin =
    ['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(project.taskType) ||
    (activeVersion?.editorConfig.templateId || project.templateId) ===
      'image-classification';
  const isTimeSeriesPlugin = categoryOf(project) === 'Time Series Analysis';
  const energyOnlyTimeSeries = isTimeSeriesPlugin;
  const isRecordPlugin = ['STRUCTURED', 'SEMI_STRUCTURED'].includes(project.taskType);
  const recordInputFormat = project.taskType === 'STRUCTURED'
    ? 'structured-record-input-v1'
    : 'semi-structured-document-input-v1';
  const recordResources = isRecordPlugin
    ? resources.filter((row) => row.metadata.inputFormat === recordInputFormat)
    : [];
  const originalRecordResources = resources.filter((row) => row.metadata.inputFormat === 'original-record-file-v1');
  const timeSeriesResources = resources.filter(
    (row) => row.metadata.inputFormat === 'energy-time-series-input-v1'
      && (!energyOnlyTimeSeries || (row.metadata.datasetVersion && row.metadata.sourceTaskId)),
  );
  const orderedRecordResources = useMemo(
    () => isRecordPlugin ? [...resources].sort(compareRecordSourceOrder) : resources,
    [isRecordPlugin, resources],
  );
  const visibleResources = energyOnlyTimeSeries ? timeSeriesResources : orderedRecordResources;
  const csvMappingFor = (resource: InputResource): CsvTimeSeriesMappingState | undefined => {
    const saved = csvMappings[resource.resourceId] || resource.metadata.csvMapping;
    return saved && resource.contentSha256 && saved.sourceSha256 !== resource.contentSha256 ? undefined : saved;
  };
  const curvesById = new Map(timeSeriesResources.map((resource) => [resource.resourceId, resource]));
  const csvCurveIds = new Map((energyOnlyTimeSeries ? [] : csvResources).map((resource) => [
    resource.resourceId,
    (csvMappingFor(resource)?.previewResourceIds || []).filter((id) => curvesById.get(id)?.batchId === resource.batchId),
  ]));
  const totalTimePoints = timeSeriesResources.reduce(
    (total, resource) => total + (resource.metadata.pointCount || 0),
    0,
  );
  const selectableResources = isRecordPlugin ? recordResources : isTimeSeriesPlugin
    ? timeSeriesResources
    : imageResources;
  const selectableResourceIds = new Set(selectableResources.map((row) => row.resourceId));
  const selectedResourceSet = new Set(selectedResources.map(String));
  const selectedImportResources = selectableResources.filter((row) =>
    selectedResourceSet.has(row.resourceId),
  );
  const displayedSelectedResourceIds = isTimeSeriesPlugin ? [
    ...selectedResources,
    ...csvResources.filter((resource) => {
      const ids = csvCurveIds.get(resource.resourceId) || [];
      return ids.length > 0 && ids.every((id) => selectedResources.includes(id));
    }).map((resource) => resource.resourceId),
  ] : selectedResources;
  const changeResourceSelection = (keys: React.Key[]): void => {
    if (!isTimeSeriesPlugin) { setSelectedResources(keys); return; }
    const requested = new Set(keys.map(String));
    const selected = new Set(keys.map(String).filter((id) => curvesById.has(id)));
    // 勾选 CSV 等价于勾选其曲线；提交时只使用曲线编号，避免重复或误导入原文件。
    for (const [id, curveIds] of csvCurveIds) {
      const wasSelected = displayedSelectedResourceIds.includes(id);
      if (requested.has(id) && !wasSelected) curveIds.forEach((curveId) => selected.add(curveId));
      if (!requested.has(id) && wasSelected) curveIds.forEach((curveId) => selected.delete(curveId));
    }
    setSelectedResources([...selected]);
  };
  const selectionImport =
    isImagePlugin || isRecordPlugin || isTimeSeriesPlugin;
  const sampleKind = isRecordPlugin ? '记录' : isTimeSeriesPlugin ? '时序' : '图片';
  const [mode, setMode] = useState(
    categoryOf(project) === 'Computer Vision' ? 'rows' : 'timeseries',
  );
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [resourceFields, setResourceFields] = useState<string[]>([]),
    [jsonFields, setJsonFields] = useState<string[]>([]),
    [delimiter, setDelimiter] = useState(',');
  const pending = useRef(false);
  pending.current = Boolean(resourceId) && !energyOnlyTimeSeries;
  useEffect(() => {
    onGuard?.(
      () => !pending.current || window.confirm('字段映射尚未应用，是否离开？'),
    );
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (pending.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      onGuard?.(() => true);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [onGuard]);
  const current = energyOnlyTimeSeries ? undefined : resources.find(
    (resource) => resource.resourceId === resourceId,
  );
  const options =
    current?.metadata.columns?.map((value) => ({ value, label: value })) || [];
  const locked = !['DRAFT', 'OPEN'].includes(project.status);
  const runCsvMapping = (action: () => Promise<void>): void => {
    setCsvMappingError('');
    void run(async () => {
      try {
        await action();
      } catch (error) {
        // 错误显示在字段抽屉中，避免被父页面遮罩遮住。
        setCsvMappingError(describeLabelingError(error));
        throw error;
      }
    });
  };
  const closeCsvMapping = (): void => {
    if (busy || !window.confirm('字段配置尚未应用，是否放弃并返回导入页面？')) return;
    pending.current = false;
    setResourceId('');
  };
  const removeResource = (resource: InputResource) => {
    if (!window.confirm(`确定从当前导入批次删除“${resource.sourcePath}”吗？`))
      return;
    void run(async () => {
      await labelingJson(
        `/projects/${project.projectId}/input-resources/${resource.resourceId}`,
        { method: 'DELETE' },
      );
      setSelectedResources((keys) =>
        keys.filter((key) => key !== resource.resourceId),
      );
      setConfirmedResourceSnapshot('');
      refresh();
    });
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      {sampleGeneration && (
        <Alert
          showIcon
          closable
          onClose={() => setSampleGeneration(null)}
          type={sampleGeneration.created ? 'success' : 'info'}
          message={
            sampleGeneration.created
              ? `已生成 ${sampleGeneration.created} 个样本${
                  sampleGeneration.skipped
                    ? `，跳过 ${sampleGeneration.skipped} 个已生成项`
                    : ''
                }。`
              : `所选${sampleKind}已生成样本，本次未新增。`
          }
        />
      )}
      <Card
        title={`标注样本（${samples.length}）`}
        extra={
          <Space wrap>
            <Input.Search
              aria-label="搜索标注样本"
              placeholder="搜索样本"
              allowClear
              onChange={(event) => setQuery(event.target.value)}
              style={{ width: 220 }}
            />
            <Button
              type="primary"
              disabled={locked || busy}
              onClick={() => setImportOpen(true)}
            >
              导入数据
            </Button>
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Select
            aria-label="筛选样本审核状态"
            value={status}
            onChange={setStatus}
            style={{ width: 150 }}
            options={[
              { value: 'ALL', label: '全部状态' },
              { value: 'NOT_ANNOTATED', label: '未标注' },
              { value: 'UNREVIEWED', label: '待核查' },
              { value: 'ACCEPTED', label: '已确认' },
              { value: 'NEEDS_REVISION', label: '需重标' },
            ]}
          />
        </Space>
        <Table
          rowKey="sampleId"
          size="small"
          dataSource={visibleSamples}
          pagination={{
            pageSize: samplePageSize,
            showSizeChanger: true,
            hideOnSinglePage: false,
            onShowSizeChange: (_page, size) => setSamplePageSize(size),
            showTotal: (total, range) => pageSummary(total, samplePageSize, range, '个样本'),
          }}
          columns={[
            {
              title: '样本',
              render: (_, row) => (
                <Button
                  type="link"
                  aria-label={`预览样本 ${
                    row.metadata.displayName || row.sourcePath
                  }`}
                  style={{
                    padding: 0,
                    height: 'auto',
                    whiteSpace: 'normal',
                    textAlign: 'left',
                  }}
                  onClick={() => setPreviewId(row.sampleId)}
                >
                  {row.metadata.displayName || row.sourcePath}
                </Button>
              ),
            },
            {
              title: '审核状态',
              width: 110,
              render: (_, row) =>
                ({
                  ACCEPTED: '已确认',
                  NEEDS_REVISION: '需重标',
                  UNREVIEWED: '待核查',
                  NOT_ANNOTATED: '未标注',
                  LOADING: '状态读取中',
                  ERROR: '状态读取失败',
                }[reviewState(row.sampleId)]),
            },
            {
              title: '样本编号',
              render: (_, row) => (
                <Typography.Text
                  title={row.sampleId}
                  copyable={{ text: row.sampleId }}
                >
                  {row.sampleId.slice(0, 8)}
                </Typography.Text>
              ),
              width: 160,
            },
          ]}
          scroll={{ x: 700 }}
          locale={{
            emptyText: samples.length
              ? '没有符合筛选条件的样本。'
              : '尚未导入样本，点击“导入数据”开始。',
          }}
        />
      </Card>
      <Drawer
        title="样本预览"
        extra={
          <Space>
            <Button
              aria-label="预览上一条样本"
              disabled={previewIndex <= 0}
              onClick={() =>
                setPreviewId(visibleSamples[previewIndex - 1].sampleId)
              }
            >
              上一条
            </Button>
            <span>
              {previewIndex + 1} / {visibleSamples.length}
            </span>
            <Button
              aria-label="预览下一条样本"
              disabled={
                previewIndex < 0 || previewIndex >= visibleSamples.length - 1
              }
              onClick={() =>
                setPreviewId(visibleSamples[previewIndex + 1].sampleId)
              }
            >
              下一条
            </Button>
          </Space>
        }
        open={!!previewId}
        width="min(1320px, calc(100vw - 32px))"
        onClose={() => setPreviewId('')}
        destroyOnClose
      >
        {!!previewId &&
          (activeVersion ? (
            <ProjectSampleEditor
              project={project}
              version={activeVersion}
              sampleId={previewId}
            />
          ) : (
            <RawSamplePreview
              projectId={project.projectId}
              sampleId={previewId}
              taskType={project.taskType}
            />
          ))}
      </Drawer>
      <Drawer
        title="导入与样本生成"
        rootClassName={styles.importDrawer}
        open={importOpen}
        width="min(1080px, calc(100vw - 24px))"
        onClose={() => {
          if (
            !busy &&
            (!pending.current || window.confirm('字段映射尚未应用，是否放弃？'))
          ) {
            setResourceId('');
            setImportOpen(false);
          }
        }}
      >
        <div className={styles.importDrawerContent}>
          <section className={styles.importUploadSection}>
            {importOpen && <SampleQuotaHint key={project.projectId} taskType={project.taskType} revision={samples.length} />}
            <ArchiveImportPanel
              scope={`native:${project.projectId}`}
              category={categoryOf(project)}
              adapter={adapter}
              nativeTasks
              energyOnlyTimeSeries={energyOnlyTimeSeries}
              locked={locked}
              previewExpanded={previewExpanded}
              onReady={() => {
                refresh();
                setPreviewExpanded(true);
              }}
              onTogglePreview={() => setPreviewExpanded((open) => !open)}
            />
          </section>
          <div id="parsed-files-preview" hidden={!previewExpanded}>
            {loadingProgress && (
              <LoadingFeedback title="正在加载样本与解析记录">
                已读取 {loadingProgress.samples} 个样本 · {loadingProgress.resources} 条解析记录。完成后会自动更新列表，请勿重复上传。
              </LoadingFeedback>
            )}
            <Card
              className={styles.importFilesCard}
              title="文件解析预览"
              extra={
                <Typography.Text type="secondary">
                  {visibleResources.length} 个{isTimeSeriesPlugin || isRecordPlugin ? '解析项' : '文件'}
                </Typography.Text>
              }
            >
              <section
                className={`${styles.importSummary} ${
                  isImagePlugin ? styles.imageOnlyImportSummary : ''
                }`}
                aria-label="解析统计"
              >
                <div>
                  <strong>
                    {isRecordPlugin ? originalRecordResources.length : isTimeSeriesPlugin
                      ? timeSeriesResources.length
                      : imageResourceCount}
                  </strong>
                  <span>
                    {isRecordPlugin ? '原始文件' : isTimeSeriesPlugin ? '待选时序曲线' : '图片文件'}
                  </span>
                </div>
                {!isImagePlugin && (
                  <div>
                    <strong>{isRecordPlugin ? recordResources.length : isTimeSeriesPlugin ? totalTimePoints : totalParsedRows}</strong>
                    <span>{isRecordPlugin ? '待选记录' : isTimeSeriesPlugin ? '曲线时间点' : '数据行'}</span>
                  </div>
                )}
                <div>
                  <strong>{samples.length}</strong>
                  <span>已生成样本</span>
                </div>
                {!isImagePlugin && (
                  <div className={styles.importFieldsSummary}>
                    <span>{isTimeSeriesPlugin ? hasCsvResources && !energyOnlyTimeSeries ? 'CSV 列名' : '曲线数据字段' : '识别字段'}</span>
                    <strong>
                      {isTimeSeriesPlugin
                        ? hasCsvResources && !energyOnlyTimeSeries ? csvColumns.join(' · ') || '等待文件解析'
                          : timeSeriesResources.length ? '时间 · 数值' : '等待文件解析'
                        : parsedFields.length
                        ? parsedFields.join(' · ')
                        : '等待文件解析'}
                    </strong>
                  </div>
                )}
              </section>
              <Typography.Text className={styles.importHint} type="secondary">
                {isRecordPlugin
                  ? '先展开核对字段和记录内容，勾选需要的记录，再生成所选样本。原始文件保留用于来源追溯，不作为单独样本。'
                  : isTimeSeriesPlugin
                  ? energyOnlyTimeSeries
                    ? '每条曲线对应一个站点一天的 24 小时能耗。展开预览并勾选，再生成所选样本。'
                    : hasCsvResources
                    ? `已读取 ${csvResources.length} 个 CSV 文件、${csvRows} 行数据。点击文件旁的“配置时间与数值列”，选择时间列、一个数值列及可选分组列，先生成待选曲线，再勾选生成标注样本。`
                    : '展开查看曲线并勾选，再生成所选时序样本。每条曲线生成一个标注样本，无需额外配置 CSV 字段。'
                  : 'JSON 任务可直接导入；CSV 可按文件或按行生成样本，需要调整字段时再使用“高级整理”。'}
              </Typography.Text>
              {curvePreviewCount !== null && (
                <Alert
                  type="success"
                  showIcon
                  message={curvePreviewCount > 0
                    ? `已生成 ${curvePreviewCount} 条待选曲线，请预览并勾选后再生成标注样本。`
                    : '本次未新增待选曲线，请在列表中查看已有曲线。'}
                />
              )}
              <Table
                className={styles.importResourceTable}
                rowKey="resourceId"
                size="small"
                dataSource={visibleResources}
                scroll={{ x: 700 }}
                pagination={{ pageSize: resourcePageSize, showSizeChanger: true, hideOnSinglePage: false,
                  onShowSizeChange: (_page, size) => setResourcePageSize(size),
                  showTotal: (total, range) => pageSummary(total, resourcePageSize, range, '个文件') }}
                locale={{
                  emptyText: (
                    <div className={styles.importEmpty}>
                      <span
                        className={styles.importEmptyIcon}
                        aria-hidden="true"
                      >
                        ZIP
                      </span>
                      <strong>还没有解析文件</strong>
                      <span>上传 ZIP 后，文件和样例会显示在这里。</span>
                    </div>
                  ),
                }}
                rowSelection={{
                  hideSelectAll: true,
                  preserveSelectedRowKeys: true,
                  selectedRowKeys: displayedSelectedResourceIds,
                  onChange: changeResourceSelection,
                  getCheckboxProps: (r) => ({
                    disabled:
                      (!selectableResourceIds.has(r.resourceId) && !(isTimeSeriesPlugin && csvCurveIds.get(r.resourceId)?.length)) ||
                      locked ||
                      busy,
                    indeterminate: isTimeSeriesPlugin && (csvCurveIds.get(r.resourceId) || []).some((id) => selectedResources.includes(id))
                      && !(csvCurveIds.get(r.resourceId) || []).every((id) => selectedResources.includes(id)),
                  }),
                }}
                columns={[
                  {
                    title: isRecordPlugin ? '文件 / 记录' : isTimeSeriesPlugin ? '文件 / 样本' : '文件',
                    dataIndex: 'sourcePath',
                    render: (value: string, resource: InputResource) =>
                      resource.metadata.displayName || value,
                  },
                  { title: '类型', dataIndex: 'mediaType',
                    render: (value: string, resource: InputResource) => isTimeSeriesPlugin
                      ? resource.mediaType === 'text/csv'
                        ? csvCurveIds.get(resource.resourceId)?.length ? `CSV（${csvCurveIds.get(resource.resourceId)?.length} 条曲线）` : 'CSV（待配置）'
                        : resource.metadata.inputFormat === 'energy-time-series-input-v1' ? '时序曲线' : value
                      : !isRecordPlugin ? value
                      : resource.metadata.inputFormat === 'original-record-file-v1' ? '原始文件'
                        : project.taskType === 'STRUCTURED' ? '表格记录' : '文档记录' },
                  ...(isRecordPlugin ? [
                    { title: '来源文件', render: (_: unknown, resource: InputResource) => resource.metadata.sourcePath || resource.sourcePath },
                    { title: '工作表', render: (_: unknown, resource: InputResource) => resource.metadata.sheet || '—' },
                    { title: '来源行 / 记录序号', render: (_: unknown, resource: InputResource) => resource.metadata.sourceRow ?? '—' },
                  ] : !isImagePlugin
                    ? [
                        {
                          title: isTimeSeriesPlugin
                            ? '时间点 / CSV 行数'
                            : '数据行数',
                          render: (_: unknown, r: InputResource) =>
                            r.metadata.pointCount ?? r.metadata.rowCount ?? '—',
                        },
                      ]
                    : []),
                  ...(isImagePlugin || (!energyOnlyTimeSeries && hasCsvResources)
                    ? [
                        {
                          title: '操作',
                          render: (_: unknown, r: InputResource) =>
                            isImagePlugin ? (
                              <Button
                                danger
                                disabled={locked || busy}
                                onClick={() => removeResource(r)}
                              >
                                删除
                              </Button>
                            ) : r.mediaType === 'text/csv' ? (
                              <Space wrap>
                                {!isTimeSeriesPlugin && (
                                  <Button
                                    disabled={locked || !parseConfirmed || busy}
                                    onClick={() =>
                                      void run(async () => {
                                        const columns =
                                          r.metadata.columns || [];
                                        if (!columns.length)
                                          throw Error('CSV 没有有效列。');
                                        await post(
                                          `/projects/${project.projectId}/input-resources/${r.resourceId}/task-mapping`,
                                          {
                                            mode: 'rows',
                                            columnMapping: Object.fromEntries(
                                              columns.map((column) => [
                                                column,
                                                column,
                                              ]),
                                            ),
                                            delimiter:
                                              r.metadata.delimiter || ',',
                                          },
                                          operationKey(),
                                        );
                                        setImportOpen(false);
                                        refresh();
                                      })
                                    }
                                  >
                                    每行一个样本
                                  </Button>
                                )}
                                <Button
                                  aria-label="配置字段映射"
                                  disabled={locked || (!isTimeSeriesPlugin && !parseConfirmed) || busy}
                                  onClick={() => {
                                    const saved = isTimeSeriesPlugin ? csvMappingFor(r)?.config : undefined;
                                    const savedValueColumn = saved?.channelColumns[0];
                                    setResourceId(r.resourceId);
                                    setCurvePreviewCount(null);
                                    setCsvMappingError('');
                                    if (isTimeSeriesPlugin) setMode('timeseries');
                                    setTime(saved?.timeColumn || '');
                                    setChannels(saved?.channelColumns || []);
                                    setGroups(saved?.groupColumns || []);
                                    setTimeType(saved?.timeType || 'number');
                                    setZone(saved?.timezone || 'Asia/Shanghai');
                                    setField(saved?.fieldName || 'series');
                                    setUnit(savedValueColumn ? saved?.units?.[savedValueColumn] || '' : '');
                                    setDelimiter(saved?.delimiter || r.metadata.delimiter || ',');
                                    setColumns(
                                      Object.fromEntries(
                                        (r.metadata.columns || []).map(
                                          (name) => [name, name],
                                        ),
                                      ),
                                    );
                                    setResourceFields([]);
                                    setJsonFields([]);
                                  }}
                                >
                                  {isTimeSeriesPlugin ? '配置时间与数值列' : '高级整理'}
                                </Button>
                              </Space>
                            ) : (
                              '—'
                            ),
                        },
                      ]
                    : []),
                ]}
                expandable={{
                  expandedRowRender: (resource) => {
                    const fields =
                      resource.metadata.columns ||
                      resource.metadata.inputFields ||
                      (resource.metadata.record && typeof resource.metadata.record === 'object'
                        ? Object.keys(resource.metadata.record) : []);
                    const rows = resource.metadata.previewRows || [];
                    return (
                      <Space direction="vertical" style={{ width: '100%' }}>
                        {!isImagePlugin && (
                          <Typography.Text>
                            识别字段：
                            {fields.length ? fields.join('、') : '无字段信息'}
                          </Typography.Text>
                        )}
                        {resource.mediaType.startsWith('image/') && (
                          <ResourceImagePreview
                            projectId={project.projectId}
                            resource={resource}
                          />
                        )}
                        {resource.metadata.inputFormat ===
                          'energy-time-series-input-v1' && (
                          <TimeSeriesWindowEditor
                            path={`/projects/${project.projectId}/input-resources/${resource.resourceId}/time-series-preview`}
                            resultSchemaVersion={activeVersion?.templateVersion || project.templateVersion || '1.0.0'}
                            energyRules={activeVersion?.editorConfig?.energyRules}
                            readOnly
                            previewOnly
                          />
                        )}
                        {isRecordPlugin && resource.metadata.inputFormat === recordInputFormat && (
                          <>
                            {project.taskType === 'STRUCTURED' ? (
                              <Table
                                aria-label="待选表格记录预览"
                                size="small"
                                pagination={false}
                                rowKey={() => resource.resourceId}
                                dataSource={[resource.metadata.record || {}]}
                                scroll={{ x: 'max-content' }}
                                columns={(resource.metadata.columns || Object.keys(resource.metadata.record || {})).map((name) => ({
                                  title: name,
                                  dataIndex: name,
                                  render: (value: unknown) => value === null ? 'null' : value === undefined ? ''
                                    : typeof value === 'object' ? JSON.stringify(value) : String(value),
                                }))}
                              />
                            ) : (
                              <pre aria-label="待选文档记录预览" style={{ maxHeight: 420, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                                {JSON.stringify(resource.metadata.record, null, 2)}
                              </pre>
                            )}
                            {resource.metadata.raw !== undefined && (
                              <details><summary>查看原始文本</summary>
                                <pre style={{ maxHeight: 420, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{resource.metadata.raw}</pre>
                              </details>
                            )}
                          </>
                        )}
                        {rows.length > 0 ? (
                          <div style={{ overflowX: 'auto' }}>
                            <Table
                              size="small"
                              pagination={false}
                              dataSource={rows.map((values, index) => ({
                                key: index,
                                values,
                              }))}
                              columns={fields.map((name, index) => ({
                                title: name,
                                render: (_, row) => row.values[index] ?? '',
                              }))}
                            />
                          </div>
                        ) : resource.metadata.inputFormat ===
                          'energy-time-series-input-v1' ? (
                          <Typography.Text type="secondary">
                            {resource.metadata.pointCount ?? '—'} 个时间点；
                            {formatPreviewTime(
                              resource.metadata.startTime,
                            )} ～ {formatPreviewTime(resource.metadata.endTime)}
                          </Typography.Text>
                        ) : !isRecordPlugin && !resource.mediaType.startsWith('image/') ? (
                          <Typography.Text type="secondary">
                            当前文件没有可展示的行样例。
                          </Typography.Text>
                        ) : null}
                      </Space>
                    );
                  },
                  rowExpandable: (resource) =>
                    Boolean(
                      resource.metadata.columns?.length ||
                        resource.metadata.inputFields?.length ||
                        resource.metadata.previewRows?.length ||
                        resource.mediaType.startsWith('image/') ||
                        resource.metadata.inputFormat ===
                          'energy-time-series-input-v1' ||
                        (isRecordPlugin && resource.metadata.inputFormat === recordInputFormat),
                    ),
                }}
              />
            </Card>
            <div className={styles.importConfirmBar}>
              <div>
                <Checkbox
                  checked={
                    selectionImport
                      ? selectableResources.length > 0 &&
                        selectedImportResources.length ===
                          selectableResources.length
                      : parseConfirmed
                  }
                  indeterminate={
                    selectionImport &&
                    selectedImportResources.length > 0 &&
                    selectedImportResources.length < selectableResources.length
                  }
                  disabled={
                    !(selectionImport
                      ? selectableResources.length
                      : resources.length) ||
                    locked ||
                    busy
                  }
                  onChange={(event) => {
                    const checked = event.target.checked;
                    if (selectionImport)
                      setSelectedResources(
                        checked
                          ? selectableResources.map(
                              (resource) => resource.resourceId,
                            )
                          : [],
                      );
                    setConfirmedResourceSnapshot(
                      checked ? resourceSnapshot : '',
                    );
                  }}
                >
                  我已核对文件、字段和样例
                </Checkbox>
                {isTimeSeriesPlugin && !energyOnlyTimeSeries && hasCsvResources && !timeSeriesResources.length && (
                  <Typography.Text type="secondary">
                    请先配置 CSV 的时间与数值列，生成待选曲线后即可勾选。
                  </Typography.Text>
                )}
                {categoryOf(project) === 'Computer Vision' &&
                  resources.length > 0 &&
                  imageResourceCount === 0 && (
                    <Typography.Text type="secondary">
                      当前文件中没有图片，请上传包含图片的 ZIP
                      文件后再生成图片样本。
                    </Typography.Text>
                  )}
                {categoryOf(project) === 'Computer Vision' &&
                  imageResourceCount > 0 &&
                  selectedImportResources.length === 0 && (
                    <Typography.Text type="secondary">
                      请至少保留一张要生成样本的图片。
                    </Typography.Text>
                  )}
                {!selectionImport &&
                  !parseConfirmed &&
                  resources.length > 0 && (
                    <Typography.Text type="secondary">
                      新增或替换文件后，请重新确认解析结果。
                    </Typography.Text>
                  )}
                {isTimeSeriesPlugin &&
                  timeSeriesResources.length > 0 &&
                  !selectedImportResources.length && (
                    <Typography.Text type="secondary">
                      请至少选择一条要生成样本的时序曲线。
                    </Typography.Text>
                  )}
                {isRecordPlugin && recordResources.length > 0 && !selectedImportResources.length && (
                  <Typography.Text type="secondary">请至少选择一条要生成样本的记录。</Typography.Text>
                )}
              </div>
              {(isImagePlugin || isTimeSeriesPlugin || isRecordPlugin) && (
                <Button
                  type="primary"
                  disabled={locked || !selectedImportResources.length || busy}
                  onClick={() =>
                    void run(async () => {
                      setSampleGeneration(null);
                      let created = 0,
                        skipped = 0;
                      const batches = new Map<string, InputResource[]>();
                      for (const resource of selectedImportResources)
                        batches.set(resource.batchId, [
                          ...(batches.get(resource.batchId) || []),
                          resource,
                        ]);
                      for (const [batch, files] of batches) {
                        const receipt = await post<{
                          createdTaskCount: number;
                          mappedTaskCount: number;
                        }>(
                          `/projects/${project.projectId}/imports/${batch}/tasks`,
                          {
                            tasks: files
                              .sort((a, b) =>
                                a.resourceId.localeCompare(b.resourceId),
                              )
                              .map((resource) =>
                                isTimeSeriesPlugin || isRecordPlugin
                                  ? { inputResourceId: resource.resourceId }
                                  : { data: { image: resource.sourcePath } },
                              ),
                          },
                          operationKey(),
                        );
                        if (
                          !Number.isSafeInteger(receipt.createdTaskCount) ||
                          receipt.createdTaskCount < 0 ||
                          !Number.isSafeInteger(receipt.mappedTaskCount) ||
                          receipt.mappedTaskCount < receipt.createdTaskCount
                        )
                          throw new Error(
                            '样本生成回执无效，请刷新样本列表核对，本次不自动重试。',
                          );
                        created += receipt.createdTaskCount;
                        skipped +=
                          receipt.mappedTaskCount - receipt.createdTaskCount;
                        setSampleGeneration({ created, skipped });
                      }
                      setSelectedResources([]);
                      setImportOpen(false);
                      refresh();
                    })
                  }
                >
                  生成所选{sampleKind}样本
                  {selectedImportResources.length
                    ? `（${selectedImportResources.length}）`
                    : ''}
                </Button>
              )}
            </div>
          </div>
        </div>
        <Drawer
          title="整理 CSV 字段"
          open={Boolean(current)}
          width="min(860px, calc(100vw - 24px))"
          onClose={closeCsvMapping}
          maskClosable={!busy}
          closable={!busy}
          keyboard={!busy}
          destroyOnClose
          extra={<Button disabled={busy} onClick={closeCsvMapping}>返回导入页面</Button>}
        >
          {current && (
              <Form
                disabled={busy || locked}
                layout="vertical"
                style={{ maxWidth: 780, marginTop: 20 }}
              >
                <Typography.Title level={5}>
                  {current.sourcePath}
                </Typography.Title>
                {csvMappingError && <Alert type="error" showIcon message={csvMappingError} />}
                <Form.Item label="生成方式">
                  <Select
                    aria-label="CSV 生成方式"
                    value={mode}
                    onChange={setMode}
                    options={[
                      {
                        value: 'timeseries',
                        label: '按时间和分组生成时序样本',
                      },
                      ...(!isTimeSeriesPlugin
                        ? [{ value: 'rows', label: '每行生成一个样本' }]
                        : []),
                    ]}
                  />
                </Form.Item>
                <Form.Item label="分隔符">
                  <Input
                    readOnly
                    value={
                      delimiter === ','
                        ? '逗号'
                        : delimiter === ';'
                        ? '分号'
                        : '制表符'
                    }
                  />
                </Form.Item>
                {mode === 'rows' ? (
                  <>
                    <Typography.Paragraph>
                      选择来源列并填写任务字段名。引用资源使用相对于此 CSV
                      的同包路径；JSON 字段可保存数组或对象。
                    </Typography.Paragraph>
                    <Table
                      size="small"
                      pagination={false}
                      rowKey="value"
                      dataSource={options}
                      rowSelection={{
                        selectedRowKeys: Object.keys(columns),
                        onChange: (keys) =>
                          setColumns(
                            Object.fromEntries(
                              keys.map((key) => [
                                String(key),
                                columns[String(key)] || String(key),
                              ]),
                            ),
                          ),
                        getCheckboxProps: () => ({ disabled: locked || busy }),
                      }}
                      columns={[
                        { title: '来源列', dataIndex: 'label' },
                        {
                          title: '任务字段',
                          render: (_, row) => (
                            <Input
                              aria-label={`任务字段 ${row.value}`}
                              disabled={
                                locked ||
                                busy ||
                                !Object.hasOwn(columns, row.value)
                              }
                              value={columns[row.value] || ''}
                              onChange={(e) =>
                                setColumns({
                                  ...columns,
                                  [row.value]: e.target.value,
                                })
                              }
                            />
                          ),
                        },
                      ]}
                    />
                    <Form.Item label="引用资源字段">
                      <Select
                        mode="multiple"
                        value={resourceFields}
                        onChange={setResourceFields}
                        options={Object.values(columns)
                          .filter(Boolean)
                          .map((value) => ({ value, label: value }))}
                      />
                    </Form.Item>
                    <Form.Item label="JSON 字段">
                      <Select
                        mode="multiple"
                        value={jsonFields}
                        onChange={setJsonFields}
                        options={Object.values(columns)
                          .filter(Boolean)
                          .map((value) => ({ value, label: value }))}
                      />
                    </Form.Item>
                    <Button
                      type="primary"
                      loading={busy}
                      disabled={
                        locked ||
                        !parseConfirmed ||
                        !Object.keys(columns).length
                      }
                      onClick={() =>
                        runCsvMapping(async () => {
                          if (
                            Object.values(columns).some(
                              (value) => !value.trim(),
                            ) ||
                            new Set(Object.values(columns)).size !==
                              Object.keys(columns).length
                          )
                            throw Error('任务字段名不能为空或重复');
                          await post(
                            `/projects/${project.projectId}/input-resources/${current.resourceId}/task-mapping`,
                            {
                              mode: 'rows',
                              columnMapping: Object.fromEntries(
                                Object.entries(columns).map(
                                  ([source, target]) => [target, source],
                                ),
                              ),
                              resourceFields,
                              jsonFields,
                              delimiter,
                            },
                            operationKey(),
                          );
                          pending.current = false;
                          setResourceId('');
                          setImportOpen(false);
                          refresh();
                        })
                      }
                    >
                      生成样本
                    </Button>
                  </>
                ) : (
                  <>
                    {!isTimeSeriesPlugin && <Form.Item
                      label="输入字段名"
                      extra="与标注设置中的数据字段对应，默认无需修改。"
                    >
                      <Input
                        value={field}
                        onChange={(e) => setField(e.target.value)}
                      />
                    </Form.Item>}
                    <Form.Item label="时间列" required>
                      <Select
                        aria-label="时间列"
                        options={options}
                        value={time || undefined}
                        onChange={(value: string) => {
                          setTime(value);
                          if (channels.includes(value)) setChannels([]);
                        }}
                      />
                    </Form.Item>
                    <Form.Item label="数值列" required extra="每次选择一个数值列，空值保留为缺测。">
                      <Select
                        aria-label="数值列"
                        allowClear
                        options={options.filter((o) => o.value !== time)}
                        value={channels[0]}
                        onChange={(value: string | undefined) => setChannels(value ? [value] : [])}
                      />
                    </Form.Item>
                    <Form.Item label="样本分组列">
                      <Select
                        aria-label="样本分组列"
                        mode="multiple"
                        options={options}
                        value={groups}
                        onChange={setGroups}
                        placeholder="例如站点、日期；每组生成一个任务"
                      />
                    </Form.Item>
                    <Form.Item label="时间类型">
                      <Select
                        aria-label="时间类型"
                        value={timeType}
                        onChange={setTimeType}
                        options={[
                          { value: 'number', label: '整数毫秒时间戳' },
                          { value: 'timestamp', label: '日期／时间' },
                        ]}
                      />
                    </Form.Item>
                    {timeType === 'timestamp' ? (
                      <Form.Item label="无时区日期／时间的所属时区">
                        <Select
                          aria-label="日期时间所属时区"
                          value={zone}
                          onChange={setZone}
                          options={[
                            { value: 'Asia/Shanghai', label: '北京时间' },
                            { value: 'UTC', label: 'UTC' },
                          ]}
                        />
                      </Form.Item>
                    ) : (
                      <Form.Item label="时间单位" extra="数值时间须使用整数毫秒时间戳，不会自动将秒或小时换算成毫秒。">
                        <Input
                          value="毫秒（ms）"
                          readOnly
                        />
                      </Form.Item>
                    )}
                    <Form.Item label="数值单位（可不填）">
                      <Input
                        value={unit}
                        onChange={(e) => setUnit(e.target.value)}
                      />
                    </Form.Item>
                    <Alert
                      type="info"
                      showIcon
                      message="每行对应一个时间点，按分组和时间排序；每条曲线需要 2～50000 个时间点。同组时间不能重复，空值保留为缺测，不自动补零或修改负值。"
                    />
                    <Button
                      type="primary"
                      loading={busy}
                      disabled={
                        locked ||
                        (!isTimeSeriesPlugin && !parseConfirmed) ||
                        busy ||
                        !time ||
                        !channels.length ||
                        !field
                      }
                      style={{ marginTop: 14 }}
                      onClick={() =>
                        runCsvMapping(async () => {
                          const mapping: CsvTimeSeriesMapping & { mode: 'timeseries' } = {
                            mode: 'timeseries', delimiter, timeColumn: time, channelColumns: channels,
                            groupColumns: groups, timeType, timezone: zone, timeUnit: 'ms', fieldName: field,
                            units: Object.fromEntries(channels.map((name) => [name, unit])),
                          };
                          const receipt = await post<{
                            createdTaskCount: number;
                            mappedTaskCount: number;
                            previewTaskCount?: number;
                            previewResourceIds?: string[];
                            csvMapping?: CsvTimeSeriesMappingState;
                          }>(
                            `/projects/${project.projectId}/input-resources/${current.resourceId}/task-mapping`,
                            mapping,
                            operationKey(),
                          );
                          if (isTimeSeriesPlugin) {
                            if (!Number.isSafeInteger(receipt.previewTaskCount) || (receipt.previewTaskCount ?? -1) < 0)
                              throw new Error(
                                '当前后端尚未支持时序预览选择，请先更新后端服务。',
                              );
                            const saved = receipt.csvMapping || {
                              config: mapping, previewResourceIds: receipt.previewResourceIds || [],
                              sourceSha256: current.contentSha256,
                            };
                            setCsvMappings((mappings) => ({ ...mappings, [current.resourceId]: saved }));
                          }
                          pending.current = false;
                          setResourceId('');
                          refresh();
                          if (isTimeSeriesPlugin) {
                            setSelectedResources([]);
                            setCurvePreviewCount(receipt.previewTaskCount ?? 0);
                            setPreviewExpanded(true);
                          } else {
                            setImportOpen(false);
                            onMappingComplete();
                          }
                        })
                      }
                    >
                      {isTimeSeriesPlugin
                        ? '预览时序样本'
                        : '生成样本并设置标注'}
                    </Button>
                  </>
                )}
              </Form>
          )}
        </Drawer>
      </Drawer>
    </Space>
  );
}

function ResourceImagePreview({
  projectId,
  resource,
}: {
  projectId: string;
  resource: InputResource;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = '';
    setUrl('');
    setError('');
    void labelingBlob(
      `/projects/${projectId}/input-resources/${resource.resourceId}/file`,
      abort.signal,
    )
      .then((blob) => {
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('图片预览加载失败');
      });
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, resource.resourceId]);
  if (error) return <Typography.Text type="danger">{error}</Typography.Text>;
  if (!url)
    return <Typography.Text type="secondary">图片加载中…</Typography.Text>;
  return (
    <Image
      src={url}
      alt={resource.metadata.displayName || resource.sourcePath}
      style={{ maxWidth: 320, maxHeight: 220, objectFit: 'contain' }}
    />
  );
}
