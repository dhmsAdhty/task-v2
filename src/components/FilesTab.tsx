import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { format, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  ArrowLeft01Icon,
  Calendar03Icon,
  Cancel01Icon,
  ChevronRightIcon,
  Delete02Icon,
  Download04Icon,
  FileZipIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderOpenIcon,
  GridViewIcon,
  HardDriveIcon,
  LeftToRightListBulletIcon,
  MoveRightIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Search01Icon,
  Upload04Icon,
} from '@hugeicons/core-free-icons';
import type { DesignFile, FolderItem, TaskItem, UploadQueueItem } from '../types';
import {
  LIMITS,
  formatBytes,
  getFolderLeafName,
  isDocOrVectorExt,
  isMasterExt,
  isRasterExt,
  joinSubfolderPath,
  normalizeSubfolderPath,
  sanitizeFolderName,
  sanitizeString,
} from '../lib/validation';
import { formatDateShort, todayIso } from '../lib/cycle';
import { withDownloadParam } from '../lib/upload';
import { downloadFilesAsZip } from '../lib/shares';
import { FileThumb } from './FileThumb';
import { CustomSelect } from './CustomSelect';
import { ConfirmModal } from './ConfirmModal';
import { FilesSkeleton } from './AppSkeletons';

interface FilesTabProps {
  loading?: boolean;
  signingKeys?: Record<string, boolean>;
  selectedDate: string;
  initialCategoryFilter?: string;
  onConsumeCategoryFilter?: () => void;
  initialOpenDate?: string | null;
  onConsumeInitialOpenDate?: () => void;
  files: DesignFile[];
  folders: FolderItem[];
  tasks: TaskItem[];
  categories: string[];
  signedUrls: Record<string, string>;
  uploadQueue: UploadQueueItem[];
  onUploadFiles: (
    fileList: File[],
    opts: { category: string; date: string; taskId: string; subfolder?: string }
  ) => Promise<void>;
  onUpdateFile: (
    fileId: string,
    patch: { name: string; category: string; date: string; taskId: string; subfolder: string }
  ) => Promise<void>;
  onMoveFileToFolder: (fileId: string, date: string, subfolder: string) => Promise<void>;
  onCreateSubfolder: (date: string, parentPath: string, name: string) => Promise<string | null>;
  onRenameSubfolder: (date: string, oldPath: string, newName: string) => Promise<string | null>;
  onDeleteSubfolder: (date: string, targetPath: string) => Promise<void>;
  onDeleteFile: (file: DesignFile) => Promise<void>;
  onClearFinishedQueue: () => void;
  onToast?: (message: string) => void;
}

type FormatFilterKey = 'all' | 'raster' | 'master' | 'doc' | 'media';

const SORT_OPTIONS = [
  { value: 'newest', label: 'Terbaru' },
  { value: 'largest', label: 'Terbesar' },
  { value: 'name', label: 'Nama A–Z' },
];

const SUBFOLDER_PRESETS = ['Final', 'Revisi', 'Master PSD', 'Feed', 'Banner', 'Raw', 'Cetak'];

const NEW_SUBFOLDER_SENTINEL = '__new_subfolder__';

function getFormatBucket(ext: string): Exclude<FormatFilterKey, 'all'> {
  if (isRasterExt(ext)) return 'raster';
  if (isMasterExt(ext)) return 'master';
  if (isDocOrVectorExt(ext)) return 'doc';
  return 'media';
}

function formatDayName(iso: string): string {
  try {
    return format(parseISO(iso), 'EEEE', { locale: idLocale });
  } catch {
    return '';
  }
}

export function FilesTab({
  loading = false,
  signingKeys = {},
  selectedDate,
  initialCategoryFilter,
  onConsumeCategoryFilter,
  initialOpenDate,
  onConsumeInitialOpenDate,
  files,
  folders,
  tasks,
  categories,
  signedUrls,
  uploadQueue,
  onUploadFiles,
  onUpdateFile,
  onMoveFileToFolder,
  onCreateSubfolder,
  onRenameSubfolder,
  onDeleteSubfolder,
  onDeleteFile,
  onClearFinishedQueue,
  onToast,
}: FilesTabProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const directFolderInputRef = useRef<HTMLInputElement | null>(null);
  const localDirInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [draggingFileId, setDraggingFileId] = useState<string | null>(null);

  // Explorer navigation state
  const [groupMode, setGroupMode] = useState<'date' | 'category' | 'none'>('date');
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [openSubfolder, setOpenSubfolder] = useState<string>('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [formatFilter, setFormatFilter] = useState<FormatFilterKey>('all');
  const [catFilter, setCatFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'largest' | 'name'>('newest');
  const [search, setSearch] = useState('');

  // Upload target controls
  const [uploadCategory, setUploadCategory] = useState(categories[0] || 'Feed');
  const [uploadDate, setUploadDate] = useState(selectedDate);
  const [uploadSubfolder, setUploadSubfolder] = useState('');
  const [uploadNewSubfolderName, setUploadNewSubfolderName] = useState('');
  const [uploadTaskId, setUploadTaskId] = useState('');

  // Modals
  const [previewFile, setPreviewFile] = useState<DesignFile | null>(null);
  const [folderModal, setFolderModal] = useState<
    | { mode: 'create'; date: string; parentPath: string }
    | { mode: 'rename'; date: string; oldPath: string; initialName: string }
    | null
  >(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [savingFolder, setSavingFolder] = useState(false);
  const [confirmDeleteSub, setConfirmDeleteSub] = useState<{ date: string; path: string } | null>(null);
  const [deletingSub, setDeletingSub] = useState(false);
  const [pendingDeleteFile, setPendingDeleteFile] = useState<DesignFile | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  const [editingFile, setEditingFile] = useState<DesignFile | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editSubfolder, setEditSubfolder] = useState('');
  const [editNewSubfolder, setEditNewSubfolder] = useState('');
  const [editTaskId, setEditTaskId] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [zippingKey, setZippingKey] = useState<string | null>(null);

  const today = todayIso();

  // Keep upload target synced with active explorer folder or selected dashboard date
  useEffect(() => {
    if (openDate) {
      setUploadDate(openDate);
      setUploadSubfolder(openSubfolder);
    } else {
      setUploadDate(selectedDate);
    }
  }, [selectedDate, openDate, openSubfolder]);

  useEffect(() => {
    if (initialCategoryFilter) {
      setCatFilter(initialCategoryFilter);
      setUploadCategory(initialCategoryFilter);
      setGroupMode('category');
      setOpenDate(null);
      setOpenSubfolder('');
      onConsumeCategoryFilter?.();
    }
  }, [initialCategoryFilter, onConsumeCategoryFilter]);

  useEffect(() => {
    if (initialOpenDate) {
      setGroupMode('date');
      setCatFilter('all');
      setOpenDate(initialOpenDate);
      setOpenSubfolder('');
      setUploadDate(initialOpenDate);
      onConsumeInitialOpenDate?.();
    }
  }, [initialOpenDate, onConsumeInitialOpenDate]);

  // All known subfolder paths per date (union of persisted folders + inferred from file.subfolder)
  const subfoldersByDate = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const addPath = (date: string, rawPath: string) => {
      const clean = normalizeSubfolderPath(rawPath);
      if (!clean || !date) return;
      let set = map.get(date);
      if (!set) {
        set = new Set();
        map.set(date, set);
      }
      const parts = clean.split('/');
      let running = '';
      for (const p of parts) {
        running = running ? `${running}/${p}` : p;
        set.add(running);
      }
    };
    for (const folder of folders) {
      addPath(folder.date, folder.path);
    }
    for (const file of files) {
      if (file.subfolder) addPath(file.date, file.subfolder);
    }
    const result = new Map<string, string[]>();
    for (const [date, set] of map.entries()) {
      result.set(date, Array.from(set).sort((a, b) => a.localeCompare(b)));
    }
    return result;
  }, [folders, files]);

  // Total unique dates that have files or subfolders
  const allDateKeys = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) set.add(f.date);
    for (const f of folders) set.add(f.date);
    return Array.from(set).sort((a, b) => (a < b ? 1 : -1));
  }, [files, folders]);

  // Filtered & sorted files
  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = files
      .filter((f) => (catFilter === 'all' ? true : f.category === catFilter))
      .filter((f) => (formatFilter === 'all' ? true : getFormatBucket(f.ext) === formatFilter))
      .filter((f) =>
        q
          ? f.name.toLowerCase().includes(q) ||
            f.ext.toLowerCase().includes(q) ||
            f.category.toLowerCase().includes(q) ||
            f.date.toLowerCase().includes(q) ||
            normalizeSubfolderPath(f.subfolder).toLowerCase().includes(q)
          : true
      );

    return [...list].sort((a, b) => {
      if (sortBy === 'largest') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      const ta = a.createdAt?.toMillis?.() || 0;
      const tb = b.createdAt?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [files, catFilter, formatFilter, search, sortBy]);

  // Archive summary metrics & T-Desk style vertical tick-bar distribution
  const archiveStats = useMemo(() => {
    const totalBytes = files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
    let raster = 0;
    let master = 0;
    let doc = 0;
    let media = 0;
    for (const f of files) {
      const b = getFormatBucket(f.ext);
      if (b === 'raster') raster += 1;
      else if (b === 'master') master += 1;
      else if (b === 'doc') doc += 1;
      else media += 1;
    }
    const avgMs = files.length > 0 ? files.reduce((a, f) => a + (f.uploadMs || 0), 0) / files.length : 0;
    const totalSubfolders = Array.from(subfoldersByDate.values()).reduce((s, arr) => s + arr.length, 0);

    const total = raster + master + doc + media;
    const scaleBars = (count: number) => {
      if (count <= 0) return 0;
      if (total <= 36) return Math.max(2, count);
      return Math.max(2, Math.round((count / total) * 36));
    };

    const groups: Array<{
      key: Exclude<FormatFilterKey, 'all'>;
      label: string;
      count: number;
      bars: number;
      color: string;
    }> = [
      { key: 'raster', label: 'Gambar', count: raster, bars: scaleBars(raster), color: '#3B82F6' },
      { key: 'master', label: 'Master PSD/AI', count: master, bars: scaleBars(master), color: '#F59E0B' },
      { key: 'doc', label: 'PDF / Vektor', count: doc, bars: scaleBars(doc), color: '#10B981' },
      { key: 'media', label: 'Video / ZIP', count: media, bars: scaleBars(media), color: '#EF4444' },
    ];

    return {
      totalBytes,
      totalSubfolders,
      dateCount: allDateKeys.length,
      avgSec: (avgMs / 1000).toFixed(2),
      groups,
    };
  }, [files, subfoldersByDate, allDateKeys.length]);

  // Select options
  const categoryOptions = useMemo(
    () => categories.map((cat) => ({ value: cat, label: cat })),
    [categories]
  );

  const filterCategoryOptions = useMemo(
    () => [{ value: 'all', label: 'Semua kategori' }, ...categoryOptions],
    [categoryOptions]
  );

  const uploadSubfolderOptions = useMemo(() => {
    const existing = subfoldersByDate.get(uploadDate) || [];
    return [
      { value: '', label: 'Root folder tanggal' },
      ...existing.map((p) => ({ value: p, label: p })),
      { value: NEW_SUBFOLDER_SENTINEL, label: '+ Buat subfolder baru...' },
    ];
  }, [subfoldersByDate, uploadDate]);

  const editSubfolderOptions = useMemo(() => {
    const existing = subfoldersByDate.get(editDate) || [];
    const options = [
      { value: '', label: 'Root folder tanggal' },
      ...existing.map((p) => ({ value: p, label: p })),
    ];
    const cleanCurrent = normalizeSubfolderPath(editSubfolder);
    if (cleanCurrent && cleanCurrent !== NEW_SUBFOLDER_SENTINEL && !existing.includes(cleanCurrent)) {
      options.push({ value: cleanCurrent, label: cleanCurrent });
    }
    options.push({ value: NEW_SUBFOLDER_SENTINEL, label: '+ Buat subfolder baru...' });
    return options;
  }, [subfoldersByDate, editDate, editSubfolder]);

  const tasksForDateOptions = useMemo(
    () => [
      { value: '', label: 'Tanpa tautan tugas' },
      ...tasks
        .filter((t) => t.date === uploadDate)
        .map((t) => ({ value: t.id, label: t.title, description: t.category })),
    ],
    [tasks, uploadDate]
  );

  const editTaskOptions = useMemo(
    () => [
      { value: '', label: 'Tanpa tautan tugas' },
      ...tasks
        .filter((t) => t.date === editDate)
        .map((t) => ({ value: t.id, label: t.title, description: t.category })),
    ],
    [tasks, editDate]
  );

  // Date Folder cards for root view
  const dateFolderCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    const datesWithContent = new Set<string>();
    for (const f of filteredFiles) datesWithContent.add(f.date);
    if (!q && catFilter === 'all' && formatFilter === 'all') {
      for (const f of folders) datesWithContent.add(f.date);
    }

    return Array.from(datesWithContent)
      .sort((a, b) => (a < b ? 1 : -1))
      .map((dateKey) => {
        const items = filteredFiles.filter((f) => f.date === dateKey);
        const totalBytes = items.reduce((s, f) => s + (f.sizeBytes || 0), 0);
        const subs = subfoldersByDate.get(dateKey) || [];
        const topSubs = subs.filter((p) => !p.includes('/'));
        const previews = items.slice(0, 3);
        return {
          dateKey,
          label: formatDateShort(dateKey),
          dayName: formatDayName(dateKey),
          items,
          totalBytes,
          subfolderCount: subs.length,
          topSubfolders: topSubs.slice(0, 3),
          previews,
          isToday: dateKey === today,
        };
      });
  }, [filteredFiles, folders, subfoldersByDate, search, catFilter, formatFilter, today]);

  // Category grouped cards when user chooses Kategori mode
  const categoryGroups = useMemo(() => {
    const map = new Map<string, DesignFile[]>();
    for (const f of filteredFiles) {
      const list = map.get(f.category) || [];
      list.push(f);
      map.set(f.category, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [filteredFiles]);

  // Active open folder contents (direct child subfolders + direct files)
  const openFolderData = useMemo(() => {
    if (!openDate) return null;
    const cleanSub = normalizeSubfolderPath(openSubfolder);
    const allSubsForDate = subfoldersByDate.get(openDate) || [];

    const childSubPaths = allSubsForDate.filter((p) => {
      if (!cleanSub) return !p.includes('/');
      if (!p.startsWith(`${cleanSub}/`)) return false;
      const rest = p.slice(cleanSub.length + 1);
      return rest.length > 0 && !rest.includes('/');
    });

    const childSubfolders = childSubPaths.map((subPath) => {
      const name = getFolderLeafName(subPath);
      const insideFiles = filteredFiles.filter((f) => {
        const fs = normalizeSubfolderPath(f.subfolder);
        return f.date === openDate && (fs === subPath || fs.startsWith(`${subPath}/`));
      });
      const nestedCount = allSubsForDate.filter((p) => p.startsWith(`${subPath}/`)).length;
      const bytes = insideFiles.reduce((s, f) => s + (f.sizeBytes || 0), 0);
      return {
        path: subPath,
        name,
        files: insideFiles,
        fileCount: insideFiles.length,
        nestedCount,
        bytes,
        preview: insideFiles[0] || null,
      };
    });

    const directFiles = filteredFiles.filter((f) => {
      const fs = normalizeSubfolderPath(f.subfolder);
      return f.date === openDate && fs === cleanSub;
    });

    const totalDateFiles = files.filter((f) => f.date === openDate).length;
    const totalDateBytes = files
      .filter((f) => f.date === openDate)
      .reduce((s, f) => s + (f.sizeBytes || 0), 0);

    const breadcrumbs = cleanSub
      ? cleanSub.split('/').map((segment, idx, arr) => ({
          label: segment,
          path: arr.slice(0, idx + 1).join('/'),
        }))
      : [];

    return {
      date: openDate,
      subPath: cleanSub,
      childSubfolders,
      directFiles,
      totalDateFiles,
      totalDateBytes,
      breadcrumbs,
    };
  }, [openDate, openSubfolder, subfoldersByDate, filteredFiles, files]);

  // Upload runner that auto-opens the generated date/subfolder
  const triggerUpload = async (
    fileArray: File[],
    overrides?: { date?: string; subfolder?: string }
  ) => {
    if (fileArray.length === 0) return;
    const targetDate = overrides?.date || uploadDate || selectedDate;
    const rawSub =
      overrides?.subfolder !== undefined
        ? overrides.subfolder
        : uploadSubfolder === NEW_SUBFOLDER_SENTINEL
          ? uploadNewSubfolderName
          : uploadSubfolder;
    const cleanSub = normalizeSubfolderPath(rawSub);
    if (overrides?.subfolder === undefined && uploadSubfolder === NEW_SUBFOLDER_SENTINEL && !cleanSub) {
      onToast?.('Isi nama subfolder baru terlebih dahulu sebelum mengunggah.');
      return;
    }

    // Immediately switch explorer to the generated date folder & subfolder
    setGroupMode('date');
    setOpenDate(targetDate);
    setOpenSubfolder(cleanSub);

    if (uploadSubfolder === NEW_SUBFOLDER_SENTINEL && cleanSub) {
      setUploadSubfolder(cleanSub);
      setUploadNewSubfolderName('');
    }

    await onUploadFiles(fileArray, {
      category: categories.includes(uploadCategory) ? uploadCategory : categories[0] || 'Feed',
      date: targetDate,
      taskId: uploadTaskId,
      subfolder: cleanSub,
    });
  };

  const handleFilesSelected = (
    rawFiles: FileList | null,
    overrides?: { date?: string; subfolder?: string }
  ) => {
    if (!rawFiles || rawFiles.length === 0) return;
    void triggerUpload(Array.from(rawFiles), overrides);
    if (inputRef.current) inputRef.current.value = '';
    if (directFolderInputRef.current) directFolderInputRef.current.value = '';
  };

  const handleLocalFolderSelected = async (rawFiles: FileList | null) => {
    if (!rawFiles || rawFiles.length === 0) return;
    const allFiles = Array.from(rawFiles);
    if (localDirInputRef.current) localDirInputRef.current.value = '';

    const targetDate = openDate || uploadDate || selectedDate;
    const baseSub = normalizeSubfolderPath(
      openDate
        ? openSubfolder
        : uploadSubfolder === NEW_SUBFOLDER_SENTINEL
          ? uploadNewSubfolderName
          : uploadSubfolder
    );
    const activeCat = categories.includes(uploadCategory) ? uploadCategory : categories[0] || 'Feed';

    // Group files by their relative folder path so subfolder structure is preserved
    const grouped = new Map<string, File[]>();
    for (const file of allFiles) {
      if (file.name.startsWith('.')) continue; // skip OS hidden metadata like .DS_Store
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const segments = rel.split('/').filter(Boolean);
      const dirPart = segments.length > 1 ? segments.slice(0, -1).join('/') : '';
      const combined = normalizeSubfolderPath(baseSub ? `${baseSub}/${dirPart}` : dirPart);
      const existing = grouped.get(combined);
      if (existing) existing.push(file);
      else grouped.set(combined, [file]);
    }

    if (grouped.size === 0) {
      onToast?.('Tidak ada berkas valid di dalam folder tersebut.');
      return;
    }

    setGroupMode('date');
    setOpenDate(targetDate);
    setOpenSubfolder(baseSub);

    const totalFiles = Array.from(grouped.values()).reduce((sum, arr) => sum + arr.length, 0);
    onToast?.(`Mengimpor ${totalFiles} berkas dari ${grouped.size} folder...`);
    for (const [subPath, batch] of grouped.entries()) {
      await onUploadFiles(batch, {
        category: activeCat,
        date: targetDate,
        taskId: uploadTaskId,
        subfolder: subPath,
      });
    }
  };

  const handleDropZone = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFilesSelected(e.dataTransfer.files);
    }
  };

  // Drag & Drop onto Date Folder / Subfolder / Breadcrumb (handles BOTH internal file move & OS upload!)
  const handleFolderDragOver = (e: DragEvent<HTMLElement>, key: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (dropTargetKey !== key) setDropTargetKey(key);
  };

  const handleFolderDrop = async (
    e: DragEvent<HTMLElement>,
    targetDate: string,
    targetSubfolder: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetKey(null);

    const movedFileId = e.dataTransfer.getData('text/x-dhims-file-id') || draggingFileId;
    if (movedFileId) {
      setDraggingFileId(null);
      await onMoveFileToFolder(movedFileId, targetDate, targetSubfolder);
      return;
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await triggerUpload(Array.from(e.dataTransfer.files), {
        date: targetDate,
        subfolder: targetSubfolder,
      });
    }
  };

  const handleFileDragStart = (e: DragEvent<HTMLElement>, file: DesignFile) => {
    setDraggingFileId(file.id);
    e.dataTransfer.setData('text/x-dhims-file-id', file.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleFileDragEnd = () => {
    setDraggingFileId(null);
    setDropTargetKey(null);
  };

  const openCreateSubfolderModal = (date: string, parentPath: string) => {
    setFolderNameInput('');
    setFolderError(null);
    setFolderModal({ mode: 'create', date, parentPath });
  };

  const openRenameSubfolderModal = (date: string, oldPath: string, currentName: string) => {
    setFolderNameInput(currentName);
    setFolderError(null);
    setFolderModal({ mode: 'rename', date, oldPath, initialName: currentName });
  };

  const handleSubmitFolderModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!folderModal || savingFolder) return;
    const clean = sanitizeFolderName(folderNameInput);
    if (!clean) {
      setFolderError('Nama subfolder wajib diisi dengan karakter huruf/angka yang valid.');
      return;
    }
    setFolderError(null);
    setSavingFolder(true);
    try {
      if (folderModal.mode === 'create') {
        const created = await onCreateSubfolder(folderModal.date, folderModal.parentPath, clean);
        if (created) {
          setFolderModal(null);
        }
      } else {
        const renamed = await onRenameSubfolder(folderModal.date, folderModal.oldPath, clean);
        if (renamed) {
          if (openDate === folderModal.date) {
            if (openSubfolder === folderModal.oldPath) {
              setOpenSubfolder(renamed);
            } else if (openSubfolder.startsWith(`${folderModal.oldPath}/`)) {
              setOpenSubfolder(`${renamed}${openSubfolder.slice(folderModal.oldPath.length)}`);
            }
          }
          setFolderModal(null);
        }
      }
    } finally {
      setSavingFolder(false);
    }
  };

  const handleConfirmDeleteSubfolder = async () => {
    if (!confirmDeleteSub || deletingSub) return;
    setDeletingSub(true);
    const { date, path } = confirmDeleteSub;
    try {
      await onDeleteSubfolder(date, path);
      setConfirmDeleteSub(null);
      if (openDate === date && (openSubfolder === path || openSubfolder.startsWith(`${path}/`))) {
        const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        setOpenSubfolder(parent);
      }
    } finally {
      setDeletingSub(false);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!pendingDeleteFile || deletingFile) return;
    setDeletingFile(true);
    try {
      await onDeleteFile(pendingDeleteFile);
      if (previewFile?.id === pendingDeleteFile.id) {
        setPreviewFile(null);
      }
      setPendingDeleteFile(null);
    } finally {
      setDeletingFile(false);
    }
  };

  const openEditFile = (file: DesignFile) => {
    setEditingFile(file);
    setEditName(file.name);
    setEditCategory(file.category);
    setEditDate(file.date);
    setEditSubfolder(normalizeSubfolderPath(file.subfolder));
    setEditNewSubfolder('');
    setEditTaskId(file.taskId || '');
    setEditError(null);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingFile || savingEdit) return;
    const cleanName = sanitizeString(editName, LIMITS.FILE_NAME_MAX);
    if (!cleanName) {
      setEditError('Nama tampilan berkas tidak boleh kosong.');
      return;
    }
    if (!LIMITS.DATE_PATTERN.test(editDate)) {
      setEditError('Folder tanggal tidak valid.');
      return;
    }
    if (editSubfolder === NEW_SUBFOLDER_SENTINEL && !normalizeSubfolderPath(editNewSubfolder)) {
      setEditError('Isi nama subfolder baru atau pilih subfolder yang tersedia.');
      return;
    }
    setEditError(null);
    const nextDate = editDate;
    const nextSub =
      editSubfolder === NEW_SUBFOLDER_SENTINEL
        ? normalizeSubfolderPath(editNewSubfolder)
        : normalizeSubfolderPath(editSubfolder);

    setSavingEdit(true);
    try {
      await onUpdateFile(editingFile.id, {
        name: cleanName,
        category: editCategory || categories[0] || 'Feed',
        date: nextDate,
        taskId: editTaskId,
        subfolder: nextSub,
      });
      setEditingFile(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const destinationLabel = useMemo(() => {
    const base = LIMITS.DATE_PATTERN.test(uploadDate) ? formatDateShort(uploadDate) : uploadDate;
    const sub =
      uploadSubfolder === NEW_SUBFOLDER_SENTINEL
        ? sanitizeFolderName(uploadNewSubfolderName)
        : normalizeSubfolderPath(uploadSubfolder);
    return sub ? `${base} / ${sub}` : base;
  }, [uploadDate, uploadSubfolder, uploadNewSubfolderName]);

  const hasFinishedQueue = uploadQueue.some((q) => q.status === 'done' || q.status === 'error');

  const handleDownloadFolderZip = async (dateKey: string, subfolderPath = '') => {
    const cleanSub = normalizeSubfolderPath(subfolderPath);
    const key = `${dateKey}:${cleanSub}`;
    if (zippingKey) return;

    const targetFiles = files.filter((f) => {
      if (f.date !== dateKey) return false;
      if (!cleanSub) return true;
      const fs = normalizeSubfolderPath(f.subfolder);
      return fs === cleanSub || fs.startsWith(`${cleanSub}/`);
    });

    if (targetFiles.length === 0) {
      onToast?.('Folder ini belum memiliki berkas untuk diunduh.');
      return;
    }

    const baseName = cleanSub
      ? `dhims-${dateKey}-${cleanSub.replace(/[^a-zA-Z0-9_-]+/g, '-')}`
      : `dhims-${dateKey}`;

    setZippingKey(key);
    try {
      await downloadFilesAsZip(
        baseName,
        targetFiles.map((f) => {
          const fs = normalizeSubfolderPath(f.subfolder);
          const relFolder = cleanSub
            ? fs === cleanSub
              ? ''
              : fs.slice(cleanSub.length + 1)
            : fs;
          return {
            storedName: f.storedName,
            name: f.name,
            folder: relFolder,
          };
        })
      );
      onToast?.(`ZIP berhasil diunduh (${targetFiles.length} berkas).`);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Gagal membuat arsip ZIP.');
    } finally {
      setZippingKey(null);
    }
  };

  const renderFileCard = (file: DesignFile) => {
    const thumbKey = file.thumbName || file.storedName;
    const thumbUrl = signedUrls[thumbKey] || signedUrls[file.storedName];
    const rawUrl = signedUrls[file.storedName];
    const isDragging = draggingFileId === file.id;

    return (
      <div
        key={file.id}
        draggable
        onDragStart={(e) => handleFileDragStart(e, file)}
        onDragEnd={handleFileDragEnd}
        className={`group flex flex-col border rounded-2xl overflow-hidden bg-white dark:bg-[#14181E] transition-all ${
          isDragging
            ? 'opacity-50 scale-[0.98] border-accent-solid'
            : 'border-[#E5E8EE] dark:border-[#232A34] hover:border-[#CFD5DF] dark:hover:border-[#364152] hover:shadow-[0_8px_24px_rgba(15,23,42,0.06)] dark:hover:shadow-[0_8px_24px_rgba(0,0,0,0.3)]'
        }`}
      >
        <button
          type="button"
          onClick={() => setPreviewFile(file)}
          className="block w-full aspect-[4/3] overflow-hidden text-left cursor-pointer bg-[#F3F5F8] dark:bg-[#0E1217]"
        >
          <FileThumb
            file={file}
            signedUrl={thumbUrl}
            loading={Boolean(signingKeys[thumbKey] || signingKeys[file.storedName])}
            className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </button>
        <div className="p-2.5 sm:p-3.5 flex flex-col flex-1">
          <p className="text-xs font-semibold leading-snug truncate" title={file.name}>
            {file.name}
          </p>
          <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] sm:text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
            <span className="truncate">
              {file.ext.toUpperCase()} · {formatBytes(file.sizeBytes)}
            </span>
            <span className="hidden sm:inline whitespace-nowrap shrink-0">{file.category}</span>
          </div>
          <div className="mt-2.5 sm:mt-3 pt-2 border-t border-[#F0F2F6] dark:border-[#1F2630] flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => openEditFile(file)}
              aria-label={`Edit atau pindah ${file.name}`}
              className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4] rounded-lg cursor-pointer"
            >
              <HugeiconsIcon icon={MoveRightIcon} size={12} strokeWidth={1.85} className="shrink-0" />
              <span className="sm:hidden">Edit</span>
              <span className="hidden sm:inline">Edit / Pindah</span>
            </button>
            <div className="flex items-center gap-0.5">
              {rawUrl && (
                <a
                  href={withDownloadParam(rawUrl, file.name)}
                  download={file.name}
                  aria-label={`Unduh ${file.name}`}
                  className="inline-flex items-center justify-center w-7 h-7 text-[#5B6472] dark:text-[#9AA3B2] hover:text-accent hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] rounded-lg transition-colors"
                >
                  <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={1.85} />
                </a>
              )}
              <button
                type="button"
                onClick={() => setPendingDeleteFile(file)}
                aria-label={`Hapus ${file.name}`}
                className="inline-flex items-center justify-center w-7 h-7 text-[#6E7785] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors cursor-pointer"
              >
                <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.85} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderFileRow = (file: DesignFile) => {
    const thumbKey = file.thumbName || file.storedName;
    const thumbUrl = signedUrls[thumbKey] || signedUrls[file.storedName];
    const rawUrl = signedUrls[file.storedName];
    const cleanSub = normalizeSubfolderPath(file.subfolder);

    return (
      <div
        key={file.id}
        draggable
        onDragStart={(e) => handleFileDragStart(e, file)}
        onDragEnd={handleFileDragEnd}
        className="py-2.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-4 hover:bg-[#F6F7F9] dark:hover:bg-[#191E26] transition-colors"
      >
        <button
          type="button"
          onClick={() => setPreviewFile(file)}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <FileThumb
            file={file}
            signedUrl={thumbUrl}
            loading={Boolean(signingKeys[thumbKey] || signingKeys[file.storedName])}
            compact
            className="w-11 h-11 rounded-xl shrink-0 border border-[#E5E8EE] dark:border-[#232A34]"
          />
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{file.name}</p>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums truncate">
              {file.ext.toUpperCase()} · {formatBytes(file.sizeBytes)} · {file.category}
              {!openDate && ` · ${formatDateShort(file.date)}`}
              {cleanSub && ` / ${cleanSub}`}
            </p>
          </div>
        </button>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => openEditFile(file)}
            aria-label={`Edit atau pindah ${file.name}`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-xl text-[#5B6472] dark:text-[#9AA3B2] hover:bg-white dark:hover:bg-[#232A34] border border-transparent hover:border-[#E5E8EE] dark:hover:border-[#2C3442] cursor-pointer"
          >
            <HugeiconsIcon icon={PencilEdit02Icon} size={14} strokeWidth={1.85} />
            <span className="hidden sm:inline">Edit</span>
          </button>
          {rawUrl && (
            <a
              href={withDownloadParam(rawUrl, file.name)}
              download={file.name}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] whitespace-nowrap"
            >
              <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={1.85} />
              <span className="hidden sm:inline">Unduh</span>
            </a>
          )}
          <button
            type="button"
            onClick={() => setPendingDeleteFile(file)}
            aria-label={`Hapus ${file.name}`}
            className="w-8 h-8 inline-flex items-center justify-center rounded-xl text-[#6E7785] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.85} />
          </button>
        </div>
      </div>
    );
  };

  if (loading && files.length === 0 && folders.length === 0) {
    return <FilesSkeleton />;
  }

  return (
    <div className="space-y-6">
      {/* Hidden input for uploading straight into currently open folder */}
      <input
        ref={directFolderInputRef}
        type="file"
        multiple
        className="hidden"
        accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.psd,.ai,.eps,.pdf,.fig,.sketch,.cdr,.indd,.tiff,.tif,.bmp,.zip,.rar,.7z,.mp4,.mov"
        onChange={(e) =>
          handleFilesSelected(
            e.target.files,
            openDate ? { date: openDate, subfolder: openSubfolder } : undefined
          )
        }
      />

      {/* Crisp T-Desk Top Header Row */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h2 className="font-display text-2xl md:text-[28px] font-bold tracking-tight">
            Berkas & Folder
          </h2>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums">
            {archiveStats.dateCount} folder tanggal · {archiveStats.totalSubfolders} subfolder · {files.length} berkas
            <span className="hidden sm:inline"> · {formatBytes(archiveStats.totalBytes)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:flex-none sm:w-56">
            <HugeiconsIcon icon={Search01Icon} size={14} strokeWidth={1.85} className="text-[#8892A0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari berkas atau folder..."
              className="w-full h-10 sm:h-9 pl-8 pr-3 text-xs rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] placeholder:text-[#8892A0]"
            />
          </div>

          <div className="flex items-center gap-0.5 p-1 h-10 sm:h-9 bg-[#ECEFF3] dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#222934] rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Tampilan galeri"
              className={`w-8 h-full inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-[#232A34] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              <HugeiconsIcon icon={GridViewIcon} size={14} strokeWidth={1.85} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="Tampilan daftar"
              className={`w-8 h-full inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#232A34] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              <HugeiconsIcon icon={LeftToRightListBulletIcon} size={14} strokeWidth={1.85} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="h-10 sm:h-9 px-3 sm:px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-xl btn-accent whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HugeiconsIcon icon={PlusSignIcon} size={14} strokeWidth={2} />
            <span className="hidden sm:inline">Unggah Berkas</span>
            <span className="sm:hidden">Unggah</span>
          </button>
        </div>
      </section>

      {/* Creative 2-Column Hero Row (upload studio first on mobile for instant action) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        {/* Left on desktop, second on mobile: Format Distribution Vertical Tick-Bar Chart */}
        <div className="order-2 lg:order-1 lg:col-span-7 surface-card p-4 sm:p-5 md:p-6 flex flex-col justify-between gap-4 sm:gap-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold">Distribusi Arsip Desain</h3>
              <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
                Klik jenis format untuk menyaring berkas secara instan
              </p>
            </div>
            {formatFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setFormatFilter('all')}
                className="text-xs font-medium text-accent hover:underline cursor-pointer"
              >
                Tampilkan semua
              </button>
            )}
          </div>

          {/* T-Desk style vertical rounded tick-bars */}
          <div className="py-3 px-2 rounded-2xl bg-[#F8F9FB] dark:bg-[#10141A] border border-[#EDF0F5] dark:border-[#1E242E]">
            <div className="flex items-end justify-between gap-3 sm:gap-5 h-28 px-2">
              {archiveStats.groups.map((grp) => {
                const active = formatFilter === grp.key;
                const dimmed = formatFilter !== 'all' && !active;
                return (
                  <button
                    key={grp.key}
                    type="button"
                    onClick={() => setFormatFilter((prev) => (prev === grp.key ? 'all' : grp.key))}
                    className={`flex-1 min-w-0 flex flex-col items-start h-full justify-end transition-opacity cursor-pointer group ${
                      dimmed ? 'opacity-40 hover:opacity-80' : 'opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: grp.color }}
                      />
                      <span className="text-[11px] font-semibold tabular-nums whitespace-nowrap">
                        {grp.count}
                      </span>
                    </div>
                    <div className="w-full h-16 flex items-end gap-[3px] overflow-hidden">
                      {grp.bars > 0 ? (
                        Array.from({ length: Math.min(grp.bars, 14) }).map((_, idx) => (
                          <span
                            key={idx}
                            className="flex-1 max-w-[8px] rounded-full transition-transform duration-200 group-hover:scale-y-110 origin-bottom"
                            style={{
                              height: idx === 0 ? '100%' : '82%',
                              backgroundColor: grp.color,
                              opacity: idx === 0 ? 1 : 0.78,
                            }}
                          />
                        ))
                      ) : (
                        <span className="w-full h-1.5 rounded-full bg-[#E5E8EE] dark:bg-[#232A34]" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 pt-2.5 border-t border-[#E8ECF2] dark:border-[#1E242E] flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5">
              {archiveStats.groups.map((grp) => {
                const active = formatFilter === grp.key;
                return (
                  <button
                    key={grp.key}
                    type="button"
                    onClick={() => setFormatFilter((prev) => (prev === grp.key ? 'all' : grp.key))}
                    className={`inline-flex items-center gap-1.5 text-[11px] cursor-pointer transition-colors ${
                      active
                        ? 'font-semibold text-[#11151B] dark:text-[#EDF0F4]'
                        : 'text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4]'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: grp.color }}
                    />
                    {grp.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center sm:text-left">
            <div className="px-3.5 py-2.5 rounded-xl bg-[#F6F7F9] dark:bg-[#10141A] border border-[#EDF0F5] dark:border-[#1E242E]">
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Folder Tanggal</p>
              <p className="font-display text-lg font-bold tabular-nums mt-0.5">{archiveStats.dateCount}</p>
            </div>
            <div className="px-3.5 py-2.5 rounded-xl bg-[#F6F7F9] dark:bg-[#10141A] border border-[#EDF0F5] dark:border-[#1E242E]">
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Subfolder</p>
              <p className="font-display text-lg font-bold tabular-nums mt-0.5">{archiveStats.totalSubfolders}</p>
            </div>
            <div className="px-3.5 py-2.5 rounded-xl bg-[#F6F7F9] dark:bg-[#10141A] border border-[#EDF0F5] dark:border-[#1E242E]">
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] flex items-center justify-center sm:justify-start gap-1">
                <HugeiconsIcon icon={HardDriveIcon} size={12} strokeWidth={1.85} />
                Rata-rata Unggah
              </p>
              <p className="font-display text-lg font-bold tabular-nums mt-0.5">
                {archiveStats.avgSec} <span className="text-xs font-normal text-[#6E7785]">dtk</span>
              </p>
            </div>
          </div>
        </div>

        {/* Right on desktop, first on mobile: Smart Auto-Date Upload Studio Card */}
        <div className="order-1 lg:order-2 lg:col-span-5 surface-card p-4 sm:p-5 md:p-6 flex flex-col justify-between gap-3.5 sm:gap-4">
          <div>
            <h3 className="font-display text-base font-semibold">Unggah Otomatis ke Folder</h3>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span>Tujuan:</span>
              <span className="font-semibold text-[#11151B] dark:text-[#EDF0F4] inline-flex items-center gap-1">
                <HugeiconsIcon icon={Folder01Icon} size={14} strokeWidth={1.85} className="text-accent" />
                {destinationLabel}
              </span>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1">
                Folder tanggal
              </label>
              <input
                type="date"
                value={uploadDate}
                onChange={(e) => {
                  setUploadDate(e.target.value);
                  setUploadSubfolder('');
                }}
                className="w-full h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1">
                Kategori
              </label>
              <CustomSelect
                value={uploadCategory}
                onChange={setUploadCategory}
                options={categoryOptions}
                size="sm"
              />
            </div>
            <div className={uploadSubfolder === NEW_SUBFOLDER_SENTINEL ? 'col-span-1' : 'col-span-2'}>
              <label className="block text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1">
                Subfolder (opsional)
              </label>
              <CustomSelect
                value={uploadSubfolder}
                onChange={setUploadSubfolder}
                options={uploadSubfolderOptions}
                size="sm"
              />
            </div>
            {uploadSubfolder === NEW_SUBFOLDER_SENTINEL && (
              <div>
                <label className="block text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1">
                  Nama subfolder baru
                </label>
                <input
                  type="text"
                  value={uploadNewSubfolderName}
                  onChange={(e) => setUploadNewSubfolderName(e.target.value)}
                  maxLength={LIMITS.FOLDER_NAME_MAX}
                  placeholder="mis. Final"
                  className="w-full h-9 px-2.5 text-xs rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E]"
                />
              </div>
            )}
            <div className="col-span-2">
              <CustomSelect
                value={uploadTaskId}
                onChange={setUploadTaskId}
                options={tasksForDateOptions}
                prefix="Tugas:"
                size="sm"
              />
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDropZone}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`rounded-2xl border border-dashed px-4 py-5 text-center transition-all cursor-pointer ${
              dragActive
                ? 'border-accent-solid bg-accent-soft scale-[1.01]'
                : 'border-[#CBD2DC] dark:border-[#313A48] bg-[#F8F9FB] dark:bg-[#10141A] hover-border-accent'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.psd,.ai,.eps,.pdf,.fig,.sketch,.cdr,.indd,.tiff,.tif,.bmp,.zip,.rar,.7z,.mp4,.mov"
              onChange={(e) => handleFilesSelected(e.target.files)}
            />
            <div className="w-9 h-9 mx-auto mb-2 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center">
              <HugeiconsIcon icon={Upload04Icon} size={16} strokeWidth={1.85} />
            </div>
            <p className="text-xs font-semibold">
              Tarik file ke sini atau klik untuk unggah
            </p>
            <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
              Gambar otomatis dikonversi ke WebP hemat · folder tanggal otomatis
            </p>
            <div className="mt-3 flex items-center justify-center">
              <input
                ref={localDirInputRef}
                type="file"
                multiple
                className="hidden"
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={(e) => void handleLocalFolderSelected(e.target.files)}
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  localDirInputRef.current?.click();
                }}
                className="h-8 px-3 rounded-lg border border-[#D8DDE6] dark:border-[#2E3746] bg-white dark:bg-[#171C24] hover:bg-[#F3F5F8] dark:hover:bg-[#222936] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <HugeiconsIcon icon={FolderAddIcon} size={13} strokeWidth={1.9} />
                Impor satu folder sekaligus
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Active Upload Progress Queue */}
      {uploadQueue.length > 0 && (
        <section className="surface-card p-4">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-semibold text-[#434B57] dark:text-[#C5CDD8] tabular-nums">
              Antrean unggah ({uploadQueue.length})
            </span>
            {hasFinishedQueue && (
              <button
                type="button"
                onClick={onClearFinishedQueue}
                className="text-xs text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4] cursor-pointer"
              >
                Bersihkan selesai
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {uploadQueue.map((item) => {
              const savedPct =
                item.convertedWebp &&
                item.originalSizeBytes &&
                item.originalSizeBytes > item.sizeBytes
                  ? Math.round(((item.originalSizeBytes - item.sizeBytes) / item.originalSizeBytes) * 100)
                  : 0;
              return (
                <div
                  key={item.localId}
                  className="px-3 py-2 rounded-xl border border-[#EBEEF2] dark:border-[#232A34] bg-[#F7F8FA] dark:bg-[#0F1318]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1">
                    <span className="font-medium truncate">{item.name}</span>
                    <span className="font-mono tabular-nums text-[11px] text-[#5B6472] dark:text-[#9AA3B2] whitespace-nowrap shrink-0">
                      {item.status === 'done'
                        ? savedPct > 0
                          ? `WebP -${savedPct}% · ${(item.elapsedMs / 1000).toFixed(2)} dtk`
                          : `Selesai · ${(item.elapsedMs / 1000).toFixed(2)} dtk`
                        : item.status === 'converting'
                          ? 'Konversi WebP...'
                          : item.status === 'error'
                            ? 'Gagal'
                            : item.status === 'uploading'
                              ? `${item.progress}% · ${item.speedMbps.toFixed(1)} MB/dtk`
                              : 'Menunggu'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#E2E6EC] dark:bg-[#232A34] overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        item.status === 'error' ? 'bg-red-500' : 'bg-accent-solid'
                      }`}
                      style={{
                        width: `${
                          item.status === 'done' ? 100 : item.status === 'converting' ? 12 : item.progress
                        }%`,
                      }}
                    />
                  </div>
                  {item.status === 'done' && item.convertedWebp && item.originalSizeBytes && (
                    <p className="text-[10px] text-accent mt-1 tabular-nums">
                      {formatBytes(item.originalSizeBytes)} → {formatBytes(item.sizeBytes)}
                    </p>
                  )}
                  {item.error && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{item.error}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Folder Explorer Surface */}
      <section className="surface-card p-4 sm:p-5 md:p-6 space-y-4 sm:space-y-5">
        {/* Explorer Header: Breadcrumb or Mode Switcher + Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-[#EBEEF2] dark:border-[#1F2630]">
          {openDate && openFolderData ? (
            <nav
              aria-label="Breadcrumb folder"
              className="flex items-center gap-1 text-sm overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1"
            >
              <button
                type="button"
                onClick={() => {
                  setOpenDate(null);
                  setOpenSubfolder('');
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] hover:text-[#11151B] dark:hover:text-[#EDF0F4] cursor-pointer"
              >
                <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={1.85} />
                Semua Tanggal
              </button>

              <HugeiconsIcon icon={ChevronRightIcon} size={14} strokeWidth={1.85} className="text-[#9AA3B2]" />

              <button
                type="button"
                onDragOver={(e) => handleFolderDragOver(e, `crumb:${openDate}:`)}
                onDragLeave={() => setDropTargetKey(null)}
                onDrop={(e) => void handleFolderDrop(e, openDate, '')}
                onClick={() => setOpenSubfolder('')}
                className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  dropTargetKey === `crumb:${openDate}:`
                    ? 'bg-accent-soft text-accent ring-1 ring-accent-solid'
                    : !openFolderData.subPath
                      ? 'bg-[#F3F5F8] dark:bg-[#1C212A] text-[#11151B] dark:text-[#EDF0F4]'
                      : 'text-[#5B6472] dark:text-[#9AA3B2] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]'
                }`}
              >
                <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={1.85} className="text-accent" />
                {formatDateShort(openDate)}
              </button>

              {openFolderData.breadcrumbs.map((bc, idx) => {
                const isLast = idx === openFolderData.breadcrumbs.length - 1;
                const crumbKey = `crumb:${openDate}:${bc.path}`;
                return (
                  <span key={bc.path} className="inline-flex items-center gap-1">
                    <HugeiconsIcon icon={ChevronRightIcon} size={14} strokeWidth={1.85} className="text-[#9AA3B2]" />
                    <button
                      type="button"
                      onDragOver={(e) => handleFolderDragOver(e, crumbKey)}
                      onDragLeave={() => setDropTargetKey(null)}
                      onDrop={(e) => void handleFolderDrop(e, openDate, bc.path)}
                      onClick={() => setOpenSubfolder(bc.path)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        dropTargetKey === crumbKey
                          ? 'bg-accent-soft text-accent ring-1 ring-accent-solid'
                          : isLast
                            ? 'bg-[#F3F5F8] dark:bg-[#1C212A] text-[#11151B] dark:text-[#EDF0F4]'
                            : 'text-[#5B6472] dark:text-[#9AA3B2] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]'
                      }`}
                    >
                      {bc.label}
                    </button>
                  </span>
                );
              })}
            </nav>
          ) : (
            <div className="w-full lg:w-auto">
              <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#ECEFF3] dark:bg-[#10141A] border border-[#E5E8EE] dark:border-[#222934] rounded-xl w-full sm:w-auto">
                {(
                  [
                    { key: 'date', label: 'Tanggal', desktopLabel: 'Folder Tanggal' },
                    { key: 'category', label: 'Kategori', desktopLabel: 'Kategori' },
                    { key: 'none', label: 'Semua', desktopLabel: 'Semua Berkas' },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => setGroupMode(g.key)}
                    className={`px-2 sm:px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap cursor-pointer text-center ${
                      groupMode === g.key
                        ? 'bg-white dark:bg-[#232A34] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#5B6472] dark:text-[#9AA3B2]'
                    }`}
                  >
                    <span className="sm:hidden">{g.label}</span>
                    <span className="hidden sm:inline">{g.desktopLabel}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
            {openDate && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadFolderZip(openDate, openSubfolder)}
                  disabled={zippingKey !== null || !openFolderData || openFolderData.totalDateFiles === 0}
                  className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <HugeiconsIcon icon={FileZipIcon} size={14} strokeWidth={1.85} className="text-accent shrink-0" />
                  {zippingKey === `${openDate}:${normalizeSubfolderPath(openSubfolder)}`
                    ? 'Menyiapkan...'
                    : 'Unduh ZIP'}
                </button>
                <button
                  type="button"
                  onClick={() => openCreateSubfolderModal(openDate, openSubfolder)}
                  className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] whitespace-nowrap cursor-pointer"
                >
                  <HugeiconsIcon icon={FolderAddIcon} size={14} strokeWidth={1.85} className="text-accent shrink-0" />
                  Subfolder Baru
                </button>
                <button
                  type="button"
                  onClick={() => directFolderInputRef.current?.click()}
                  className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl btn-accent whitespace-nowrap cursor-pointer"
                >
                  <HugeiconsIcon icon={Upload04Icon} size={14} strokeWidth={1.85} className="shrink-0" />
                  Unggah ke Sini
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              <CustomSelect
                value={catFilter}
                onChange={setCatFilter}
                options={filterCategoryOptions}
                size="sm"
                ariaLabel="Filter kategori berkas"
              />
              <CustomSelect
                value={sortBy}
                onChange={(v) => setSortBy(v as 'newest' | 'largest' | 'name')}
                options={SORT_OPTIONS}
                prefix="Urut:"
                size="sm"
                align="right"
                ariaLabel="Urutkan berkas"
              />
            </div>
          </div>
        </div>

        {/* === STATE 1: INSIDE AN OPEN DATE FOLDER / SUBFOLDER === */}
        {openDate && openFolderData ? (
          <div className="space-y-6">
            {/* Subfolders inside current folder */}
            <div>
              <div className="flex items-center justify-between gap-3 mb-3">
                <h4 className="font-display text-sm font-semibold flex items-center gap-2">
                  <HugeiconsIcon icon={FolderOpenIcon} size={16} strokeWidth={1.85} className="text-accent" />
                  Subfolder
                  <span className="text-xs font-normal text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                    ({openFolderData.childSubfolders.length})
                  </span>
                </h4>
                <span className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] hidden sm:inline">
                  Tarik berkas ke kartu subfolder untuk memindahkan
                </span>
              </div>

              {openFolderData.childSubfolders.length === 0 ? (
                <button
                  type="button"
                  onClick={() => openCreateSubfolderModal(openDate, openSubfolder)}
                  className="w-full py-4 px-4 rounded-2xl border border-dashed border-[#D3D9E2] dark:border-[#2C3442] bg-[#F9FAFB] dark:bg-[#10141A] hover-border-accent flex items-center justify-center gap-2 text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:text-accent transition-colors cursor-pointer"
                >
                  <HugeiconsIcon icon={FolderAddIcon} size={16} strokeWidth={1.85} />
                  Belum ada subfolder di sini · Klik untuk membuat subfolder baru (mis. Final, Revisi, Raw)
                </button>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {openFolderData.childSubfolders.map((sub) => {
                    const dropKey = `sub:${openDate}:${sub.path}`;
                    const isDropHot = dropTargetKey === dropKey;
                    const previewThumb = sub.preview
                      ? signedUrls[sub.preview.thumbName || sub.preview.storedName] ||
                        signedUrls[sub.preview.storedName]
                      : undefined;

                    return (
                      <div
                        key={sub.path}
                        onDragOver={(e) => handleFolderDragOver(e, dropKey)}
                        onDragLeave={() => setDropTargetKey(null)}
                        onDrop={(e) => void handleFolderDrop(e, openDate, sub.path)}
                        className={`group rounded-2xl border p-3.5 transition-all flex flex-col gap-3 ${
                          isDropHot
                            ? 'border-accent-solid bg-accent-soft scale-[1.01]'
                            : 'border-[#E5E8EE] dark:border-[#232A34] bg-[#F8F9FB] dark:bg-[#10141A] hover:bg-white dark:hover:bg-[#171C24] hover:border-[#CFD5DF] dark:hover:border-[#364152]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setOpenSubfolder(sub.path)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {sub.preview ? (
                              <FileThumb
                                file={sub.preview}
                                signedUrl={previewThumb}
                                compact
                                className="w-10 h-10 rounded-xl shrink-0 border border-[#E5E8EE] dark:border-[#262E3A]"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center shrink-0">
                                <HugeiconsIcon icon={Folder01Icon} size={20} strokeWidth={1.85} />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-semibold truncate">{sub.name}</p>
                              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                                {sub.fileCount} berkas
                                {sub.nestedCount > 0 ? ` · ${sub.nestedCount} sub` : ''}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openRenameSubfolderModal(openDate, sub.path, sub.name)}
                              aria-label={`Ubah nama subfolder ${sub.name}`}
                              className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-[#6E7785] hover:text-[#11151B] dark:hover:text-[#EDF0F4] hover:bg-[#ECEFF3] dark:hover:bg-[#232A34] cursor-pointer"
                            >
                              <HugeiconsIcon icon={PencilEdit02Icon} size={12} strokeWidth={1.85} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSub({ date: openDate, path: sub.path })}
                              aria-label={`Hapus subfolder ${sub.name}`}
                              className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-[#6E7785] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            >
                              <HugeiconsIcon icon={Delete02Icon} size={12} strokeWidth={1.85} />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#6E7785] dark:text-[#8D97A7] pt-2 border-t border-[#EAEEF3] dark:border-[#1E242E] tabular-nums">
                          <span>{formatBytes(sub.bytes)}</span>
                          <button
                            type="button"
                            onClick={() => setOpenSubfolder(sub.path)}
                            className="font-medium text-accent hover:underline cursor-pointer"
                          >
                            Buka
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Files inside current open folder */}
            <div>
              <div className="flex items-center justify-between gap-3 mb-3">
                <h4 className="font-display text-sm font-semibold">
                  Berkas di {openFolderData.subPath ? getFolderLeafName(openFolderData.subPath) : formatDateShort(openDate)}
                  <span className="ml-1.5 text-xs font-normal text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                    ({openFolderData.directFiles.length})
                  </span>
                </h4>
                <span className="text-xs text-[#6E7785] dark:text-[#8D97A7] font-mono tabular-nums">
                  {openDate}
                </span>
              </div>

              {openFolderData.directFiles.length === 0 ? (
                <div className="rounded-2xl border border-[#EBEEF2] dark:border-[#232A34] bg-[#F9FAFB] dark:bg-[#10141A] px-6 py-10 text-center">
                  <p className="text-sm font-semibold">Folder ini belum memiliki berkas langsung</p>
                  <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-1">
                    Klik <span className="font-semibold">Unggah ke Sini</span> atau tarik berkas dari komputer Anda.
                  </p>
                </div>
              ) : viewMode === 'grid' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {openFolderData.directFiles.map(renderFileCard)}
                </div>
              ) : (
                <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630]">
                  {openFolderData.directFiles.map(renderFileRow)}
                </div>
              )}
            </div>
          </div>
        ) : groupMode === 'date' ? (
          /* === STATE 2: ROOT DATE FOLDER GALLERY === */
          dateFolderCards.length === 0 ? (
            <div className="py-14 text-center">
              <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-accent-soft text-accent inline-flex items-center justify-center">
                <HugeiconsIcon icon={FolderOpenIcon} size={24} strokeWidth={1.75} />
              </div>
              <h3 className="font-display text-base font-semibold mb-1">Belum ada folder tanggal</h3>
              <p className="text-sm text-[#5B6472] dark:text-[#9AA3B2]">
                Unggah hasil desain Anda di panel atas — folder bernama tanggal akan dibuat otomatis berisi berkas Anda.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {dateFolderCards.map((card) => {
                const dropKey = `date:${card.dateKey}`;
                const isDropHot = dropTargetKey === dropKey;

                return (
                  <div
                    key={card.dateKey}
                    onDragOver={(e) => handleFolderDragOver(e, dropKey)}
                    onDragLeave={() => setDropTargetKey(null)}
                    onDrop={(e) => void handleFolderDrop(e, card.dateKey, '')}
                    className={`group rounded-2xl border overflow-hidden transition-all flex flex-col ${
                      isDropHot
                        ? 'border-accent-solid bg-accent-soft ring-1 ring-accent-solid'
                        : 'border-[#E5E8EE] dark:border-[#232A34] bg-[#F8F9FB] dark:bg-[#10141A] hover:bg-white dark:hover:bg-[#171C24] hover:border-[#CFD5DF] dark:hover:border-[#364152] hover:shadow-[0_10px_28px_rgba(15,23,42,0.06)] dark:hover:shadow-[0_10px_28px_rgba(0,0,0,0.3)]'
                    }`}
                  >
                    {/* Collage preview header */}
                    <button
                      type="button"
                      onClick={() => {
                        setOpenDate(card.dateKey);
                        setOpenSubfolder('');
                      }}
                      className="block w-full h-36 p-2.5 text-left cursor-pointer overflow-hidden shrink-0"
                    >
                      {card.previews.length === 0 ? (
                        <div className="w-full h-full rounded-xl border border-dashed border-[#D3D9E2] dark:border-[#2A3240] bg-white/70 dark:bg-[#14181E] flex flex-col items-center justify-center text-[#8892A0]">
                          <HugeiconsIcon icon={Folder01Icon} size={28} strokeWidth={1.65} className="text-accent mb-1" />
                          <span className="text-[11px]">Folder siap dipakai</span>
                        </div>
                      ) : card.previews.length === 1 ? (
                        <div className="w-full h-full rounded-xl overflow-hidden border border-[#E5E8EE] dark:border-[#232A34] bg-white dark:bg-[#14181E]">
                          <FileThumb
                            file={card.previews[0]}
                            signedUrl={
                              signedUrls[card.previews[0].thumbName || card.previews[0].storedName] ||
                              signedUrls[card.previews[0].storedName]
                            }
                            className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </div>
                      ) : (
                        <div className="w-full h-full min-h-0 min-w-0 grid grid-cols-3 grid-rows-1 gap-1.5 overflow-hidden">
                          <div className="col-span-2 h-full min-h-0 min-w-0 rounded-xl overflow-hidden border border-[#E5E8EE] dark:border-[#232A34] bg-white dark:bg-[#14181E]">
                            <FileThumb
                              file={card.previews[0]}
                              signedUrl={
                                signedUrls[card.previews[0].thumbName || card.previews[0].storedName] ||
                                signedUrls[card.previews[0].storedName]
                              }
                              className="w-full h-full"
                            />
                          </div>
                          <div className="col-span-1 flex flex-col gap-1.5 h-full min-h-0 min-w-0 overflow-hidden">
                            {[card.previews[1], card.previews[2]].map((p, i) => (
                              <div
                                key={p ? p.id : `empty-${i}`}
                                className="flex-1 min-h-0 min-w-0 rounded-xl overflow-hidden border border-[#E5E8EE] dark:border-[#232A34] bg-white dark:bg-[#14181E]"
                              >
                                {p ? (
                                  <FileThumb
                                    file={p}
                                    signedUrl={
                                      signedUrls[p.thumbName || p.storedName] || signedUrls[p.storedName]
                                    }
                                    compact
                                    className="w-full h-full"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-[10px] text-[#8892A0] tabular-nums">
                                    +{Math.max(0, card.items.length - 2)}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </button>

                    {/* Folder info footer */}
                    <div className="relative z-10 px-4 pb-4 pt-1 flex flex-col gap-2.5 flex-1">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenDate(card.dateKey);
                          setOpenSubfolder('');
                        }}
                        className="text-left cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-base font-bold tracking-tight flex items-center gap-2 truncate">
                            <HugeiconsIcon icon={Folder01Icon} size={16} strokeWidth={1.85} className="text-accent shrink-0" />
                            <span className="truncate">{card.label}</span>
                          </h3>
                          <span className="text-[11px] font-mono text-[#6E7785] dark:text-[#8D97A7] shrink-0">
                            {card.dateKey}
                          </span>
                        </div>
                        <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums">
                          {card.isToday ? 'Hari ini · ' : `${card.dayName} · `}
                          {card.items.length} berkas
                          {card.subfolderCount > 0 ? ` · ${card.subfolderCount} subfolder` : ''}
                          {' · '}
                          {formatBytes(card.totalBytes)}
                        </p>
                      </button>

                      {card.topSubfolders.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {card.topSubfolders.map((subName) => (
                            <button
                              key={subName}
                              type="button"
                              onClick={() => {
                                setOpenDate(card.dateKey);
                                setOpenSubfolder(subName);
                              }}
                              className="px-2 py-0.5 text-[11px] font-medium rounded-lg bg-white dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#262E3A] text-[#434B57] dark:text-[#C5CDD8] hover:border-accent-solid hover:text-accent transition-colors cursor-pointer truncate max-w-[140px]"
                            >
                              {subName}
                            </button>
                          ))}
                          {card.subfolderCount > card.topSubfolders.length && (
                            <span className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
                              +{card.subfolderCount - card.topSubfolders.length}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-auto pt-2.5 border-t border-[#EAEEF3] dark:border-[#1E242E] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() => openCreateSubfolderModal(card.dateKey, '')}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:text-accent cursor-pointer whitespace-nowrap"
                          >
                            <HugeiconsIcon icon={FolderAddIcon} size={14} strokeWidth={1.85} />
                            Subfolder
                          </button>
                          {card.items.length > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadFolderZip(card.dateKey)}
                              disabled={zippingKey !== null}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:text-accent disabled:opacity-50 cursor-pointer whitespace-nowrap"
                              title="Unduh semua berkas tanggal ini sebagai ZIP"
                            >
                              <HugeiconsIcon icon={FileZipIcon} size={14} strokeWidth={1.85} />
                              {zippingKey === `${card.dateKey}:` ? '...' : 'ZIP'}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenDate(card.dateKey);
                            setOpenSubfolder('');
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Buka
                          <HugeiconsIcon icon={ChevronRightIcon} size={14} strokeWidth={1.85} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : groupMode === 'category' ? (
          /* === STATE 3: CATEGORY GROUP VIEW === */
          categoryGroups.length === 0 ? (
            <div className="py-14 text-center text-sm text-[#6E7785] dark:text-[#8D97A7]">
              Tidak ada berkas yang sesuai filter.
            </div>
          ) : (
            <div className="space-y-6">
              {categoryGroups.map(([cat, items]) => (
                <div key={cat}>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                      <HugeiconsIcon icon={Folder01Icon} size={16} strokeWidth={1.85} className="text-accent" />
                      {cat}
                    </h3>
                    <span className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                      {items.length} berkas · {formatBytes(items.reduce((s, f) => s + (f.sizeBytes || 0), 0))}
                    </span>
                  </div>
                  {viewMode === 'grid' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                      {items.map(renderFileCard)}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630]">
                      {items.map(renderFileRow)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        ) : filteredFiles.length === 0 ? (
          /* === STATE 4: FLAT VIEW === */
          <div className="py-14 text-center text-sm text-[#6E7785] dark:text-[#8D97A7]">
            Tidak ada berkas yang sesuai filter.
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {filteredFiles.map(renderFileCard)}
          </div>
        ) : (
          <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630]">
            {filteredFiles.map(renderFileRow)}
          </div>
        )}
      </section>

      {/* Create / Rename Subfolder Modal */}
      {folderModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          onClick={() => setFolderModal(null)}
        >
          <div
            className="w-full max-w-md surface-card p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-display text-lg font-bold">
                  {folderModal.mode === 'create' ? 'Subfolder Baru' : 'Ubah Nama Subfolder'}
                </h3>
                <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
                  Di dalam {formatDateShort(folderModal.date)}
                  {folderModal.mode === 'create' && folderModal.parentPath
                    ? ` / ${folderModal.parentPath}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFolderModal(null)}
                aria-label="Tutup dialog"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.85} />
              </button>
            </div>

            <form onSubmit={handleSubmitFolderModal} noValidate className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                  Nama subfolder
                </label>
                <input
                  type="text"
                  autoFocus
                  value={folderNameInput}
                  onChange={(e) => {
                    setFolderNameInput(e.target.value);
                    if (folderError) setFolderError(null);
                  }}
                  maxLength={LIMITS.FOLDER_NAME_MAX}
                  placeholder="mis. Final, Revisi Client, Master PSD..."
                  className="w-full h-10 px-3.5 text-sm rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                />
                {folderError && (
                  <p role="alert" className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    {folderError}
                  </p>
                )}
              </div>

              {folderModal.mode === 'create' && (
                <div>
                  <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7] mb-1.5">
                    Saran cepat:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {SUBFOLDER_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setFolderNameInput(preset)}
                        className="px-2.5 py-1 text-xs rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:border-accent-solid hover:text-accent cursor-pointer transition-colors"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFolderModal(null)}
                  className="px-4 py-2 text-sm font-medium rounded-xl border border-[#E5E8EE] dark:border-[#28303D] hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingFolder || !sanitizeFolderName(folderNameInput)}
                  className="px-4 py-2 text-sm font-semibold btn-accent disabled:opacity-60 rounded-xl cursor-pointer"
                >
                  {savingFolder
                    ? 'Menyimpan...'
                    : folderModal.mode === 'create'
                      ? 'Buat Subfolder'
                      : 'Simpan Nama'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Subfolder Confirm Modal */}
      <ConfirmModal
        open={Boolean(confirmDeleteSub)}
        title="Hapus subfolder ini?"
        description="Subfolder akan dihapus. Berkas di dalamnya tetap aman dan otomatis dipindahkan ke folder di atasnya."
        detail={confirmDeleteSub ? getFolderLeafName(confirmDeleteSub.path) : undefined}
        confirmLabel="Ya, Hapus Subfolder"
        cancelLabel="Batal"
        variant="danger"
        icon={Delete02Icon}
        busy={deletingSub}
        onConfirm={handleConfirmDeleteSubfolder}
        onCancel={() => setConfirmDeleteSub(null)}
      />

      {/* Delete File Confirm Modal */}
      <ConfirmModal
        open={Boolean(pendingDeleteFile)}
        title="Hapus berkas secara permanen?"
        description="Berkas asli dan pratinjaunya akan dihapus dari server dan tidak dapat dikembalikan."
        detail={
          pendingDeleteFile
            ? `${pendingDeleteFile.name} · ${formatBytes(pendingDeleteFile.sizeBytes)} · ${pendingDeleteFile.category}`
            : undefined
        }
        confirmLabel="Ya, Hapus Berkas"
        cancelLabel="Batal"
        variant="danger"
        icon={Delete02Icon}
        busy={deletingFile}
        onConfirm={handleConfirmDeleteFile}
        onCancel={() => setPendingDeleteFile(null)}
      />

      {/* Edit / Move File Metadata Modal */}
      {editingFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          onClick={() => setEditingFile(null)}
        >
          <div
            className="w-full max-w-md surface-card p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-display text-lg font-bold">Edit & Pindah Berkas</h3>
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                aria-label="Tutup dialog"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.85} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} noValidate className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                  Nama tampilan berkas
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => {
                    setEditName(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  maxLength={LIMITS.FILE_NAME_MAX}
                  className="w-full h-10 px-3.5 text-sm rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                />
                {editError && (
                  <p role="alert" className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    {editError}
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Folder tanggal
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-10 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Kategori desain
                  </label>
                  <CustomSelect
                    value={editCategory}
                    onChange={setEditCategory}
                    options={categoryOptions}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                  Subfolder di dalam tanggal
                </label>
                <CustomSelect
                  value={editSubfolder}
                  onChange={setEditSubfolder}
                  options={editSubfolderOptions}
                />
                {editSubfolder === NEW_SUBFOLDER_SENTINEL && (
                  <input
                    type="text"
                    value={editNewSubfolder}
                    onChange={(e) => setEditNewSubfolder(e.target.value)}
                    maxLength={LIMITS.SUBFOLDER_PATH_MAX}
                    placeholder="Contoh: Final atau Revisi/V2"
                    className="mt-2 w-full h-10 px-3.5 text-xs rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                  Tautan tugas (opsional)
                </label>
                <CustomSelect
                  value={editTaskId}
                  onChange={setEditTaskId}
                  options={editTaskOptions}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingFile(null)}
                  className="px-4 py-2 text-sm font-medium rounded-xl border border-[#E5E8EE] dark:border-[#28303D] hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-semibold btn-accent disabled:opacity-60 rounded-xl cursor-pointer"
                >
                  {savingEdit ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Lightbox */}
      {previewFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
          onClick={() => setPreviewFile(null)}
        >
          <div
            className="w-full max-w-3xl surface-card overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#EBEEF2] dark:border-[#232A34] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold truncate">{previewFile.name}</h3>
                <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums truncate">
                  {formatDateShort(previewFile.date)}
                  {normalizeSubfolderPath(previewFile.subfolder)
                    ? ` / ${normalizeSubfolderPath(previewFile.subfolder)}`
                    : ''}
                  {' · '}
                  {previewFile.category} · {previewFile.ext.toUpperCase()} · {formatBytes(previewFile.sizeBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                aria-label="Tutup pratinjau"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.85} />
              </button>
            </div>
            <div className="bg-[#F1F3F6] dark:bg-[#0C0F13] flex items-center justify-center min-h-[260px] max-h-[65vh] overflow-auto p-4">
              {isRasterExt(previewFile.ext) && signedUrls[previewFile.storedName] ? (
                <img
                  src={signedUrls[previewFile.storedName]}
                  alt={previewFile.name}
                  referrerPolicy="no-referrer"
                  className="max-h-[60vh] max-w-full rounded-lg object-contain"
                />
              ) : (
                <FileThumb file={previewFile} className="w-64 h-48 rounded-xl" />
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-[#EBEEF2] dark:border-[#232A34] flex items-center justify-between gap-3">
              <span className="text-xs text-[#6E7785] dark:text-[#8D97A7] font-mono tabular-nums">
                Waktu unggah: {(previewFile.uploadMs / 1000).toFixed(2)} dtk
              </span>
              {signedUrls[previewFile.storedName] && (
                <a
                  href={withDownloadParam(signedUrls[previewFile.storedName], previewFile.name)}
                  download={previewFile.name}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold btn-accent rounded-xl whitespace-nowrap"
                >
                  <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={1.85} />
                  Unduh berkas asli
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
