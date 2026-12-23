import { completePagination } from './presentation';
import { history, useParams } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import { labelingDateTime as formatDisplayDateTime } from './presentation';
import { sampleName } from './resultDisplay';
import SubmissionIdentity from './SubmissionIdentity';
import LegacySubmission from './submission';
import WorkspaceLayout from './WorkspaceLayout';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import RecordDataEditor from './RecordDataEditor';
import { nativeEditorResult } from './nativeEditorResult';
import ProjectHeader from './ProjectHeader';
import ui from './workspaceUi.less';

export default function NativeSubmission() {
  const { submissionId = '' } = useParams<{ submissionId: string }>();
  const [submission, setSubmission] = useState<any>(),
    [review, setReview] = useState<any>(),
    [me, setMe] = useState<any>(),
    [sampleId, setSampleId] = useState(''),
    [corrected, setCorrected] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    setSubmission(undefined);
    void Promise.all([
      labelingJson<any>(`/submissions/${submissionId}`, {
        signal: abort.signal,
      }),
      labelingJson<any>(`/submissions/${submissionId}/review`, {
        signal: abort.signal,
      }),
      labelingJson<any>('/me', { signal: abort.signal }),
    ])
      .then(([s, r, user]) => {
        if (!abort.signal.aborted) {
          setSubmission(s);
          setReview(r);
          setMe(user);
          setSampleId(s.items[0]?.sampleId || '');
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(describeLabelingError(e));
      });
    return () => abort.abort();
  }, [submissionId]);
  if (submission?.items[0]?.resultFormat === 'label-studio-v1') {
    return (
      <WorkspaceLayout workbench focusMode>
        <Alert
          type="warning"
          showIcon
          message="历史提交已停用"
          description="该提交使用已移除的 Label Studio 规范，当前页面不再提供查看。"
        />
      </WorkspaceLayout>
    );
  }
  const firstFormat = submission?.items[0]?.resultFormat;
  const timeSeriesResult = firstFormat === 'energy-time-series-v1';
  const recordResult = ['structured-entity-result-v1', 'semi-structured-relation-result-v1'].includes(firstFormat);
  if (submission && !timeSeriesResult && !recordResult)
    return <LegacySubmission />;
  const item = submission?.items.find((row: any) => row.sampleId === sampleId);
  const reviewed = review?.items.find((row: any) => row.sampleId === sampleId);
  const envelope =
    corrected && reviewed?.action === 'MODIFY' ? reviewed.result : item?.result;
  const result = nativeEditorResult(envelope);
  const path =
    submission &&
    (submission.submittedBy === me?.actorId
      ? `/assignments/${submission.assignmentId}/samples/${sampleId}/data`
      : `/projects/${submission.projectId}/samples/${sampleId}/data`);
  const structuredResult = firstFormat === 'structured-entity-result-v1';
  return (
    <WorkspaceLayout workbench focusMode>
      <Space
        direction="vertical"
        size="middle"
        style={{ width: '100%', padding: 16 }}
      >
        <ProjectHeader name="已提交结果" backLabel="返回任务广场" onBack={() => history.push('/labeling/tasks')}
          context={submission ? <Tooltip title="原始提交只读。需求方修订会单独留存，不覆盖这份提交。" trigger={['hover', 'focus', 'click']}>
            <Tag className={ui.submissionFrozenTag} tabIndex={0}>只读</Tag>
          </Tooltip> : undefined} />
        {error && <Alert type="error" message={error} />}
        {!submission ? (
          !error && <Spin />
        ) : (
          <>
            <div className={ui.nativeSubmissionToolbar}>
              <SubmissionIdentity submission={submission} />
              <div className={ui.submissionVersionControl}>
                <span>提交版本：</span>
                <Select aria-label="提交版本" value={sampleId}
                  onChange={(id) => { setSampleId(id); setCorrected(false); }}
                  options={submission.items.map((row: any, index: number) => ({
                    value: row.sampleId, label: `${index + 1} · ${sampleName(row)}`, title: sampleName(row),
                  }))} />
              </div>
            {reviewed?.action === 'MODIFY' && (
              <Select
                aria-label="结果版本"
                value={corrected ? 'corrected' : 'original'}
                onChange={(value) => setCorrected(value === 'corrected')}
                options={[
                  { value: 'original', label: '原始提交' },
                  { value: 'corrected', label: '需求方修订结果' },
                ]}
              />
            )}
            </div>
            {reviewed?.reviewedBy && (
              <Typography.Paragraph>
                {reviewed.action === 'MODIFY' ? '修订人' : '核查人'}：
                <span title={reviewed.reviewedBy}>
                  {reviewed.reviewedByName || '未知用户'}
                </span>
                {'　'}
                {reviewed.action === 'MODIFY' ? '修订时间' : '核查时间'}：
                {formatDisplayDateTime(reviewed.reviewedAt)}
              </Typography.Paragraph>
            )}
            <details>
              <summary style={{ cursor: 'pointer' }}>
                任务包结果及核查结论
              </summary>
              <Card>
                <Table<any>
                  rowKey="sampleId"
                  size="small"
                  dataSource={submission.items}
                  pagination={completePagination(10, '个样本')}
                  columns={[
                    {
                      title: '样本',
                      render: (_, row) => (
                        <span title={row.sampleId}>{sampleName(row)}</span>
                      ),
                    },
                    {
                      title: '核查结论',
                      render: (_, row) => {
                        const action = review?.items.find(
                          (value: any) => value.sampleId === row.sampleId,
                        )?.action;
                        return (
                          (
                            {
                              ACCEPT: '已确认',
                              MODIFY: '需求方已修订并确认',
                              REJECT: '已退回重标',
                              CORRECTION: '待修正',
                            } as Record<string, string>
                          )[action] || '待核查'
                        );
                      },
                    },
                    {
                      title: '操作',
                      render: (_, row) => (
                        <Button
                          onClick={() => {
                            setSampleId(row.sampleId);
                            setCorrected(false);
                          }}
                        >
                          查看
                        </Button>
                      ),
                    },
                  ]}
                />
              </Card>
            </details>
            {!!reviewed?.reason && (
              <Alert message="核查说明" description={reviewed.reason} />
            )}
            {item && path && item.resultFormat === 'energy-time-series-v1' ? (
              <TimeSeriesWindowEditor
                key={`${sampleId}:${corrected}`}
                path={path}
                result={result}
                resultSchemaVersion={
                  submission.specification?.templateVersion ||
                  '1.0.0'
                }
                energyRules={submission.specification?.editorConfig?.energyRules}
                instructions={submission.specification?.instructions}
                instructionsDisplay="plain"
                labels={submission.specification?.labels || []}
                readOnly
              />
            ) : item && path && ['structured-entity-result-v1', 'semi-structured-relation-result-v1'].includes(item.resultFormat) ? (
              <RecordDataEditor
                key={`${sampleId}:${corrected}`}
                path={path}
                mode={structuredResult ? 'entity' : 'relation'}
                result={result}
                resultSchemaId={
                  submission.specification?.resultSchemaId ||
                  (structuredResult ? 'structured-entity-result@1.0.0' : 'semi-structured-relation-result@1.0.0')
                }
                entityLabels={submission.specification?.editorConfig?.entityLabels || []}
                relationLabels={structuredResult ? [] : submission.specification?.labels || []}
                instructions={submission.specification?.instructions}
                instructionsDisplay="plain"
                readOnly
              />
            ) : item && path && (
              <Alert type="warning" message="当前结果格式没有注册原生查看器" />
            )}
          </>
        )}
      </Space>
    </WorkspaceLayout>
  );
}
