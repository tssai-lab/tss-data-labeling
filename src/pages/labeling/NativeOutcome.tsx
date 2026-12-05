import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import {
  describeLabelingError,
  labelingBlob,
  labelingJson,
  operationKey,
  post,
} from '@/services/labeling';
import {
  collectPages,
  type NativeProject,
  type NativeSpec,
} from '@/services/nativeLabeling';
import { formatDisplayDateTime } from '@/utils/formatDateTime';
import OutcomeDetails from './OutcomeDetails';
import { fileSizeName, sampleName } from './resultDisplay';
import styles from './outcome.less';

function displaySnapshotName(snapshot: {
  name?: string;
  createdAt?: string;
  finalSnapshotId?: string;
}): string {
  const name = snapshot.name?.trim();
  if (name && name !== '确认成果') return name;
  const createdAt = formatDisplayDateTime(snapshot.createdAt);
  return `成果版本 · ${createdAt !== '-' ? createdAt : snapshot.finalSnapshotId?.slice(0, 8) || '未命名'}`;
}

export default function NativeOutcome({
  project,
  reviews,
  snapshots,
  run,
  refresh,
  busy,
}: {
  project: NativeProject;
  version?: NativeSpec;
  reviews: any[];
  snapshots: any[];
  onVersionChange: (id: string) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void;
  busy: boolean;
}) {
  const [name, setName] = useState(''),
    [renameId, setRenameId] = useState(''),
    [renameName, setRenameName] = useState(''),
    [snapshotId, setSnapshotId] = useState(''),
    [formats, setFormats] = useState<any[]>([]),
    [format, setFormat] = useState('JSON'),
    [includeOriginals, setIncludeOriginals] = useState(false),
    [jobs, setJobs] = useState<any[]>([]),
    [reload, setReload] = useState(0),
    [error, setError] = useState('');
  const orderedSnapshots = [...snapshots].sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
    String(b.finalSnapshotId).localeCompare(String(a.finalSnapshotId)),
  );
  const selected = snapshotId || orderedSnapshots[0]?.finalSnapshotId;
  const selectedSnapshot = snapshots.find((snapshot) => snapshot.finalSnapshotId === selected);
  const pluginExport = Boolean(selectedSnapshot);
  const confirmed = reviews.filter((review) => review.status === 'ACCEPTED');
  const pending = jobs.some((job) => job.status === 'QUEUED');
  useEffect(() => {
    if (!selected) {
      setFormats([]);
      setJobs([]);
      return;
    }
    if (!pluginExport) {
      setFormats([]);
      setJobs([]);
      setError('该成果版本关联的标注规范已停用，当前不能生成导出文件。');
      return;
    }
    const abort = new AbortController();
    setError('');
    void Promise.all([
      labelingJson<any>(`/final-snapshots/${selected}/plugin-export-formats`, {
        signal: abort.signal,
      }),
      collectPages<any>(`/projects/${project.projectId}/exports?snapshotId=${selected}`, abort.signal),
    ])
      .then(([value, list]) => {
        if (!abort.signal.aborted) {
          setFormats(value.formats);
          setFormat((current) =>
            value.formats.some(
              (item: any) => item.name === current && item.enabled,
            )
              ? current
              : value.formats.find((item: any) => item.enabled)?.name || '',
          );
          setJobs(list.map((job) => job.status === 'SUCCEEDED' ? { ...job, status: 'READY' } : job));
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(describeLabelingError(e));
      });
    return () => abort.abort();
  }, [selected, reload, pluginExport, project.projectId]);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setReload((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, [pending]);
  return (
    <div className={styles.workspace}>
      <div className={styles.columns}>
      <Card className={styles.panel} title="固定成果版本">
        <Typography.Paragraph>
          汇总整个项目当前已确认的样本，每个样本只取一份最终结果。保存后固定成果内容，后续核查不改变已有成果。
        </Typography.Paragraph>
        <Typography.Paragraph>当前可保存：{confirmed.length} 个已确认样本</Typography.Paragraph>
        <details><summary>核对已确认样本</summary>
          <Table rowKey="sampleId" size="small" dataSource={confirmed} pagination={{ pageSize: 5 }}
            columns={[{ title: '样本', render: (_, row) => sampleName(row) },
              { title: '来源规范', render: (_, row) => `第 ${project.specVersions.find((spec) => spec.specVersionId === row.specVersionId)?.versionNo || '—'} 版` }]} />
        </details>
        <Space wrap className={`${styles.actionRow} ${styles.saveRow}`}>
          <label className={styles.nameField}>
            <span>成果版本名称</span>
            <Input
              className={styles.snapshotNameInput}
              placeholder="例如：第一批质检结果"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button
            type="primary"
            disabled={
              project.status === 'COMPLETED' ||
              !confirmed.length ||
              !name.trim()
            }
            loading={busy}
            onClick={() =>
              void run(async () => {
                const snapshot = await post<any>(
                  `/projects/${project.projectId}/final-snapshots`,
                  {
                    name,
                  },
                  operationKey(),
                );
                setSnapshotId(snapshot.finalSnapshotId);
                refresh();
              })
            }
          >
            保存成果版本
          </Button>
        </Space>
        <p className={styles.fieldHelp}>结果内容相同的成果不能重复保存。如需调整名称，请使用列表中的“改名”。</p>
        <Table
          rowKey="finalSnapshotId"
          size="small"
          dataSource={orderedSnapshots}
          scroll={{ x: 690 }}
          pagination={{ pageSize: 5, showSizeChanger: false }}
          style={{ marginTop: 16 }}
          rowClassName={(row) => row.finalSnapshotId === selected ? styles.selectedRow : ''}
          columns={[
            { title: '成果版本', render: (_, row) => displaySnapshotName(row) },
            { title: '样本数', dataIndex: 'sampleCount' },
            {
              title: '规范范围',
              render: (_, row) =>
                row.specVersionId
                  ? `第 ${project.specVersions.find((spec) => spec.specVersionId === row.specVersionId)?.versionNo || '—'} 版`
                  : '多个规范版本',
            },
            {
              title: '创建时间',
              dataIndex: 'createdAt',
              render: formatDisplayDateTime,
            },
            {
              title: '操作',
              render: (_, row) => (
                <Space size={6}>
                  <Button
                    type={row.finalSnapshotId === selected ? 'primary' : 'default'}
                    onClick={() => setSnapshotId(row.finalSnapshotId)}
                  >
                    {row.finalSnapshotId === selected ? '当前成果' : '选择成果'}
                  </Button>
                  <Button onClick={() => {
                    setRenameId(row.finalSnapshotId);
                    setRenameName(row.name === '确认成果' ? '' : row.name || '');
                  }}>改名</Button>
                  <Button
                    danger
                    disabled={project.status === 'COMPLETED'}
                    onClick={() =>
                      Modal.confirm({
                        title: '删除成果版本？',
                        content: '删除后无法恢复；已有导出记录的成果版本不能删除。',
                        okText: '删除',
                        cancelText: '取消',
                        okButtonProps: { danger: true },
                        onOk: () =>
                          run(async () => {
                            await labelingJson(`/final-snapshots/${row.finalSnapshotId}`, {
                              method: 'DELETE',
                            });
                            if (selected === row.finalSnapshotId) {
                              setSnapshotId(
                                orderedSnapshots.find(
                                  (snapshot) => snapshot.finalSnapshotId !== row.finalSnapshotId,
                                )?.finalSnapshotId || '',
                              );
                            }
                            refresh();
                          }),
                      })
                    }
                  >
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        <Modal
          title="修改成果版本名称"
          open={Boolean(renameId)}
          okText="保存名称"
          okButtonProps={{ disabled: !renameName.trim(), loading: busy }}
          onCancel={() => setRenameId('')}
          onOk={() => void run(async () => {
            await labelingJson(`/final-snapshots/${renameId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json', 'Idempotency-Key': operationKey() },
              body: JSON.stringify({ name: renameName.trim() }),
            });
            setRenameId('');
            refresh();
          })}
        >
          <Input
            aria-label="新的成果版本名称"
            value={renameName}
            maxLength={120}
            placeholder="输入新的成果版本名称"
            onChange={(event) => setRenameName(event.target.value)}
          />
        </Modal>
        <Button
          className={styles.completeButton}
          disabled={!selected || project.status === 'COMPLETED'}
          loading={busy}
          onClick={() =>
            Modal.confirm({
              title: '确认完成项目？',
              content:
                '完成后不能修改或发布任务。请先结束已发布任务、确认结果并保存最新成果。',
              onOk: () =>
                run(async () => {
                  await post(
                    `/projects/${project.projectId}/complete`,
                    {
                      finalSnapshotId: selected,
                      baseRevision: project.revision,
                    },
                    operationKey(),
                  );
                  refresh();
                }),
            })
          }
        >
          完成项目
        </Button>
      </Card>
      <Card className={styles.panel} title="生成交付文件">
        {error && <Alert type="error" message={error} />}
        {!selected ? (
          <Alert message="请先保存成果版本。" />
        ) : (
          <>
            <div className={styles.selectedSnapshot}>
              <span>当前导出范围</span>
              <strong>{selectedSnapshot ? displaySnapshotName(selectedSnapshot) : selected}</strong>
              <small>{selectedSnapshot?.sampleCount || 0} 个样本 · 固定成果版本</small>
            </div>
            <OutcomeDetails
              key={selected}
              snapshotId={selected}
              versions={project.specVersions}
            />
            <Space wrap className={styles.actionRow}>
              <Select
                aria-label="导出格式"
                style={{ minWidth: 280 }}
                value={format}
                onChange={setFormat}
                options={formats.map((item) => ({
                  value: item.name,
                  label:
                    (
                      {
                        'classification-csv-zip': '图片分类 CSV · ZIP',
                        'multilabel-csv-zip': '多标签分类 CSV · ZIP',
                        'energy-jsonl-zip': '能耗标注 JSONL · ZIP',
                        JSON: '任务与标注 JSON',
                        JSON_MIN: '精简标注 JSON',
                        CSV: 'CSV 表格',
                        TSV: 'TSV 表格',
                        COCO: 'COCO 检测格式',
                        YOLO: 'YOLO 检测格式',
                      } as Record<string, string>
                    )[item.name] || item.title,
                  disabled: !item.enabled,
                }))}
              />
              <Checkbox
                checked={includeOriginals}
                disabled={!pluginExport}
                onChange={(event) => setIncludeOriginals(event.target.checked)}
              >
                在导出包中包含原始数据集
              </Checkbox>
              <Button
                type="primary"
                loading={busy}
                disabled={
                  !formats.some((item) => item.name === format && item.enabled)
                }
                onClick={() =>
                  void run(async () => {
                    await post(
                      `/projects/${project.projectId}/exports`,
                      { format, includeOriginals, finalSnapshotIds: [selected] },
                      operationKey(),
                    );
                    setReload((value) => value + 1);
                  })
                }
              >
                生成导出文件
              </Button>
            </Space>
            <Typography.Paragraph type="secondary" style={{ marginTop: 10 }}>
              勾选后，原始样本会一并放入 ZIP 的 originals 目录，并在清单中记录来源路径和文件摘要。
            </Typography.Paragraph>
            <Table
              rowKey="exportId"
              size="small"
              dataSource={jobs}
              pagination={{ pageSize: 5, showSizeChanger: false }}
              scroll={{ x: 650 }}
              columns={[
                {
                  title: '生成时间',
                  dataIndex: 'createdAt',
                  render: formatDisplayDateTime,
                },
                {
                  title: '文件大小',
                  dataIndex: 'fileSize',
                  render: fileSizeName,
                },
                { title: '格式', dataIndex: 'format' },
                {
                  title: '状态',
                  render: (_, row) => (
                    <Tag color={row.status === 'READY' ? 'success' : row.status === 'QUEUED' ? 'processing' : 'error'}>
                      {row.status === 'QUEUED'
                        ? '排队／生成中'
                        : row.status === 'EXPIRED'
                          ? '已过期'
                        : row.status === 'READY'
                          ? '可下载'
                          : `生成失败（${row.errorCode || '未知错误'}）`}
                    </Tag>
                  ),
                },
                {
                  title: '操作',
                  render: (_, row) => (
                    <Button
                      disabled={row.status !== 'READY' || busy}
                      onClick={() =>
                        void run(async () => {
                          const blob = await labelingBlob(
                              `/exports/${row.exportId}/download`,
                            ),
                            url = URL.createObjectURL(blob);
                          const anchor = document.createElement('a');
                          anchor.href = url;
                          anchor.download = `annotations-${row.format}-${row.exportId}.zip`;
                          anchor.click();
                          window.setTimeout(
                            () => URL.revokeObjectURL(url),
                            1000,
                          );
                        })
                      }
                    >
                      下载
                    </Button>
                  ),
                },
              ]}
            />
          </>
        )}
      </Card>
      </div>
    </div>
  );
}
