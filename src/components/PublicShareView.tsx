import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  AlertCircleIcon,
  Archive02Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Download04Icon,
  File02Icon,
  Image02Icon,
  LockPasswordIcon,
  Maximize01Icon,
  Message01Icon,
  Moon02Icon,
  Note01Icon,
  SentIcon,
  Sun03Icon,
} from '@hugeicons/core-free-icons';
import { format, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import type { ShareReviewStatus, ShareSnapshotFile, WeeklyShareRecord } from '../types';
import { formatDateShort } from '../lib/cycle';
import { formatBytes, isRasterExt, STATUS_LABELS } from '../lib/validation';
import {
  buildShareZipUrl,
  fetchPublicShare,
  ShareAccessError,
  submitPublicFeedback,
} from '../lib/shares';
import { withDownloadParam } from '../lib/upload';
import { CustomSelect, type SelectOption } from './CustomSelect';
import { ConfirmModal } from './ConfirmModal';
import { PublicShareSkeleton } from './AppSkeletons';

interface PublicShareViewProps {
  token: string;
  darkMode: boolean;
  onToggleTheme: () => void;
}

const REVIEW_META: Record<ShareReviewStatus, { label: string; cls: string }> = {
  pending: {
    label: 'Menunggu Tinjauan',
    cls: 'bg-[#F3F5F8] text-[#4B5563] dark:bg-[#1E242E] dark:text-[#C5CDD8]',
  },
  approved: {
    label: 'Disetujui',
    cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  revision: {
    label: 'Perlu Revisi',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  },
};

function formatTimestamp(iso: string): string {
  try {
    return format(parseISO(iso), 'd MMM yyyy, HH:mm', { locale: idLocale });
  } catch {
    return iso;
  }
}

export function PublicShareView({ token, darkMode, onToggleTheme }: PublicShareViewProps) {
  const [share, setShare] = useState<WeeklyShareRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState('ALL');
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const [author, setAuthor] = useState('');
  const [comment, setComment] = useState('');
  const [decision, setDecision] = useState<ShareReviewStatus>('approved');
  const [targetFileId, setTargetFileId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [authorError, setAuthorError] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [confirmDecisionOpen, setConfirmDecisionOpen] = useState(false);

  const [requiresPin, setRequiresPin] = useState(false);
  const [pinMeta, setPinMeta] = useState<{ weekLabel?: string; workspaceName?: string }>({});
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinChecking, setPinChecking] = useState(false);
  const [unlockedPin, setUnlockedPin] = useState('');
  const [isExpired, setIsExpired] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setRequiresPin(false);
    setIsExpired(false);
    setUnlockedPin('');
    fetchPublicShare(token)
      .then((data) => {
        if (!active) return;
        setShare(data);
        setDecision(data.status === 'revision' ? 'revision' : 'approved');
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ShareAccessError) {
          if (err.expired) {
            setIsExpired(true);
            setError(err.message);
            return;
          }
          if (err.requiresPin) {
            setRequiresPin(true);
            setPinMeta({ weekLabel: err.weekLabel, workspaceName: err.workspaceName });
            return;
          }
        }
        setError(err instanceof Error ? err.message : 'Tautan tidak tersedia.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleUnlockPin = async (e: FormEvent) => {
    e.preventDefault();
    const cleanPin = pinInput.trim();
    if (!cleanPin) {
      setPinError('Masukkan PIN akses dari desainer.');
      return;
    }
    setPinError(null);
    setPinChecking(true);
    try {
      const data = await fetchPublicShare(token, cleanPin);
      setShare(data);
      setUnlockedPin(cleanPin);
      setRequiresPin(false);
      setDecision(data.status === 'revision' ? 'revision' : 'approved');
    } catch (err) {
      if (err instanceof ShareAccessError && err.expired) {
        setRequiresPin(false);
        setIsExpired(true);
        setError(err.message);
        return;
      }
      setPinError(err instanceof Error ? err.message : 'PIN salah. Coba lagi.');
    } finally {
      setPinChecking(false);
    }
  };

  const categoryOptions = useMemo<SelectOption[]>(() => {
    if (!share) return [{ value: 'ALL', label: 'Semua kategori' }];
    const map = new Map<string, { files: number; tasks: number }>();
    for (const f of share.files) {
      const cur = map.get(f.category) || { files: 0, tasks: 0 };
      cur.files += 1;
      map.set(f.category, cur);
    }
    for (const t of share.tasks) {
      const cur = map.get(t.category) || { files: 0, tasks: 0 };
      cur.tasks += 1;
      map.set(t.category, cur);
    }
    const items = Array.from(map.entries())
      .sort((a, b) => b[1].files + b[1].tasks - (a[1].files + a[1].tasks) || a[0].localeCompare(b[0]))
      .map(([name, c]) => ({
        value: name,
        label: name,
        description: `${c.files} berkas · ${c.tasks} tugas`,
      }));
    return [
      {
        value: 'ALL',
        label: 'Semua kategori',
        description: `${share.files.length} berkas · ${share.tasks.length} tugas`,
      },
      ...items,
    ];
  }, [share]);

  const filteredFiles = useMemo(() => {
    if (!share) return [];
    if (catFilter === 'ALL') return share.files;
    return share.files.filter((f) => f.category === catFilter);
  }, [share, catFilter]);

  const filteredTasks = useMemo(() => {
    if (!share) return [];
    if (catFilter === 'ALL') return share.tasks;
    return share.tasks.filter((t) => t.category === catFilter);
  }, [share, catFilter]);

  useEffect(() => {
    if (lightboxIdx === null || filteredFiles.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      if (e.key === 'ArrowRight') setLightboxIdx((p) => (p === null ? null : (p + 1) % filteredFiles.length));
      if (e.key === 'ArrowLeft') {
        setLightboxIdx((p) => (p === null ? null : (p - 1 + filteredFiles.length) % filteredFiles.length));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, filteredFiles.length]);

  const executeSubmitFeedback = async () => {
    if (!share || submitting) return;
    setFeedbackNotice(null);
    setFeedbackError(null);
    setSubmitting(true);
    try {
      const res = await submitPublicFeedback(token, {
        author: author.trim(),
        status: decision,
        comment: comment.trim(),
        fileId: targetFileId || undefined,
        pin: unlockedPin || undefined,
      });
      setShare((prev) => (prev ? { ...prev, status: res.status, feedback: res.feedback } : prev));
      setComment('');
      setTargetFileId('');
      setConfirmDecisionOpen(false);
      setFeedbackNotice('Tanggapan Anda berhasil dikirim. Terima kasih!');
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Gagal mengirim tanggapan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!share || submitting) return;
    setFeedbackNotice(null);
    setFeedbackError(null);
    const trimmedAuthor = author.trim();
    const trimmedComment = comment.trim();

    let hasErr = false;
    if (!trimmedAuthor) {
      setAuthorError('Mohon isi nama Anda terlebih dahulu.');
      hasErr = true;
    } else {
      setAuthorError(null);
    }

    if ((decision === 'revision' || decision === 'pending') && !trimmedComment) {
      setCommentError(
        decision === 'revision'
          ? 'Tuliskan detail revisi yang diperlukan agar tim dapat menindaklanjuti.'
          : 'Tuliskan komentar terlebih dahulu sebelum mengirim.'
      );
      hasErr = true;
    } else {
      setCommentError(null);
    }

    if (hasErr) return;

    if (decision === 'approved' || decision === 'revision') {
      setConfirmDecisionOpen(true);
      return;
    }
    await executeSubmitFeedback();
  };

  if (loading) {
    return <PublicShareSkeleton />;
  }

  if (requiresPin && !share) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] dark:bg-[#0C0F13] flex items-center justify-center p-6">
        <form
          onSubmit={(e) => void handleUnlockPin(e)}
          className="max-w-sm w-full surface-card p-6 space-y-4 text-center"
        >
          <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent inline-flex items-center justify-center mx-auto">
            <HugeiconsIcon icon={LockPasswordIcon} size={22} strokeWidth={1.9} />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-lg font-bold">
              {pinMeta.weekLabel ? `Laporan ${pinMeta.weekLabel}` : 'Laporan Dilindungi PIN'}
            </h1>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7]">
              {pinMeta.workspaceName
                ? `Masukkan PIN akses dari ${pinMeta.workspaceName} untuk membuka laporan ini.`
                : 'Masukkan PIN akses yang dibagikan desainer.'}
            </p>
          </div>
          <input
            type="password"
            value={pinInput}
            onChange={(e) => {
              setPinInput(e.target.value);
              if (pinError) setPinError(null);
            }}
            maxLength={24}
            autoFocus
            autoComplete="off"
            placeholder="Masukkan PIN..."
            className="w-full h-11 px-4 text-center font-mono text-sm tracking-widest rounded-xl border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
          />
          {pinError && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {pinError}
            </p>
          )}
          <button
            type="submit"
            disabled={pinChecking}
            className="w-full h-10 rounded-xl bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {pinChecking ? 'Memeriksa PIN...' : 'Buka Laporan'}
          </button>
        </form>
      </div>
    );
  }

  if (error || !share) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] dark:bg-[#0C0F13] flex items-center justify-center p-6">
        <div className="max-w-md w-full surface-card p-6 text-center space-y-3">
          <HugeiconsIcon
            icon={isExpired ? Clock01Icon : AlertCircleIcon}
            size={28}
            strokeWidth={1.7}
            className="mx-auto text-[#8892A0]"
          />
          <h1 className="font-display text-lg font-bold">
            {isExpired ? 'Tautan Kedaluwarsa' : 'Laporan Tidak Tersedia'}
          </h1>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] leading-relaxed">
            {error || 'Tautan laporan ini tidak ditemukan atau sudah dicabut oleh pemilik workspace.'}
          </p>
          <a
            href="/"
            className="inline-flex items-center justify-center h-9 px-4 rounded-xl bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] text-xs font-semibold"
          >
            Kembali ke .dhims
          </a>
        </div>
      </div>
    );
  }

  const doneCount = share.tasks.filter((t) => t.status === 'done').length;
  const rate = share.tasks.length > 0 ? Math.round((doneCount / share.tasks.length) * 100) : 0;
  const reviewMeta = REVIEW_META[share.status];
  const lightboxFile: ShareSnapshotFile | null = lightboxIdx !== null ? filteredFiles[lightboxIdx] || null : null;

  return (
    <div className="min-h-screen bg-[#F6F7F9] dark:bg-[#0C0F13] text-[#11151B] dark:text-[#EDF0F4]">
      {/* Clean Minimal Header */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#101318]/95 backdrop-blur-md border-b border-[#E8ECF2] dark:border-[#1E242E]">
        <div className="max-w-[1160px] mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-display text-lg font-extrabold tracking-tight shrink-0">.dhims</span>
            <span className="text-[#CBD2DC] dark:text-[#3A4352]">/</span>
            <span className="text-xs sm:text-sm font-medium text-[#4B5563] dark:text-[#C5CDD8] truncate">
              {share.workspaceName}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {share.expiresAt && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7] mr-1">
                <HugeiconsIcon icon={Clock01Icon} size={13} strokeWidth={1.9} />
                s/d {formatTimestamp(share.expiresAt).split(',')[0]}
              </span>
            )}
            {share.files.length > 0 && (
              <a
                href={buildShareZipUrl(share.token, unlockedPin)}
                className="h-9 px-3 rounded-xl bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                <HugeiconsIcon icon={Archive02Icon} size={15} strokeWidth={1.9} />
                <span className="hidden sm:inline">Unduh Semua</span>
                <span>ZIP</span>
              </a>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Ubah tema"
              className="w-9 h-9 rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] inline-flex items-center justify-center cursor-pointer"
            >
              <HugeiconsIcon icon={darkMode ? Sun03Icon : Moon02Icon} size={17} strokeWidth={1.85} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1160px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Editorial Issue Hero */}
        <section className="surface-card p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${reviewMeta.cls}`}>
                <HugeiconsIcon
                  icon={
                    share.status === 'approved'
                      ? CheckmarkCircle02Icon
                      : share.status === 'revision'
                        ? AlertCircleIcon
                        : Clock01Icon
                  }
                  size={13}
                  strokeWidth={2}
                />
                {reviewMeta.label}
              </span>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight mt-2.5">
                Laporan {share.weekLabel}
              </h1>
              <p className="text-xs sm:text-sm text-[#5B6472] dark:text-[#9AA3B2] mt-1 flex items-center gap-1.5 flex-wrap tabular-nums">
                <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={1.85} />
                <span>{share.rangeLabel}</span>
                <span>·</span>
                <span>{share.days} hari</span>
                <span>·</span>
                <span>{share.workspaceName}</span>
              </p>
            </div>

            <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0 pt-2 sm:pt-0">
              <div>
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Tuntas</p>
                <p className="font-display text-2xl font-extrabold tabular-nums mt-0.5">{rate}%</p>
              </div>
              <div>
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Tugas</p>
                <p className="font-display text-2xl font-extrabold tabular-nums mt-0.5">
                  {doneCount}/{share.tasks.length}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Karya</p>
                <p className="font-display text-2xl font-extrabold tabular-nums mt-0.5">{share.files.length}</p>
              </div>
            </div>
          </div>

          {share.note && (
            <div className="mt-5 p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#E8ECF2] dark:border-[#232A34]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6E7785] dark:text-[#8D97A7] flex items-center gap-1.5 mb-1.5">
                <HugeiconsIcon icon={Note01Icon} size={13} strokeWidth={2} />
                Catatan Tim
              </p>
              <p className="text-sm text-[#1F2937] dark:text-[#DCE2EA] whitespace-pre-wrap leading-relaxed">
                {share.note}
              </p>
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_0.7fr] gap-5 items-start">
          {/* Visual Gallery */}
          <div className="space-y-5">
            <section className="surface-card p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
                <div>
                  <h2 className="font-display text-base font-bold">Galeri Output Desain</h2>
                  <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                    {filteredFiles.length} dari {share.files.length} berkas · ketuk gambar untuk pratinjau penuh
                  </p>
                </div>
                {categoryOptions.length > 1 && (
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <CustomSelect
                      value={catFilter}
                      onChange={(val) => {
                        setCatFilter(val);
                        setLightboxIdx(null);
                      }}
                      options={categoryOptions}
                      prefix="Kategori:"
                      size="sm"
                      fullWidth={false}
                      align="right"
                      ariaLabel="Filter kategori pekerjaan"
                    />
                    {catFilter !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCatFilter('ALL');
                          setLightboxIdx(null);
                        }}
                        className="text-xs font-medium text-accent hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                )}
              </div>

              {filteredFiles.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-[#D8DDE6] dark:border-[#2A3240] rounded-xl">
                  <HugeiconsIcon icon={Image02Icon} size={24} strokeWidth={1.6} className="mx-auto text-[#8892A0] mb-2" />
                  <p className="text-sm font-medium">
                    {catFilter === 'ALL'
                      ? 'Belum ada berkas desain di laporan ini'
                      : `Belum ada aset kategori ${catFilter}`}
                  </p>
                  {catFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCatFilter('ALL');
                        setLightboxIdx(null);
                      }}
                      className="mt-3 h-8 px-3 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#191E26] text-xs font-semibold hover:bg-[#F3F5F8] dark:hover:bg-[#222934] cursor-pointer"
                    >
                      Tampilkan semua kategori
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredFiles.map((file, idx) => {
                    const previewUrl = file.thumbUrl || file.url || '';
                    const isRaster = isRasterExt(file.ext) && Boolean(previewUrl);
                    return (
                      <div
                        key={file.id}
                        className="group rounded-xl border border-[#E8ECF2] dark:border-[#232A34] overflow-hidden bg-white dark:bg-[#10141A] flex flex-col"
                      >
                        <button
                          type="button"
                          onClick={() => setLightboxIdx(idx)}
                          className="relative w-full aspect-[4/3] bg-[#F1F3F6] dark:bg-[#161B23] overflow-hidden cursor-pointer"
                        >
                          {isRaster ? (
                            <img
                              src={previewUrl}
                              alt={file.name}
                              loading="lazy"
                              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center bg-[#171B22] text-white">
                              <span className="font-mono text-lg font-extrabold tracking-widest">
                                {file.ext.toUpperCase()}
                              </span>
                              <span className="text-[10px] opacity-70 mt-1">{file.category}</span>
                            </div>
                          )}
                          <span className="absolute top-2 right-2 w-7 h-7 rounded-lg bg-[#11151B]/65 text-white inline-flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                            <HugeiconsIcon icon={Maximize01Icon} size={13} strokeWidth={2} />
                          </span>
                        </button>
                        <div className="p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate" title={file.name}>
                              {file.name}
                            </p>
                            <p className="text-[10.5px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums truncate">
                              {file.category} · {formatBytes(file.sizeBytes)}
                            </p>
                          </div>
                          {file.url && (
                            <a
                              href={withDownloadParam(file.url, file.name)}
                              aria-label={`Unduh ${file.name}`}
                              className="w-7 h-7 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] inline-flex items-center justify-center shrink-0 hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]"
                            >
                              <HugeiconsIcon icon={Download04Icon} size={13} strokeWidth={2} />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Task Recap */}
            {share.tasks.length > 0 && (
              <section className="surface-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#EBEEF2] dark:border-[#1F2630] flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold">
                    Ringkasan Tugas ({filteredTasks.length})
                    {catFilter !== 'ALL' && (
                      <span className="ml-1.5 text-xs font-normal text-[#6E7785] dark:text-[#8D97A7]">
                        · {catFilter}
                      </span>
                    )}
                  </h2>
                </div>
                {filteredTasks.length === 0 ? (
                  <p className="px-5 py-6 text-xs text-center text-[#6E7785] dark:text-[#8D97A7]">
                    Tidak ada tugas untuk kategori {catFilter}.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630]">
                    {filteredTasks.map((task) => {
                      const isDone = task.status === 'done';
                      return (
                        <div key={task.id} className="px-5 py-3 flex items-center justify-between gap-3 text-sm">
                          <div className="min-w-0">
                            <p className={`font-medium truncate ${isDone ? 'text-[#5B6472] dark:text-[#9AA3B2]' : ''}`}>
                              {task.title}
                            </p>
                            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                              {formatDateShort(task.date)} · {task.category}
                            </p>
                          </div>
                          <span className="text-[11px] font-semibold text-[#5B6472] dark:text-[#9AA3B2] shrink-0">
                            {STATUS_LABELS[task.status]}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Client Feedback & Approval Panel */}
          <aside className="space-y-4 lg:sticky lg:top-20">
            <section className="surface-card p-4 sm:p-5">
              <h2 className="font-display text-sm font-bold flex items-center gap-1.5">
                <HugeiconsIcon icon={Message01Icon} size={16} strokeWidth={1.9} />
                Tinjauan & Persetujuan
              </h2>
              <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 mb-4">
                Berikan persetujuan atau catatan revisi tanpa perlu login.
              </p>

              <form onSubmit={handleSubmit} noValidate className="space-y-3">
                <label className="block">
                  <span className="text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2]">Nama Anda</span>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => {
                      setAuthor(e.target.value);
                      if (authorError) setAuthorError(null);
                    }}
                    maxLength={80}
                    placeholder="Contoh: Budi (Klien)"
                    aria-invalid={Boolean(authorError)}
                    className={`mt-1 w-full h-10 px-3 text-sm rounded-xl border bg-[#F7F8FA] dark:bg-[#0F1318] ${
                      authorError ? 'border-red-400 dark:border-red-500' : 'border-[#E5E8EE] dark:border-[#28303D]'
                    }`}
                  />
                  {authorError && (
                    <span role="alert" className="block mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                      {authorError}
                    </span>
                  )}
                </label>

                <div>
                  <span className="text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] block mb-1.5">
                    Keputusan Status
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { key: 'approved', label: 'Setuju' },
                        { key: 'revision', label: 'Revisi' },
                        { key: 'pending', label: 'Komentar' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setDecision(opt.key);
                          if (commentError) setCommentError(null);
                        }}
                        className={`py-2 px-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors border ${
                          decision === opt.key
                            ? opt.key === 'approved'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : opt.key === 'revision'
                                ? 'bg-amber-500 text-white border-amber-500'
                                : 'bg-[#171B22] text-white border-[#171B22] dark:bg-[#EDF0F4] dark:text-[#11151B]'
                            : 'bg-[#F7F8FA] dark:bg-[#0F1318] border-[#E5E8EE] dark:border-[#262E3A] text-[#4B5563] dark:text-[#C5CDD8]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {share.files.length > 0 && (
                  <label className="block">
                    <span className="text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2]">
                      Berkas terkait (opsional)
                    </span>
                    <select
                      value={targetFileId}
                      onChange={(e) => setTargetFileId(e.target.value)}
                      className="mt-1 w-full h-9 px-2.5 text-xs rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                    >
                      <option value="">Umum (seluruh laporan)</option>
                      {share.files.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="block">
                  <span className="text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2]">
                    Komentar / Catatan
                    {decision !== 'approved' && <span className="text-red-500 ml-0.5">*</span>}
                  </span>
                  <textarea
                    value={comment}
                    onChange={(e) => {
                      setComment(e.target.value);
                      if (commentError) setCommentError(null);
                    }}
                    maxLength={1200}
                    rows={3}
                    placeholder={
                      decision === 'revision'
                        ? 'Jelaskan bagian mana yang perlu direvisi...'
                        : 'Tulis feedback, revisi detail, atau pesan singkat...'
                    }
                    aria-invalid={Boolean(commentError)}
                    className={`mt-1 w-full p-3 text-sm rounded-xl border bg-[#F7F8FA] dark:bg-[#0F1318] resize-y ${
                      commentError ? 'border-red-400 dark:border-red-500' : 'border-[#E5E8EE] dark:border-[#28303D]'
                    }`}
                  />
                  {commentError && (
                    <span role="alert" className="block mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                      {commentError}
                    </span>
                  )}
                </label>

                {feedbackError && (
                  <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-lg">
                    {feedbackError}
                  </p>
                )}

                {feedbackNotice && (
                  <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 rounded-lg">
                    {feedbackNotice}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 rounded-xl bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <HugeiconsIcon icon={SentIcon} size={15} strokeWidth={2} />
                  <span>{submitting ? 'Mengirim...' : 'Kirim Tanggapan'}</span>
                </button>
              </form>
            </section>

            {/* Feedback History */}
            <section className="surface-card p-4 sm:p-5">
              <h3 className="font-display text-xs font-bold uppercase tracking-[0.08em] text-[#6E7785] dark:text-[#8D97A7] mb-3">
                Riwayat Tanggapan ({share.feedback.length})
              </h3>
              {share.feedback.length === 0 ? (
                <p className="text-xs text-[#8892A0] dark:text-[#6E7785]">
                  Belum ada komentar atau persetujuan dari peninjau.
                </p>
              ) : (
                <div className="space-y-3">
                  {share.feedback.map((item) => {
                    const meta = REVIEW_META[item.status];
                    return (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#EBEEF2] dark:border-[#202631] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold truncate">{item.author}</span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold shrink-0 ${meta.cls}`}>
                            {meta.label}
                          </span>
                        </div>
                        {item.fileName && (
                          <p className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#171C24] border border-[#E5E8EE] dark:border-[#262E3A] text-[10.5px] font-medium text-[#5B6472] dark:text-[#9AA3B2] max-w-full truncate">
                            <HugeiconsIcon icon={File02Icon} size={11} strokeWidth={2} className="shrink-0" />
                            <span className="truncate">{item.fileName}</span>
                          </p>
                        )}
                        {item.comment && (
                          <p className="text-xs text-[#374151] dark:text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                            {item.comment}
                          </p>
                        )}
                        <p className="text-[10px] text-[#8892A0] tabular-nums">
                          {formatTimestamp(item.createdAt)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </aside>
        </div>

        <footer className="pt-4 pb-8 text-center text-[11px] text-[#8892A0]">
          Dibagikan dari .dhims Creative Workspace
        </footer>
      </main>

      {/* Lightbox */}
      {lightboxFile && lightboxIdx !== null && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#0B0E13]/90 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="relative w-full max-w-4xl bg-white dark:bg-[#14181E] rounded-2xl overflow-hidden border border-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#EBEEF2] dark:border-[#232A34]">
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{lightboxFile.name}</p>
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                  {formatDateShort(lightboxFile.date)} · {lightboxFile.category} · {formatBytes(lightboxFile.sizeBytes)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setTargetFileId(lightboxFile.id);
                    setLightboxIdx(null);
                  }}
                  className="h-8 px-2.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]"
                >
                  <HugeiconsIcon icon={Message01Icon} size={14} strokeWidth={2} />
                  <span>Komentari</span>
                </button>
                {lightboxFile.url && (
                  <a
                    href={withDownloadParam(lightboxFile.url, lightboxFile.name)}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] text-xs font-medium inline-flex items-center gap-1"
                  >
                    <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={2} />
                    <span>Unduh</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxIdx(null)}
                  aria-label="Tutup pratinjau"
                  className="w-8 h-8 rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1F2630] inline-flex items-center justify-center cursor-pointer"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={18} strokeWidth={2} />
                </button>
              </div>
            </div>
            <div className="relative bg-[#F6F7F9] dark:bg-[#0D1015] flex items-center justify-center max-h-[72vh] overflow-hidden p-2">
              {isRasterExt(lightboxFile.ext) && lightboxFile.url ? (
                <img
                  src={lightboxFile.url}
                  alt={lightboxFile.name}
                  className="max-h-[68vh] w-auto max-w-full object-contain rounded-lg"
                />
              ) : (
                <div className="py-20 text-center">
                  <p className="font-mono text-2xl font-extrabold">{lightboxFile.ext.toUpperCase()}</p>
                  <p className="text-xs text-[#6E7785] mt-1">Gunakan tombol Unduh untuk membuka file master.</p>
                </div>
              )}
              {filteredFiles.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setLightboxIdx((lightboxIdx - 1 + filteredFiles.length) % filteredFiles.length)}
                    aria-label="Sebelumnya"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#171B22]/90 inline-flex items-center justify-center cursor-pointer border border-[#E5E8EE] dark:border-[#2A323F]"
                  >
                    <HugeiconsIcon icon={ArrowLeft01Icon} size={18} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLightboxIdx((lightboxIdx + 1) % filteredFiles.length)}
                    aria-label="Berikutnya"
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#171B22]/90 inline-flex items-center justify-center cursor-pointer border border-[#E5E8EE] dark:border-[#2A323F]"
                  >
                    <HugeiconsIcon icon={ArrowRight01Icon} size={18} strokeWidth={2} />
                  </button>
                </>
              )}
            </div>
            <div className="px-4 py-2 text-center text-[11px] text-[#6E7785] font-mono tabular-nums">
              {lightboxIdx + 1} / {filteredFiles.length}
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmDecisionOpen}
        title={decision === 'approved' ? 'Konfirmasi persetujuan laporan?' : 'Kirim permintaan revisi?'}
        description={
          decision === 'approved'
            ? `Status laporan ${share.weekLabel} akan diubah menjadi Disetujui atas nama ${author.trim()}.`
            : `Status laporan ${share.weekLabel} akan diubah menjadi Perlu Revisi beserta catatan Anda.`
        }
        detail={comment.trim() || undefined}
        confirmLabel={decision === 'approved' ? 'Ya, Setujui Laporan' : 'Ya, Kirim Revisi'}
        cancelLabel="Periksa Lagi"
        variant={decision === 'approved' ? 'primary' : 'danger'}
        icon={decision === 'approved' ? CheckmarkCircle02Icon : AlertCircleIcon}
        busy={submitting}
        onConfirm={executeSubmitFeedback}
        onCancel={() => setConfirmDecisionOpen(false)}
      />
    </div>
  );
}
