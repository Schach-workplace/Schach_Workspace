import { webEnv } from '@/webEnv';
import { isIntelligenceRawExpiry } from '../../../shared/intelligence/rawExpiry';
import { businessAttemptGeneration } from '../../../shared/business/attempts';
import { companyLogoPath } from '../../../shared/companySettings';
import { webClientHeaders } from './clientInfo';
const base = (webEnv.VITE_API_URL ?? '').replace(/\/$/, '');

/** Absolute URL of a server path that already starts with `/api` (media sources). */
export function serverURL(apiPath: string) {
  return `${base}${apiPath}`;
}

export function companyLogoURL(companyId: string, logoId: string) {
  return `${base}/api${companyLogoPath(companyId, logoId)}`;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    /** Additive detail, e.g. why a replay position needs a snapshot (T016). */
    public reason = '',
    /** T051: what a refused retention change would delete now. */
    public effect?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
export async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal; keepalive?: boolean } = {},
): Promise<T> {
  const { method = 'GET', body, signal, keepalive } = options;
  const capturedGeneration = businessAttemptGeneration();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...webClientHeaders(`${base}/api${path}`),
  };
  if (body !== undefined && !(body instanceof FormData))
    headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`${base}/api${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      signal,
      // A keepalive request outlives the page (a leave sent on tab close),
      // with the same cookie authentication as any other request.
      ...(keepalive ? { keepalive: true } : {}),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(
      'Cannot reach the server. Check the connection and keep your changes open before retrying.',
      0,
      'network',
    );
  }
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    let code = 'request_failed';
    let reason = '';
    let effect: unknown;
    try {
      const error = await response.json();
      message = error.error?.message || error.message || message;
      code = error.error?.code || error.code || code;
      reason = typeof error.error?.reason === 'string' ? error.error.reason : '';
      effect = error.error?.effect;
    } catch {
      /* A proxy may return a non-JSON error. */
    }
    if (capturedGeneration === businessAttemptGeneration() && code === 'password_change_required') {
      window.dispatchEvent(new Event('schach-password-change-required'));
    } else if (
      capturedGeneration === businessAttemptGeneration() &&
      path !== '/auth/login' &&
      !isIntelligenceRawExpiry(path, method, response.status, code) &&
      (response.status === 401 || (response.status === 403 && path.startsWith('/companies/')))
    )
      window.dispatchEvent(
        new CustomEvent('schach-api-hard-denial', { detail: { status: response.status, path, code } }),
      );
    throw new ApiError(message, response.status, code, reason, effect);
  }
  if (response.status === 204) return { ok: true } as T;
  return response.json() as Promise<T>;
}
export async function fetchAttachment(companyId: string, attachmentId: string): Promise<Blob> {
  const r = await fetch(
    `${base}/api/companies/${encodeURIComponent(companyId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { credentials: 'include' },
  );
  if (!r.ok)
    throw new ApiError(
      'This file could not be downloaded. Refresh your workspace and check your access.',
      r.status,
      'download_failed',
    );
  return r.blob();
}

export async function fetchExpenseReceipt(companyId: string, receiptId: string): Promise<Blob> {
  const response = await fetch(
    `${base}/api/companies/${encodeURIComponent(companyId)}/expense-receipts/${encodeURIComponent(receiptId)}`,
    { credentials: 'include' },
  );
  if (!response.ok)
    throw new ApiError(
      'This receipt could not be downloaded. Refresh your workspace and check your access.',
      response.status,
      'download_failed',
    );
  return response.blob();
}

/** T051.03: downloads an approved audit export (each download is audited). */
export async function downloadAuditExport(companyId: string, exportId: string): Promise<Blob> {
  const response = await fetch(
    `${base}/api/companies/${encodeURIComponent(companyId)}/connect/v2/policy/audit-exports/${encodeURIComponent(exportId)}/download`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'text/csv' },
      body: '{}',
    },
  );
  if (!response.ok) {
    let message = 'This export could not be downloaded.';
    let code = 'download_failed';
    try {
      const error = (await response.json()).error;
      message = error?.message || message;
      code = error?.code || code;
    } catch {
      /* proxy response */
    }
    throw new ApiError(message, response.status, code);
  }
  return response.blob();
}

export async function fetchReportCSV(path: string): Promise<Blob> {
  const response = await fetch(`${base}/api${path}`, {
    credentials: 'include',
    headers: { Accept: 'text/csv' },
  });
  if (!response.ok) {
    let message = 'Report export is unavailable. Refresh the report and retry.';
    try {
      message = (await response.json()).error?.message || message;
    } catch {
      /* proxy response */
    }
    throw new ApiError(message, response.status, 'report_export_failed');
  }
  return response.blob();
}

// A private report has an exact length. Abort, revocation or a truncated stream
// discards the partial body before a cooperative client creates a download URL.
export async function fetchHistoricalCSV(
  path: string,
  signal: AbortSignal,
  expectedLength: number,
): Promise<Blob> {
  const response = await fetch(`${base}/api${path}`, {
    credentials: 'include',
    headers: { Accept: 'text/csv' },
    signal,
  });
  if (!response.ok)
    throw new ApiError(
      'Report access changed or the export expired. Recheck the report.',
      response.status,
      'report_download_failed',
    );
  const blob = await response.blob();
  if (signal.aborted) throw new DOMException('Download cancelled', 'AbortError');
  if (blob.size !== expectedLength || expectedLength > 16 * 1024 * 1024)
    throw new ApiError(
      'The report download was incomplete. Retry after checking access.',
      0,
      'incomplete_download',
    );
  return blob;
}
