import { useCallback, useEffect, useRef, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Alert02Icon,
  Archive02Icon,
  CheckmarkCircle02Icon,
  CleanIcon,
  CloudDownloadIcon,
  CloudUploadIcon,
  DatabaseIcon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import { db } from '../lib/firebase';
import {
  cleanupOrphanFiles,
  exportFullBackupZip,
  fetchStorageUsage,
  importBackupOrPlainZip,
  type OrphanCleanupResult,
  type StorageUsageInfo,
} from '../lib/upload';
import { todayIso } from '../lib/cycle';
import {
  LIMITS,
  formatBytes,
  normalizeSubfolderPath,
  sanitizeFolderName,
  sanitizeString,
} from '../lib/validation';
import type { DesignFile, FolderItem, TaskItem, UserProfile, WeeklyNote } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface StorageAndBackupCardProps {
  uid: string;
  profile: UserProfile;
  allFiles: DesignFile[]; // MUST include trashed files so orphan cleanup never deletes them
  allTasks: TaskItem[];
  folders: FolderItem[];
  weeklyNotes: WeeklyNote[];
  onToast: (message: string) => void;
}

export function StorageAndBackupCard({
  uid,
  profile,
  allFiles,
  allTasks,
  folders,
  weeklyNotes,
  onToast,
}: StorageAndBackupCardProps) {
  const [usage, setUsage] = useState<StorageUsageInfo | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [importingZip, setImportingZip] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [scanningOrphans, setScanningOrphans] = useState(false);
  const [cleaningOrphans, setCleaningOrphans] = useState(false);
  const [orphanPreview, setOrphanPreview] = useState<OrphanCleanupResult | null>(null);

  const zipInputRef = useRef<HTMLInputElement>(null);

  const loadUsage = useCallback(async () => {
    setLoadingUsage(true);
    try {
      const info = await fetchStorageUsage();
      setUsage(info);
    } catch {
      // keep previous state
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage, allFiles.length]);

  const buildReferencedNames = (): string[] => {
    const names = new Set<string>();
    for (const f of allFiles) {
      if (f.storedName) names.add(f.storedName);
      if (f.thumbName) names.add(f.thumbName);
    }
    return Array.from(names);
  };

  const handleScanOrphans = async () => {
    setScanningOrphans(true);
    setOrphanPreview(null);
    try {
      const result = await cleanupOrphanFiles(buildReferencedNames(), true);
      if (result.orphanCount === 0) {
        onToast('Penyimpanan bersih — tidak ada berkas yatim ditemukan.');
      } else {
        setOrphanPreview(result);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memindai berkas yatim.');
    } finally {
      setScanningOrphans(false);
    }
  };

  const handleConfirmCleanup = async () => {
    setCleaningOrphans(true);
    try {
      const result = await cleanupOrphanFiles(buildReferencedNames(), false);
      setOrphanPreview(null);
      onToast(
        `${result.deletedCount} berkas yatim dibersihkan (${formatBytes(result.reclaimedBytes)} ruang dihemat).`
      );
      await loadUsage();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membersihkan berkas yatim.');
    } finally {
      setCleaningOrphans(false);
    }
  };

  const handleExportBackup = async () => {
    setExporting(true);
    try {
      const backupPayload = {
        profile: {
          displayName: profile.displayName,
          workspaceName: profile.workspaceName,
          monthlyTarget: profile.monthlyTarget,
          cycleStartDay: profile.cycleStartDay,
          categories: profile.categories,
        },
        tasks: allTasks
          .filter((t) => !t.deletedAt)
          .map((t) => ({
            title: t.title,
            category: t.category,
            status: t.status,
            priority: t.priority,
            date: t.date,
            dueTime: t.dueTime,
            notes: t.notes,
          })),
        folders: folders.map((fo) => ({
          date: fo.date,
          name: fo.name,
          path: fo.path,
          parentPath: fo.parentPath,
        })),
        weeklyNotes: weeklyNotes.map((w) => ({
          weekKey: w.weekKey,
          startDate: w.startDate,
          endDate: w.endDate,
          note: w.note,
        })),
        files: allFiles
          .filter((f) => !f.deletedAt)
          .map((f) => ({
            name: f.name,
            storedName: f.storedName,
            category: f.category,
            date: f.date,
            subfolder: f.subfolder || '',
            taskId: f.taskId || '',
            ext: f.ext,
            sizeBytes: f.sizeBytes,
          })),
      };

      const fileEntries = allFiles
        .filter((f) => !f.deletedAt)
        .map((f) => ({ storedName: f.storedName }));

      await exportFullBackupZip(backupPayload, fileEntries);
      onToast('Backup penuh (.zip) berhasil diunduh.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengunduh backup penuh.');
    } finally {
      setExporting(false);
    }
  };

  const handlePickZip = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setImportError('Pilih berkas arsip berformat .zip.');
      return;
    }
    setImportError(null);
    setImportSummary(null);
    setImportingZip(true);

    try {
      const result = await importBackupOrPlainZip(file);
      const todayStr = todayIso();
      const defaultCategory = profile.categories[0] || 'Umum';

      const existingFolderKeys = new Set(
        folders.map((fo) => `${fo.date}|${normalizeSubfolderPath(fo.path).toLowerCase()}`)
      );
      const existingTaskKeys = new Set(
        allTasks.map((t) => `${t.date}|${t.title.trim().toLowerCase()}`)
      );

      let addedFolders = 0;
      let addedFiles = 0;
      let addedTasks = 0;
      let addedNotes = 0;

      const ensureFolderPath = async (date: string, rawPath: string) => {
        const cleanPath = normalizeSubfolderPath(rawPath);
        if (!cleanPath || !LIMITS.DATE_PATTERN.test(date)) return;
        const segments = cleanPath.split('/');
        let running = '';
        for (const seg of segments) {
          const name = sanitizeFolderName(seg);
          if (!name) continue;
          const parentPath = running;
          running = running ? `${running}/${name}` : name;
          const key = `${date}|${running.toLowerCase()}`;
          if (existingFolderKeys.has(key)) continue;
          try {
            await addDoc(collection(db, `users/${uid}/folders`), {
              ownerId: uid,
              date,
              name: name.slice(0, LIMITS.FOLDER_NAME_MAX),
              path: running.slice(0, LIMITS.SUBFOLDER_PATH_MAX),
              parentPath: parentPath.slice(0, LIMITS.SUBFOLDER_PATH_MAX),
              createdAt: serverTimestamp(),
            });
            existingFolderKeys.add(key);
            addedFolders += 1;
          } catch {
            // non-blocking
          }
        }
      };

      if (result.mode === 'dhims-backup' && result.restoredBackup) {
        const rb = result.restoredBackup;
        for (const fo of rb.folders) {
          const date = typeof fo.date === 'string' ? fo.date : todayStr;
          const path = typeof fo.path === 'string' ? fo.path : '';
          if (path) await ensureFolderPath(date, path);
        }

        for (const f of rb.files) {
          if (f.subfolder) await ensureFolderPath(f.date, f.subfolder);
          await setDoc(doc(db, 'users', uid, 'files', f.fileId), {
            ownerId: uid,
            fileId: f.fileId,
            name: sanitizeString(f.name, LIMITS.FILE_NAME_MAX) || 'design-file',
            storedName: f.storedName,
            thumbName: '',
            category: sanitizeString(f.category, LIMITS.CATEGORY_MAX) || defaultCategory,
            mimeType: f.mimeType.slice(0, 120),
            ext: f.ext.slice(0, 16),
            sizeBytes: Math.round(f.sizeBytes),
            uploadMs: 1,
            date: LIMITS.DATE_PATTERN.test(f.date) ? f.date : todayStr,
            taskId: '',
            subfolder: normalizeSubfolderPath(f.subfolder),
            createdAt: serverTimestamp(),
          });
          addedFiles += 1;
        }

        for (const t of rb.tasks) {
          const title = sanitizeString(typeof t.title === 'string' ? t.title : '', LIMITS.TASK_TITLE_MAX);
          const date =
            typeof t.date === 'string' && LIMITS.DATE_PATTERN.test(t.date) ? t.date : todayStr;
          if (!title) continue;
          const key = `${date}|${title.toLowerCase()}`;
          if (existingTaskKeys.has(key)) continue;
          const status =
            t.status === 'done' || t.status === 'in_progress' || t.status === 'todo' ? t.status : 'todo';
          const priority =
            t.priority === 'low' || t.priority === 'medium' || t.priority === 'high' ? t.priority : 'medium';
          await addDoc(collection(db, `users/${uid}/tasks`), {
            ownerId: uid,
            title,
            category: sanitizeString(typeof t.category === 'string' ? t.category : '', LIMITS.CATEGORY_MAX) || defaultCategory,
            status,
            priority,
            date,
            dueTime:
              typeof t.dueTime === 'string' && LIMITS.TIME_PATTERN.test(t.dueTime) ? t.dueTime : '',
            notes: sanitizeString(typeof t.notes === 'string' ? t.notes : '', LIMITS.TASK_NOTES_MAX),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          existingTaskKeys.add(key);
          addedTasks += 1;
        }

        for (const wn of rb.weeklyNotes) {
          const weekKey = typeof wn.weekKey === 'string' ? wn.weekKey : '';
          const startDate = typeof wn.startDate === 'string' ? wn.startDate : '';
          const endDate = typeof wn.endDate === 'string' ? wn.endDate : '';
          if (!/^[a-zA-Z0-9_-]{2,64}$/.test(weekKey)) continue;
          if (!LIMITS.DATE_PATTERN.test(startDate) || !LIMITS.DATE_PATTERN.test(endDate)) continue;
          try {
            await setDoc(doc(db, 'users', uid, 'weeklyNotes', weekKey), {
              ownerId: uid,
              weekKey,
              startDate,
              endDate,
              note: sanitizeString(typeof wn.note === 'string' ? wn.note : '', LIMITS.WEEKLY_NOTE_MAX),
              updatedAt: serverTimestamp(),
            });
            addedNotes += 1;
          } catch {
            // skip invalid note
          }
        }
      } else {
        for (const ef of result.extractedFiles) {
          if (ef.subfolder) await ensureFolderPath(todayStr, ef.subfolder);
          await setDoc(doc(db, 'users', uid, 'files', ef.fileId), {
            ownerId: uid,
            fileId: ef.fileId,
            name: sanitizeString(ef.name, LIMITS.FILE_NAME_MAX) || 'design-file',
            storedName: ef.storedName,
            thumbName: '',
            category: defaultCategory,
            mimeType: ef.mimeType.slice(0, 120),
            ext: ef.ext.slice(0, 16),
            sizeBytes: Math.round(ef.sizeBytes),
            uploadMs: 1,
            date: todayStr,
            taskId: '',
            subfolder: normalizeSubfolderPath(ef.subfolder),
            createdAt: serverTimestamp(),
          });
          addedFiles += 1;
        }
      }

      const parts = [
        `${addedFiles} berkas`,
        addedFolders > 0 ? `${addedFolders} folder` : '',
        addedTasks > 0 ? `${addedTasks} tugas` : '',
        addedNotes > 0 ? `${addedNotes} catatan mingguan` : '',
        result.skippedCount > 0 ? `${result.skippedCount} dilewati` : '',
      ].filter(Boolean);

      const summaryText = `Impor selesai: ${parts.join(', ')}.`;
      setImportSummary(summaryText);
      onToast(summaryText);
      await loadUsage();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Gagal mengimpor berkas ZIP.');
    } finally {
      setImportingZip(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const usedPct =
    usage && usage.quotaBytes > 0
      ? Math.min(100, Math.round((usage.usedBytes / usage.quotaBytes) * 100))
      : 0;

  return (
    <section className="surface-card p-4 sm:p-6 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center shrink-0">
            <HugeiconsIcon icon={DatabaseIcon} size={20} strokeWidth={1.9} />
          </div>
          <div>
            <h3 className="font-display text-base font-semibold">Penyimpanan, Backup & Pemulihan</h3>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 leading-relaxed">
              Pantau kuota berkas, bersihkan sisa file tak terpakai, atau cadangkan seluruh workspace dalam satu arsip ZIP.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadUsage()}
          disabled={loadingUsage}
          aria-label="Segarkan statistik penyimpanan"
          className="w-8 h-8 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] inline-flex items-center justify-center text-[#6E7785] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer disabled:opacity-50 shrink-0"
        >
          <HugeiconsIcon icon={RefreshIcon} size={14} strokeWidth={1.9} className={loadingUsage ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Quota bar */}
      <div className="p-4 rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-[#E5E8EE] dark:border-[#232A34] space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#3D4654] dark:text-[#C5CCD7]">
            Pemakaian Disk Akun
          </span>
          <span className="font-mono tabular-nums text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
            {usage
              ? `${formatBytes(usage.usedBytes)} / ${formatBytes(usage.quotaBytes)} (${usage.fileCount} berkas)`
              : 'Memuat...'}
          </span>
        </div>
        <div className="w-full h-2 rounded-full bg-[#E5E8EE] dark:bg-[#232A34] overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              usedPct >= 90 ? 'bg-red-500' : usedPct >= 75 ? 'bg-amber-500' : 'bg-accent-solid'
            }`}
            style={{ width: `${usedPct}%` }}
          />
        </div>
        {usage && !usage.persistentSecret && (
          <p className="flex items-start gap-2 pt-1 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
            <HugeiconsIcon icon={Alert02Icon} size={14} strokeWidth={1.9} className="shrink-0 mt-0.5" />
            <span>
              Kunci tanda tangan media (<code className="font-mono">FILE_SIGN_SECRET</code>) belum diset permanen. Atur nilai acak di Secrets agar tautan pratinjau tidak ter-reset saat server di-restart.
            </span>
          </p>
        )}
      </div>

      {/* Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => void handleExportBackup()}
          disabled={exporting}
          className="h-10 px-3.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl btn-accent hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          <HugeiconsIcon icon={CloudDownloadIcon} size={15} strokeWidth={1.95} />
          {exporting ? 'Menyiapkan ZIP...' : 'Unduh Backup Penuh'}
        </button>

        <button
          type="button"
          onClick={() => zipInputRef.current?.click()}
          disabled={importingZip}
          className="h-10 px-3.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl border border-[#D8DDE6] dark:border-[#2E3746] bg-white dark:bg-[#1A2029] hover:bg-[#F3F5F8] dark:hover:bg-[#232B37] disabled:opacity-50 cursor-pointer"
        >
          <HugeiconsIcon icon={importingZip ? Archive02Icon : CloudUploadIcon} size={15} strokeWidth={1.95} />
          {importingZip ? 'Mengimpor ZIP...' : 'Impor Backup / ZIP'}
        </button>

        <button
          type="button"
          onClick={() => void handleScanOrphans()}
          disabled={scanningOrphans || cleaningOrphans}
          className="h-10 px-3.5 inline-flex items-center justify-center gap-2 text-xs font-medium rounded-xl border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] hover:bg-[#EEF1F5] dark:hover:bg-[#1A2029] disabled:opacity-50 cursor-pointer"
        >
          <HugeiconsIcon icon={CleanIcon} size={15} strokeWidth={1.9} />
          {scanningOrphans ? 'Memindai...' : 'Cek File Yatim'}
        </button>
      </div>

      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => void handlePickZip(e.target.files?.[0])}
      />

      <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] leading-relaxed">
        <strong>Impor Backup / ZIP</strong> mendukung arsip hasil <em>Unduh Backup Penuh</em> (memulihkan tugas, folder, catatan mingguan, dan berkas) maupun file <code className="font-mono">.zip</code> desain biasa. Berkas di Tempat Sampah tetap dilindungi dari pembersihan file yatim.
      </p>

      {importSummary && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-700 dark:text-emerald-300">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} size={15} strokeWidth={1.9} className="shrink-0 mt-0.5" />
          <span>{importSummary}</span>
        </div>
      )}

      {importError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300"
        >
          <HugeiconsIcon icon={Alert02Icon} size={15} strokeWidth={1.9} className="shrink-0 mt-0.5" />
          <span>{importError}</span>
        </div>
      )}

      <ConfirmModal
        open={Boolean(orphanPreview && orphanPreview.orphanCount > 0)}
        title="Bersihkan berkas yatim di server?"
        description="Ditemukan berkas lama di penyimpanan yang sudah tidak tercatat di daftar arsip maupun Tempat Sampah."
        detail={
          orphanPreview
            ? `${orphanPreview.orphanCount} berkas · ${formatBytes(orphanPreview.reclaimedBytes)} dapat dibebaskan`
            : undefined
        }
        confirmLabel="Ya, Bersihkan"
        cancelLabel="Batal"
        variant="danger"
        icon={CleanIcon}
        busy={cleaningOrphans}
        onConfirm={() => void handleConfirmCleanup()}
        onCancel={() => setOrphanPreview(null)}
      />
    </section>
  );
}
