import { useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Archive02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Folder01Icon,
  Image02Icon,
  Link01Icon,
  Moon02Icon,
  Sun03Icon,
  Task01Icon,
} from '@hugeicons/core-free-icons';
import heroDeskImg from '../assets/images/dhims_hero_desk_1798457774227.jpg';
import archiveFoldersImg from '../assets/images/dhims_archive_folders_1798457773146.jpg';
import clientTableImg from '../assets/images/dhims_client_table_1798457774907.jpg';

interface AuthViewProps {
  onSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: string | null;
  darkMode: boolean;
  onToggleTheme: () => void;
}

const FOCUS_MODES = [
  {
    key: 'tasks',
    num: '01',
    title: 'Tugas',
    desc: 'Target siklus fleksibel, daftar & papan kerja.',
    icon: Task01Icon,
    bars: [42, 74, 58, 96, 68, 86, 52, 100],
  },
  {
    key: 'files',
    num: '02',
    title: 'Arsip',
    desc: 'Folder tanggal otomatis, unduh ZIP sekali klik.',
    icon: Archive02Icon,
    bars: [60, 88, 46, 72, 95, 56, 82, 64],
  },
  {
    key: 'client',
    num: '03',
    title: 'Klien',
    desc: 'Galeri tanpa login, filter kategori & setuju.',
    icon: Link01Icon,
    bars: [50, 64, 90, 44, 78, 100, 62, 84],
  },
] as const;

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
      />
    </svg>
  );
}

export function AuthView({
  onSignIn,
  signingIn,
  authError,
  darkMode,
  onToggleTheme,
}: AuthViewProps) {
  const [focusIdx, setFocusIdx] = useState(0);
  const [heroFailed, setHeroFailed] = useState(false);
  const [archiveFailed, setArchiveFailed] = useState(false);
  const [clientFailed, setClientFailed] = useState(false);

  const currentFocus = FOCUS_MODES[focusIdx];

  return (
    <div className="min-h-screen bg-[#F4F5F7] dark:bg-[#0B0E12] text-[#11151B] dark:text-[#EDF0F4] flex flex-col">
      {/* Minimal Header */}
      <header className="w-full max-w-[1280px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-6">
        <span className="font-display text-xl font-extrabold tracking-tight whitespace-nowrap shrink-0">
          .dhims
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Ubah tema"
            className="w-9 h-9 inline-flex items-center justify-center rounded-xl border border-[#E2E6EC] dark:border-[#232A34] bg-white dark:bg-[#14181E] text-[#434B57] dark:text-[#C5CDD8] hover:bg-[#ECEFF3] dark:hover:bg-[#1C212A] transition-colors cursor-pointer"
          >
            <HugeiconsIcon icon={darkMode ? Sun03Icon : Moon02Icon} size={17} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            onClick={() => void onSignIn()}
            disabled={signingIn}
            className="h-9 px-4 inline-flex items-center text-xs font-semibold rounded-xl border border-[#E2E6EC] dark:border-[#232A34] bg-white dark:bg-[#14181E] hover:bg-[#171B22] hover:text-white hover:border-[#171B22] dark:hover:bg-[#EDF0F4] dark:hover:text-[#11151B] dark:hover:border-[#EDF0F4] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            {signingIn ? 'Menghubungkan...' : 'Masuk'}
          </button>
        </div>
      </header>

      {/* Single-Viewport Creative Swiss Bento Poster */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-8 pb-6 flex flex-col justify-center">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 items-stretch">
          {/* Tile 1: Focal Typographic Hero (7 cols) */}
          <section className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#14181E] border border-[#E4E8EF] dark:border-[#222934] p-6 sm:p-9 lg:p-11 flex flex-col justify-between gap-8 lg:min-h-[360px]">
            <div>
              <p className="text-xs font-semibold text-accent mb-4">
                Workspace Kreatif Desainer
              </p>
              <h1 className="font-display text-[clamp(2.2rem,4.5vw,3.9rem)] font-extrabold leading-[1.02] tracking-[-0.035em] text-balance max-w-[15ch]">
                Satu meja untuk tugas & arsip desain.
              </h1>
              <p className="text-sm sm:text-[15px] text-[#5B6472] dark:text-[#9AA3B2] leading-relaxed mt-5 max-w-[46ch]">
                Catat target harian, arsipkan karya per tanggal, lalu kirim laporan mingguan ke klien tanpa perlu login.
              </p>
            </div>

            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  disabled={signingIn}
                  className="h-12 px-6 inline-flex items-center justify-center gap-2.5 text-sm font-semibold btn-accent disabled:opacity-60 rounded-2xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <GoogleMark />
                  <span>{signingIn ? 'Menghubungkan...' : 'Masuk dengan Google'}</span>
                  {!signingIn && <HugeiconsIcon icon={ArrowRight01Icon} size={16} strokeWidth={2.1} />}
                </button>
                <span className="text-xs text-[#6E7785] dark:text-[#8D97A7]">
                  Privat per akun · Gratis & sinkron
                </span>
              </div>

              {authError && (
                <div
                  role="alert"
                  className="max-w-md px-4 py-2.5 text-xs sm:text-sm rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
                >
                  {authError}
                </div>
              )}
            </div>
          </section>

          {/* Tile 2: Tall Studio Photo Anchor (5 cols) */}
          <div className="lg:col-span-5 relative rounded-3xl overflow-hidden border border-[#E4E8EF] dark:border-[#222934] bg-[#E8ECF0] dark:bg-[#191E26] min-h-[240px] sm:min-h-[300px] lg:min-h-[360px]">
            {!heroFailed ? (
              <img
                src={heroDeskImg}
                alt="Meja kerja desainer grafis minimalis dengan palet kertas hijau pinus"
                referrerPolicy="no-referrer"
                onError={() => setHeroFailed(true)}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#18564B] text-white">
                <span className="font-display text-4xl font-extrabold">.dhims</span>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6 bg-gradient-to-t from-black/75 via-black/30 to-transparent text-white flex items-end justify-between gap-4">
              <p className="font-display text-sm font-semibold leading-snug">
                Studio rapi dari ide hingga persetujuan.
              </p>
              <span className="font-mono text-xs text-white/80 whitespace-nowrap shrink-0">
                250 MB
              </span>
            </div>
          </div>

          {/* Tile 3: Inverted Interactive Cycle Rhythm Tile (4 cols) */}
          <section className="lg:col-span-4 rounded-3xl p-5 sm:p-6 bg-[#151921] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] flex flex-col justify-between gap-5 min-h-[210px]">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium opacity-70">
                  <span className="font-mono tabular-nums">{currentFocus.num}</span>
                  <span aria-hidden="true">·</span>
                  <span>Fokus Kerja</span>
                </div>
                <h2 className="font-display text-2xl font-extrabold tracking-tight">
                  {currentFocus.title}
                </h2>
                <p className="text-xs leading-relaxed opacity-75 max-w-[26ch]">
                  {currentFocus.desc}
                </p>
              </div>
              <HugeiconsIcon icon={currentFocus.icon} size={22} strokeWidth={1.8} className="opacity-80 shrink-0 mt-1" />
            </div>

            <div className="space-y-3">
              <div className="flex items-end gap-1.5 h-11">
                {currentFocus.bars.map((h, i) => (
                  <span
                    key={i}
                    className={`flex-1 rounded-[3px] transition-all duration-300 ${
                      i === currentFocus.bars.length - 1 || i === focusIdx * 2 + 1
                        ? 'bg-[#52C4AF] dark:bg-[#18564B]'
                        : 'bg-white/20 dark:bg-black/15'
                    }`}
                    style={{ height: `${h}%` }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 pt-1">
                {FOCUS_MODES.map((m, idx) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setFocusIdx(idx)}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                      focusIdx === idx
                        ? 'bg-white text-[#11151B] dark:bg-[#14181E] dark:text-white'
                        : 'bg-white/10 text-white/75 hover:bg-white/20 dark:bg-black/8 dark:text-[#11151B]/70 dark:hover:bg-black/15'
                    }`}
                  >
                    {m.title}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Tile 4: Archive & ZIP Photo Tile (4 cols) */}
          <section className="lg:col-span-4 rounded-3xl overflow-hidden bg-white dark:bg-[#14181E] border border-[#E4E8EF] dark:border-[#222934] flex flex-col min-h-[210px]">
            <div className="h-32 sm:h-36 bg-[#E8ECF0] dark:bg-[#191E26] overflow-hidden shrink-0">
              {!archiveFailed ? (
                <img
                  src={archiveFoldersImg}
                  alt="Folder arsip desain hijau pinus dan abu-abu"
                  referrerPolicy="no-referrer"
                  onError={() => setArchiveFailed(true)}
                  className="w-full h-full object-cover object-center"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[#6E7785]">
                  <HugeiconsIcon icon={Folder01Icon} size={28} strokeWidth={1.6} />
                </div>
              )}
            </div>
            <div className="p-5 flex items-center justify-between gap-3 flex-1">
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold tracking-tight">
                  Arsip & Unduh ZIP
                </h2>
                <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 truncate">
                  Per folder tanggal atau satu minggu
                </p>
              </div>
              <span className="w-9 h-9 rounded-xl bg-[#F4F5F7] dark:bg-[#1C212A] inline-flex items-center justify-center text-accent shrink-0">
                <HugeiconsIcon icon={Archive02Icon} size={17} strokeWidth={1.9} />
              </span>
            </div>
          </section>

          {/* Tile 5: Client Review Split Tile (4 cols) */}
          <section className="lg:col-span-4 rounded-3xl overflow-hidden bg-white dark:bg-[#14181E] border border-[#E4E8EF] dark:border-[#222934] grid grid-cols-[1.15fr_1fr] min-h-[210px]">
            <div className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent mb-2">
                  <HugeiconsIcon icon={CheckmarkCircle02Icon} size={15} strokeWidth={2} />
                  <span>Tautan Klien</span>
                </div>
                <h2 className="font-display text-base sm:text-lg font-bold tracking-tight leading-snug">
                  Tinjau, filter & setujui tanpa login.
                </h2>
              </div>
              <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] leading-relaxed">
                Komentar & status revisi langsung masuk ke laporan mingguan.
              </p>
            </div>
            <div className="bg-[#E8ECF0] dark:bg-[#191E26] overflow-hidden">
              {!clientFailed ? (
                <img
                  src={clientTableImg}
                  alt="Peninjauan layout cetak dan palet warna di studio"
                  referrerPolicy="no-referrer"
                  onError={() => setClientFailed(true)}
                  className="w-full h-full object-cover object-center"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[#6E7785]">
                  <HugeiconsIcon icon={Image02Icon} size={28} strokeWidth={1.6} />
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      {/* Ultra-Quiet 1-Line Footer */}
      <footer className="w-full max-w-[1280px] mx-auto px-4 sm:px-8 h-12 flex items-center justify-between gap-4 text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
        <span>© 2026 .dhims</span>
        <span>Tugas · Berkas · Laporan · Berbagi</span>
      </footer>
    </div>
  );
}
