import type { Timestamp } from 'firebase/firestore';
import type { TaskPriority, TaskStatus } from './lib/validation';

export type TabKey = 'tasks' | 'files' | 'summary' | 'shares' | 'account';

export interface UserProfile {
  ownerId: string;
  displayName: string;
  workspaceName: string;
  monthlyTarget: number;
  cycleStartDay: number;
  categories: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TaskItem {
  id: string;
  ownerId: string;
  title: string;
  category: string;
  status: TaskStatus;
  priority: TaskPriority;
  date: string; // YYYY-MM-DD
  dueTime: string; // HH:mm or ''
  notes: string;
  deletedAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DesignFile {
  id: string;
  ownerId: string;
  fileId: string;
  name: string;
  storedName: string;
  thumbName: string;
  category: string;
  mimeType: string;
  ext: string;
  sizeBytes: number;
  uploadMs: number;
  date: string; // YYYY-MM-DD
  taskId: string;
  subfolder?: string; // normalized slash-separated path inside date folder
  deletedAt?: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface FolderItem {
  id: string;
  ownerId: string;
  date: string; // YYYY-MM-DD
  name: string;
  path: string; // normalized e.g. "Final" or "Final/Carousel"
  parentPath: string; // "" for direct child of date folder
  createdAt: Timestamp | null;
}

export interface WeeklyNote {
  weekKey: string;
  ownerId: string;
  startDate: string;
  endDate: string;
  note: string;
  updatedAt: Timestamp | null;
}

export interface UploadQueueItem {
  localId: string;
  name: string;
  sizeBytes: number;
  originalSizeBytes?: number;
  convertedWebp?: boolean;
  loadedBytes: number;
  progress: number;
  speedMbps: number;
  elapsedMs: number;
  status: 'queued' | 'converting' | 'uploading' | 'done' | 'error';
  error?: string;
}

export interface CyclePeriod {
  key: string;
  label: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  totalDays: number;
}

export interface WeekSlice {
  weekKey: string;
  index: number;
  label: string;
  rangeLabel: string;
  startDate: string;
  endDate: string;
  days: number;
  isAdjusted: boolean;
}

export type ShareReviewStatus = 'pending' | 'approved' | 'revision';

export interface ShareFeedbackItem {
  id: string;
  author: string;
  status: ShareReviewStatus;
  comment: string;
  fileId?: string;
  fileName?: string;
  createdAt: string;
}

export interface ShareSnapshotFile {
  id: string;
  name: string;
  storedName: string;
  thumbName: string;
  category: string;
  ext: string;
  sizeBytes: number;
  date: string;
  url?: string;
  thumbUrl?: string;
}

export interface ShareSnapshotTask {
  id: string;
  title: string;
  category: string;
  status: TaskStatus;
  date: string;
}

export interface WeeklyShareRecord {
  token: string;
  weekKey: string;
  workspaceName: string;
  weekLabel: string;
  rangeLabel: string;
  days: number;
  note: string;
  files: ShareSnapshotFile[];
  tasks: ShareSnapshotTask[];
  status: ShareReviewStatus;
  feedback: ShareFeedbackItem[];
  hasPin?: boolean;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

