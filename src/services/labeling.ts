import { redirectToLogin } from '@/utils/loginRedirect';
import { STORAGE_KEYS, storage } from '@/utils/storage';
import type { TaskBinding } from './labelingTemplates.mjs';

export type Page<T> = { items: T[]; nextCursor: string | null };
export type Label = { id: string; name: string };
export type SpecVersion = TaskBinding & {
  specVersionId: string;
  versionNo: number;
  labels: Label[];
  instructions: string;
};
export type Project = {
  templateId?: string;
  templateVersion?: string;
  projectId: string;
  name: string;
  description: string;
  taskType: string;
  status: string;
  revision: number;
  createdAt: string;
  specVersions?: SpecVersion[];
  sampleCount?: number;
  resourceCount?: number;
  activeImportCount?: number;
  datasetImported?: boolean;
  hasDisabledLegacySpec?: boolean;
};
export type Batch = {
  batchId: string;
  projectId: string;
  status: 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED';
  sizeBytes: number;
  receivedBytes: number;
  chunkSizeBytes: number;
  originalComplete: boolean;
  validSampleCount: number;
  resourceCount?: number;
  errorCount: number;
  errors: {
    sourcePath: string;
    sourceRow?: number;
    field?: string;
    code: string;
    message: string;
  }[];
  errorCode?: string | null;
};
export type Sample = {
  sampleId: string;
  projectId: string;
  batchId: string;
  sourcePath: string;
  mediaType: string;
  metadata: { width: number; height: number; sizeBytes: number };
};

export class LabelingError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public requestId?: string,
  ) {
    super(message);
    this.name = 'LabelingError';
  }
}

export function describeLabelingError(
  error: unknown,
  options: { includeRequestId?: boolean } = {},
): string {
  if (error instanceof LabelingError || error instanceof Error) {
    const e = error as Error &
      Partial<{ status: number; code: string; requestId: string }>;
    return `${e.status === 403 ? '标注身份或权限不足：' : ''}${e.message}${typeof e.code === 'string' ? `（${e.code}）` : ''}${options.includeRequestId !== false && typeof e.requestId === 'string' ? ` · 请求编号 ${e.requestId}` : ''}`;
  }
  return '操作失败';
}

const prefix = '/api/labeling/v1';
export function operationKey(): string {
  // getRandomValues also works on the existing HTTP deployment.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

async function response(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = storage.get<string>(STORAGE_KEYS.TOKEN);
  if (!token) {
    redirectToLogin();
    throw new LabelingError('请先登录', 401);
  }
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${prefix}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const error = body?.error;
    if (res.status === 401) {
      storage.remove(STORAGE_KEYS.TOKEN);
      redirectToLogin();
    }
    throw new LabelingError(
      typeof error?.message === 'string'
        ? error.message
        : `请求失败（${res.status}）`,
      res.status,
      typeof error?.code === 'string' ? error.code : undefined,
      body?.requestId,
    );
  }
  return res;
}

export async function labelingJson<T>(
  path: string,
  init?: RequestInit,
  allowNull = false,
): Promise<T> {
  const res = await response(path, init);
  const body = await res.json();
  if (
    !body ||
    !Object.hasOwn(body, 'data') ||
    (!allowNull && (body.data === null || typeof body.data !== 'object'))
  ) {
    throw new LabelingError(
      '接口响应格式异常，请检查标注服务的转发配置',
      res.status,
      undefined,
      body?.requestId,
    );
  }
  return body.data as T;
}

/** Authorized binary resources for the native editor and result downloads. */
export async function labelingBlob(
  path: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await response(path, { signal });
  return res.blob();
}

export function post<T>(path: string, body: unknown, key: string): Promise<T> {
  return labelingJson<T>(path, {
    method: 'POST',
    headers: {
      'Idempotency-Key': key,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export function pageQuery(cursor?: string | null): string {
  const query = new URLSearchParams({ limit: '20' });
  if (cursor) query.set('cursor', cursor);
  return query.toString();
}

/** Authorized ZIP download; tokens stay in headers. */
export async function labelingZip(
  path: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await response(path, { signal });
  const type = (res.headers.get('Content-Type') || '').split(';')[0];
  if (
    ![
      'application/zip',
      'application/octet-stream',
      'application/x-zip-compressed',
    ].includes(type)
  ) {
    throw new LabelingError('导出接口未返回 ZIP，请检查服务或网关', res.status);
  }
  return res.blob();
}

export async function sampleBlob(
  projectId: string,
  sampleId: string,
  signal: AbortSignal,
): Promise<Blob> {
  const res = await response(
    `/projects/${encodeURIComponent(projectId)}/samples/${encodeURIComponent(sampleId)}/file`,
    { signal },
  );
  if (
    ![
      'image/jpeg',
      'image/png',
      'image/tiff',
      'image/webp',
      'image/bmp',
    ].includes((res.headers.get('Content-Type') ?? '').split(';')[0])
  ) {
    throw new Error('图片接口未返回受支持的图片格式');
  }
  return res.blob();
}

export async function assignmentSampleBlob(
  assignmentId: string,
  sampleId: string,
  signal: AbortSignal,
): Promise<Blob> {
  const res = await response(
    `/assignments/${encodeURIComponent(assignmentId)}/samples/${encodeURIComponent(sampleId)}/file`,
    { signal },
  );
  if (
    !['image/jpeg', 'image/png'].includes(
      (res.headers.get('Content-Type') ?? '').split(';')[0],
    )
  )
    throw new Error('图片接口未返回 JPEG/PNG');
  return res.blob();
}
