import { HugeiconsIcon } from '@hugeicons/react';
import { WifiOff01Icon } from '@hugeicons/core-free-icons';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-xl bg-[#171B22] dark:bg-[#232A34] text-white border border-white/10 shadow-lg flex items-center gap-2 text-xs font-medium whitespace-nowrap"
    >
      <HugeiconsIcon icon={WifiOff01Icon} size={14} strokeWidth={2} className="text-amber-300 shrink-0" />
      <span>Anda sedang offline — perubahan akan tersinkron saat terhubung kembali.</span>
    </div>
  );
}
