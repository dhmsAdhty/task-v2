import { auth } from './firebase';
import { isRasterExt } from './validation';

export interface UploadedFilePayload {
  fileId: string;
  name: string;
  storedName: string;
  thumbName: string;
  mimeType: string;
  ext: string;
  sizeBytes: number;
  originalSizeBytes: number;
  convertedWebp: boolean;
  uploadMs: number;
  url: string;
  thumbUrl: string;
}

const signedUrlCache = new Map<string, { url: string; exp: number }>();

export async function getAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Silakan masuk terlebih dahulu.');
  return user.getIdToken();
}

const CONVERTIBLE_TO_WEBP_EXTS = new Set(['png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff']);
const WEBP_MAX_DIMENSION = 2560;
const WEBP_QUALITY = 0.82;
const THUMB_MAX_DIMENSION = 560;
const THUMB_QUALITY = 0.78;
const LARGE_WEBP_THRESHOLD = 1.5 * 1024 * 1024; // Re-optimize existing WebP only if > 1.5 MB

function replaceExtWithWebp(filename: string): string {
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx <= 0) return `${filename}.webp`;
  return `${filename.slice(0, dotIdx)}.webp`;
}

function canvasToWebpBlob(
  img: HTMLImageElement,
  maxDim: number,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          // Ensure the browser actually encoded WebP (some older engines fall back to PNG)
          if (blob && blob.type === 'image/webp') {
            resolve(blob);
          } else {
            resolve(null);
          }
        },
        'image/webp',
        quality
      );
    } catch {
      resolve(null);
    }
  });
}

function loadImageFromFile(file: File): Promise<{ img: HTMLImageElement; revoke: () => void } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(objectUrl) });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

/**
 * Decodes raster images once to produce a lightweight WebP main upload and a compact WebP thumbnail.
 * Preserves GIF animation, SVG vectors, and professional master formats (PSD/AI/FIG/PDF/etc.) untouched.
 */
async function prepareUploadAssets(file: File): Promise<{
  uploadFile: File;
  thumbBlob: Blob | null;
  convertedWebp: boolean;
  originalSizeBytes: number;
}> {
  const originalSizeBytes = file.size;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const shouldConvert =
    CONVERTIBLE_TO_WEBP_EXTS.has(ext) || (ext === 'webp' && file.size > LARGE_WEBP_THRESHOLD);
  const shouldThumb = isRasterExt(ext) || CONVERTIBLE_TO_WEBP_EXTS.has(ext);

  if (!shouldConvert && !shouldThumb) {
    return { uploadFile: file, thumbBlob: null, convertedWebp: false, originalSizeBytes };
  }

  const loaded = await loadImageFromFile(file);
  if (!loaded) {
    return { uploadFile: file, thumbBlob: null, convertedWebp: false, originalSizeBytes };
  }

  try {
    let uploadFile = file;
    let convertedWebp = false;

    if (shouldConvert) {
      const webpBlob = await canvasToWebpBlob(loaded.img, WEBP_MAX_DIMENSION, WEBP_QUALITY);
      if (webpBlob) {
        const isSmaller = webpBlob.size < file.size;
        // For non-WebP sources, convert whenever smaller (or for BMP/TIFF which are huge raw formats)
        if (ext !== 'webp' ? isSmaller || ext === 'bmp' || ext === 'tif' || ext === 'tiff' : isSmaller) {
          const nextName = ext === 'webp' ? file.name : replaceExtWithWebp(file.name);
          uploadFile = new File([webpBlob], nextName, {
            type: 'image/webp',
            lastModified: file.lastModified,
          });
          convertedWebp = true;
        }
      }
    }

    const thumbBlob = shouldThumb
      ? await canvasToWebpBlob(loaded.img, THUMB_MAX_DIMENSION, THUMB_QUALITY)
      : null;

    return { uploadFile, thumbBlob, convertedWebp, originalSizeBytes };
  } finally {
    loaded.revoke();
  }
}

export async function streamUploadFile(params: {
  file: File;
  onPreparing?: () => void;
  onUploading?: (info: { name: string; sizeBytes: number; originalSizeBytes: number; convertedWebp: boolean }) => void;
  onProgress: (info: { loaded: number; total: number; progress: number; speedMbps: number; elapsedMs: number }) => void;
}): Promise<UploadedFilePayload> {
  const { file, onPreparing, onUploading, onProgress } = params;
  const token = await getAuthToken();

  onPreparing?.();
  const { uploadFile, thumbBlob, convertedWebp, originalSizeBytes } = await prepareUploadAssets(file);
  onUploading?.({
    name: uploadFile.name,
    sizeBytes: uploadFile.size,
    originalSizeBytes,
    convertedWebp,
  });

  const formData = new FormData();
  formData.append('file', uploadFile, uploadFile.name);
  if (thumbBlob) {
    formData.append('thumb', thumbBlob, 'thumb.webp');
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const startedAt = performance.now();

    xhr.open('POST', '/api/files/upload', true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const elapsedMs = Math.max(1, performance.now() - startedAt);
      const speedMbps = (event.loaded / (1024 * 1024)) / (elapsedMs / 1000);
      const progress = Math.min(99, Math.round((event.loaded / event.total) * 100));
      onProgress({
        loaded: event.loaded,
        total: event.total,
        progress,
        speedMbps,
        elapsedMs,
      });
    };

    xhr.onload = () => {
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as Omit<
            UploadedFilePayload,
            'originalSizeBytes' | 'convertedWebp'
          >;
          const speedMbps = (uploadFile.size / (1024 * 1024)) / (elapsedMs / 1000);
          onProgress({
            loaded: uploadFile.size,
            total: uploadFile.size,
            progress: 100,
            speedMbps,
            elapsedMs,
          });
          // Seed signed cache immediately
          const exp = Date.now() + 90 * 60 * 1000;
          if (data.storedName && data.url) {
            signedUrlCache.set(data.storedName, { url: data.url, exp });
          }
          if (data.thumbName && data.thumbUrl) {
            signedUrlCache.set(data.thumbName, { url: data.thumbUrl, exp });
          }
          resolve({
            ...data,
            originalSizeBytes,
            convertedWebp,
          });
        } catch {
          reject(new Error('Respons server unggahan tidak valid.'));
        }
      } else {
        let message = 'Gagal mengunggah file.';
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (typeof parsed?.error === 'string') message = parsed.error;
        } catch {
          // keep default
        }
        reject(new Error(message));
      }
    };

    xhr.onerror = () => reject(new Error('Koneksi ke server unggahan terputus.'));
    xhr.onabort = () => reject(new Error('Unggahan dibatalkan.'));
    xhr.send(formData);
  });
}

export async function getSignedUrlsBatch(storedNames: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];

  for (const name of storedNames) {
    if (!name) continue;
    const cached = signedUrlCache.get(name);
    if (cached && cached.exp - now > 60_000) {
      result[name] = cached.url;
    } else {
      missing.push(name);
    }
  }

  if (missing.length === 0) return result;
  const user = auth.currentUser;
  if (!user) return result;

  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/files/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ storedNames: missing }),
    });
    if (!res.ok) return result;
    const data = (await res.json()) as { urls?: Record<string, string>; exp?: number };
    const exp = typeof data.exp === 'number' ? data.exp : now + 60 * 60 * 1000;
    if (data.urls) {
      for (const [key, url] of Object.entries(data.urls)) {
        signedUrlCache.set(key, { url, exp });
        result[key] = url;
      }
    }
  } catch {
    // caller handles fallback gracefully
  }

  return result;
}

export async function deleteServerFile(storedName: string, thumbName: string): Promise<void> {
  const token = await getAuthToken();
  const qs = thumbName ? `?thumb=${encodeURIComponent(thumbName)}` : '';
  const res = await fetch(`/api/files/${encodeURIComponent(storedName)}${qs}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  signedUrlCache.delete(storedName);
  if (thumbName) signedUrlCache.delete(thumbName);
  if (!res.ok) {
    throw new Error('Gagal menghapus berkas dari server.');
  }
}

export function withDownloadParam(signedUrl: string, displayName: string): string {
  const trimmed = (signedUrl || '').trim();
  const isSafeRelative = trimmed.startsWith('/') && !trimmed.startsWith('//');
  const isSafeHttp = /^https?:\/\//i.test(trimmed);
  if (!isSafeRelative && !isSafeHttp) {
    return '#';
  }
  const sep = trimmed.includes('?') ? '&' : '?';
  return `${trimmed}${sep}download=1&name=${encodeURIComponent(displayName)}`;
}

export interface StorageUsageInfo {
  usedBytes: number;
  quotaBytes: number;
  fileCount: number;
  persistentSecret: boolean;
}

export async function fetchStorageUsage(): Promise<StorageUsageInfo> {
  const token = await getAuthToken();
  const res = await fetch('/api/storage/usage', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Gagal memeriksa pemakaian penyimpanan.');
  }
  return (await res.json()) as StorageUsageInfo;
}

export interface OrphanCleanupResult {
  orphanCount: number;
  reclaimedBytes: number;
  deletedCount: number;
  dryRun: boolean;
}

export async function cleanupOrphanFiles(
  referencedNames: string[],
  dryRun: boolean
): Promise<OrphanCleanupResult> {
  const token = await getAuthToken();
  const res = await fetch('/api/files/cleanup-orphans', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ referencedNames, dryRun }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Gagal membersihkan file yatim.');
  }
  return (await res.json()) as OrphanCleanupResult;
}

/**
 * Generates a compact WebP thumbnail from a signed raster image URL and attaches it on the server.
 * Fails softly (returns empty string) if the browser cannot decode the format.
 */
export async function generateAndUploadThumbFromUrl(
  signedUrl: string,
  storedName: string,
  ext: string
): Promise<string> {
  if (!isRasterExt(ext) && !CONVERTIBLE_TO_WEBP_EXTS.has(ext.toLowerCase())) return '';
  if (!signedUrl || !storedName) return '';
  try {
    const resp = await fetch(signedUrl);
    if (!resp.ok) return '';
    const blob = await resp.blob();
    const file = new File([blob], storedName, { type: blob.type || 'image/png' });
    const loaded = await loadImageFromFile(file);
    if (!loaded) return '';
    let thumbBlob: Blob | null = null;
    try {
      thumbBlob = await canvasToWebpBlob(loaded.img, THUMB_MAX_DIMENSION, THUMB_QUALITY);
    } finally {
      loaded.revoke();
    }
    if (!thumbBlob) return '';

    const token = await getAuthToken();
    const fd = new FormData();
    fd.append('thumb', thumbBlob, 'thumb.webp');
    const uploadRes = await fetch(`/api/files/${encodeURIComponent(storedName)}/thumb`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    if (!uploadRes.ok) return '';
    const data = (await uploadRes.json()) as { thumbName?: string; thumbUrl?: string };
    if (data.thumbName && data.thumbUrl) {
      signedUrlCache.set(data.thumbName, {
        url: data.thumbUrl,
        exp: Date.now() + 90 * 60 * 1000,
      });
      return data.thumbName;
    }
    return '';
  } catch {
    return '';
  }
}

export async function exportFullBackupZip(
  backup: Record<string, unknown>,
  files: Array<{ storedName: string }>
): Promise<void> {
  const token = await getAuthToken();
  const res = await fetch('/api/backup/export', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ backup, files }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Gagal membuat backup penuh.');
  }
  const blob = await res.blob();
  const dateStamp = new Date().toISOString().slice(0, 10);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dhims-backup-${dateStamp}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface ImportedZipResult {
  mode: 'dhims-backup' | 'plain-zip';
  restoredBackup: {
    profile?: Record<string, unknown>;
    tasks: Array<Record<string, unknown>>;
    folders: Array<Record<string, unknown>>;
    weeklyNotes: Array<Record<string, unknown>>;
    files: Array<{
      fileId: string;
      name: string;
      storedName: string;
      thumbName: string;
      category: string;
      mimeType: string;
      ext: string;
      sizeBytes: number;
      date: string;
      subfolder: string;
      taskId: string;
    }>;
  } | null;
  extractedFiles: Array<{
    fileId: string;
    origEntryName: string;
    name: string;
    subfolder: string;
    storedName: string;
    mimeType: string;
    ext: string;
    sizeBytes: number;
  }>;
  skippedCount: number;
  skipped: string[];
}

export async function importBackupOrPlainZip(zipFile: File): Promise<ImportedZipResult> {
  const token = await getAuthToken();
  const fd = new FormData();
  fd.append('zip', zipFile, zipFile.name);
  const res = await fetch('/api/backup/import-zip', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: fd,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Gagal mengimpor arsip ZIP.');
  }
  return (await res.json()) as ImportedZipResult;
}

