import { useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Download04Icon,
  PlusSignSquareIcon,
  Share08Icon,
  SmartPhone01Icon,
} from '@hugeicons/core-free-icons';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'menu' | 'card';
  onToast?: (message: string) => void;
}

export function PWAInstallButton({ variant = 'sidebar', onToast }: PWAInstallButtonProps) {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  const handleClick = async () => {
    if (canInstall) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        onToast?.('Aplikasi .dhims sedang dipasang ke perangkat Anda.');
      }
      return;
    }
    setShowGuide(true);
  };

  if (isInstalled) {
    if (variant !== 'card') return null;
    return (
      <div className="surface-card p-4 sm:p-5 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center shrink-0">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} size={20} strokeWidth={1.9} />
        </div>
        <div className="min-w-0">
          <h3 className="font-display text-sm font-semibold">Aplikasi sudah terpasang</h3>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7]">
            Anda sedang menjalankan .dhims sebagai aplikasi mandiri di perangkat ini.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      {variant === 'sidebar' && (
        <button
          type="button"
          onClick={handleClick}
          className="w-full flex items-center gap-3 px-3 py-2 text-xs font-medium rounded-xl text-accent hover:bg-accent-soft transition-colors cursor-pointer"
        >
          <HugeiconsIcon icon={Download04Icon} size={15} strokeWidth={1.9} className="shrink-0" />
          <span className="truncate">Pasang Aplikasi</span>
        </button>
      )}

      {variant === 'menu' && (
        <button
          type="button"
          onClick={handleClick}
          className="w-full h-9 inline-flex items-center justify-center gap-2 px-3 rounded-xl text-xs font-semibold btn-accent transition-opacity hover:opacity-95 cursor-pointer"
        >
          <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={2} />
          <span>Pasang Aplikasi</span>
        </button>
      )}

      {variant === 'card' && (
        <div className="surface-card p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center shrink-0">
              <HugeiconsIcon icon={SmartPhone01Icon} size={20} strokeWidth={1.9} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-semibold">Pasang .dhims sebagai Aplikasi (PWA)</h3>
              <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 leading-relaxed">
                Akses lebih cepat langsung dari layar utama ponsel atau desktop dengan dukungan tampilan layar penuh tanpa bilah browser.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClick}
            className="h-10 sm:h-9 px-4 shrink-0 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-xl btn-accent hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <HugeiconsIcon icon={Download04Icon} size={15} strokeWidth={2} />
            {canInstall ? 'Pasang Sekarang' : 'Cara Pasang'}
          </button>
        </div>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm surface-card p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="pwa-guide-title" className="font-display text-base font-bold">
                  {isIOS ? 'Pasang di iPhone / iPad' : 'Pasang Aplikasi .dhims'}
                </h3>
                <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
                  {isIOS
                    ? 'Ikuti dua langkah cepat di Safari berikut.'
                    : 'Gunakan menu browser untuk menambahkan ke perangkat Anda.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup panduan"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={2} />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-[#3B4453] dark:text-[#DCE2EA]">
                <li className="flex items-center gap-3 p-2.5 rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-[#E8ECF2] dark:border-[#232A34]">
                  <span className="w-8 h-8 rounded-lg bg-white dark:bg-[#1A2029] border border-[#E5E8EE] dark:border-[#283140] inline-flex items-center justify-center shrink-0">
                    <HugeiconsIcon icon={Share08Icon} size={16} strokeWidth={1.9} className="text-accent" />
                  </span>
                  <span>
                    Ketuk tombol <strong>Bagikan</strong> di bilah bawah Safari.
                  </span>
                </li>
                <li className="flex items-center gap-3 p-2.5 rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-[#E8ECF2] dark:border-[#232A34]">
                  <span className="w-8 h-8 rounded-lg bg-white dark:bg-[#1A2029] border border-[#E5E8EE] dark:border-[#283140] inline-flex items-center justify-center shrink-0">
                    <HugeiconsIcon icon={PlusSignSquareIcon} size={16} strokeWidth={1.9} className="text-accent" />
                  </span>
                  <span>
                    Pilih <strong>Tambah ke Layar Utama</strong>, lalu ketuk <strong>Tambah</strong>.
                  </span>
                </li>
              </ol>
            ) : (
              <div className="space-y-2 text-xs text-[#3B4453] dark:text-[#DCE2EA] leading-relaxed p-3 rounded-xl bg-[#F6F7F9] dark:bg-[#101318] border border-[#E8ECF2] dark:border-[#232A34]">
                <p>
                  Buka menu browser (ikon titik tiga di pojok kanan atas) lalu pilih{' '}
                  <strong>Pasang .dhims</strong> atau <strong>Instal aplikasi</strong>.
                </p>
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
                  Catatan: Jika aplikasi dibuka di dalam pratinjau tersemat, buka langsung di tab browser baru agar tombol pemasangan otomatis aktif.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full h-9 rounded-xl btn-accent text-xs font-semibold cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
}
