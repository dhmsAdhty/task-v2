import { auth } from './firebase';
import type { TaskStatus } from './validation';

export interface LegacyManifestFolder {
  date: string;
  name: string;
  path: string;
  parentPath: string;
}

export interface LegacyManifestFile {
  id: string;
  name: string;
  category: string;
  date: string;
  subfolder: string;
  ext: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  supported: boolean;
  oversized: boolean;
}

export interface LegacyManifestTask {
  id: string;
  title: string;
  category: string;
  status: TaskStatus;
  date: string;
}

export interface LegacyImportPreview {
  sourceOrigin: string;
  exportedAt: string;
  folders: LegacyManifestFolder[];
  files: LegacyManifestFile[];
  tasks: LegacyManifestTask[];
  truncated: boolean;
}

export interface ImportedServerFile {
  fileId: string;
  name: string;
  storedName: string;
  thumbName: string;
  mimeType: string;
  ext: string;
  sizeBytes: number;
  uploadMs: number;
  url: string;
  thumbUrl: string;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sesi belum aktif. Silakan masuk terlebih dahulu.');
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function previewLegacyImport(params: {
  baseUrl: string;
  token: string;
}): Promise<LegacyImportPreview> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/import/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      baseUrl: params.baseUrl.trim(),
      token: params.token.trim(),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as LegacyImportPreview & { error?: string };
  if (!res.ok) {
    throw new Error(
      data?.error ||
        `Gagal memeriksa API sistem lama (HTTP ${res.status}). Pastikan server sudah siap lalu coba lagi.`
    );
  }
  return data;
}

export async function importLegacyFileToServer(params: {
  baseUrl: string;
  token: string;
  downloadUrl: string;
  name: string;
  ext: string;
}): Promise<ImportedServerFile> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/import/file', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      baseUrl: params.baseUrl.trim(),
      token: params.token.trim(),
      downloadUrl: params.downloadUrl,
      name: params.name,
      ext: params.ext,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as ImportedServerFile & { error?: string };
  if (!res.ok) {
    throw new Error(
      data?.error || `Gagal menyalin berkas "${params.name}" (HTTP ${res.status}).`
    );
  }
  return data;
}
