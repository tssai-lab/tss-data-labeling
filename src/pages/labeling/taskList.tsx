import { loadedPagination } from './presentation';
import { DisabledAction, HelpHint } from './SpecSettingsUi';
import { history, useLocation } from '@umijs/max';
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError, operationKey } from '@/services/labeling';
import type { Assignment, Package } from '@/services/labelingTasks';
import { tasks } from '@/services/labelingTasks';
import { labelingDateTime as formatDisplayDateTime } from './presentation';
import MySubmissions from './MySubmissions';
import StatusBadge from './StatusBadge';
import useOwnerAction from './useOwnerAction';
import WorkspaceLayout from './WorkspaceLayout';
import SectionPageHeader from './SectionPageHeader';
import ui from './workspaceUi.less';

type Row = Partial<Package> & Partial<Assignment>;
export default function TaskList() {
  const { pathname, search } = useLocation();
  const mine = pathname === '/labeling/assignments';
  const { message } = App.useApp();
  const releaseAction = useOwnerAction();
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseTarget, setReleaseTarget] = useState<Row | null>(null);
  const [filter, setFilter] = useState<string>();
  const [mineView, setMineView] = useState('tasks');
  const [submissionId, setSubmissionId] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [poolPage, setPoolPage] = useState(1);
  const [poolPageSize, setPoolPageSize] = useState(20);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [claiming, setClaiming] = useState('');
  const [canAnnotate, setCanAnnotate] = useState(false);
  const keys = useRef(new Map<string, string>());
  const version = useRef(0);
  const loadVersion = useRef(0);
  const [pageNumber, setPageNumber] = useState(1);
  const poolPageCount = Math.ceil(rows.length / poolPageSize);
  const visibleRows = mine
    ? filter ? rows.filter((row) => row.status === filter) : rows
    : rows.slice((poolPage - 1) * poolPageSize, poolPage * poolPageSize);

  async function load(next?: string | null): Promise<void> {
    const current = version.current;
    const request = ++loadVersion.current;
    const isCurrent = (): boolean => current === version.current && request === loadVersion.current;
    setBusy(true);
    setError('');
    try {
      if (mine) {
        const page = await tasks.mine(next);
        if (!isCurrent()) return;
        if (!next) setPageNumber(1);
        setRows((old) => next ? [...old, ...page.items] : page.items);
        setCursor(page.nextCursor);
      } else {
        // 读齐服务器分页后再计算总页数，避免把已读取页数当作总页数。
        const available = new Map<string, Row>();
        const seen = new Set<string>();
        let nextCursor: string | null = null;
        do {
          const page = await tasks.pool(nextCursor, undefined, 100);
          if (!isCurrent()) return;
          for (const row of page.items) {
            const id = row.roundId || row.packageId;
            if (!id) throw new Error('任务列表缺少任务包编号，请刷新后重试');
            available.set(id, row);
          }
          nextCursor = page.nextCursor;
          if (nextCursor && seen.has(nextCursor)) throw new Error('任务分页信息已变化，请刷新后重试');
          if (nextCursor) seen.add(nextCursor);
        } while (nextCursor);
        setRows([...available.values()]);
        setCursor(null);
        setPoolPage(1);
      }
    } catch (e) {
      if (isCurrent()) setError(describeLabelingError(e));
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }
  useEffect(() => {
    ++version.current;
    const requestedView = new URLSearchParams(search).get('view');
    setMineView(requestedView === 'submissions' ? requestedView : 'tasks');
    const current = version.current;
    setRows([]);
    setCursor(null);
    setPoolPage(1);
    setFilter(undefined);
    setPageNumber(1);
    setCanAnnotate(false);
    setClaiming('');
    void tasks
      .me()
      .then((me) => {
        if (current === version.current) {
          setCanAnnotate(me.canAnnotate);
        }
      })
      .catch((e) => {
        if (current === version.current) setError(describeLabelingError(e));
      });
    void load();
    return () => {
      ++version.current;
    };
  }, [mine, search]);

  function changePoolPage(page: number): void {
    if (busy || claiming || page < 1 || page > poolPageCount || page === poolPage) return;
    setPoolPage(page);
  }

  async function claim(row: Row) {
    if (claiming) return;
    const id = row.roundId || row.packageId || '';
    const current = version.current;
    const key = keys.current.get(id) || operationKey();
    keys.current.set(id, key);
    setClaiming(id);
    setError('');
    try {
      const result = row.roundId
        ? await tasks.claimRound(row.roundId, key)
        : await tasks.claim(id, key);
      if (current !== version.current) return;
      message.success('已领取，请逐样本保存草稿后提交整包');
      history.push(
        `/labeling/assignments/${encodeURIComponent(result.assignmentId)}`,
      );
    } catch (e) {
      if (current === version.current) setError(describeLabelingError(e));
    } finally {
      if (current === version.current) setClaiming('');
    }
  }

  async function releaseAssignment(): Promise<void> {
    const row = releaseTarget;
    if (
      !row?.assignmentId ||
      typeof row.revision !== 'number' ||
      !releaseReason.trim()
    )
      return;
    const current = version.current;
    const assignmentId = row.assignmentId;
    const body = { baseRevision: row.revision, reason: releaseReason.trim() };
    const value = await releaseAction.run(
      `release:${assignmentId}`,
      body,
      (key) => tasks.release(assignmentId, body.baseRevision, body.reason, key),
      '已放弃领取',
    );
    if (value && current === version.current) {
      keys.current.delete(row.roundId || row.packageId || '');
      setReleaseTarget(null);
      setReleaseReason('');
      void load();
    }
  }

  return (
    <WorkspaceLayout>
      <SectionPageHeader
        section={mine ? '我的任务' : '任务广场'}
        title={mine ? '我的标注任务' : '任务广场'}
        description={mine ? undefined : '查看开放任务包，核对项目与工作量后领取。'}
      />
      {mine && (
        <Tabs
          className={ui.taskSectionTabs}
          activeKey={mineView}
          onChange={setMineView}
          items={[
            { key: 'tasks', label: '领取任务' },
            { key: 'submissions', label: '提交记录' },
          ]}
        />
      )}
      {(error || releaseAction.error) && (
        <Alert
          type="error"
          showIcon
          message={error || releaseAction.error}
          style={{ marginBottom: 20 }}
        />
      )}
      {(!mine || mineView === 'tasks') && (
        <Card
          title={mine ? '已领取任务' : '可领取任务'}
          extra={
            <Button loading={busy} disabled={!!claiming} onClick={() => void load()}>
              刷新
            </Button>
          }
        >
          {mine && (
            <Space className={ui.taskListToolbar} wrap>
              <Input.Search
                aria-label="已知提交编号"
                placeholder="输入提交编号查看结果"
                value={submissionId}
                onChange={(event) => setSubmissionId(event.target.value)}
                onSearch={(value) => {
                  if (value.trim())
                    history.push(
                      `/labeling/submissions/${encodeURIComponent(value.trim())}`,
                    );
                }}
                enterButton="查看提交"
                style={{ width: 380, maxWidth: '100%' }}
              />

            </Space>
          )}
          <Table<Row>
            rowKey={(row) =>
              row.assignmentId || row.roundId || row.packageId || ''
            }
            dataSource={visibleRows}
            loading={busy}
            pagination={mine ? { ...loadedPagination(rows.length, !!cursor), current: pageNumber } : false}
            onChange={(pagination, filters, _sorter, extra) => {
              if (!mine) return;
              setFilter(filters.status?.[0] ? String(filters.status[0]) : undefined);
              setPageNumber(extra.action === 'filter' ? 1 : pagination.current || 1);
            }}
            locale={{
              emptyText: (
                <Empty
                  description={
                    mine
                      ? filter
                        ? '当前已加载任务中没有符合该状态的任务'
                        : '尚未领取任务，可前往任务广场'
                      : '暂无可领取任务，请先在项目内发布任务包'
                  }
                >
                  {mine && filter ? (
                    <Button onClick={() => setFilter(undefined)}>
                      清除状态筛选
                    </Button>
                  ) : (
                    <Button
                      type="primary"
                      onClick={() =>
                        history.push(mine ? '/labeling/tasks' : '/labeling')
                      }
                    >
                      {mine ? '前往任务广场' : '创建或发布项目'}
                    </Button>
                  )}
                </Empty>
              ),
            }}
            scroll={{ x: 700 }}
            columns={
              mine
                ? [
                    {
                      title: '任务名称',
                      dataIndex: 'projectName',
                      ellipsis: true,
                      render: (value: string | undefined) =>
                        value || '未命名任务',
                    },
                    {
                      title: '领取时间',
                      dataIndex: 'claimedAt',
                      width: 180,
                      render: formatDisplayDateTime,
                    },
                    {
                      title: '领取编号',
                      dataIndex: 'assignmentId',
                      ellipsis: true,
                    },
                    {
                      title: '任务包编号',
                      dataIndex: 'packageId',
                      ellipsis: true,
                    },
                    { title: '轮次', dataIndex: 'roundId', ellipsis: true },
                    { title: '席位', dataIndex: 'slotNo' },
                    {
                      title: <Space size={6}>状态<HelpHint text="状态筛选只作用于当前已加载的任务；可继续加载更多记录。" label="状态筛选说明" /></Space>,
                      key: 'status',
                      dataIndex: 'status',
                      filterMultiple: false,
                      filteredValue: filter ? [filter] : null,
                      filters: [
                        { text: '已领取', value: 'CLAIMED' }, { text: '标注中', value: 'IN_PROGRESS' },
                        { text: '已交回', value: 'SUBMITTED' }, { text: '已释放', value: 'RELEASED' },
                        { text: '已撤销', value: 'REVOKED' },
                      ],
                      render: (value: string) => (
                        <StatusBadge status={value}>
                          {(
                            {
                              CLAIMED: '已领取',
                              IN_PROGRESS: '标注中',
                              SUBMITTED: '已交回 · 待需求方审核',
                              RELEASED: '已释放', REVOKED: '已撤销',
                            } as Record<string, string>
                          )[value]}
                        </StatusBadge>
                      ),
                    },
                    {
                      title: '操作',
                      render: (_, row) => (
                        <Space wrap>
                          <Button
                            type="link"
                            disabled={
                              releaseAction.busy ||
                              ['RELEASED', 'REVOKED'].includes(row.status || '')
                            }
                            onClick={() =>
                              history.push(
                                `/labeling/assignments/${encodeURIComponent(row.assignmentId || '')}`,
                              )
                            }
                          >
                            {row.status === 'SUBMITTED'
                              ? '查看已交回包'
                              : '进入标注'}
                          </Button>
                          {['CLAIMED', 'IN_PROGRESS'].includes(
                            row.status || '',
                          ) && (
                            <Button
                              danger
                              type="link"
                              disabled={releaseAction.busy || busy}
                              onClick={() => {
                                setReleaseReason('');
                                setReleaseTarget(row);
                              }}
                            >
                              放弃领取
                            </Button>
                          )}
                        </Space>
                      ),
                    },
                  ]
                : [
                    { title: '项目', dataIndex: 'projectName' },
                    {
                      title: '标注说明',
                      dataIndex: 'instructions',
                      width: 280,
                      render: (value?: string) => (
                        <Typography.Text
                          title={value?.trim() || '未填写标注说明。'}
                          ellipsis
                          style={{ maxWidth: 260 }}
                        >
                          {value?.trim() || '未填写标注说明。'}
                        </Typography.Text>
                      ),
                    },
                    {
                      title: '发布时间',
                      dataIndex: 'publishedAt',
                      width: 180,
                      render: formatDisplayDateTime,
                    },
                    { title: '样本数', dataIndex: 'sampleCount' },
                    { title: '所需人数', dataIndex: 'requiredCount' },
                    { title: '剩余席位', dataIndex: 'remainingSlots' },
                    {
                      title: '操作',
                      render: (_, row) => (
                        <DisabledAction reason={busy ? '正在读取任务。' : !canAnnotate ? '当前账号没有标注资格。' : claiming ? '正在领取任务，请稍候。' : !row.remainingSlots ? '该任务包暂无空余席位。' : undefined}>
                        <Button
                          type="primary"
                          loading={claiming === (row.roundId || row.packageId)}
                          disabled={
                            busy || !canAnnotate ||
                            Boolean(claiming) ||
                            !row.remainingSlots
                          }
                          onClick={() => void claim(row)}
                        >
                          领取任务包
                        </Button></DisabledAction>
                      ),
                    },
                  ]
            }
          />
          {!mine && <nav className={ui.taskPoolPagination} aria-label="任务广场分页">
            <Typography.Text type="secondary">{busy ? '正在读取任务…' : `共 ${rows.length} 个任务包 · 共 ${poolPageCount} 页`}</Typography.Text>
            <div className={ui.taskPoolPagingControls}>
              <Select aria-label="任务广场每页条数" value={poolPageSize} disabled={busy || !!claiming}
                options={[10, 20, 50, 100].map((size) => ({ value: size, label: `${size} 条/页` }))}
                onChange={(size: number) => {
                  if (!busy && !claiming && size !== poolPageSize && [10, 20, 50, 100].includes(size)) {
                    setPoolPageSize(size);
                    setPoolPage(1);
                  }
                }} />
              <Button aria-label="任务广场上一页" disabled={busy || !!claiming || poolPage <= 1} onClick={() => changePoolPage(poolPage - 1)}>上一页</Button>
              <Select aria-label="任务广场页码" value={poolPageCount ? poolPage : undefined} placeholder="暂无页码" disabled={busy || !!claiming || !poolPageCount}
                options={Array.from({ length: poolPageCount }, (_, index) => ({ value: index + 1, label: `第 ${index + 1} 页` }))} onChange={changePoolPage} />
              <Button aria-label="任务广场下一页" disabled={busy || !!claiming || poolPage >= poolPageCount} onClick={() => changePoolPage(poolPage + 1)}>下一页</Button>
            </div>
          </nav>}
          {mine && cursor && (
            <Space style={{ marginTop: 16 }}>
              <Button loading={busy} onClick={() => void load(cursor)}>
                加载更多
              </Button>
            </Space>
          )}
        </Card>
      )}
      {mine && mineView === 'submissions' && (
        <Card>
          <MySubmissions />
        </Card>
      )}
      <Modal
        title="放弃领取"
        open={!!releaseTarget}
        onCancel={() => setReleaseTarget(null)}
        okText="确认放弃"
        cancelText="继续标注"
        confirmLoading={releaseAction.busy}
        okButtonProps={{ disabled: !releaseReason.trim() }}
        onOk={() => void releaseAssignment()}
      >
        <Typography.Paragraph>
          放弃后会释放席位，已保存的草稿保留在本次领取记录中。请填写原因。
        </Typography.Paragraph>
        <div style={{ paddingBottom: 24 }}>
          <Input.TextArea
            aria-label="放弃领取原因"
            placeholder="填写放弃原因"
            value={releaseReason}
            maxLength={1000}
            showCount
            autoSize={{ minRows: 3, maxRows: 6 }}
            onChange={(event) => setReleaseReason(event.target.value)}
          />
        </div>
      </Modal>
    </WorkspaceLayout>
  );
}
