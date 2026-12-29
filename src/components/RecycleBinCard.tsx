import { useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  CheckListIcon,
  Delete02Icon,
  File02Icon,
  WasteRestoreIcon,
} from '@hugeicons/core-free-icons';
import { formatBytes } from '../lib/validation';
import type { DesignFile, TaskItem } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface RecycleBinCardProps {
  trashedFiles: DesignFile[];
  trashedTasks: TaskItem[];
  onRestoreFile: (file: DesignFile) => Promise<void>;
  onRestoreTask: (task: TaskItem) => Promise<void>;
  onPermanentDeleteFile: (file: DesignFile) => Promise<void>;
  onPermanentDeleteTask: (task: TaskItem) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
}

function formatDeletedAt(item: { deletedAt?: { toDate?: () => Date } | null }): string {
  try {
    const dt = item.deletedAt?.toDate?.();
    if (!dt) return '';
    return dt.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '';
  }
}

export function RecycleBinCard({
  trashedFiles,
  trashedTasks,
  onRestoreFile,
  onRestoreTask,
  onPermanentDeleteFile,
  onPermanentDeleteTask,
  onEmptyTrash,
}: RecycleBinCardProps) {
  const [tab, setTab] = useState<'files' | 'tasks'>(trashedFiles.length > 0 ? 'files' : 'tasks');
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'file'; item: DesignFile }
    | { kind: 'task'; item: TaskItem }
    | { kind: 'empty' }
    | null
  >(null);
  const [busy, setBusy] = useState(false);

  const totalCount = trashedFiles.length + trashedTasks.length;

  const handleConfirm = async () => {
    if (!pendingDelete || busy) return;
    setBusy(true);
    try {
      if (pendingDelete.kind === 'file') {
        await onPermanentDeleteFile(pendingDelete.item);
      } else if (pendingDelete.kind === 'task') {
        await onPermanentDeleteTask(pendingDelete.item);
      } else {
        await onEmptyTrash();
      }
    } finally {
      setBusy(false);
      setPendingDelete(null);
    }
  };

  return (
    <section className="surface-card p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 inline-flex items-center justify-center shrink-0">
            <HugeiconsIcon icon={Delete02Icon} size={20} strokeWidth={1.9} />
          </div>
          <div>
            <h3 className="font-display text-base font-semibold">
              Tempat Sampah ({totalCount})
            </h3>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 leading-relaxed">
              Tugas atau berkas yang dihapus disimpan sementara di sini agar bisa dipulihkan kapan saja sebelum dihapus permanen.
            </p>
          </div>
        </div>
        {totalCount > 0 && (
          <button
            type="button"
            onClick={() => setPendingDelete({ kind: 'empty' })}
            className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-900/50 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer whitespace-nowrap"
          >
            Kosongkan Sampah
          </button>
        )}
      </div>

      {totalCount === 0 ? (
        <div className="py-6 text-center text-xs text-[#6E7785] dark:text-[#8D97A7] rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-dashed border-[#DCE1E8] dark:border-[#262E3A]">
          Tempat sampah kosong. Item yang Anda hapus akan muncul di sini terlebih dahulu.
        </div>
      ) : (
        <>
          <div className="inline-flex p-1 rounded-lg bg-[#ECEFF3] dark:bg-[#1C212A] gap-1">
            <button
              type="button"
              onClick={() => setTab('files')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                tab === 'files'
                  ? 'bg-white dark:bg-[#2A3240] text-[#11151B] dark:text-[#EDF0F4]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              <HugeiconsIcon icon={File02Icon} size={13} strokeWidth={1.9} />
              Berkas ({trashedFiles.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('tasks')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                tab === 'tasks'
                  ? 'bg-white dark:bg-[#2A3240] text-[#11151B] dark:text-[#EDF0F4]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              <HugeiconsIcon icon={CheckListIcon} size={13} strokeWidth={1.9} />
              Tugas ({trashedTasks.length})
            </button>
          </div>

          <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630] border border-[#E2E6EC] dark:border-[#232A34] rounded-xl overflow-hidden max-h-72 overflow-y-auto">
            {tab === 'files' && trashedFiles.length === 0 && (
              <p className="p-4 text-xs text-center text-[#6E7785] dark:text-[#8D97A7]">
                Tidak ada berkas di Tempat Sampah.
              </p>
            )}
            {tab === 'files' &&
              trashedFiles.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-[#14181E]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{file.name}</p>
                    <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] truncate">
                      {file.date} · {formatBytes(file.sizeBytes)}
                      {formatDeletedAt(file) ? ` · Dihapus ${formatDeletedAt(file)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onRestoreFile(file)}
                      className="h-7 px-2.5 rounded-md border border-[#D8DDE6] dark:border-[#2E3746] text-[11px] font-medium hover:bg-[#F3F5F8] dark:hover:bg-[#1E242E] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <HugeiconsIcon icon={WasteRestoreIcon} size={12} strokeWidth={1.9} />
                      Pulihkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ kind: 'file', item: file })}
                      aria-label={`Hapus permanen ${file.name}`}
                      className="h-7 w-7 rounded-md border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <HugeiconsIcon icon={Delete02Icon} size={12} strokeWidth={1.9} />
                    </button>
                  </div>
                </div>
              ))}

            {tab === 'tasks' && trashedTasks.length === 0 && (
              <p className="p-4 text-xs text-center text-[#6E7785] dark:text-[#8D97A7]">
                Tidak ada tugas di Tempat Sampah.
              </p>
            )}
            {tab === 'tasks' &&
              trashedTasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-[#14181E]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{task.title}</p>
                    <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] truncate">
                      {task.date} · {task.category}
                      {formatDeletedAt(task) ? ` · Dihapus ${formatDeletedAt(task)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onRestoreTask(task)}
                      className="h-7 px-2.5 rounded-md border border-[#D8DDE6] dark:border-[#2E3746] text-[11px] font-medium hover:bg-[#F3F5F8] dark:hover:bg-[#1E242E] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <HugeiconsIcon icon={WasteRestoreIcon} size={12} strokeWidth={1.9} />
                      Pulihkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ kind: 'task', item: task })}
                      aria-label={`Hapus permanen ${task.title}`}
                      className="h-7 w-7 rounded-md border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <HugeiconsIcon icon={Delete02Icon} size={12} strokeWidth={1.9} />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'empty'
            ? 'Kosongkan seluruh Tempat Sampah?'
            : 'Hapus item secara permanen?'
        }
        description="Tindakan ini tidak dapat dibatalkan. Berkas yang dihapus permanen juga akan dihapus dari penyimpanan server."
        detail={
          pendingDelete?.kind === 'file'
            ? pendingDelete.item.name
            : pendingDelete?.kind === 'task'
              ? pendingDelete.item.title
              : `${trashedFiles.length} berkas & ${trashedTasks.length} tugas`
        }
        confirmLabel="Hapus Permanen"
        cancelLabel="Batal"
        variant="danger"
        icon={Delete02Icon}
        busy={busy}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}
