import { useMemo, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  CloudDownloadIcon,
  DatabaseImportIcon,
  Key01Icon,
  Link04Icon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import { db } from '../lib/firebase';
import {
  LIMITS,
  formatBytes,
  normalizeSubfolderPath,
  sanitizeFolderName,
  sanitizeString,
} from '../lib/validation';
import {
  importLegacyFileToServer,
  previewLegacyImport,
  type LegacyImportPreview,
  type LegacyManifestFile,
} from '../lib/migration';
import { generateAndUploadThumbFromUrl } from '../lib/upload';
import type { DesignFile, FolderItem, TaskItem, UserProfile } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface ImportMigrationCardProps {
  uid: string;
  profile: UserProfile;
  existingFiles: DesignFile[];
  existingFolders: FolderItem[];
  existingTasks: TaskItem[];
  onSeedSignedUrl: (storedName: string, url: string) => void;
  onProfileCategoriesMerged: (categories: string[]) => void;
  onToast: (message: string) => void;
}

interface ImportRunState {
  running: boolean;
  total: number;
  done: number;
  copiedFiles: number;
  skippedFiles: number;
  copiedFolders: number;
  copiedTasks: number;
  skippedTasks: number;
  currentLabel: string;
  failures: Array<{ file: LegacyManifestFile; error: string }>;
  finished: boolean;
}

const INITIAL_RUN_STATE: ImportRunState = {
  running: false,
  total: 0,
  done: 0,
  copiedFiles: 0,
  skippedFiles: 0,
  copiedFolders: 0,
  copiedTasks: 0,
  skippedTasks: 0,
  currentLabel: '',
  failures: [],
  finished: false,
};

function makeFileDedupKey(date: string, subfolder: string, name: string, sizeBytes: number): string {
  return `${date}|${normalizeSubfolderPath(subfolder).toLowerCase()}|${name.trim().toLowerCase()}|${Math.round(sizeBytes)}`;
}

function makeFolderDedupKey(date: string, folderPath: string): string {
  return `${date}|${normalizeSubfolderPath(folderPath).toLowerCase()}`;
}

function makeTaskDedupKey(date: string, title: string): string {
  return `${date}|${title.trim().toLowerCase()}`;
}

export function ImportMigrationCard({
  uid,
  profile,
  existingFiles,
  existingFolders,
  existingTasks,
  onSeedSignedUrl,
  onProfileCategoriesMerged,
  onToast,
}: ImportMigrationCardProps) {
  const [baseUrl, setBaseUrl] = useState('https://task-8s1.pages.dev');
  const [apiToken, setApiToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LegacyImportPreview | null>(null);

  const [importFiles, setImportFiles] = useState(true);
  const [importTasks, setImportTasks] = useState(true);
  const [mergeCategories, setMergeCategories] = useState(true);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [run, setRun] = useState<ImportRunState>(INITIAL_RUN_STATE);

  const existingFileSet = useMemo(() => {
    const s = new Set<string>();
    for (const f of existingFiles) {
      s.add(makeFileDedupKey(f.date, f.subfolder || '', f.name, f.sizeBytes));
    }
    return s;
  }, [existingFiles]);

  const existingFolderSet = useMemo(() => {
    const s = new Set<string>();
    for (const f of existingFolders) {
      s.add(makeFolderDedupKey(f.date, f.path));
    }
    return s;
  }, [existingFolders]);

  const existingTaskSet = useMemo(() => {
    const s = new Set<string>();
    for (const t of existingTasks) {
      s.add(makeTaskDedupKey(t.date, t.title));
    }
    return s;
  }, [existingTasks]);

  const previewStats = useMemo(() => {
    if (!preview) return null;
    const eligibleFiles = preview.files.filter((f) => f.supported && !f.oversized);
    const unsupportedCount = preview.files.filter((f) => !f.supported).length;
    const oversizedCount = preview.files.filter((f) => f.oversized).length;
    const duplicateFilesCount = eligibleFiles.filter((f) =>
      existingFileSet.has(makeFileDedupKey(f.date, f.subfolder, f.name, f.sizeBytes))
    ).length;
    const newFilesCount = Math.max(0, eligibleFiles.length - duplicateFilesCount);
    const totalBytes = eligibleFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
    const newFoldersCount = preview.folders.filter(
      (f) => !existingFolderSet.has(makeFolderDedupKey(f.date, f.path))
    ).length;
    const newTasksCount = preview.tasks.filter(
      (t) => !existingTaskSet.has(makeTaskDedupKey(t.date, t.title))
    ).length;

    const categorySet = new Set<string>();
    for (const f of eligibleFiles) categorySet.add(sanitizeString(f.category, LIMITS.CATEGORY_MAX));
    for (const t of preview.tasks) categorySet.add(sanitizeString(t.category, LIMITS.CATEGORY_MAX));
    const existingCatsLower = new Set(profile.categories.map((c) => c.toLowerCase()));
    const newCategories = Array.from(categorySet).filter(
      (c) => c && !existingCatsLower.has(c.toLowerCase())
    );

    return {
      eligibleFiles,
      unsupportedCount,
      oversizedCount,
      duplicateFilesCount,
      newFilesCount,
      totalBytes,
      newFoldersCount,
      newTasksCount,
      newCategories,
    };
  }, [preview, existingFileSet, existingFolderSet, existingTaskSet, profile.categories]);

  const handleScan = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl) {
      setScanError('Masukkan alamat HTTPS sistem lama terlebih dahulu.');
      return;
    }
    if (!/^https:\/\//i.test(trimmedUrl)) {
      setScanError('URL sistem lama wajib diawali dengan https://.');
      return;
    }
    setScanError(null);
    setPreview(null);
    setRun(INITIAL_RUN_STATE);
    setScanning(true);
    try {
      const result = await previewLegacyImport({ baseUrl: trimmedUrl, token: apiToken });
      setPreview(result);
      setImportFiles(result.files.length > 0 || result.folders.length > 0);
      setImportTasks(result.tasks.length > 0);
      onToast(
        `Ditemukan ${result.folders.length} folder, ${result.files.length} berkas, dan ${result.tasks.length} tugas.`
      );
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Gagal terhubung ke sistem lama.');
    } finally {
      setScanning(false);
    }
  };

  const ensureFoldersCreated = async (
    targetFolders: Array<{ date: string; name: string; path: string; parentPath: string }>,
    knownSet: Set<string>
  ): Promise<number> => {
    let created = 0;
    const expanded: Array<{ date: string; name: string; path: string; parentPath: string }> = [];
    const seenExpanded = new Set<string>();

    for (const f of targetFolders) {
      const cleanPath = normalizeSubfolderPath(f.path);
      if (!cleanPath || !LIMITS.DATE_PATTERN.test(f.date)) continue;
      const parts = cleanPath.split('/');
      let running = '';
      for (const seg of parts) {
        const cleanSeg = sanitizeFolderName(seg);
        if (!cleanSeg) continue;
        const parentPath = running;
        running = running ? `${running}/${cleanSeg}` : cleanSeg;
        const key = makeFolderDedupKey(f.date, running);
        if (!seenExpanded.has(key)) {
          seenExpanded.add(key);
          expanded.push({
            date: f.date,
            name: cleanSeg,
            path: running,
            parentPath,
          });
        }
      }
    }

    for (const folder of expanded) {
      const key = makeFolderDedupKey(folder.date, folder.path);
      if (knownSet.has(key)) continue;
      try {
        await addDoc(collection(db, `users/${uid}/folders`), {
          ownerId: uid,
          date: folder.date,
          name: folder.name.slice(0, LIMITS.FOLDER_NAME_MAX),
          path: folder.path.slice(0, LIMITS.SUBFOLDER_PATH_MAX),
          parentPath: folder.parentPath.slice(0, LIMITS.SUBFOLDER_PATH_MAX),
          createdAt: serverTimestamp(),
        });
        knownSet.add(key);
        created += 1;
      } catch {
        // Non-blocking: file metadata still retains its subfolder path
      }
    }

    return created;
  };

  const executeImport = async (onlyFiles?: LegacyManifestFile[]) => {
    if (!preview || !previewStats || run.running) return;
    setConfirmOpen(false);

    const isRetry = Array.isArray(onlyFiles) && onlyFiles.length > 0;
    const filesToProcess = isRetry
      ? onlyFiles
      : importFiles
        ? previewStats.eligibleFiles
        : [];
    const foldersToProcess = isRetry || !importFiles ? [] : preview.folders;
    const tasksToProcess = isRetry || !importTasks ? [] : preview.tasks;

    const totalWork = foldersToProcess.length + filesToProcess.length + tasksToProcess.length;
    setRun({
      running: true,
      total: Math.max(1, totalWork),
      done: 0,
      copiedFiles: 0,
      skippedFiles: 0,
      copiedFolders: 0,
      copiedTasks: 0,
      skippedTasks: 0,
      currentLabel: isRetry ? 'Mengulang berkas yang gagal...' : 'Menyiapkan migrasi...',
      failures: [],
      finished: false,
    });

    let done = 0;
    let copiedFiles = 0;
    let skippedFiles = 0;
    let copiedFolders = 0;
    let copiedTasks = 0;
    let skippedTasks = 0;
    const failures: Array<{ file: LegacyManifestFile; error: string }> = [];

    const knownFolderKeys = new Set(existingFolderSet);
    const knownFileKeys = new Set(existingFileSet);
    const knownTaskKeys = new Set(existingTaskSet);

    // 1. Merge new categories into profile (up to LIMITS.CATEGORIES_MAX)
    let activeCategories = [...profile.categories];
    if (!isRetry && mergeCategories && previewStats.newCategories.length > 0) {
      const merged = [...activeCategories];
      for (const cat of previewStats.newCategories) {
        if (merged.length >= LIMITS.CATEGORIES_MAX) break;
        if (!merged.some((m) => m.toLowerCase() === cat.toLowerCase())) {
          merged.push(cat);
        }
      }
      if (merged.length > activeCategories.length) {
        try {
          await updateDoc(doc(db, 'users', uid), {
            categories: merged,
            updatedAt: serverTimestamp(),
          });
          activeCategories = merged;
          onProfileCategoriesMerged(merged);
        } catch {
          // Non-blocking
        }
      }
    }

    // 2. Create missing folder documents (both explicit manifest folders and folders inferred from files)
    if (foldersToProcess.length > 0 || filesToProcess.length > 0) {
      setRun((prev) => ({ ...prev, currentLabel: 'Membuat struktur folder...' }));
      const inferredFolders = filesToProcess
        .filter((f) => f.subfolder)
        .map((f) => ({
          date: f.date,
          name: f.subfolder.split('/').pop() || f.subfolder,
          path: f.subfolder,
          parentPath: f.subfolder.split('/').slice(0, -1).join('/'),
        }));
      copiedFolders = await ensureFoldersCreated([...foldersToProcess, ...inferredFolders], knownFolderKeys);
      done += foldersToProcess.length;
      setRun((prev) => ({ ...prev, done, copiedFolders }));
    }

    // 3. Copy files sequentially in controlled batches of 2 so Cloudflare/Express stay responsive
    const fallbackCategory = activeCategories[0] || 'Umum';
    const queue = [...filesToProcess];
    const worker = async () => {
      while (queue.length > 0) {
        const file = queue.shift();
        if (!file) break;

        const dedupKey = makeFileDedupKey(file.date, file.subfolder, file.name, file.sizeBytes);
        if (knownFileKeys.has(dedupKey)) {
          skippedFiles += 1;
          done += 1;
          setRun((prev) => ({ ...prev, done, skippedFiles, currentLabel: `Dilewati: ${file.name}` }));
          continue;
        }

        setRun((prev) => ({ ...prev, currentLabel: `Menyalin: ${file.name}` }));
        try {
          const uploaded = await importLegacyFileToServer({
            baseUrl: preview.sourceOrigin,
            token: apiToken,
            downloadUrl: file.downloadUrl,
            name: file.name,
            ext: file.ext,
          });

          const cleanCategory = sanitizeString(file.category || fallbackCategory, LIMITS.CATEGORY_MAX) || fallbackCategory;
          const cleanSub = normalizeSubfolderPath(file.subfolder);

          // Auto-generate WebP thumbnail for imported raster images before writing immutable Firestore doc
          let finalThumbName = uploaded.thumbName || '';
          if (!finalThumbName && uploaded.url) {
            finalThumbName = await generateAndUploadThumbFromUrl(
              uploaded.url,
              uploaded.storedName,
              uploaded.ext
            );
          }

          await setDoc(doc(db, 'users', uid, 'files', uploaded.fileId), {
            ownerId: uid,
            fileId: uploaded.fileId,
            name: uploaded.name.slice(0, LIMITS.FILE_NAME_MAX),
            storedName: uploaded.storedName,
            thumbName: finalThumbName,
            category: cleanCategory,
            mimeType: uploaded.mimeType.slice(0, 120),
            ext: uploaded.ext.slice(0, 16),
            sizeBytes: Math.round(uploaded.sizeBytes),
            uploadMs: Math.round(uploaded.uploadMs),
            date: file.date,
            taskId: '',
            subfolder: cleanSub,
            createdAt: serverTimestamp(),
          });

          if (uploaded.url) {
            onSeedSignedUrl(uploaded.storedName, uploaded.url);
          }

          knownFileKeys.add(dedupKey);
          copiedFiles += 1;
        } catch (err) {
          failures.push({
            file,
            error: err instanceof Error ? err.message : 'Gagal menyalin berkas.',
          });
        } finally {
          done += 1;
          setRun((prev) => ({
            ...prev,
            done,
            copiedFiles,
            skippedFiles,
            failures: [...failures],
          }));
        }
      }
    };

    if (filesToProcess.length > 0) {
      await Promise.all([worker(), worker()]);
    }

    // 4. Copy tasks if opted in
    for (const task of tasksToProcess) {
      const key = makeTaskDedupKey(task.date, task.title);
      if (knownTaskKeys.has(key)) {
        skippedTasks += 1;
        done += 1;
        setRun((prev) => ({ ...prev, done, skippedTasks }));
        continue;
      }
      setRun((prev) => ({ ...prev, currentLabel: `Menyalin tugas: ${task.title}` }));
      try {
        await addDoc(collection(db, `users/${uid}/tasks`), {
          ownerId: uid,
          title: sanitizeString(task.title, LIMITS.TASK_TITLE_MAX) || 'Tugas Impor',
          category: sanitizeString(task.category || fallbackCategory, LIMITS.CATEGORY_MAX) || fallbackCategory,
          status: task.status,
          priority: 'medium',
          date: task.date,
          dueTime: '',
          notes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        knownTaskKeys.add(key);
        copiedTasks += 1;
      } catch {
        skippedTasks += 1;
      } finally {
        done += 1;
        setRun((prev) => ({ ...prev, done, copiedTasks, skippedTasks }));
      }
    }

    setRun({
      running: false,
      total: Math.max(1, totalWork),
      done: totalWork,
      copiedFiles,
      skippedFiles,
      copiedFolders,
      copiedTasks,
      skippedTasks,
      currentLabel: 'Migrasi selesai',
      failures,
      finished: true,
    });

    if (failures.length > 0) {
      onToast(`${copiedFiles} berkas disalin, ${failures.length} gagal. Anda bisa mencoba ulang yang gagal.`);
    } else {
      onToast(`Migrasi selesai: ${copiedFolders} folder, ${copiedFiles} berkas, ${copiedTasks} tugas disalin.`);
    }
  };

  const progressPct = run.total > 0 ? Math.min(100, Math.round((run.done / run.total) * 100)) : 0;

  return (
    <section className="surface-card p-4 sm:p-6 space-y-5">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center shrink-0">
          <HugeiconsIcon icon={DatabaseImportIcon} size={20} strokeWidth={1.9} />
        </div>
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold">Migrasi Data dari Sistem Lama (API)</h3>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 leading-relaxed">
            Salin seluruh folder, berkas desain, dan tugas dari sistem lama sebelum dinonaktifkan. Token akses hanya dipakai sementara di memori dan tidak pernah disimpan.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
            Alamat HTTPS sistem lama
          </label>
          <div className="relative">
            <HugeiconsIcon
              icon={Link04Icon}
              size={14}
              strokeWidth={1.85}
              className="text-[#8892A0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="url"
              value={baseUrl}
              disabled={scanning || run.running}
              onChange={(e) => {
                setBaseUrl(e.target.value);
                if (scanError) setScanError(null);
              }}
              placeholder="https://task-8s1.pages.dev"
              className="w-full h-10 pl-9 pr-3 text-xs rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] disabled:opacity-60"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
            Token ekspor (EXPORT_API_TOKEN)
          </label>
          <div className="relative">
            <HugeiconsIcon
              icon={Key01Icon}
              size={14}
              strokeWidth={1.85}
              className="text-[#8892A0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type={showToken ? 'text' : 'password'}
              value={apiToken}
              disabled={scanning || run.running}
              onChange={(e) => {
                setApiToken(e.target.value);
                if (scanError) setScanError(null);
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="Tempel token sementara..."
              className="w-full h-10 pl-9 pr-16 text-xs font-mono rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setShowToken((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#6E7785] hover:text-[#11151B] dark:hover:text-[#EDF0F4] cursor-pointer"
            >
              {showToken ? 'Tutup' : 'Lihat'}
            </button>
          </div>
        </div>
      </div>

      {scanError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300"
        >
          <HugeiconsIcon icon={Alert02Icon} size={15} strokeWidth={1.9} className="shrink-0 mt-0.5" />
          <span>{scanError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleScan()}
          disabled={scanning || run.running}
          className="h-9 px-4 inline-flex items-center gap-2 text-xs font-semibold rounded-xl border border-[#D8DDE6] dark:border-[#2E3746] bg-white dark:bg-[#1A2029] hover:bg-[#F3F5F8] dark:hover:bg-[#232B37] disabled:opacity-50 cursor-pointer"
        >
          <HugeiconsIcon icon={RefreshIcon} size={14} strokeWidth={2} className={scanning ? 'animate-spin' : ''} />
          {scanning ? 'Memeriksa API...' : 'Periksa Data Lama'}
        </button>
        <span className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
          Membaca endpoint <code className="font-mono">/api/export/manifest</code>
        </span>
      </div>

      {preview && previewStats && (
        <div className="p-4 rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-[#E5E8EE] dark:border-[#232A34] space-y-4">
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-3 rounded-xl bg-white dark:bg-[#171C24] border border-[#E8ECF2] dark:border-[#242C38]">
              <p className="font-display text-lg font-bold tabular-nums">{preview.folders.length}</p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
                Folder ({previewStats.newFoldersCount} baru)
              </p>
            </div>
            <div className="p-3 rounded-xl bg-white dark:bg-[#171C24] border border-[#E8ECF2] dark:border-[#242C38]">
              <p className="font-display text-lg font-bold tabular-nums">{preview.files.length}</p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
                Berkas · {formatBytes(previewStats.totalBytes)}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-white dark:bg-[#171C24] border border-[#E8ECF2] dark:border-[#242C38]">
              <p className="font-display text-lg font-bold tabular-nums">{preview.tasks.length}</p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
                Tugas ({previewStats.newTasksCount} baru)
              </p>
            </div>
          </div>

          {(previewStats.duplicateFilesCount > 0 ||
            previewStats.unsupportedCount > 0 ||
            previewStats.oversizedCount > 0 ||
            preview.truncated) && (
            <div className="text-[11px] text-[#5B6472] dark:text-[#9AA3B2] space-y-1 leading-relaxed">
              {previewStats.duplicateFilesCount > 0 && (
                <p>• {previewStats.duplicateFilesCount} berkas sudah ada di .dhims dan akan dilewati otomatis.</p>
              )}
              {previewStats.unsupportedCount > 0 && (
                <p>• {previewStats.unsupportedCount} berkas memiliki format yang belum didukung dan tidak akan disalin.</p>
              )}
              {previewStats.oversizedCount > 0 && (
                <p>• {previewStats.oversizedCount} berkas melebihi batas 250 MB dan akan dilewati.</p>
              )}
              {preview.truncated && (
                <p>• Daftar melebihi batas pemindaian satu kali (2.000 berkas). Jalankan ulang setelah sebagian selesai.</p>
              )}
            </div>
          )}

          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={importFiles}
                disabled={run.running}
                onChange={(e) => setImportFiles(e.target.checked)}
                className="w-4 h-4 accent-[#18564B] rounded"
              />
              <span>
                Salin folder & berkas ({previewStats.newFilesCount} berkas baru siap disalin)
              </span>
            </label>
            {preview.tasks.length > 0 && (
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={importTasks}
                  disabled={run.running}
                  onChange={(e) => setImportTasks(e.target.checked)}
                  className="w-4 h-4 accent-[#18564B] rounded"
                />
                <span>Salin data tugas ({previewStats.newTasksCount} tugas baru)</span>
              </label>
            )}
            {previewStats.newCategories.length > 0 && (
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={mergeCategories}
                  disabled={run.running}
                  onChange={(e) => setMergeCategories(e.target.checked)}
                  className="w-4 h-4 accent-[#18564B] rounded"
                />
                <span>
                  Tambahkan kategori baru ke profil ({previewStats.newCategories.slice(0, 4).join(', ')}
                  {previewStats.newCategories.length > 4 ? '...' : ''})
                </span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
              Sumber: <span className="font-mono">{preview.sourceOrigin}</span>
            </span>
            <button
              type="button"
              disabled={run.running || (!importFiles && !importTasks)}
              onClick={() => setConfirmOpen(true)}
              className="h-9 px-4 inline-flex items-center gap-2 text-xs font-semibold rounded-xl btn-accent hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              <HugeiconsIcon icon={CloudDownloadIcon} size={15} strokeWidth={2} />
              Salin Semua ke .dhims
            </button>
          </div>
        </div>
      )}

      {(run.running || run.finished) && (
        <div className="p-4 rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-[#E5E8EE] dark:border-[#232A34] space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold inline-flex items-center gap-2 min-w-0 truncate">
              {run.finished && run.failures.length === 0 && (
                <HugeiconsIcon icon={CheckmarkCircle02Icon} size={15} strokeWidth={2} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
              <span className="truncate">{run.currentLabel}</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-[#6E7785] dark:text-[#8D97A7] shrink-0">
              {progressPct}%
            </span>
          </div>

          <div className="w-full h-2 rounded-full bg-[#E5E8EE] dark:bg-[#232A34] overflow-hidden">
            <div
              className="h-full bg-accent-solid transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#5B6472] dark:text-[#9AA3B2] tabular-nums">
            <span>Folder dibuat: <strong>{run.copiedFolders}</strong></span>
            <span>Berkas disalin: <strong>{run.copiedFiles}</strong></span>
            <span>Dilewati (duplikat): <strong>{run.skippedFiles}</strong></span>
            {run.copiedTasks > 0 && <span>Tugas disalin: <strong>{run.copiedTasks}</strong></span>}
            {run.failures.length > 0 && (
              <span className="text-red-600 dark:text-red-400">
                Gagal: <strong>{run.failures.length}</strong>
              </span>
            )}
          </div>

          {!run.running && run.failures.length > 0 && (
            <div className="pt-2 border-t border-[#E5E8EE] dark:border-[#232A34] space-y-2">
              <div className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-red-600 dark:text-red-400">
                {run.failures.map((f, idx) => (
                  <p key={`${f.file.id}-${idx}`} className="truncate">
                    • {f.file.name}: {f.error}
                  </p>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void executeImport(run.failures.map((f) => f.file))}
                className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-900/50 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
              >
                Coba ulang {run.failures.length} berkas gagal
              </button>
            </div>
          )}

          {run.finished && run.failures.length === 0 && (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
              Semua data berhasil disalin! Jangan lupa hapus <code className="font-mono">EXPORT_API_TOKEN</code> dari sistem lama setelah Anda memverifikasi seluruh berkas.
            </p>
          )}
        </div>
      )}

      <ConfirmModal
        open={confirmOpen}
        title="Salin data dari sistem lama sekarang?"
        description="Seluruh berkas akan disalin melalui server terenkripsi dan diperiksa format aslinya. Berkas yang sudah ada di .dhims akan otomatis dilewati."
        detail={
          previewStats
            ? `${importFiles ? `${previewStats.newFoldersCount} folder baru · ${previewStats.newFilesCount} berkas baru (${formatBytes(previewStats.totalBytes)})` : ''}${importFiles && importTasks && previewStats.newTasksCount > 0 ? ' · ' : ''}${importTasks ? `${previewStats.newTasksCount} tugas baru` : ''}`
            : undefined
        }
        confirmLabel="Ya, Mulai Salin"
        cancelLabel="Batal"
        icon={CloudDownloadIcon}
        onConfirm={() => void executeImport()}
        onCancel={() => setConfirmOpen(false)}
      />
    </section>
  );
}
