import { auth } from './firebase';
import type {
  ShareFeedbackItem,
  ShareReviewStatus,
  ShareSnapshotFile,
  ShareSnapshotTask,
  WeekSlice,
  WeeklyShareRecord,
} from '../types';

async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sesi belum aktif. Silakan masuk terlebih dahulu.');
  return {
    Authorization: `Bearer ${token}`,
    ...(extra || {}),
  };
}

export interface CreateSharePayload {
  week: WeekSlice;
  workspaceName: string;
  note: string;
  files: ShareSnapshotFile[];
  tasks: ShareSnapshotTask[];
  expiresAt?: string | null;
  pin?: string;
  clearPin?: boolean;
}

export class ShareAccessError extends Error {
  status: number;
  requiresPin: boolean;
  expired: boolean;
  weekLabel?: string;
  workspaceName?: string;

  constructor(
    message: string,
    opts: { status: number; requiresPin?: boolean; expired?: boolean; weekLabel?: string; workspaceName?: string }
  ) {
    super(message);
    this.status = opts.status;
    this.requiresPin = Boolean(opts.requiresPin);
    this.expired = Boolean(opts.expired);
    this.weekLabel = opts.weekLabel;
    this.workspaceName = opts.workspaceName;
  }
}

export async function listMyShares(): Promise<WeeklyShareRecord[]> {
  const headers = await authHeaders();
  const res = await fetch('/api/shares/mine', { headers });
  if (!res.ok) throw new Error('Gagal memuat daftar tautan berbagi.');
  const data = (await res.json()) as { shares?: WeeklyShareRecord[] };
  return Array.isArray(data.shares) ? data.shares : [];
}

export async function createOrUpdateShare(payload: CreateSharePayload): Promise<WeeklyShareRecord> {
  const headers = await authHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/shares', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Gagal membuat tautan berbagi.');
  }
  const data = (await res.json()) as { share: WeeklyShareRecord };
  return data.share;
}

export async function revokeShare(token: string): Promise<void> {
  const headers = await authHeaders();
  const res = await fetch(`/api/shares/${encodeURIComponent(token)}`, {
    method: 'DELETE',
    headers,
  });
  if (!res.ok) {
    throw new Error('Gagal mencabut tautan berbagi.');
  }
}

export async function fetchPublicShare(token: string, pin?: string): Promise<WeeklyShareRecord> {
  const headers: Record<string, string> = {};
  if (pin && pin.trim()) {
    headers['x-share-pin'] = pin.trim();
  }
  const res = await fetch(`/api/shares/${encodeURIComponent(token)}`, { headers });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string;
      requiresPin?: boolean;
      expired?: boolean;
      weekLabel?: string;
      workspaceName?: string;
    };
    throw new ShareAccessError(
      err.error || 'Tautan laporan tidak ditemukan atau sudah dicabut.',
      {
        status: res.status,
        requiresPin: err.requiresPin,
        expired: err.expired || res.status === 410,
        weekLabel: err.weekLabel,
        workspaceName: err.workspaceName,
      }
    );
  }
  const data = (await res.json()) as { share: WeeklyShareRecord };
  return data.share;
}

export async function submitPublicFeedback(
  token: string,
  payload: { author: string; status: ShareReviewStatus; comment: string; fileId?: string; pin?: string }
): Promise<{ status: ShareReviewStatus; feedback: ShareFeedbackItem[] }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (payload.pin && payload.pin.trim()) {
    headers['x-share-pin'] = payload.pin.trim();
  }
  const res = await fetch(`/api/shares/${encodeURIComponent(token)}/feedback`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      author: payload.author,
      status: payload.status,
      comment: payload.comment,
      fileId: payload.fileId || undefined,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Gagal mengirim tanggapan.');
  }
  return (await res.json()) as { status: ShareReviewStatus; feedback: ShareFeedbackItem[] };
}

export function buildShareZipUrl(token: string, pin?: string): string {
  const base = `/api/shares/${encodeURIComponent(token)}/zip`;
  return pin && pin.trim() ? `${base}?pin=${encodeURIComponent(pin.trim())}` : base;
}

export interface ZipDownloadItem {
  storedName: string;
  name: string;
  folder?: string;
}

export async function downloadFilesAsZip(archiveName: string, items: ZipDownloadItem[]): Promise<void> {
  if (items.length === 0) throw new Error('Tidak ada berkas untuk diunduh.');
  const headers = await authHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/files/zip', {
    method: 'POST',
    headers,
    body: JSON.stringify({ archiveName, items }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Gagal membuat arsip ZIP.');
  }
  const blob = await res.blob();
  const safeName = archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function buildShareUrl(token: string): string {
  return `${window.location.origin}/?share=${encodeURIComponent(token)}`;
}
