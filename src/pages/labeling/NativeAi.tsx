import { completePagination, specVersionName } from './presentation';
import {
  Button,
  Card,
  Empty,
  Input,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { useEffect, useState } from 'react';
import type { AiStageProgress } from '@/services/labelingOwner';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import { HelpHint } from './SpecSettingsUi';
import AiExecutionShowcase from './AiExecutionShowcase';
import type { RecordResult } from './RecordDataEditor';
import type { WindowResult } from './TimeSeriesWindowEditor';
import ui from './workspaceUi.less';

export type DemoResult = {
  reason?: string;
  rationale?: string;
  resultId?: string;
  annotationResult?: Record<string, unknown>;
  revisedResult?: Record<string, unknown>;
  reviewRevision?: number;
  windowResult?: WindowResult;
  entityResult?: RecordResult;
  sample: NativeSample;
  label: string;
  confidence: number | null;
  reviewable?: boolean;
  status: '待核查' | '已确认' | '需重标' | '执行失败' | '已取消'
    | '重标已发布' | '重标执行失败' | '重标已取消' | '已被新结果替代' | '已采用其他候选';
  reworkExecutionId?: string;
};

const taskTypeNames: Record<string, string> = {
  IMAGE_CLASSIFICATION: '图片分类',
  TIME_SERIES: '站点日能耗标注',
  TIMESERIES_ANNOTATION: '站点日能耗标注',
};

export default function NativeAi({
  project,
  selectedSamples,
  version,
  execution,
  onPublish,
  results = [],
  processedSampleCount,
  progress = 0,
  running = false,
  executionStatus,
  executionSampleCount,
  stageProgress,
  confidenceDescription,
  submitting = false,
  onReview,
  demonstration = false,
  onStart,
}: {
  project: NativeProject;
  selectedSamples: NativeSample[];
  version?: NativeSpec;
  execution?: { modelId: string; instructions: string };
  onPublish?: (config: { modelId: string; instructions: string }) => void;
  results?: DemoResult[];
  processedSampleCount?: number;
  progress?: number;
  running?: boolean;
  executionStatus?: string;
  executionSampleCount?: number;
  stageProgress?: AiStageProgress;
  confidenceDescription?: string;
  submitting?: boolean;
  onReview?: () => void;
  demonstration?: boolean;
  onStart?: () => void;
}) {
  const [modelId, setModelId] = useState('');
  const [instructions, setInstructions] = useState('');
  const modelOptions =
    project.taskType === 'TIME_SERIES' ||
    project.taskType === 'TIMESERIES_ANNOTATION'
      ? [{ value: 'qwen-timeseries', label: 'Qwen3-VL · 能耗时序' }]
      : [
          { value: 'qwen-image', label: 'Qwen3-VL · 图像分类' },
          { value: 'yolo-pcb', label: 'YOLO · PCB 缺陷检测' },
        ];
  useEffect(() => {
    setModelId(
      project.taskType === 'TIME_SERIES' ||
        project.taskType === 'TIMESERIES_ANNOTATION'
        ? 'qwen-timeseries'
        : 'qwen-image',
    );
  }, [project.taskType]);

  if (demonstration) {
    const series = ['TIME_SERIES', 'TIMESERIES_ANNOTATION'].includes(
      project.taskType,
    );
    const labels = series
      ? ['正常波动', '异常波动', '正常波动']
      : ['正常', '待检查', '正常'];
    const demoSamples: NativeSample[] = labels.map((_, index) => ({
      sampleId: `example-${index + 1}`,
      batchId: '',
      sourcePath: series ? `时序样本 ${index + 1}` : `样本图片 ${index + 1}`,
      mediaType: series ? 'text/csv' : 'image/png',
      contentSha256: '',
      metadata: {},
    }));
    return (
      <AiExecutionShowcase
        project={project}
        samples={demoSamples}
        results={demoSamples.map((sample, index) => ({
          sample,
          label: labels[index],
          confidence: [0.96, 0.87, 0.93][index],
          status: '待核查',
        }))}
        progress={100}
        running={false}
        modelName="示例模型"
        instructions="示例展示样本输入、模型执行和候选结果的查看方式。"
        demonstration
        onStart={onStart}
      />
    );
  }

  if (execution) {
    return (
      <AiExecutionShowcase
        project={project}
        samples={selectedSamples}
        results={results}
        processedSampleCount={processedSampleCount}
        progress={progress}
        running={running}
        executionStatus={executionStatus}
        executionSampleCount={executionSampleCount}
        stageProgress={stageProgress}
        confidenceDescription={confidenceDescription}
        modelName={
          modelOptions.find((model) => model.value === execution.modelId)
            ?.label || execution.modelId
        }
        instructions={execution.instructions}
        versionNo={version?.versionNo}
        specLabels={project.taskType === 'STRUCTURED' ? version?.editorConfig?.entityLabels ?? version?.labels : version?.labels}
        entityLabels={version?.editorConfig?.entityLabels ?? version?.labels}
        onReview={onReview}
      />
    );
  }

  return (
    <div className={ui.aiConsole}>
      <div className={ui.nativeAiGrid}>
        <Card
          className={ui.aiDemoCard}
          title="本轮执行范围"
          extra={<Tag color="blue">{selectedSamples.length} 个样本</Tag>}
        >
          {selectedSamples.length ? (
            <Table<NativeSample>
              rowKey="sampleId"
              size="small"
              dataSource={selectedSamples}
              pagination={completePagination(5, '个样本')}
              scroll={{ x: 420 }}
              columns={[
                {
                  title: '样本',
                  render: (_, sample) =>
                    sample.metadata.displayName || sample.sourcePath,
                  ellipsis: true,
                },
                {
                  title: '类型',
                  dataIndex: 'mediaType',
                  width: 110,
                  ellipsis: true,
                },
              ]}
            />
          ) : (
            <Empty description="请先在上方选择本轮样本范围。" />
          )}
        </Card>

        <Card className={ui.aiDemoCard} title="执行配置">
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <div className={ui.aiModelBadge}>
              <span>任务类型</span>
              <strong>
                {taskTypeNames[project.taskType] || project.taskType}
              </strong>
              <small>{specVersionName(version?.versionNo)}</small>
            </div>
            <Select
              aria-label="选择预标注模型"
              value={modelId || modelOptions[0].value}
              onChange={setModelId}
              options={modelOptions}
            />
            <Input.TextArea
              aria-label="本轮 AI 执行说明"
              placeholder="本轮执行说明（可选）"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              maxLength={500}
              rows={3}
            />
            <Button
              className={ui.aiDemoCta}
              type="primary"
              block
              disabled={submitting || !selectedSamples.length}
              loading={submitting}
              onClick={() =>
                onPublish?.({
                  modelId: modelId || modelOptions[0].value,
                  instructions,
                })
              }
            >
              <span style={{ color: '#fff', WebkitTextFillColor: '#fff' }}>
                确认发布并查看 AI 结果
              </span>
            </Button>
            <Space size={6}><span>执行说明</span><HelpHint text="提交后在后台生成候选，可在执行页查看进度。" label="执行说明" /></Space>
          </Space>
        </Card>
      </div>
    </div>
  );
}
