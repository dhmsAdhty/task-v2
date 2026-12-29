export const LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 80,
  WORKSPACE_NAME_MAX: 60,
  MONTHLY_TARGET_MIN: 1,
  MONTHLY_TARGET_MAX: 500,
  CYCLE_START_MIN: 1,
  CYCLE_START_MAX: 28,
  CATEGORIES_MAX: 16,
  CATEGORY_MAX: 40,
  TASK_TITLE_MAX: 160,
  TASK_NOTES_MAX: 1000,
  DATE_PATTERN: /^\d{4}-\d{2}-\d{2}$/,
  TIME_PATTERN: /^(\d{2}:\d{2})?$/,
  FILE_NAME_MAX: 200,
  FILE_SIZE_MAX: 250 * 1024 * 1024, // 250 MB
  FOLDER_NAME_MAX: 48,
  SUBFOLDER_PATH_MAX: 120,
  WEEKLY_NOTE_MAX: 4000,
} as const;

export const DEFAULT_CATEGORIES = [
  'Feed',
  'Promo',
  'Banner',
  'Merchandise',
  'Branding',
  'UI / Web',
  'Video / Reels',
  'Cetak',
];

export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'Belum',
  in_progress: 'Berproses',
  done: 'Selesai',
};

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Rendah',
  medium: 'Normal',
  high: 'Prioritas',
};

export function sanitizeString(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function clampInt(value: number, min: number, max: number): number {
  const n = Math.round(Number.isFinite(value) ? value : min);
  return Math.max(min, Math.min(max, n));
}

export function isRasterExt(ext: string): boolean {
  return ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext.toLowerCase().replace('.', ''));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function sanitizeFolderName(raw: string): string {
  return raw
    .replace(/[\\/\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\.\./g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.FOLDER_NAME_MAX);
}

export function normalizeSubfolderPath(raw: string | undefined | null): string {
  if (!raw) return '';
  const segments = raw
    .split(/[\\/]+/)
    .map((s) => sanitizeFolderName(s))
    .filter(Boolean);
  return segments.join('/').slice(0, LIMITS.SUBFOLDER_PATH_MAX);
}

export function joinSubfolderPath(parentPath: string, name: string): string {
  const cleanParent = normalizeSubfolderPath(parentPath);
  const cleanName = sanitizeFolderName(name);
  if (!cleanName) return cleanParent;
  const joined = cleanParent ? `${cleanParent}/${cleanName}` : cleanName;
  return joined.slice(0, LIMITS.SUBFOLDER_PATH_MAX);
}

export function getParentSubfolderPath(subfolderPath: string): string {
  const clean = normalizeSubfolderPath(subfolderPath);
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

export function getFolderLeafName(subfolderPath: string): string {
  const clean = normalizeSubfolderPath(subfolderPath);
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}

export function isMasterExt(ext: string): boolean {
  return ['psd', 'ai', 'eps', 'fig', 'sketch', 'cdr', 'indd'].includes(
    ext.toLowerCase().replace('.', '')
  );
}

export function isDocOrVectorExt(ext: string): boolean {
  return ['pdf', 'svg', 'tiff', 'tif', 'bmp'].includes(ext.toLowerCase().replace('.', ''));
}
