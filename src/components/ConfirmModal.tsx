import { useEffect } from 'react';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import { Alert02Icon, Cancel01Icon, Loading03Icon } from '@hugeicons/core-free-icons';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  icon?: IconSvgElement;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  detail,
  confirmLabel = 'Ya, lanjutkan',
  cancelLabel = 'Batal',
  variant = 'danger',
  icon = Alert02Icon,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const isDanger = variant === 'danger';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      aria-describedby="confirm-modal-desc"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px] animate-fade-in"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#252C38] rounded-2xl overflow-hidden shadow-[0_18px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_22px_48px_rgba(0,0,0,0.65)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3.5">
            <span
              className={`w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0 ${
                isDanger
                  ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border border-red-200/70 dark:border-red-900/60'
                  : 'bg-accent-soft text-accent border border-accent'
              }`}
            >
              <HugeiconsIcon icon={icon} size={20} strokeWidth={1.85} />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <h3
                  id="confirm-modal-title"
                  className="font-display text-base font-bold text-[#11151B] dark:text-[#EDF0F4] leading-snug"
                >
                  {title}
                </h3>
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={busy}
                  aria-label="Tutup dialog konfirmasi"
                  className="w-7 h-7 -mt-1 -mr-1 rounded-lg hover:bg-[#F3F5F8] dark:hover:bg-[#1F2630] inline-flex items-center justify-center text-[#6E7785] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={2} />
                </button>
              </div>

              <p
                id="confirm-modal-desc"
                className="text-sm text-[#5B6472] dark:text-[#9AA3B2] mt-1.5 leading-relaxed"
              >
                {description}
              </p>

              {detail && (
                <div className="mt-3 px-3 py-2 rounded-xl bg-[#F6F7F9] dark:bg-[#0E1217] border border-[#E8ECF2] dark:border-[#222934] text-xs font-medium text-[#374151] dark:text-[#CBD5E1] break-words">
                  {detail}
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="h-9 px-3.5 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] text-[#374151] dark:text-[#CBD5E1] transition-colors cursor-pointer disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={() => void onConfirm()}
              disabled={busy}
              className={`h-9 px-4 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                isDanger
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'btn-accent'
              }`}
            >
              {busy && <HugeiconsIcon icon={Loading03Icon} size={14} strokeWidth={2.2} className="animate-spin" />}
              {busy ? 'Memproses...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
