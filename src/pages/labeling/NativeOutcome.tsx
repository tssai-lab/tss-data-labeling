import { Alert, Button, Card, Checkbox, Dropdown, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError, labelingBlob, labelingJson, operationKey, post } from '@/services/labeling';
import { collectPages, type NativeProject, type NativeSpec } from '@/services/nativeLabeling';
import { formatDisplayDateTime } from '@/utils/formatDateTime';
import OutcomeDetails from './OutcomeDetails';
import { HelpHint } from './SpecSettingsUi';
import { fileSizeName, sampleName } from './resultDisplay';
import styles from './outcome.less';

function displaySnapshotName(snapshot: { name?: string; createdAt?: string; finalSnapshotId?: string }): string {
  const name = snapshot.name?.trim();
  if (name && name !== '确认成果') return name;
  const createdAt = formatDisplayDateTime(snapshot.createdAt);
  return `成果版本 · ${createdAt !== '-' ? createdAt : snapshot.finalSnapshotId?.slice(0, 8) || '未命名'}`;
}

const formatNames: Record<string, string> = {
  'classification-csv-zip': '图片分类 CSV · ZIP',
  'multilabel-csv-zip': '多标签分类 CSV · ZIP',
  JSONL: '分类结果 JSONL · ZIP',
  'time-series-window-csv-zip': '时序窗口 CSV · ZIP',
  'time-series-window-jsonl-zip': '时序窗口 JSONL · ZIP',
  'structured-csv-zip': '结构化 CSV · ZIP',
  'structured-jsonl-zip': '结构化 JSONL · ZIP',
  'structured-parquet-zip': '结构化 Parquet · ZIP',
  'documents-jsonl-sidecar-zip': '原文档与关系标注 · ZIP',
  JSON: '任务与标注 JSON · ZIP', JSON_MIN: '精简标注 JSON · ZIP', CSV: 'CSV 表格 · ZIP', TSV: 'TSV 表格 · ZIP',
};

export default function NativeOutcome({ project, reviews, snapshots, run, refresh, busy }: {
  project: NativeProject;
  version?: NativeSpec;
  reviews: any[];
  snapshots: any[];
  onVersionChange: (id: string) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void;
  busy: boolean;
}) {
  const [scope, setScope] = useState('current');
  const [exportOpen, setExportOpen] = useState(false);
  const generating = useRef(false);
  const [name, setName] = useState('');
  const [formats, setFormats] = useState<any[]>([]);
  const [format, setFormat] = useState('');
  const [includeOriginals, setIncludeOriginals] = useState(true);
  const [jobs, setJobs] = useState<any[]>([]);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [renameId, setRenameId] = useState('');
  const [renameName, setRenameName] = useState('');
  const [detailId, setDetailId] = useState('');
  const attempt = useRef<{ signature: string; key: string } | undefined>(undefined);
  const orderedSnapshots = [...snapshots].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const confirmed = [...new Map(reviews.filter((review) => review.status === 'ACCEPTED').map((review) => [review.sampleId, review])).values()];
  const selectedSnapshot = snapshots.find((snapshot) => snapshot.finalSnapshotId === scope);
  const current = scope === 'current';
  const count = current ? confirmed.length : selectedSnapshot?.sampleCount || 0;
  const writable = ['DRAFT', 'OPEN'].includes(project.status);
  const pending = jobs.some((job) => ['QUEUED', 'RUNNING', 'PROCESSING'].includes(job.status));

  useEffect(() => {
    const abort = new AbortController();
    setFormats([]);
    setError('');
    const path = current ? `/projects/${project.projectId}/plugin-export-formats` : `/final-snapshots/${scope}/plugin-export-formats`;
    void labelingJson<any>(path, { signal: abort.signal }).then((value) => {
      if (abort.signal.aborted) return;
      setFormats(value.formats);
      setFormat((previous) => value.formats.some((item: any) => item.name === previous && item.enabled)
        ? previous : value.formats.find((item: any) => item.enabled)?.name || '');
    }).catch((reason) => { if (!abort.signal.aborted) setError(describeLabelingError(reason)); });
    return () => abort.abort();
  }, [project.projectId, scope, current, reviews]);

  useEffect(() => {
    const abort = new AbortController();
    void collectPages<any>(`/projects/${project.projectId}/exports`, abort.signal).then((list) => {
      if (!abort.signal.aborted) setJobs(list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))));
    }).catch((reason) => { if (!abort.signal.aborted) setError(describeLabelingError(reason)); });
    return () => abort.abort();
  }, [project.projectId, reload]);

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setReload((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, [pending]);

  async function generate(): Promise<void> {
    if (generating.current || !count || (current && !writable) || !formats.some((item) => item.name === format && item.enabled)) return;
    generating.current = true;
    setError('');
    setNotice('');
    const body = current ? { name: name.trim() || undefined, format, includeOriginals }
      : { format, includeOriginals, finalSnapshotIds: [scope] };
    const signature = JSON.stringify({ projectId: project.projectId, scope, body });
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: operationKey() };
    try {
      const response = await post<any>(`/projects/${project.projectId}/${current ? 'deliveries' : 'exports'}`, body, attempt.current.key);
      attempt.current = undefined;
      setName('');
      setExportOpen(false);
      setNotice(`导出任务已创建，包含 ${current ? response.snapshot.sampleCount : count} 个样本，可在交付记录中查看进度并下载。`);
      setReload((value) => value + 1);
      refresh();
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      generating.current = false;
    }
  }

  function completeProject(): void {
    const latest = orderedSnapshots[0];
    Modal.confirm({
      title: '确认完成项目？',
      content: '完成后不能修改或发布任务。请先结束已发布任务并导出最新结果。',
      okText: '完成项目', cancelText: '取消',
      onOk: () => run(async () => {
        await post(`/projects/${project.projectId}/complete`, { finalSnapshotId: latest.finalSnapshotId, baseRevision: project.revision }, operationKey());
        refresh();
      }),
    });
  }

  return <div className={styles.workspace}>
    <Card className={styles.panel} title="导出成果" extra={
      <Dropdown trigger={['click']} menu={{ items: [{ key: 'complete', label: '完成项目', disabled: !orderedSnapshots.length || !writable || busy }], onClick: completeProject }}>
        <Button type="text">项目更多操作</Button>
      </Dropdown>
    }>
      {error && !exportOpen && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      <div className={styles.scopeRow}>
        <label className={styles.scopeField}><span>导出范围</span>
          <Select aria-label="导出范围" value={scope} disabled={busy || exportOpen} onChange={(value) => { setScope(value); setNotice(''); }} options={[
            { value: 'current', label: '当前已确认结果' },
            ...orderedSnapshots.map((snapshot) => ({ value: snapshot.finalSnapshotId, label: displaySnapshotName(snapshot) })),
          ]} />
        </label>
        <HelpHint text="仅导出已确认结果。每次导出保留一份可追溯的成果，内容未变化时复用已有版本。尚无确认结果时，请先在核查与重标中确认样本。" label="导出范围说明" />
        {!current && <Button onClick={() => setDetailId(scope)}>查看成果明细</Button>}
        <span className={styles.exportAction} title={!count ? '暂无已确认结果，请先在核查与重标中确认样本。' : current && !writable ? '当前项目只读，可选择历史成果版本导出。' : undefined}>
          <Button type="primary" disabled={busy || !count || (current && !writable)} onClick={() => setExportOpen(true)}>导出</Button>
        </span>
      </div>
      {current && <Table tableLayout="fixed" rowKey="sampleId" size="small" dataSource={confirmed} scroll={{ x: 600 }}
        pagination={{ pageSize: 5, showSizeChanger: false, hideOnSinglePage: false,
          showTotal: (total) => `共 ${total} 个样本 · 共 ${Math.max(1, Math.ceil(total / 5))} 页` }}
        locale={{ emptyText: '暂无已确认样本' }} columns={[
          { title: '样本', render: (_, row) => sampleName(row) },
          { title: '来源规范', width: 150, render: (_, row) => `第 ${project.specVersions.find((spec) => spec.specVersionId === row.specVersionId)?.versionNo || '—'} 版` },
        ]} />}

    </Card>

    <Card className={styles.panel} title="交付记录" extra={<Button disabled={busy} onClick={() => setReload((value) => value + 1)}>刷新</Button>}>
      <Table tableLayout="fixed" rowKey="exportId" size="small" dataSource={jobs} scroll={{ x: 850 }} pagination={{ pageSize: 5, showSizeChanger: false, hideOnSinglePage: false, showTotal: (total) => `共 ${total} 条记录 · 共 ${Math.max(1, Math.ceil(total / 5))} 页` }}
        locale={{ emptyText: '还没有交付记录，点击上方“导出”创建导出任务。' }} columns={[
          { title: '成果名称', render: (_, row) => (row.finalSnapshotIds || []).map((id: string) => {
            const snapshot = snapshots.find((item) => item.finalSnapshotId === id);
            return snapshot ? displaySnapshotName(snapshot) : '成果信息读取中';
          }).join('、') || '历史成果' },
          { title: '样本数', dataIndex: 'sampleCount' },
          { title: '格式', render: (_, row) => formatNames[row.format] || row.format },
          { title: '生成时间', dataIndex: 'createdAt', render: formatDisplayDateTime },
          { title: '文件大小', dataIndex: 'fileSize', render: fileSizeName },
          { title: '状态', render: (_, row) => <Tag color={['SUCCEEDED', 'READY'].includes(row.status) ? 'success' : ['QUEUED', 'RUNNING', 'PROCESSING'].includes(row.status) ? 'processing' : 'error'}>
            {({ SUCCEEDED: '可下载', READY: '可下载', QUEUED: '生成中', RUNNING: '生成中', PROCESSING: '生成中', EXPIRED: '已过期' } as Record<string, string>)[row.status] || `生成失败（${row.errorCode || '未知错误'}）`}
          </Tag> },
          { title: '操作', render: (_, row) => <Space wrap size={6}>
            <Button disabled={!['SUCCEEDED', 'READY'].includes(row.status) || busy} onClick={() => void run(async () => {
              const blob = await labelingBlob(`/exports/${row.exportId}/download`), url = URL.createObjectURL(blob);
              const anchor = document.createElement('a'); anchor.href = url; anchor.download = `annotations-${row.exportId}.zip`; anchor.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            })}>下载</Button>
            {(row.finalSnapshotIds || []).map((id: string) => <Button key={id} onClick={() => setDetailId(id)}>查看明细</Button>)}
            {row.finalSnapshotIds?.length === 1 && <Button disabled={!writable || busy} onClick={() => {
              const snapshot = snapshots.find((item) => item.finalSnapshotId === row.finalSnapshotIds[0]);
              setRenameId(row.finalSnapshotIds[0]); setRenameName(snapshot?.name === '确认成果' ? '' : snapshot?.name || '');
            }}>改名</Button>}
          </Space> },
        ]} />
      <details className={styles.historyDetails}><summary>历史成果版本（{orderedSnapshots.length}）</summary>
        <HelpHint text="用于回看或重新导出历史成果；相同内容只保留一个版本。" label="历史成果说明" />
        <Table tableLayout="fixed" rowKey="finalSnapshotId" size="small" dataSource={orderedSnapshots} scroll={{ x: 650 }} pagination={{ pageSize: 5, showSizeChanger: false, hideOnSinglePage: false, showTotal: (total) => `共 ${total} 个版本 · 共 ${Math.max(1, Math.ceil(total / 5))} 页` }} columns={[
          { title: '成果名称', render: (_, row) => displaySnapshotName(row) },
          { title: '样本数', dataIndex: 'sampleCount' },
          { title: '创建时间', dataIndex: 'createdAt', render: formatDisplayDateTime },
          { title: '操作', render: (_, row) => <Space wrap size={6}>
            <Button onClick={() => setDetailId(row.finalSnapshotId)}>查看明细</Button>
            <Button onClick={() => { setScope(row.finalSnapshotId); setNotice(''); setExportOpen(true); }}>重新导出</Button>
            <Button disabled={!writable || busy} onClick={() => { setRenameId(row.finalSnapshotId); setRenameName(row.name === '确认成果' ? '' : row.name || ''); }}>改名</Button>
            <Button danger disabled={!writable || busy} onClick={() => Modal.confirm({
              title: '删除成果版本？', content: '已有导出记录的成果版本不能删除。', okText: '删除', cancelText: '取消', okButtonProps: { danger: true },
              onOk: () => run(async () => {
                await labelingJson(`/final-snapshots/${row.finalSnapshotId}`, { method: 'DELETE' });
                if (scope === row.finalSnapshotId) setScope('current');
                refresh();
              }),
            })}>删除</Button>
          </Space> },
        ]} />
      </details>
    </Card>
    <Modal title="导出成果" open={exportOpen} okText="生成导出包" cancelText="取消"
      confirmLoading={busy} closable={!busy} maskClosable={!busy} cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ disabled: busy || !count || (current && !writable) || !formats.some((item) => item.name === format && item.enabled) }}
      onCancel={() => { if (!busy) setExportOpen(false); }} onOk={() => void run(generate)}>
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      <div className={styles.exportDialogFields}>
        <div className={styles.dialogScope}><strong>{current ? '当前已确认结果' : selectedSnapshot ? displaySnapshotName(selectedSnapshot) : '历史成果'}</strong><span>{count} 个样本</span></div>
        <label className={styles.nameField}><span>导出格式</span>
          <Select aria-label="导出格式" placeholder="请选择导出格式" value={format || undefined} disabled={busy || !formats.length} onChange={setFormat}
            options={formats.map((item) => ({ value: item.name, label: formatNames[item.name] || item.title, disabled: !item.enabled }))} />
        </label>
        {current && <label className={styles.nameField}><span>成果名称（可选）</span>
          <Input aria-label="成果名称（可选）" placeholder="留空自动命名" value={name} maxLength={120} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </label>}
        <div className={styles.dialogOption}>
          <Checkbox checked={includeOriginals} disabled={busy} onChange={(event) => setIncludeOriginals(event.target.checked)}>包含原始数据集</Checkbox>
          <HelpHint text={['STRUCTURED', 'SEMI_STRUCTURED'].includes(project.taskType) ? '原始文件按原样附带，可能包含同文件中的其他记录；仅标注结果限定为已确认样本。' : '导出包中同时附带原始数据集文件。'} label="原始数据集说明" />
        </div>
        <div className={styles.dialogOption}><span>成果版本规则</span><HelpHint text="仅导出已确认结果。每次导出保留一份可追溯的成果，内容未变化时复用已有版本。" /></div>
      </div>
    </Modal>
    <Modal title="修改成果名称" open={!!renameId} okText="保存名称" cancelText="取消" okButtonProps={{ disabled: !renameName.trim(), loading: busy }} onCancel={() => setRenameId('')}
      onOk={() => void run(async () => {
        await labelingJson(`/final-snapshots/${renameId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': operationKey() }, body: JSON.stringify({ name: renameName.trim() }) });
        setRenameId(''); refresh();
      })}>
      <Input aria-label="新的成果版本名称" value={renameName} maxLength={120} onChange={(event) => setRenameName(event.target.value)} />
    </Modal>
    <Modal title="成果明细" open={!!detailId} footer={null} width={1000} onCancel={() => setDetailId('')} destroyOnHidden>
      {detailId && <OutcomeDetails key={detailId} snapshotId={detailId} versions={project.specVersions} />}
    </Modal>
  </div>;
}
