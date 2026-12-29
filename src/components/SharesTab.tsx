import { useEffect, useMemo, useRef, useState } from 'react';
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
  Copy01Icon,
  Delete02Icon,
  Download04Icon,
  File02Icon,
  Image02Icon,
  Layers01Icon,
  Link01Icon,
  LinkSquare02Icon,
  LockPasswordIcon,
  Maximize01Icon,
  Message01Icon,
  Note01Icon,
  RefreshIcon,
  Share08Icon,
  SparklesIcon,
} from '@hugeicons/core-free-icons';
import { addDays, format, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import type {
  CyclePeriod,
  DesignFile,
  ShareReviewStatus,
  TaskItem,
  WeekSlice,
  WeeklyNote,
  WeeklyShareRecord,
} from '../types';
import {
  buildWeekSlices,
  buildWeeklyWhatsAppReport,
  formatDateShort,
  formatIsoDate,
  isDateInRange,
  todayIso,
} from '../lib/cycle';
import { LIMITS, STATUS_LABELS, formatBytes, isRasterExt } from '../lib/validation';
import { exportElementToPdf } from '../lib/pdf';
import { getSignedUrlsBatch } from '../lib/upload';
import {
  buildShareUrl,
  createOrUpdateShare,
  downloadFilesAsZip,
  listMyShares,
  revokeShare,
} from '../lib/shares';
import { getAccentChartColor, type AccentPreset } from '../lib/appearance';
import { FileThumb } from './FileThumb';
import { CustomSelect, type SelectOption } from './CustomSelect';
import { ConfirmModal } from './ConfirmModal';
import { ShareLinkCardSkeleton, SharesSkeleton } from './AppSkeletons';

interface SharesTabProps {
  loading?: boolean;
  signingKeys?: Record<string, boolean>;
  workspaceName: string;
  cycle: CyclePeriod;
  cycleStartDay?: number;
  isCustomPeriod?: boolean;
  onOpenPeriodModal?: () => void;
  onShiftCycle?: (deltaMonths: number) => void;
  initialWeekKey?: string | null;
  onConsumeInitialWeek?: () => void;
  tasks: TaskItem[];
  files: DesignFile[];
  weeklyNotes: Record<string, WeeklyNote>;
  signedUrls: Record<string, string>;
  accent: AccentPreset;
  darkMode: boolean;
  onSaveWeeklyNote: (week: WeekSlice, note: string) => Promise<void>;
  onEnsureSignedUrls: (storedNames: string[]) => Promise<void>;
  onToast: (message: string) => void;
}

interface WeekStats {
  tasks: TaskItem[];
  files: DesignFile[];
  done: number;
  inProgress: number;
  todo: number;
  totalBytes: number;
  topCategory: string;
  categories: Array<{ name: string; tasks: number; files: number; total: number }>;
  days: Array<{
    date: string;
    dayShort: string;
    dayNum: string;
    tasksDone: number;
    tasksTotal: number;
    filesCount: number;
    score: number;
  }>;
}

const PDF_FORMAT_COLORS: Record<string, { bg: string; fg: string; sub: string }> = {
  psd: { bg: '#0f2744', fg: '#7cc4fa', sub: '#93c5fd' },
  ai: { bg: '#3b210b', fg: '#fdba74', sub: '#fed7aa' },
  eps: { bg: '#3b210b', fg: '#fcd34d', sub: '#fde68a' },
  pdf: { bg: '#451218', fg: '#fca5a5', sub: '#fecaca' },
  fig: { bg: '#2b1b3e', fg: '#d8b4fe', sub: '#e9d5ff' },
  cdr: { bg: '#133224', fg: '#86efac', sub: '#bbf7d0' },
  indd: { bg: '#3e1228', fg: '#f9a8d4', sub: '#fbcfe8' },
  svg: { bg: '#14332e', fg: '#5eead4', sub: '#99f6e4' },
  zip: { bg: '#232833', fg: '#cbd5e1', sub: '#e2e8f0' },
};

const NOTE_SNIPPETS = [
  { label: 'Pencapaian', text: 'Pencapaian minggu ini:\n- ' },
  { label: 'Revisi', text: 'Catatan revisi:\n- ' },
  { label: 'Rencana', text: 'Rencana minggu depan:\n- ' },
];

function getLocalNoteKey(weekKey: string): string {
  return `dhims_week_note_${weekKey}`;
}

function buildWeekDays(week: WeekSlice, wTasks: TaskItem[], wFiles: DesignFile[]) {
  const days: WeekStats['days'] = [];
  let cursor = parseISO(week.startDate);
  const end = parseISO(week.endDate);
  while (cursor <= end) {
    const iso = formatIsoDate(cursor);
    const dayTasks = wTasks.filter((t) => t.date === iso);
    const dayDone = dayTasks.filter((t) => t.status === 'done').length;
    const dayFiles = wFiles.filter((f) => f.date === iso).length;
    days.push({
      date: iso,
      dayShort: format(cursor, 'EEE', { locale: idLocale }).replace('.', ''),
      dayNum: format(cursor, 'd'),
      tasksDone: dayDone,
      tasksTotal: dayTasks.length,
      filesCount: dayFiles,
      score: dayTasks.length + dayFiles,
    });
    cursor = addDays(cursor, 1);
  }
  return days;
}

export function SharesTab({
  loading = false,
  signingKeys = {},
  workspaceName,
  cycle,
  cycleStartDay = 1,
  isCustomPeriod = false,
  onOpenPeriodModal,
  onShiftCycle,
  initialWeekKey,
  onConsumeInitialWeek,
  tasks,
  files,
  weeklyNotes,
  signedUrls,
  accent,
  darkMode,
  onSaveWeeklyNote,
  onEnsureSignedUrls,
  onToast,
}: SharesTabProps) {
  const weeks = useMemo(() => buildWeekSlices(cycle), [cycle]);
  const [activeWeekKey, setActiveWeekKey] = useState<string | null>(null);

  useEffect(() => {
    if (initialWeekKey) {
      setActiveWeekKey(initialWeekKey);
      onConsumeInitialWeek?.();
    }
  }, [initialWeekKey, onConsumeInitialWeek]);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteSavedState, setNoteSavedState] = useState<'idle' | 'local' | 'cloud'>('idle');
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [zippingKey, setZippingKey] = useState<string | null>(null);
  const [sharesByWeek, setSharesByWeek] = useState<Record<string, WeeklyShareRecord>>({});
  const [sharesLoading, setSharesLoading] = useState(true);
  const [sharingKey, setSharingKey] = useState<string | null>(null);
  const [revokingToken, setRevokingToken] = useState<string | null>(null);
  const [pendingRevokeShare, setPendingRevokeShare] = useState<WeeklyShareRecord | null>(null);
  const [pendingPublishWeek, setPendingPublishWeek] = useState<WeekSlice | null>(null);
  const [showShareSecurity, setShowShareSecurity] = useState(false);
  const [sharePinInput, setSharePinInput] = useState('');
  const [shareClearPin, setShareClearPin] = useState(false);
  const [shareExpiryPreset, setShareExpiryPreset] = useState<'keep' | 'none' | '7' | '14' | '30' | 'custom'>('keep');
  const [shareCustomExpiry, setShareCustomExpiry] = useState('');
  const [confirmClearNote, setConfirmClearNote] = useState(false);
  const [pdfWeekKey, setPdfWeekKey] = useState<string | null>(null);
  const [pdfUrls, setPdfUrls] = useState<Record<string, string>>({});
  const [overviewCategory, setOverviewCategory] = useState<string>('ALL');
  const [galleryCategory, setGalleryCategory] = useState<string>('ALL');
  const [galleryLayout, setGalleryLayout] = useState<'grid' | 'large'>('grid');
  const [taskStatusFilter, setTaskStatusFilter] = useState<'all' | 'done' | 'in_progress' | 'todo'>('all');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const pdfRef = useRef<HTMLDivElement | null>(null);
  const accentColor = getAccentChartColor(accent, darkMode);
  const pdfAccent = getAccentChartColor(accent, false);

  const loadShares = async () => {
    setSharesLoading(true);
    try {
      const list = await listMyShares();
      const map: Record<string, WeeklyShareRecord> = {};
      for (const s of list) {
        map[s.weekKey] = s;
      }
      setSharesByWeek(map);
    } catch {
      // silent if offline/unauthenticated
    } finally {
      setSharesLoading(false);
    }
  };

  useEffect(() => {
    void loadShares();
  }, []);

  const REVIEW_STATUS_META: Record<ShareReviewStatus, { label: string; cls: string }> = {
    pending: {
      label: 'Menunggu',
      cls: 'bg-[#F3F5F8] text-[#4B5563] dark:bg-[#1E242E] dark:text-[#C5CDD8]',
    },
    approved: {
      label: 'Disetujui',
      cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
    },
    revision: {
      label: 'Revisi',
      cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
    },
  };

  const today = todayIso();

  const activeWeek = useMemo(
    () => weeks.find((w) => w.weekKey === activeWeekKey) || null,
    [weeks, activeWeekKey]
  );

  const weekDataMap = useMemo(() => {
    const map = new Map<string, WeekStats>();
    for (const w of weeks) {
      const wTasks = tasks.filter((t) => isDateInRange(t.date, w.startDate, w.endDate));
      const wFiles = files.filter((f) => isDateInRange(f.date, w.startDate, w.endDate));
      const done = wTasks.filter((t) => t.status === 'done').length;
      const inProgress = wTasks.filter((t) => t.status === 'in_progress').length;
      const todo = wTasks.filter((t) => t.status === 'todo').length;
      const totalBytes = wFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);

      const catMap = new Map<string, { tasks: number; files: number }>();
      for (const t of wTasks) {
        const cur = catMap.get(t.category) || { tasks: 0, files: 0 };
        cur.tasks += 1;
        catMap.set(t.category, cur);
      }
      for (const f of wFiles) {
        const cur = catMap.get(f.category) || { tasks: 0, files: 0 };
        cur.files += 1;
        catMap.set(f.category, cur);
      }
      const categories = Array.from(catMap.entries())
        .map(([name, c]) => ({ name, tasks: c.tasks, files: c.files, total: c.tasks + c.files }))
        .sort((a, b) => b.total - a.total);

      map.set(w.weekKey, {
        tasks: wTasks,
        files: wFiles,
        done,
        inProgress,
        todo,
        totalBytes,
        topCategory: categories[0]?.name || '—',
        categories,
        days: buildWeekDays(w, wTasks, wFiles),
      });
    }
    return map;
  }, [weeks, tasks, files]);

  // Overall cycle stats for the creative overview header
  const cycleStats = useMemo(() => {
    const cTasks = tasks.filter((t) => isDateInRange(t.date, cycle.startDate, cycle.endDate));
    const cFiles = files.filter((f) => isDateInRange(f.date, cycle.startDate, cycle.endDate));
    const done = cTasks.filter((t) => t.status === 'done').length;
    const rate = cTasks.length > 0 ? Math.round((done / cTasks.length) * 100) : 0;
    const totalBytes = cFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);

    const allDays: Array<{ date: string; state: 'done' | 'active' | 'empty'; label: string }> = [];
    let cursor = parseISO(cycle.startDate);
    const end = parseISO(cycle.endDate);
    while (cursor <= end) {
      const iso = formatIsoDate(cursor);
      const dayTasks = cTasks.filter((t) => t.date === iso);
      const dayDone = dayTasks.filter((t) => t.status === 'done').length;
      const dayFiles = cFiles.filter((f) => f.date === iso).length;
      const state: 'done' | 'active' | 'empty' =
        dayDone > 0 ? 'done' : dayTasks.length > 0 || dayFiles > 0 ? 'active' : 'empty';
      allDays.push({
        date: iso,
        state,
        label: `${format(cursor, 'd MMM', { locale: idLocale })}: ${dayDone}/${dayTasks.length} tugas · ${dayFiles} berkas`,
      });
      cursor = addDays(cursor, 1);
    }

    const activeNotesCount = weeks.filter((w) => Boolean((weeklyNotes[w.weekKey]?.note || '').trim())).length;
    const catCountMap = new Map<string, { files: number; tasks: number }>();
    for (const f of cFiles) {
      const cur = catCountMap.get(f.category) || { files: 0, tasks: 0 };
      cur.files += 1;
      catCountMap.set(f.category, cur);
    }
    for (const t of cTasks) {
      const cur = catCountMap.get(t.category) || { files: 0, tasks: 0 };
      cur.tasks += 1;
      catCountMap.set(t.category, cur);
    }
    const categoryEntries = Array.from(catCountMap.entries())
      .map(([name, counts]) => ({ name, ...counts, total: counts.files + counts.tasks }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

    return {
      totalTasks: cTasks.length,
      doneTasks: done,
      totalFiles: cFiles.length,
      totalBytes,
      rate,
      allDays,
      activeNotesCount,
      categoryEntries,
    };
  }, [cycle, tasks, files, weeks, weeklyNotes]);

  // Spotlight week: current running week if inside cycle, otherwise highest output week
  const spotlightWeek = useMemo(() => {
    const running = weeks.find((w) => isDateInRange(today, w.startDate, w.endDate));
    if (running) return running;
    let best = weeks[0] || null;
    let bestScore = -1;
    for (const w of weeks) {
      const d = weekDataMap.get(w.weekKey);
      const score = (d?.done || 0) * 2 + (d?.files.length || 0);
      if (score > bestScore) {
        bestScore = score;
        best = w;
      }
    }
    return best;
  }, [weeks, today, weekDataMap]);

  // Pre-fetch thumbnails for preview collages across all weeks on overview
  useEffect(() => {
    const names = Array.from(
      new Set(
        weeks.flatMap((w) => {
          const data = weekDataMap.get(w.weekKey);
          if (!data) return [];
          const slice = activeWeek?.weekKey === w.weekKey ? data.files : data.files.slice(0, 4);
          return slice.flatMap((f) => [f.thumbName, f.storedName].filter(Boolean));
        })
      )
    );
    if (names.length > 0) {
      void onEnsureSignedUrls(names);
    }
  }, [weeks, weekDataMap, activeWeek, onEnsureSignedUrls]);

  // Reset per-week UI state when switching active week
  const openWeek = (weekKey: string, initialCategory = 'ALL') => {
    const data = weekDataMap.get(weekKey);
    const hasCategory =
      initialCategory !== 'ALL' &&
      Boolean(
        data &&
          (data.files.some((f) => f.category === initialCategory) ||
            data.tasks.some((t) => t.category === initialCategory))
      );
    setActiveWeekKey(weekKey);
    setGalleryCategory(hasCategory ? initialCategory : 'ALL');
  };

  useEffect(() => {
    setTaskStatusFilter('all');
    setLightboxIndex(null);
    if (!activeWeek) {
      setNoteSavedState('idle');
      return;
    }
    const remoteNote = weeklyNotes[activeWeek.weekKey]?.note;
    if (typeof remoteNote === 'string') {
      setNoteDraft(remoteNote);
      setNoteSavedState(remoteNote.trim() ? 'cloud' : 'idle');
      return;
    }
    try {
      const local = localStorage.getItem(getLocalNoteKey(activeWeek.weekKey));
      setNoteDraft(local || '');
      setNoteSavedState(local?.trim() ? 'local' : 'idle');
    } catch {
      setNoteDraft('');
      setNoteSavedState('idle');
    }
  }, [activeWeek, weeklyNotes]);

  const activeData = activeWeek
    ? weekDataMap.get(activeWeek.weekKey) || {
        tasks: [],
        files: [],
        done: 0,
        inProgress: 0,
        todo: 0,
        totalBytes: 0,
        topCategory: '—',
        categories: [],
        days: [],
      }
    : null;

  const filteredGalleryFiles = useMemo(() => {
    if (!activeData) return [];
    if (galleryCategory === 'ALL') return activeData.files;
    return activeData.files.filter((f) => f.category === galleryCategory);
  }, [activeData, galleryCategory]);

  const galleryCategoryOptions = useMemo<SelectOption[]>(() => {
    if (!activeData) return [{ value: 'ALL', label: 'Semua kategori' }];
    const map = new Map<string, { files: number; tasks: number }>();
    for (const f of activeData.files) {
      const cur = map.get(f.category) || { files: 0, tasks: 0 };
      cur.files += 1;
      map.set(f.category, cur);
    }
    for (const t of activeData.tasks) {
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
        description: `${activeData.files.length} berkas · ${activeData.tasks.length} tugas`,
      },
      ...items,
    ];
  }, [activeData]);

  const overviewCategoryOptions = useMemo<SelectOption[]>(() => {
    return [
      {
        value: 'ALL',
        label: 'Semua kategori',
        description: `${cycleStats.totalFiles} berkas · ${cycleStats.totalTasks} tugas`,
      },
      ...cycleStats.categoryEntries.map((c) => ({
        value: c.name,
        label: c.name,
        description: `${c.files} berkas · ${c.tasks} tugas`,
      })),
    ];
  }, [cycleStats]);

  const filteredOverviewWeeks = useMemo(() => {
    if (overviewCategory === 'ALL') return weeks;
    return weeks.filter((w) => {
      const d = weekDataMap.get(w.weekKey);
      if (!d) return false;
      return (
        d.files.some((f) => f.category === overviewCategory) ||
        d.tasks.some((t) => t.category === overviewCategory)
      );
    });
  }, [weeks, overviewCategory, weekDataMap]);

  const filteredTasks = useMemo(() => {
    if (!activeData) return [];
    const byCat =
      galleryCategory === 'ALL'
        ? activeData.tasks
        : activeData.tasks.filter((t) => t.category === galleryCategory);
    if (taskStatusFilter === 'all') return byCat;
    return byCat.filter((t) => t.status === taskStatusFilter);
  }, [activeData, taskStatusFilter, galleryCategory]);

  const categoryFilteredTasks = useMemo(() => {
    if (!activeData) return [];
    if (galleryCategory === 'ALL') return activeData.tasks;
    return activeData.tasks.filter((t) => t.category === galleryCategory);
  }, [activeData, galleryCategory]);

  // Lightbox keyboard navigation
  useEffect(() => {
    if (lightboxIndex === null || filteredGalleryFiles.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIndex(null);
      if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % filteredGalleryFiles.length));
      }
      if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev - 1 + filteredGalleryFiles.length) % filteredGalleryFiles.length
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, filteredGalleryFiles.length]);

  const handleNoteChange = (value: string) => {
    const clipped = value.slice(0, LIMITS.WEEKLY_NOTE_MAX);
    setNoteDraft(clipped);
    setNoteSavedState('local');
    if (activeWeek) {
      try {
        localStorage.setItem(getLocalNoteKey(activeWeek.weekKey), clipped);
      } catch {
        // ignore storage errors
      }
    }
  };

  const handleAppendSnippet = (text: string) => {
    const sep = noteDraft.trim().length > 0 ? '\n\n' : '';
    handleNoteChange(`${noteDraft}${sep}${text}`);
  };

  const executeSaveNote = async () => {
    if (!activeWeek || savingNote) return;
    setSavingNote(true);
    try {
      await onSaveWeeklyNote(activeWeek, noteDraft);
      setNoteSavedState('cloud');
      setConfirmClearNote(false);
      onToast('Catatan mingguan tersimpan.');
    } catch {
      onToast('Catatan tersimpan lokal, gagal sinkronisasi ke cloud.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleSaveNote = async () => {
    if (!activeWeek || savingNote) return;
    const prevRemote = weeklyNotes[activeWeek.weekKey]?.note || '';
    if (prevRemote.trim().length > 0 && noteDraft.trim().length === 0) {
      setConfirmClearNote(true);
      return;
    }
    await executeSaveNote();
  };

  const getWeekNote = (week: WeekSlice) => {
    if (activeWeek?.weekKey === week.weekKey) return noteDraft;
    const remote = weeklyNotes[week.weekKey]?.note;
    if (typeof remote === 'string') return remote;
    try {
      return localStorage.getItem(getLocalNoteKey(week.weekKey)) || '';
    } catch {
      return '';
    }
  };

  const handleCopyWeeklyWa = async (week: WeekSlice) => {
    const data = weekDataMap.get(week.weekKey);
    const text = buildWeeklyWhatsAppReport({
      workspaceName,
      week,
      note: getWeekNote(week),
      tasks: data?.tasks || [],
      files: data?.files || [],
    });
    try {
      await navigator.clipboard.writeText(text);
      onToast(`Laporan ${week.label} disalin untuk WhatsApp.`);
    } catch {
      onToast('Gagal menyalin otomatis. Silakan coba lagi.');
    }
  };

  const handleDownloadWeeklyZip = async (week: WeekSlice) => {
    const data = weekDataMap.get(week.weekKey);
    const wFiles = data?.files || [];
    if (wFiles.length === 0) {
      onToast(`Belum ada berkas pada ${week.label} untuk diunduh.`);
      return;
    }
    if (zippingKey) return;
    setZippingKey(week.weekKey);
    try {
      await downloadFilesAsZip(
        `dhims-${week.label.toLowerCase().replace(/\s+/g, '-')}-${week.startDate}`,
        wFiles.map((f) => ({
          storedName: f.storedName,
          name: f.name,
          folder: f.category,
        }))
      );
      onToast(`Arsip ZIP ${week.label} (${wFiles.length} berkas) berhasil diunduh.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat ZIP mingguan.');
    } finally {
      setZippingKey(null);
    }
  };

  const requestPublishShare = (week: WeekSlice) => {
    if (sharingKey) return;
    const existing = sharesByWeek[week.weekKey];
    const data = weekDataMap.get(week.weekKey);
    const isEmpty = (data?.files.length || 0) === 0 && (data?.tasks.length || 0) === 0;
    if (existing || isEmpty) {
      setPendingPublishWeek(week);
      return;
    }
    void handlePublishShare(week);
  };

  const resolveExpiryPayload = (): { hasField: boolean; value: string | null } => {
    if (shareExpiryPreset === 'keep') return { hasField: false, value: null };
    if (shareExpiryPreset === 'none') return { hasField: true, value: null };
    if (shareExpiryPreset === 'custom') {
      if (!shareCustomExpiry) return { hasField: false, value: null };
      const d = new Date(`${shareCustomExpiry}T23:59:59`);
      return Number.isFinite(d.getTime())
        ? { hasField: true, value: d.toISOString() }
        : { hasField: false, value: null };
    }
    const days = Number(shareExpiryPreset);
    const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    d.setHours(23, 59, 59, 0);
    return { hasField: true, value: d.toISOString() };
  };

  const handlePublishShare = async (week: WeekSlice) => {
    if (sharingKey) return;
    const trimmedPin = sharePinInput.trim();
    if (!shareClearPin && trimmedPin && (trimmedPin.length < 4 || trimmedPin.length > 24)) {
      onToast('PIN proteksi harus terdiri dari 4 hingga 24 karakter.');
      return;
    }
    setSharingKey(week.weekKey);
    try {
      const data = weekDataMap.get(week.weekKey);
      const expCfg = resolveExpiryPayload();
      const record = await createOrUpdateShare({
        week,
        workspaceName,
        note: getWeekNote(week),
        files: (data?.files || []).map((f) => ({
          id: f.id,
          name: f.name,
          storedName: f.storedName,
          thumbName: f.thumbName,
          category: f.category,
          ext: f.ext,
          sizeBytes: f.sizeBytes,
          date: f.date,
        })),
        tasks: (data?.tasks || []).map((t) => ({
          id: t.id,
          title: t.title,
          category: t.category,
          status: t.status,
          date: t.date,
        })),
        ...(expCfg.hasField ? { expiresAt: expCfg.value } : {}),
        ...(shareClearPin ? { clearPin: true } : trimmedPin ? { pin: trimmedPin } : {}),
      });
      setSharesByWeek((prev) => ({ ...prev, [week.weekKey]: record }));
      setPendingPublishWeek(null);
      setSharePinInput('');
      setShareClearPin(false);
      setShareExpiryPreset('keep');
      setShowShareSecurity(false);
      try {
        await navigator.clipboard.writeText(buildShareUrl(record.token));
        onToast(`Tautan berbagi ${week.label} siap & disalin!`);
      } catch {
        onToast(`Tautan berbagi ${week.label} berhasil diperbarui.`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat tautan berbagi.');
    } finally {
      setSharingKey(null);
    }
  };

  const handleCopyShareUrl = async (record: WeeklyShareRecord) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(record.token));
      onToast('Tautan klien berhasil disalin.');
    } catch {
      onToast('Gagal menyalin tautan otomatis.');
    }
  };

  const handleRevokeShare = async (record: WeeklyShareRecord) => {
    if (revokingToken) return;
    setRevokingToken(record.token);
    try {
      await revokeShare(record.token);
      setSharesByWeek((prev) => {
        const next = { ...prev };
        delete next[record.weekKey];
        return next;
      });
      setPendingRevokeShare(null);
      onToast(`Tautan ${record.weekLabel} berhasil dicabut.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mencabut tautan.');
    } finally {
      setRevokingToken(null);
    }
  };

  const handleDownloadWeeklyPdf = async (week: WeekSlice) => {
    if (exportingKey) return;
    setExportingKey(week.weekKey);
    setPdfWeekKey(week.weekKey);
    try {
      const data = weekDataMap.get(week.weekKey);
      const wFiles = data?.files || [];
      const names = wFiles.flatMap((f) => [f.thumbName, f.storedName].filter(Boolean));
      const freshUrls = names.length > 0 ? await getSignedUrlsBatch(names) : {};
      setPdfUrls(freshUrls);

      await new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r)));
      if (!pdfRef.current) throw new Error('Template PDF tidak tersedia.');

      await exportElementToPdf(
        pdfRef.current,
        `dhims-${week.label.toLowerCase().replace(/\s+/g, '-')}-${week.startDate}.pdf`
      );
      onToast(`PDF Galeri ${week.label} berhasil diunduh.`);
    } catch {
      onToast('Gagal mencetak PDF mingguan.');
    } finally {
      setExportingKey(null);
      setPdfWeekKey(null);
    }
  };

  // Shared PDF target week (works from both overview card quick export and detail view)
  const pdfWeek = pdfWeekKey ? weeks.find((w) => w.weekKey === pdfWeekKey) || null : activeWeek;
  const pdfData = pdfWeek ? weekDataMap.get(pdfWeek.weekKey) || null : null;
  const pdfNote = pdfWeek ? getWeekNote(pdfWeek).trim() : '';
  const pdfRate =
    pdfData && pdfData.tasks.length > 0 ? Math.round((pdfData.done / pdfData.tasks.length) * 100) : 0;
  const pdfMaxDay = pdfData ? Math.max(1, ...pdfData.days.map((d) => d.score)) : 1;

  const pdfTemplateNode = pdfWeek && pdfData && (
    <div
      style={{ position: 'fixed', left: '-10000px', top: 0, width: '720px', pointerEvents: 'none' }}
      aria-hidden="true"
    >
      <div
        ref={pdfRef}
        className="pdf-sheet"
        style={{ width: '720px', backgroundColor: '#ffffff', color: '#11151b', padding: '30px 34px' }}
      >
        {/* Editorial Magazine Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            paddingBottom: '18px',
            borderBottom: `2px solid #11151b`,
            marginBottom: '18px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '12px',
                backgroundColor: pdfAccent,
                color: '#ffffff',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ fontSize: '9px', fontWeight: 700, letterSpacing: '0.1em', opacity: 0.85 }}>
                W
              </span>
              <span style={{ fontSize: '24px', fontWeight: 800, lineHeight: 1 }}>
                {String(pdfWeek.index).padStart(2, '0')}
              </span>
            </div>
            <div>
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#6e7785', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
                .dhims · Laporan Visual Mingguan
              </div>
              <div style={{ fontSize: '22px', fontWeight: 800, color: '#11151b', marginTop: '2px', letterSpacing: '-0.02em' }}>
                {pdfWeek.label} — {workspaceName}
              </div>
              <div style={{ fontSize: '11.5px', color: '#5b6472', marginTop: '2px' }}>
                {pdfWeek.rangeLabel} · {pdfWeek.days} hari{pdfWeek.isAdjusted ? ' (penyesuaian akhir siklus)' : ''}
              </div>
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '28px', fontWeight: 800, color: pdfAccent, lineHeight: 1 }}>
              {pdfRate}%
            </div>
            <div style={{ fontSize: '10px', color: '#6e7785', marginTop: '4px', fontWeight: 600 }}>
              {pdfData.done}/{pdfData.tasks.length} Tugas Tuntas
            </div>
          </div>
        </div>

        {/* KPI Bento Row + 7-Day Mini Rhythm Chart */}
        <div
          className="pdf-break-inside-avoid"
          style={{ display: 'flex', gap: '10px', marginBottom: '18px' }}
        >
          <div style={{ flex: 1, padding: '12px', borderRadius: '10px', backgroundColor: '#f6f7f9', border: '1px solid #e5e8ee' }}>
            <div style={{ fontSize: '9.5px', color: '#6e7785', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Output Desain
            </div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: '#11151b', marginTop: '3px' }}>
              {pdfData.files.length} berkas
            </div>
            <div style={{ fontSize: '9.5px', color: '#5b6472', marginTop: '1px' }}>
              {formatBytes(pdfData.totalBytes)}
            </div>
          </div>
          <div style={{ flex: 1, padding: '12px', borderRadius: '10px', backgroundColor: '#f6f7f9', border: '1px solid #e5e8ee' }}>
            <div style={{ fontSize: '9.5px', color: '#6e7785', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Fokus Utama
            </div>
            <div style={{ fontSize: '15px', fontWeight: 800, color: '#11151b', marginTop: '5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {pdfData.topCategory}
            </div>
            <div style={{ fontSize: '9.5px', color: '#5b6472', marginTop: '2px' }}>
              {pdfData.categories.length} kategori aktif
            </div>
          </div>
          <div style={{ width: '250px', padding: '10px 12px', borderRadius: '10px', backgroundColor: '#f6f7f9', border: '1px solid #e5e8ee' }}>
            <div style={{ fontSize: '9.5px', color: '#6e7785', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
              Ritme Aktivitas Harian
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', height: '38px', gap: '6px' }}>
              {pdfData.days.map((d) => {
                const barH = d.score > 0 ? Math.max(8, Math.round((d.score / pdfMaxDay) * 28)) : 4;
                const barColor = d.tasksDone > 0 ? pdfAccent : d.score > 0 ? '#94a3b8' : '#dde2e9';
                return (
                  <div key={d.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                    <div style={{ width: '100%', height: `${barH}px`, backgroundColor: barColor, borderRadius: '3px' }} />
                    <span style={{ fontSize: '8.5px', color: '#6e7785', fontWeight: 600 }}>{d.dayNum}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Weekly Note Block */}
        {pdfNote && (
          <div
            className="pdf-break-inside-avoid"
            style={{
              marginBottom: '20px',
              padding: '14px 16px',
              borderRadius: '10px',
              border: '1px solid #e5e8ee',
              borderTop: `2px solid ${pdfAccent}`,
              backgroundColor: '#fafbfc',
            }}
          >
            <div style={{ fontSize: '10px', fontWeight: 700, color: pdfAccent, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '5px' }}>
              Catatan & Cerita Mingguan
            </div>
            <div style={{ fontSize: '11.5px', lineHeight: 1.55, color: '#1f2937', whiteSpace: 'pre-wrap' }}>
              {pdfNote}
            </div>
          </div>
        )}

        {/* Visual Design Gallery */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '10px' }}>
          <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#11151b' }}>
            Galeri Output Desain
          </div>
          <div style={{ fontSize: '10px', color: '#6e7785' }}>
            {pdfData.files.length} berkas terarsip
          </div>
        </div>

        {pdfData.files.length === 0 ? (
          <div
            style={{
              padding: '20px',
              border: '1px dashed #d1d5db',
              borderRadius: '10px',
              textAlign: 'center',
              fontSize: '11px',
              color: '#6e7785',
              marginBottom: '20px',
            }}
          >
            Belum ada berkas desain yang diarsipkan pada minggu ini.
          </div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '22px' }}>
            {pdfData.files.map((file) => {
              const thumbKey = file.thumbName || file.storedName;
              const url = pdfUrls[thumbKey] || pdfUrls[file.storedName] || signedUrls[thumbKey] || '';
              const isRaster = isRasterExt(file.ext) && Boolean(url);
              const fmt = PDF_FORMAT_COLORS[file.ext.toLowerCase()] || { bg: '#1f2937', fg: '#e5e7eb', sub: '#94a3b8' };
              return (
                <div
                  key={file.id}
                  className="pdf-break-inside-avoid"
                  style={{
                    width: '210px',
                    border: '1px solid #e5e8ee',
                    borderRadius: '10px',
                    overflow: 'hidden',
                    backgroundColor: '#ffffff',
                  }}
                >
                  {isRaster ? (
                    <div style={{ width: '100%', height: '134px', backgroundColor: '#f1f3f6', overflow: 'hidden' }}>
                      <img
                        src={url}
                        alt={file.name}
                        crossOrigin="anonymous"
                        style={{ width: '100%', height: '134px', objectFit: 'cover', display: 'block' }}
                      />
                    </div>
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '134px',
                        backgroundColor: fmt.bg,
                        color: fmt.fg,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <div style={{ fontSize: '20px', fontWeight: 800, letterSpacing: '0.08em' }}>
                        {file.ext.toUpperCase()}
                      </div>
                      <div style={{ fontSize: '9.5px', color: fmt.sub, marginTop: '4px' }}>
                        File Master · {file.category}
                      </div>
                    </div>
                  )}
                  <div style={{ padding: '8px 10px' }}>
                    <div
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        color: '#11151b',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {file.name}
                    </div>
                    <div style={{ fontSize: '9px', color: '#6e7785', marginTop: '2px' }}>
                      {file.category} · {file.ext.toUpperCase()} · {formatBytes(file.sizeBytes)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Weekly Tasks Table */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '8px' }}>
          <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#11151b' }}>
            Rekap Tugas Mingguan
          </div>
          <div style={{ fontSize: '10px', color: '#6e7785' }}>
            {pdfData.done} selesai · {pdfData.inProgress} berproses · {pdfData.todo} belum
          </div>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10.5px' }}>
          <thead>
            <tr style={{ backgroundColor: '#f3f4f6' }}>
              <th style={{ padding: '7px 9px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151', width: '92px' }}>Tanggal</th>
              <th style={{ padding: '7px 9px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151' }}>Nama Tugas</th>
              <th style={{ padding: '7px 9px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151', width: '108px' }}>Kategori</th>
              <th style={{ padding: '7px 9px', textAlign: 'right', borderBottom: '1px solid #d1d5db', color: '#374151', width: '82px' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {pdfData.tasks.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ padding: '14px 9px', color: '#6e7785', textAlign: 'center', borderBottom: '1px solid #ebedf2' }}>
                  Tidak ada tugas tercatat pada rentang minggu ini.
                </td>
              </tr>
            ) : (
              pdfData.tasks.map((task, idx) => {
                const statusBg =
                  task.status === 'done' ? '#ecfdf5' : task.status === 'in_progress' ? '#fffbeb' : '#f3f4f6';
                const statusFg =
                  task.status === 'done' ? '#047857' : task.status === 'in_progress' ? '#b45309' : '#4b5563';
                return (
                  <tr
                    key={task.id}
                    className="pdf-break-inside-avoid"
                    style={{ backgroundColor: idx % 2 === 1 ? '#fafbfc' : '#ffffff' }}
                  >
                    <td style={{ padding: '7px 9px', borderBottom: '1px solid #ebedf2', color: '#5b6472', whiteSpace: 'nowrap' }}>
                      {formatDateShort(task.date)}
                    </td>
                    <td style={{ padding: '7px 9px', borderBottom: '1px solid #ebedf2', color: '#11151b', fontWeight: 600 }}>
                      {task.title}
                    </td>
                    <td style={{ padding: '7px 9px', borderBottom: '1px solid #ebedf2', color: '#4b5563' }}>
                      {task.category}
                    </td>
                    <td style={{ padding: '7px 9px', borderBottom: '1px solid #ebedf2', textAlign: 'right' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 7px',
                          borderRadius: '4px',
                          fontSize: '9px',
                          fontWeight: 700,
                          backgroundColor: statusBg,
                          color: statusFg,
                        }}
                      >
                        {STATUS_LABELS[task.status]}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* Footer */}
        <div
          style={{
            marginTop: '22px',
            paddingTop: '10px',
            borderTop: '1px solid #e5e8ee',
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '9.5px',
            color: '#8892a0',
          }}
        >
          <span>.dhims Creative Workspace · Laporan Visual Mingguan</span>
          <span>{workspaceName} · {pdfWeek.label}</span>
        </div>
        <span style={{ display: 'none' }}>{accentColor}</span>
      </div>
    </div>
  );

  // Reusable editorial artwork collage for overview cards
  const renderCollage = (week: WeekSlice, wFiles: DesignFile[], heightClass = 'h-36 sm:h-40') => {
    const preview = wFiles.slice(0, 3);
    const extra = Math.max(0, wFiles.length - 3);

    if (preview.length === 0) {
      return (
        <div
          className={`w-full ${heightClass} rounded-xl border border-dashed border-[#DCE2EA] dark:border-[#262E3B] bg-[#F7F8FA] dark:bg-[#10141A] flex items-center justify-between px-5 overflow-hidden`}
        >
          <div>
            <p className="font-display text-3xl font-extrabold tracking-tight text-[#CFD6E0] dark:text-[#2E3745] tabular-nums">
              W{String(week.index).padStart(2, '0')}
            </p>
            <p className="text-[11px] text-[#7D8796] dark:text-[#7E899B] mt-0.5">
              Belum ada output visual
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#171C24] border border-[#E5E8EE] dark:border-[#262E3B] inline-flex items-center justify-center text-[#9AA3B2]">
            <HugeiconsIcon icon={Image02Icon} size={18} strokeWidth={1.7} />
          </div>
        </div>
      );
    }

    if (preview.length === 1) {
      const f = preview[0];
      const url = signedUrls[f.thumbName || f.storedName] || signedUrls[f.storedName];
      return (
        <div className={`w-full ${heightClass} rounded-xl overflow-hidden bg-[#F1F3F6] dark:bg-[#10141A] border border-[#E8ECF2] dark:border-[#232A34]`}>
          <FileThumb
            file={f}
            signedUrl={url}
            loading={Boolean(signingKeys[f.thumbName || f.storedName] || signingKeys[f.storedName])}
            className="w-full h-full"
          />
        </div>
      );
    }

    if (preview.length === 2) {
      return (
        <div className={`w-full ${heightClass} grid grid-cols-2 gap-1.5`}>
          {preview.map((f) => {
            const url = signedUrls[f.thumbName || f.storedName] || signedUrls[f.storedName];
            return (
              <div
                key={f.id}
                className="rounded-xl overflow-hidden bg-[#F1F3F6] dark:bg-[#10141A] border border-[#E8ECF2] dark:border-[#232A34]"
              >
                <FileThumb file={f} signedUrl={url} className="w-full h-full" />
              </div>
            );
          })}
        </div>
      );
    }

    const [first, second, third] = preview;
    const url1 = signedUrls[first.thumbName || first.storedName] || signedUrls[first.storedName];
    const url2 = signedUrls[second.thumbName || second.storedName] || signedUrls[second.storedName];
    const url3 = signedUrls[third.thumbName || third.storedName] || signedUrls[third.storedName];

    return (
      <div className={`w-full ${heightClass} grid grid-cols-[1.45fr_1fr] gap-1.5`}>
        <div className="rounded-xl overflow-hidden bg-[#F1F3F6] dark:bg-[#10141A] border border-[#E8ECF2] dark:border-[#232A34]">
          <FileThumb file={first} signedUrl={url1} className="w-full h-full" />
        </div>
        <div className="grid grid-rows-2 gap-1.5 min-h-0">
          <div className="rounded-xl overflow-hidden bg-[#F1F3F6] dark:bg-[#10141A] border border-[#E8ECF2] dark:border-[#232A34] min-h-0">
            <FileThumb file={second} signedUrl={url2} compact className="w-full h-full" />
          </div>
          <div className="relative rounded-xl overflow-hidden bg-[#F1F3F6] dark:bg-[#10141A] border border-[#E8ECF2] dark:border-[#232A34] min-h-0">
            <FileThumb file={third} signedUrl={url3} compact className="w-full h-full" />
            {extra > 0 && (
              <div className="absolute inset-0 bg-[#11151B]/60 backdrop-blur-[1px] flex items-center justify-center">
                <span className="text-xs font-bold text-white tabular-nums">+{extra}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // DETAIL VIEW
  if (activeWeek && activeData) {
    const rate = activeData.tasks.length > 0 ? Math.round((activeData.done / activeData.tasks.length) * 100) : 0;
    const maxDayScore = Math.max(1, ...activeData.days.map((d) => d.score));
    const maxCatTotal = Math.max(1, ...activeData.categories.map((c) => c.total));
    const activeWeekIdx = weeks.findIndex((w) => w.weekKey === activeWeek.weekKey);
    const prevWeek = activeWeekIdx > 0 ? weeks[activeWeekIdx - 1] : null;
    const nextWeek = activeWeekIdx >= 0 && activeWeekIdx < weeks.length - 1 ? weeks[activeWeekIdx + 1] : null;
    const lightboxFile = lightboxIndex !== null ? filteredGalleryFiles[lightboxIndex] || null : null;

    return (
      <div className="space-y-5 sm:space-y-6">
        {/* Top Navigation Bar + Quick Week Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveWeekKey(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4] transition-colors cursor-pointer self-start"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={15} strokeWidth={2} />
            Kembali ke semua minggu
          </button>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar p-1 rounded-xl bg-[#EEF1F5] dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#232A34]">
            {weeks.map((w) => {
              const selected = w.weekKey === activeWeek.weekKey;
              return (
                <button
                  key={w.weekKey}
                  type="button"
                  onClick={() => openWeek(w.weekKey)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                    selected
                      ? 'bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B]'
                      : 'text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4]'
                  }`}
                >
                  M{w.index}
                </button>
              );
            })}
          </div>
        </div>

        {/* Editorial Issue Hero */}
        <section className="surface-card p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-start gap-4 min-w-0">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] flex flex-col items-center justify-center shrink-0">
                <span className="text-[9px] font-bold tracking-[0.14em] opacity-75">EDISI</span>
                <span className="font-display text-2xl sm:text-[26px] font-extrabold leading-none tabular-nums">
                  {String(activeWeek.index).padStart(2, '0')}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
                    {activeWeek.label}
                  </h2>
                  {isDateInRange(today, activeWeek.startDate, activeWeek.endDate) && (
                    <span className="text-[11px] font-semibold text-accent bg-accent-soft px-2 py-0.5 rounded-md">
                      Sedang berjalan
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-[#5B6472] dark:text-[#9AA3B2] mt-1 tabular-nums flex items-center gap-1.5 flex-wrap">
                  <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={1.85} />
                  <span>{activeWeek.rangeLabel}</span>
                  <span>·</span>
                  <span>{activeWeek.days} hari{activeWeek.isAdjusted ? ' (penyesuaian akhir siklus)' : ''}</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => void handleDownloadWeeklyZip(activeWeek)}
                disabled={zippingKey === activeWeek.weekKey || activeData.files.length === 0}
                className="h-10 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#191E26] hover:bg-[#F3F5F8] dark:hover:bg-[#222934] disabled:opacity-50 whitespace-nowrap transition-colors cursor-pointer"
              >
                <HugeiconsIcon icon={Archive02Icon} size={15} strokeWidth={1.9} />
                <span>{zippingKey === activeWeek.weekKey ? 'ZIP...' : 'Unduh ZIP'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyWeeklyWa(activeWeek)}
                className="h-10 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#191E26] hover:bg-[#F3F5F8] dark:hover:bg-[#222934] whitespace-nowrap transition-colors cursor-pointer"
              >
                <HugeiconsIcon icon={Copy01Icon} size={15} strokeWidth={1.9} />
                <span>Salin WA</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadWeeklyPdf(activeWeek)}
                disabled={exportingKey === activeWeek.weekKey}
                className="col-span-2 sm:col-span-1 h-10 px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold btn-accent disabled:opacity-60 rounded-xl whitespace-nowrap transition-opacity cursor-pointer"
              >
                <HugeiconsIcon icon={Download04Icon} size={15} strokeWidth={2} />
                <span>{exportingKey === activeWeek.weekKey ? 'Menyiapkan...' : 'Unduh PDF'}</span>
              </button>
            </div>
          </div>

          {/* KPI Bento Row + 7-Day Rhythm Bars */}
          <div className="grid grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.45fr] gap-3 mt-5 pt-5 border-t border-[#EBEEF2] dark:border-[#202631]">
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#ECEFF3] dark:border-[#1E242E]">
              <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">Tugas Tuntas</p>
              <p className="font-display text-xl sm:text-2xl font-extrabold mt-1 tabular-nums">
                {rate}%
              </p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                {activeData.done} dari {activeData.tasks.length} tugas
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#ECEFF3] dark:border-[#1E242E]">
              <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">Output Desain</p>
              <p className="font-display text-xl sm:text-2xl font-extrabold mt-1 tabular-nums">
                {activeData.files.length}
              </p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                {formatBytes(activeData.totalBytes)}
              </p>
            </div>

            <div className="col-span-2 lg:col-span-1 p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#ECEFF3] dark:border-[#1E242E]">
              <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">Fokus Utama</p>
              <p className="font-display text-lg sm:text-xl font-extrabold mt-1 truncate">
                {activeData.topCategory}
              </p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                {activeData.categories.length} kategori aktif
              </p>
            </div>

            <div className="col-span-2 lg:col-span-1 p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#ECEFF3] dark:border-[#1E242E] flex flex-col justify-between">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">Ritme Harian</p>
                <span className="text-[10px] text-[#7D8796] tabular-nums">
                  {activeData.days.filter((d) => d.score > 0).length}/{activeData.days.length} hari aktif
                </span>
              </div>
              <div className="grid gap-1.5 items-end h-12" style={{ gridTemplateColumns: `repeat(${activeData.days.length}, minmax(0, 1fr))` }}>
                {activeData.days.map((d) => {
                  const pct = d.score > 0 ? Math.max(22, Math.round((d.score / maxDayScore) * 100)) : 10;
                  const isToday = d.date === today;
                  const barCls =
                    d.tasksDone > 0
                      ? 'bg-accent-solid'
                      : d.score > 0
                        ? 'bg-[#98A2B3] dark:bg-[#525E70]'
                        : 'bg-[#E2E6EC] dark:bg-[#222934]';
                  return (
                    <div
                      key={d.date}
                      title={`${d.dayShort} ${d.dayNum}: ${d.tasksDone}/${d.tasksTotal} tugas · ${d.filesCount} berkas`}
                      className="flex flex-col items-center gap-1 h-full justify-end"
                    >
                      <div className="w-full max-w-[20px] flex-1 flex items-end">
                        <div className={`w-full rounded-[4px] transition-all duration-300 ${barCls}`} style={{ height: `${pct}%` }} />
                      </div>
                      <span
                        className={`text-[9.5px] leading-none tabular-nums capitalize ${
                          isToday ? 'font-bold text-accent' : 'text-[#6E7785] dark:text-[#8D97A7]'
                        }`}
                      >
                        {d.dayNum}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Two-Column Creative Editorial Body */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.75fr] gap-5 items-start">
          {/* Left: Design Gallery Showcase */}
          <section className="surface-card p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="font-display text-base font-bold">Galeri Output Desain</h3>
                <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                  {filteredGalleryFiles.length} dari {activeData.files.length} berkas · ketuk untuk pratinjau penuh
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                {galleryCategoryOptions.length > 1 && (
                  <CustomSelect
                    value={galleryCategory}
                    onChange={(val) => {
                      setGalleryCategory(val);
                      setLightboxIndex(null);
                    }}
                    options={galleryCategoryOptions}
                    prefix="Kategori:"
                    size="sm"
                    fullWidth={false}
                    align="right"
                    ariaLabel="Filter kategori pekerjaan"
                  />
                )}

                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F1F3F6] dark:bg-[#10141A]">
                  <button
                    type="button"
                    onClick={() => setGalleryLayout('grid')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                      galleryLayout === 'grid'
                        ? 'bg-white dark:bg-[#222934] text-[#11151B] dark:text-[#EDF0F4]'
                        : 'text-[#6E7785] dark:text-[#8D97A7]'
                    }`}
                  >
                    Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => setGalleryLayout('large')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                      galleryLayout === 'large'
                        ? 'bg-white dark:bg-[#222934] text-[#11151B] dark:text-[#EDF0F4]'
                        : 'text-[#6E7785] dark:text-[#8D97A7]'
                    }`}
                  >
                    Besar
                  </button>
                </div>
              </div>
            </div>

            {filteredGalleryFiles.length === 0 ? (
              <div className="py-14 text-center border border-dashed border-[#D8DDE6] dark:border-[#2A3240] rounded-xl bg-[#FAFBFC] dark:bg-[#10141A]">
                <HugeiconsIcon icon={Image02Icon} size={26} strokeWidth={1.5} className="mx-auto text-[#8892A0] mb-2" />
                <p className="text-sm font-semibold">
                  {galleryCategory === 'ALL'
                    ? 'Belum ada desain pada minggu ini'
                    : `Belum ada aset kategori ${galleryCategory}`}
                </p>
                <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-1 max-w-xs mx-auto">
                  {galleryCategory === 'ALL'
                    ? `Unggah karya desain melalui tab Berkas dengan tanggal di rentang ${activeWeek.rangeLabel}.`
                    : 'Pilih kategori lain atau tampilkan semua aset pada minggu ini.'}
                </p>
                {galleryCategory !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => {
                      setGalleryCategory('ALL');
                      setLightboxIndex(null);
                    }}
                    className="mt-3 h-8 px-3 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#191E26] text-xs font-semibold hover:bg-[#F3F5F8] dark:hover:bg-[#222934] cursor-pointer"
                  >
                    Tampilkan semua kategori
                  </button>
                )}
              </div>
            ) : (
              <div
                className={
                  galleryLayout === 'large'
                    ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5'
                    : 'grid grid-cols-2 sm:grid-cols-3 gap-3'
                }
              >
                {filteredGalleryFiles.map((file, idx) => {
                  const thumbKey = file.thumbName || file.storedName;
                  const url = signedUrls[thumbKey] || signedUrls[file.storedName];
                  return (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
                      className="group text-left rounded-xl border border-[#E8ECF2] dark:border-[#232A34] overflow-hidden bg-white dark:bg-[#10141A] hover:border-[#C5CDD9] dark:hover:border-[#3A4557] transition-colors cursor-pointer"
                    >
                      <div className="relative overflow-hidden">
                        <FileThumb
                          file={file}
                          signedUrl={url}
                          loading={Boolean(signingKeys[thumbKey] || signingKeys[file.storedName])}
                          className={`w-full ${galleryLayout === 'large' ? 'aspect-[16/10]' : 'aspect-[4/3]'} transition-transform duration-300 group-hover:scale-[1.03]`}
                        />
                        <span className="absolute top-2 right-2 w-7 h-7 rounded-lg bg-[#11151B]/65 text-white inline-flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <HugeiconsIcon icon={Maximize01Icon} size={13} strokeWidth={2} />
                        </span>
                      </div>
                      <div className="p-2.5 sm:p-3">
                        <p className="text-xs font-semibold truncate" title={file.name}>
                          {file.name}
                        </p>
                        <p className="text-[10.5px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums truncate">
                          {file.category} · {file.ext.toUpperCase()} · {formatBytes(file.sizeBytes)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right: Share Link & Client Feedback + Weekly Journal + Category Breakdown */}
          <div className="space-y-5 lg:sticky lg:top-20">
            {/* Public Client Share Link Card */}
            {(() => {
              const activeShare = sharesByWeek[activeWeek.weekKey] || null;
              const shareUrl = activeShare ? buildShareUrl(activeShare.token) : '';
              const statusMeta = activeShare ? REVIEW_STATUS_META[activeShare.status] : null;
              return (
                <section className="surface-card p-4 sm:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-bold flex items-center gap-1.5">
                        <HugeiconsIcon icon={Link01Icon} size={16} strokeWidth={1.9} className="text-accent" />
                        Tautan Laporan Klien
                      </h3>
                      <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
                        Klien bisa melihat galeri, komentar, & menyetujui tanpa login.
                      </p>
                    </div>
                    {activeShare && statusMeta && (
                      <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold shrink-0 ${statusMeta.cls}`}>
                        {statusMeta.label}
                      </span>
                    )}
                  </div>

                  {sharesLoading ? (
                    <ShareLinkCardSkeleton />
                  ) : !activeShare ? (
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() => setShowShareSecurity((v) => !v)}
                        className="w-full h-8 px-2.5 rounded-lg border border-dashed border-[#D8DDE6] dark:border-[#2E3746] text-[11px] font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <HugeiconsIcon icon={LockPasswordIcon} size={13} strokeWidth={1.9} />
                        <span>{showShareSecurity ? 'Tutup opsi PIN & masa berlaku' : 'Tambah PIN / masa berlaku (opsional)'}</span>
                      </button>

                      {showShareSecurity && (
                        <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#0F1318] border border-[#E8ECF2] dark:border-[#232A34] space-y-2.5 text-[11px]">
                          <label className="block">
                            <span className="font-medium text-[#5B6472] dark:text-[#9AA3B2]">PIN akses (4–24 karakter)</span>
                            <input
                              type="password"
                              value={sharePinInput}
                              onChange={(e) => setSharePinInput(e.target.value)}
                              maxLength={24}
                              autoComplete="new-password"
                              placeholder="Kosongkan jika tanpa PIN"
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-white dark:bg-[#14181E] text-xs"
                            />
                          </label>
                          <label className="block">
                            <span className="font-medium text-[#5B6472] dark:text-[#9AA3B2]">Masa berlaku</span>
                            <select
                              value={shareExpiryPreset}
                              onChange={(e) => setShareExpiryPreset(e.target.value as typeof shareExpiryPreset)}
                              className="mt-1 w-full h-8 px-2 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-white dark:bg-[#14181E] text-xs"
                            >
                              <option value="keep">Tanpa batas</option>
                              <option value="7">7 hari ke depan</option>
                              <option value="14">14 hari ke depan</option>
                              <option value="30">30 hari ke depan</option>
                              <option value="custom">Pilih tanggal...</option>
                            </select>
                          </label>
                          {shareExpiryPreset === 'custom' && (
                            <input
                              type="date"
                              value={shareCustomExpiry}
                              onChange={(e) => setShareCustomExpiry(e.target.value)}
                              className="w-full h-8 px-2.5 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-white dark:bg-[#14181E] text-xs"
                            />
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => requestPublishShare(activeWeek)}
                        disabled={sharingKey === activeWeek.weekKey}
                        className="w-full h-9 rounded-xl btn-accent text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                      >
                        <HugeiconsIcon icon={Link01Icon} size={14} strokeWidth={2} />
                        <span>{sharingKey === activeWeek.weekKey ? 'Membuat tautan...' : 'Buat Tautan Berbagi'}</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        {activeShare.hasPin && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-soft text-accent font-medium">
                            <HugeiconsIcon icon={LockPasswordIcon} size={11} strokeWidth={2} />
                            Dilindungi PIN
                          </span>
                        )}
                        {activeShare.expiresAt && (() => {
                          const expMs = Date.parse(activeShare.expiresAt);
                          const isExp = Number.isFinite(expMs) && Date.now() > expMs;
                          const label = Number.isFinite(expMs)
                            ? format(new Date(expMs), 'd MMM yyyy', { locale: idLocale })
                            : '';
                          return (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium ${
                                isExp
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                  : 'bg-[#F3F5F8] text-[#5B6472] dark:bg-[#1E242E] dark:text-[#C5CDD8]'
                              }`}
                            >
                              <HugeiconsIcon icon={Clock01Icon} size={11} strokeWidth={2} />
                              {isExp ? `Kedaluwarsa (${label})` : `Aktif s/d ${label}`}
                            </span>
                          );
                        })()}
                      </div>

                      <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0F1318] border border-[#E8ECF2] dark:border-[#232A34]">
                        <input
                          type="text"
                          readOnly
                          value={shareUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-[#4B5563] dark:text-[#C5CDD8] px-1.5 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyShareUrl(activeShare)}
                          title="Salin tautan"
                          className="h-7 px-2.5 rounded-lg bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <HugeiconsIcon icon={Copy01Icon} size={12} strokeWidth={2} />
                          Salin
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <a
                            href={shareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-8 px-2.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] text-[11px] font-medium inline-flex items-center gap-1 hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]"
                          >
                            <HugeiconsIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.9} />
                            Buka
                          </a>
                          <button
                            type="button"
                            onClick={() => requestPublishShare(activeWeek)}
                            disabled={sharingKey === activeWeek.weekKey}
                            title="Perbarui isi tautan dengan file & catatan terbaru"
                            className="h-8 px-2.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] text-[11px] font-medium inline-flex items-center gap-1 hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] disabled:opacity-50 cursor-pointer"
                          >
                            <HugeiconsIcon icon={RefreshIcon} size={13} strokeWidth={1.9} />
                            Sinkronkan
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowShareSecurity((v) => !v)}
                            title="Atur PIN & masa berlaku"
                            className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                              showShareSecurity
                                ? 'border-accent-solid bg-accent-soft text-accent'
                                : 'border-[#E5E8EE] dark:border-[#262E3A] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]'
                            }`}
                          >
                            <HugeiconsIcon icon={LockPasswordIcon} size={13} strokeWidth={1.9} />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPendingRevokeShare(activeShare)}
                          disabled={revokingToken === activeShare.token}
                          title="Cabut tautan berbagi"
                          className="h-8 px-2 rounded-lg text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={1.9} />
                          Cabut
                        </button>
                      </div>

                      {showShareSecurity && (
                        <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#0F1318] border border-[#E8ECF2] dark:border-[#232A34] space-y-2.5 text-[11px]">
                          <label className="block">
                            <span className="font-medium text-[#5B6472] dark:text-[#9AA3B2]">
                              {activeShare.hasPin ? 'Ganti PIN baru (kosong = pertahankan)' : 'Set PIN akses (4–24 karakter)'}
                            </span>
                            <input
                              type="password"
                              value={sharePinInput}
                              disabled={shareClearPin}
                              onChange={(e) => setSharePinInput(e.target.value)}
                              maxLength={24}
                              autoComplete="new-password"
                              placeholder="Minimal 4 karakter"
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-white dark:bg-[#14181E] text-xs disabled:opacity-50"
                            />
                          </label>
                          {activeShare.hasPin && (
                            <label className="flex items-center gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={shareClearPin}
                                onChange={(e) => setShareClearPin(e.target.checked)}
                                className="w-3.5 h-3.5 accent-[#18564B]"
                              />
                              <span className="text-[#5B6472] dark:text-[#9AA3B2]">Hapus proteksi PIN</span>
                            </label>
                          )}
                          <label className="block">
                            <span className="font-medium text-[#5B6472] dark:text-[#9AA3B2]">Masa berlaku</span>
                            <select
                              value={shareExpiryPreset}
                              onChange={(e) => setShareExpiryPreset(e.target.value as typeof shareExpiryPreset)}
                              className="mt-1 w-full h-8 px-2 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-white dark:bg-[#14181E] text-xs"
                            >
                              <option value="keep">Pertahankan pengaturan sekarang</option>
                              <option value="none">Tanpa batas</option>
                              <option value="7">7 hari dari sekarang</option>
                              <option value="14">14 hari dari sekarang</option>
                              <option value="30">30 hari dari sekarang</option>
                              <option value="custom">Pilih tanggal...</option>
                            </select>
                          </label>
                          {shareExpiryPreset === 'custom' && (
                            <input
                              type="date"
                              value={shareCustomExpiry}
                              onChange={(e) => setShareCustomExpiry(e.target.value)}
                              className="w-full h-8 px-2.5 rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-white dark:bg-[#14181E] text-xs"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => void handlePublishShare(activeWeek)}
                            disabled={sharingKey === activeWeek.weekKey}
                            className="w-full h-8 rounded-lg btn-accent text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                          >
                            {sharingKey === activeWeek.weekKey ? 'Menyimpan...' : 'Simpan Keamanan & Sinkronkan'}
                          </button>
                        </div>
                      )}

                      {activeShare.feedback.length > 0 && (
                        <div className="pt-2 border-t border-[#EBEEF2] dark:border-[#202631] space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-[#5B6472] dark:text-[#9AA3B2] flex items-center gap-1">
                              <HugeiconsIcon icon={Message01Icon} size={13} strokeWidth={1.9} />
                              Tanggapan Klien ({activeShare.feedback.length})
                            </span>
                            <button
                              type="button"
                              onClick={() => void loadShares()}
                              className="text-[10.5px] font-medium text-accent hover:underline cursor-pointer"
                            >
                              Segarkan
                            </button>
                          </div>
                          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                            {activeShare.feedback.slice(0, 6).map((fb) => {
                              const m = REVIEW_STATUS_META[fb.status];
                              return (
                                <div
                                  key={fb.id}
                                  className="p-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#EBEEF2] dark:border-[#202631] space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-bold truncate">{fb.author}</span>
                                    <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold shrink-0 ${m.cls}`}>
                                      {m.label}
                                    </span>
                                  </div>
                                  {fb.fileName && (
                                    <p className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-[#171C24] border border-[#E5E8EE] dark:border-[#262E3A] text-[10px] font-medium text-[#5B6472] dark:text-[#9AA3B2] max-w-full truncate">
                                      <HugeiconsIcon icon={File02Icon} size={10} strokeWidth={2} className="shrink-0" />
                                      <span className="truncate">{fb.fileName}</span>
                                    </p>
                                  )}
                                  {fb.comment && (
                                    <p className="text-[11px] text-[#4B5563] dark:text-[#C5CDD8] leading-relaxed whitespace-pre-wrap">
                                      {fb.comment}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>
              );
            })()}

            <section className="surface-card p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h3 className="font-display text-sm font-bold flex items-center gap-1.5">
                    <HugeiconsIcon icon={Note01Icon} size={16} strokeWidth={1.9} className="text-accent" />
                    Catatan & Cerita Mingguan
                  </h3>
                  <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
                    {noteSavedState === 'cloud'
                      ? 'Tersinkronisasi ke cloud'
                      : noteSavedState === 'local'
                        ? 'Tersimpan lokal — simpan ke cloud'
                        : 'Ikut tampil di ekspor PDF & WhatsApp'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSaveNote}
                  disabled={savingNote}
                  className="h-8 px-3 text-[11px] font-semibold btn-accent disabled:opacity-60 rounded-lg whitespace-nowrap cursor-pointer shrink-0"
                >
                  {savingNote ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
                {NOTE_SNIPPETS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => handleAppendSnippet(s.text)}
                    className="px-2 py-1 rounded-md text-[11px] font-medium bg-[#F3F5F8] dark:bg-[#1A2029] text-[#4B5563] dark:text-[#C5CDD8] hover:bg-[#E7EBF1] dark:hover:bg-[#242C38] transition-colors cursor-pointer"
                  >
                    + {s.label}
                  </button>
                ))}
              </div>

              <textarea
                value={noteDraft}
                onChange={(e) => handleNoteChange(e.target.value)}
                maxLength={LIMITS.WEEKLY_NOTE_MAX}
                rows={5}
                placeholder="Ceritakan highlight karya, revisi klien, atau target minggu berikutnya..."
                className="w-full p-3 text-sm leading-relaxed rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] resize-y"
              />
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] text-right mt-1 font-mono tabular-nums">
                {noteDraft.length}/{LIMITS.WEEKLY_NOTE_MAX}
              </p>
            </section>

            {activeData.categories.length > 0 && (
              <section className="surface-card p-4 sm:p-5">
                <h3 className="font-display text-sm font-bold flex items-center gap-1.5 mb-3.5">
                  <HugeiconsIcon icon={Layers01Icon} size={16} strokeWidth={1.9} className="text-accent" />
                  Distribusi Kategori
                </h3>
                <div className="space-y-3">
                  {activeData.categories.slice(0, 5).map((cat) => {
                    const pct = Math.round((cat.total / maxCatTotal) * 100);
                    return (
                      <div key={cat.name}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-medium truncate">{cat.name}</span>
                          <span className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums shrink-0 ml-2">
                            {cat.tasks} tugas · {cat.files} file
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#EFF2F6] dark:bg-[#1B212B] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-accent-solid transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Task Ledger Section */}
        <section className="surface-card overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#EBEEF2] dark:border-[#1F2630] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <h3 className="font-display text-sm font-bold">
              Tugas Minggu Ini ({categoryFilteredTasks.length})
              {galleryCategory !== 'ALL' && (
                <span className="ml-2 text-xs font-normal text-[#6E7785] dark:text-[#8D97A7]">
                  · Kategori {galleryCategory}
                </span>
              )}
            </h3>
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {(
                [
                  { key: 'all', label: `Semua (${categoryFilteredTasks.length})` },
                  { key: 'done', label: `Selesai (${categoryFilteredTasks.filter((t) => t.status === 'done').length})` },
                  { key: 'in_progress', label: `Proses (${categoryFilteredTasks.filter((t) => t.status === 'in_progress').length})` },
                  { key: 'todo', label: `Belum (${categoryFilteredTasks.filter((t) => t.status === 'todo').length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTaskStatusFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    taskStatusFilter === tab.key
                      ? 'bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B]'
                      : 'text-[#6E7785] dark:text-[#8D97A7] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <p className="px-5 py-8 text-sm text-center text-[#6E7785] dark:text-[#8D97A7]">
              Tidak ada tugas pada filter ini.
            </p>
          ) : (
            <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630]">
              {filteredTasks.map((task) => {
                const isDone = task.status === 'done';
                const isProg = task.status === 'in_progress';
                return (
                  <div key={task.id} className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`shrink-0 ${
                          isDone
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isProg
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[#9AA3B2]'
                        }`}
                      >
                        <HugeiconsIcon
                          icon={isDone ? CheckmarkCircle02Icon : Clock01Icon}
                          size={17}
                          strokeWidth={1.9}
                        />
                      </span>
                      <div className="min-w-0">
                        <p className={`font-medium truncate ${isDone ? 'line-through text-[#7D8796]' : ''}`}>
                          {task.title}
                        </p>
                        <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                          {formatDateShort(task.date)} · {task.category}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        isDone
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : isProg
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-[#6E7785] dark:text-[#8D97A7]'
                      }`}
                    >
                      {STATUS_LABELS[task.status]}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Bottom Prev/Next Week Pager */}
        {(prevWeek || nextWeek) && (
          <div className="grid grid-cols-2 gap-3 pt-1">
            {prevWeek ? (
              <button
                type="button"
                onClick={() => {
                  openWeek(prevWeek.weekKey, galleryCategory);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="surface-card p-3.5 text-left hover:border-[#C5CDD9] dark:hover:border-[#3A4557] transition-colors cursor-pointer flex items-center gap-2.5"
              >
                <HugeiconsIcon icon={ArrowLeft01Icon} size={16} strokeWidth={2} className="shrink-0 text-[#6E7785]" />
                <div className="min-w-0">
                  <p className="text-[10px] text-[#6E7785] uppercase tracking-wider font-semibold">Sebelumnya</p>
                  <p className="text-xs sm:text-sm font-bold truncate">{prevWeek.label}</p>
                </div>
              </button>
            ) : (
              <div />
            )}
            {nextWeek && (
              <button
                type="button"
                onClick={() => {
                  openWeek(nextWeek.weekKey, galleryCategory);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="surface-card p-3.5 text-right hover:border-[#C5CDD9] dark:hover:border-[#3A4557] transition-colors cursor-pointer flex items-center justify-end gap-2.5"
              >
                <div className="min-w-0">
                  <p className="text-[10px] text-[#6E7785] uppercase tracking-wider font-semibold">Berikutnya</p>
                  <p className="text-xs sm:text-sm font-bold truncate">{nextWeek.label}</p>
                </div>
                <HugeiconsIcon icon={ArrowRight01Icon} size={16} strokeWidth={2} className="shrink-0 text-[#6E7785]" />
              </button>
            )}
          </div>
        )}

        {/* Fullscreen Artwork Lightbox */}
        {lightboxFile && lightboxIndex !== null && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-[#0B0E13]/90 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setLightboxIndex(null)}
          >
            <div
              className="relative w-full max-w-4xl bg-white dark:bg-[#14181E] rounded-2xl overflow-hidden border border-white/10"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#EBEEF2] dark:border-[#232A34]">
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{lightboxFile.name}</p>
                  <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                    {formatDateShort(lightboxFile.date)} · {lightboxFile.category} · {lightboxFile.ext.toUpperCase()} · {formatBytes(lightboxFile.sizeBytes)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLightboxIndex(null)}
                  aria-label="Tutup pratinjau"
                  className="w-8 h-8 rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1F2630] inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={18} strokeWidth={2} />
                </button>
              </div>
              <div className="relative bg-[#F6F7F9] dark:bg-[#0D1015] flex items-center justify-center max-h-[70vh] overflow-hidden">
                <FileThumb
                  file={lightboxFile}
                  signedUrl={signedUrls[lightboxFile.storedName] || signedUrls[lightboxFile.thumbName || '']}
                  className="w-full max-h-[70vh] aspect-[16/10]"
                />
                {filteredGalleryFiles.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxIndex(
                          (lightboxIndex - 1 + filteredGalleryFiles.length) % filteredGalleryFiles.length
                        )
                      }
                      aria-label="Sebelumnya"
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#171B22]/90 text-[#11151B] dark:text-white inline-flex items-center justify-center cursor-pointer border border-[#E5E8EE] dark:border-[#2A323F]"
                    >
                      <HugeiconsIcon icon={ArrowLeft01Icon} size={18} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLightboxIndex((lightboxIndex + 1) % filteredGalleryFiles.length)}
                      aria-label="Berikutnya"
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#171B22]/90 text-[#11151B] dark:text-white inline-flex items-center justify-center cursor-pointer border border-[#E5E8EE] dark:border-[#2A323F]"
                    >
                      <HugeiconsIcon icon={ArrowRight01Icon} size={18} strokeWidth={2} />
                    </button>
                  </>
                )}
              </div>
              <div className="px-4 py-2.5 text-center text-[11px] text-[#6E7785] dark:text-[#8D97A7] font-mono tabular-nums">
                {lightboxIndex + 1} / {filteredGalleryFiles.length}
              </div>
            </div>
          </div>
        )}

        {pdfTemplateNode}

        <ConfirmModal
          open={Boolean(pendingRevokeShare)}
          title="Cabut tautan laporan klien?"
          description="Klien tidak akan bisa lagi membuka tautan ini atau melihat komentar yang tersimpan. Tindakan ini tidak dapat dibatalkan."
          detail={pendingRevokeShare ? `Laporan ${pendingRevokeShare.weekLabel} (${pendingRevokeShare.rangeLabel})` : undefined}
          confirmLabel="Ya, Cabut Tautan"
          cancelLabel="Batal"
          variant="danger"
          icon={Delete02Icon}
          busy={Boolean(revokingToken)}
          onConfirm={() => {
            if (pendingRevokeShare) return handleRevokeShare(pendingRevokeShare);
          }}
          onCancel={() => setPendingRevokeShare(null)}
        />

        <ConfirmModal
          open={Boolean(pendingPublishWeek)}
          title={
            pendingPublishWeek && sharesByWeek[pendingPublishWeek.weekKey]
              ? 'Perbarui tautan klien?'
              : 'Buat tautan untuk minggu kosong?'
          }
          description={
            pendingPublishWeek && sharesByWeek[pendingPublishWeek.weekKey]
              ? 'Snapshot berkas, tugas, dan catatan yang dilihat klien akan disinkronkan dengan data terbaru.'
              : 'Minggu ini belum memiliki berkas atau tugas. Klien akan melihat halaman laporan kosong sampai Anda menyinkronkannya lagi.'
          }
          detail={pendingPublishWeek ? `${pendingPublishWeek.label} · ${pendingPublishWeek.rangeLabel}` : undefined}
          confirmLabel={
            pendingPublishWeek && sharesByWeek[pendingPublishWeek.weekKey]
              ? 'Ya, Sinkronkan'
              : 'Tetap Buat Tautan'
          }
          cancelLabel="Batal"
          variant="primary"
          icon={RefreshIcon}
          busy={Boolean(sharingKey)}
          onConfirm={() => {
            if (pendingPublishWeek) return handlePublishShare(pendingPublishWeek);
          }}
          onCancel={() => setPendingPublishWeek(null)}
        />

        <ConfirmModal
          open={confirmClearNote}
          title="Kosongkan catatan mingguan?"
          description="Anda akan menyimpan catatan kosong yang menimpa catatan sebelumnya di cloud."
          confirmLabel="Ya, Kosongkan"
          cancelLabel="Batal"
          variant="danger"
          icon={Note01Icon}
          busy={savingNote}
          onConfirm={executeSaveNote}
          onCancel={() => setConfirmClearNote(false)}
        />
      </div>
    );
  }

  // OVERVIEW DECK
  const spotData = spotlightWeek ? weekDataMap.get(spotlightWeek.weekKey) : null;
  const spotRate =
    spotData && spotData.tasks.length > 0 ? Math.round((spotData.done / spotData.tasks.length) * 100) : 0;
  const spotIsRunning = spotlightWeek ? isDateInRange(today, spotlightWeek.startDate, spotlightWeek.endDate) : false;

  if (loading && tasks.length === 0 && files.length === 0) {
    return <SharesSkeleton />;
  }

  return (
    <div className="space-y-6">
      {/* Creative Editorial Cycle Header Bento */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.35fr_0.95fr] gap-4">
        {/* Left: Cycle Overview & Daily Tick-Bar Rhythm */}
        <div className="surface-card p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6E7785] dark:text-[#8D97A7] flex items-center gap-1.5 flex-wrap">
                <HugeiconsIcon icon={Share08Icon} size={13} strokeWidth={2} className="text-accent" />
                <span>{isCustomPeriod ? 'Rentang Kustom' : `Siklus Tgl ${cycleStartDay}`} · {cycle.label}</span>
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight mt-1">
                Laporan Mingguan
              </h2>
              <p className="text-xs sm:text-sm text-[#5B6472] dark:text-[#9AA3B2] mt-1">
                {weeks.length} edisi mingguan otomatis dengan galeri visual, catatan, dan ekspor PDF siap kirim.
              </p>

              {/* Period Controls */}
              <div className="flex items-center flex-wrap gap-1.5 mt-3.5">
                {onShiftCycle && (
                  <div className="inline-flex items-center rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-[#F7F8FA] dark:bg-[#10141A] p-0.5">
                    <button
                      type="button"
                      onClick={() => onShiftCycle(-1)}
                      aria-label="Periode sebelumnya"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-lg hover:bg-white dark:hover:bg-[#1C212A] text-[#4B5563] dark:text-[#C5CDD8] cursor-pointer transition-colors"
                    >
                      <HugeiconsIcon icon={ArrowLeft01Icon} size={14} strokeWidth={2} />
                    </button>
                    <span className="px-2.5 text-[11px] font-semibold text-[#374151] dark:text-[#DCE2EA] tabular-nums whitespace-nowrap">
                      {cycle.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onShiftCycle(1)}
                      aria-label="Periode berikutnya"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-lg hover:bg-white dark:hover:bg-[#1C212A] text-[#4B5563] dark:text-[#C5CDD8] cursor-pointer transition-colors"
                    >
                      <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2} />
                    </button>
                  </div>
                )}

                {onOpenPeriodModal && (
                  <button
                    type="button"
                    onClick={onOpenPeriodModal}
                    className="h-8 px-3 inline-flex items-center gap-1.5 rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#191E26] hover:bg-[#F3F5F8] dark:hover:bg-[#222934] text-xs font-semibold text-[#171B22] dark:text-[#EDF0F4] cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={1.9} className="text-accent" />
                    <span>Atur Periode</span>
                  </button>
                )}
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums text-accent leading-none">
                {cycleStats.rate}%
              </p>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-1 tabular-nums">
                {cycleStats.doneTasks}/{cycleStats.totalTasks} tugas selesai
              </p>
            </div>
          </div>

          {/* T-Desk Style Full-Cycle Tick-Bar Strip */}
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#6E7785] dark:text-[#8D97A7] mb-2 tabular-nums">
              <span className="font-medium">Ritme {cycleStats.allDays.length} hari</span>
              <span className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-accent-solid" /> Tuntas
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#98A2B3] dark:bg-[#525E70]" /> Aktif
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#E2E6EC] dark:bg-[#222934]" /> Kosong
                </span>
              </span>
            </div>
            <div className="flex items-end gap-[3px] h-10">
              {cycleStats.allDays.map((d) => (
                <div
                  key={d.date}
                  title={d.label}
                  className={`flex-1 rounded-[3px] transition-colors ${
                    d.state === 'done'
                      ? 'h-full bg-accent-solid'
                      : d.state === 'active'
                        ? 'h-3/5 bg-[#98A2B3] dark:bg-[#525E70]'
                        : 'h-2/5 bg-[#E5E8EE] dark:bg-[#1E242E]'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-4 border-t border-[#EBEEF2] dark:border-[#202631]">
            <div>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Output Desain</p>
              <p className="font-display text-lg font-extrabold tabular-nums mt-0.5">
                {cycleStats.totalFiles}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Total Ukuran</p>
              <p className="font-display text-lg font-extrabold tabular-nums mt-0.5">
                {formatBytes(cycleStats.totalBytes)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Catatan Terisi</p>
              <p className="font-display text-lg font-extrabold tabular-nums mt-0.5">
                {cycleStats.activeNotesCount}/{weeks.length}
              </p>
            </div>
          </div>
        </div>

        {/* Right: Flat High-Contrast Spotlight Week Card */}
        {spotlightWeek && spotData && (
          <div className="rounded-2xl p-5 sm:p-6 bg-[#151921] text-white dark:bg-[#EDF0F4] dark:text-[#11151B] flex flex-col justify-between gap-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] opacity-65 flex items-center gap-1.5">
                  <HugeiconsIcon icon={SparklesIcon} size={13} strokeWidth={2} />
                  {spotIsRunning ? 'Sorotan Minggu Ini' : 'Edisi Paling Produktif'}
                </p>
                <h3 className="font-display text-2xl font-extrabold tracking-tight mt-1">
                  {spotlightWeek.label}
                </h3>
                <p className="text-xs opacity-70 mt-0.5 tabular-nums">
                  {spotlightWeek.rangeLabel} · {spotData.files.length} berkas
                </p>
              </div>
              <div className="text-right shrink-0">
                <span className="font-display text-3xl font-extrabold tabular-nums leading-none">
                  {spotRate}%
                </span>
                <p className="text-[10px] opacity-65 mt-1 tabular-nums">
                  {spotData.done}/{spotData.tasks.length} tuntas
                </p>
              </div>
            </div>

            {spotData.files.length > 0 ? (
              <div className="grid grid-cols-4 gap-2">
                {spotData.files.slice(0, 4).map((f) => (
                  <div key={f.id} className="rounded-lg overflow-hidden h-14 bg-white/10 dark:bg-black/10">
                    <FileThumb
                      file={f}
                      signedUrl={signedUrls[f.thumbName || f.storedName] || signedUrls[f.storedName]}
                      compact
                      className="w-full h-full"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-4 px-3.5 rounded-xl border border-dashed border-white/20 dark:border-black/15 text-xs opacity-75">
                Belum ada file desain pada {spotlightWeek.label}. Mulai unggah dari tab Berkas untuk mengisi galeri laporan.
              </div>
            )}

            <div className="grid grid-cols-[1fr_auto] gap-2">
              <button
                type="button"
                onClick={() => openWeek(spotlightWeek.weekKey, overviewCategory)}
                className="h-10 px-4 rounded-xl bg-white text-[#11151B] dark:bg-[#14181E] dark:text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
              >
                <span>Buka Galeri</span>
                <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2.2} />
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadWeeklyPdf(spotlightWeek)}
                disabled={exportingKey === spotlightWeek.weekKey}
                className="h-10 px-3.5 rounded-xl border border-white/20 dark:border-black/15 hover:bg-white/10 dark:hover:bg-black/5 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={2} />
                <span>{exportingKey === spotlightWeek.weekKey ? '...' : 'PDF'}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Editorial Week Issue Deck */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-baseline gap-2.5">
            <h3 className="font-display text-base font-bold">Arsip Edisi Mingguan</h3>
            <span className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
              {filteredOverviewWeeks.length} dari {weeks.length} minggu
            </span>
          </div>
          {overviewCategoryOptions.length > 1 && (
            <div className="flex items-center gap-2">
              <CustomSelect
                value={overviewCategory}
                onChange={setOverviewCategory}
                options={overviewCategoryOptions}
                prefix="Kategori:"
                size="sm"
                fullWidth={false}
                align="right"
                ariaLabel="Filter kategori pekerjaan mingguan"
              />
              {overviewCategory !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setOverviewCategory('ALL')}
                  className="text-xs font-medium text-accent hover:underline whitespace-nowrap cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          )}
        </div>

        {filteredOverviewWeeks.length === 0 ? (
          <div className="surface-card p-10 text-center space-y-2">
            <p className="text-sm font-semibold">
              Belum ada edisi minggu dengan kategori {overviewCategory}
            </p>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7]">
              Coba pilih kategori lain atau tampilkan semua edisi minggu.
            </p>
            <button
              type="button"
              onClick={() => setOverviewCategory('ALL')}
              className="mt-2 h-8 px-3.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#191E26] text-xs font-semibold hover:bg-[#F3F5F8] dark:hover:bg-[#222934] cursor-pointer"
            >
              Tampilkan semua
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredOverviewWeeks.map((week) => {
            const data = weekDataMap.get(week.weekKey)!;
            const visibleFiles =
              overviewCategory === 'ALL'
                ? data.files
                : data.files.filter((f) => f.category === overviewCategory);
            const rate = data.tasks.length > 0 ? Math.round((data.done / data.tasks.length) * 100) : 0;
            const maxDayScore = Math.max(1, ...data.days.map((d) => d.score));
            const notePreview = getWeekNote(week).trim();
            const isCurrent = isDateInRange(today, week.startDate, week.endDate);
            const isComplete = data.tasks.length > 0 && rate === 100;

            return (
              <article
                key={week.weekKey}
                className="surface-card p-4 sm:p-5 flex flex-col gap-4 hover:border-[#C5CDD9] dark:hover:border-[#3A4557] transition-colors group"
              >
                {/* Clickable Artwork Cover Collage */}
                <button
                  type="button"
                  onClick={() => openWeek(week.weekKey, overviewCategory)}
                  className="w-full text-left cursor-pointer focus-visible:outline-offset-2 rounded-xl"
                >
                  {renderCollage(week, visibleFiles)}
                </button>

                {/* Issue Meta Row */}
                <button
                  type="button"
                  onClick={() => openWeek(week.weekKey, overviewCategory)}
                  className="w-full text-left flex items-start justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="font-display text-2xl font-extrabold leading-none text-[#171B22] dark:text-[#EDF0F4] tabular-nums shrink-0 mt-0.5">
                      {String(week.index).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-display text-base font-bold leading-tight">{week.label}</h4>
                        {isCurrent ? (
                          <span className="text-[10.5px] font-semibold text-accent bg-accent-soft px-1.5 py-0.5 rounded">
                            Berjalan
                          </span>
                        ) : isComplete ? (
                          <span className="text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded">
                            Selesai
                          </span>
                        ) : null}
                        {(() => {
                          const share = sharesByWeek[week.weekKey];
                          if (!share) return null;
                          const m = REVIEW_STATUS_META[share.status];
                          return (
                            <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ${m.cls}`}>
                              <HugeiconsIcon
                                icon={
                                  share.status === 'approved'
                                    ? CheckmarkCircle02Icon
                                    : share.status === 'revision'
                                      ? AlertCircleIcon
                                      : Link01Icon
                                }
                                size={10}
                                strokeWidth={2.2}
                              />
                              {m.label}
                              {share.feedback.length > 0 ? ` (${share.feedback.length})` : ''}
                            </span>
                          );
                        })()}
                      </div>
                      <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums truncate">
                        {week.rangeLabel} · {week.days} hari{week.isAdjusted ? ' (akhir siklus)' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-display text-xl font-extrabold tabular-nums leading-none">
                      {rate}%
                    </p>
                    <p className="text-[10.5px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums">
                      {data.done}/{data.tasks.length}
                    </p>
                  </div>
                </button>

                {/* Mini 7-Day Rhythm Strip */}
                <div className="flex items-end gap-1.5 h-8 pt-1">
                  {data.days.map((d) => {
                    const pct = d.score > 0 ? Math.max(28, Math.round((d.score / maxDayScore) * 100)) : 14;
                    return (
                      <div
                        key={d.date}
                        title={`${d.dayShort} ${d.dayNum}: ${d.tasksDone}/${d.tasksTotal} tugas · ${d.filesCount} berkas`}
                        className={`flex-1 rounded-[4px] ${
                          d.tasksDone > 0
                            ? 'bg-accent-solid'
                            : d.score > 0
                              ? 'bg-[#98A2B3] dark:bg-[#525E70]'
                              : 'bg-[#EBEEF3] dark:bg-[#1E242E]'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    );
                  })}
                </div>

                {/* Note Preview */}
                {notePreview ? (
                  <div className="px-3 py-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#ECEFF3] dark:border-[#1E242E] flex items-start gap-2">
                    <HugeiconsIcon icon={File02Icon} size={14} strokeWidth={1.85} className="shrink-0 mt-0.5 text-accent" />
                    <p className="text-xs text-[#4B5563] dark:text-[#B5BECA] line-clamp-2 leading-relaxed">
                      {notePreview}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-[#8892A0] dark:text-[#6E7785]">
                    {data.files.length} berkas · Fokus: {data.topCategory}
                  </p>
                )}

                {/* Quick Footer Actions */}
                <div className="pt-3 border-t border-[#EBEEF2] dark:border-[#202631] flex items-center justify-between gap-2 mt-auto">
                  <button
                    type="button"
                    onClick={() => openWeek(week.weekKey, overviewCategory)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#171B22] dark:text-[#EDF0F4] hover:text-accent transition-colors cursor-pointer"
                  >
                    <span>Buka Detail</span>
                    <HugeiconsIcon icon={ArrowRight01Icon} size={14} strokeWidth={2.2} />
                  </button>

                  <div className="flex items-center gap-1.5">
                    {data.files.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadWeeklyZip(week)}
                        disabled={zippingKey === week.weekKey}
                        aria-label={`Unduh ZIP ${week.label}`}
                        title="Unduh semua berkas sebagai ZIP"
                        className="h-8 px-2.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] text-[#4B5563] dark:text-[#C5CDD8] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] inline-flex items-center gap-1 text-[11px] font-medium disabled:opacity-50 cursor-pointer transition-colors"
                      >
                        <HugeiconsIcon icon={Archive02Icon} size={13} strokeWidth={1.9} />
                        <span>{zippingKey === week.weekKey ? '...' : 'ZIP'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyWeeklyWa(week)}
                      aria-label={`Salin laporan WA ${week.label}`}
                      title="Salin teks WhatsApp"
                      className="h-8 px-2.5 rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] text-[#4B5563] dark:text-[#C5CDD8] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors"
                    >
                      <HugeiconsIcon icon={Copy01Icon} size={13} strokeWidth={1.9} />
                      <span>WA</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadWeeklyPdf(week)}
                      disabled={exportingKey === week.weekKey}
                      aria-label={`Unduh PDF ${week.label}`}
                      title="Unduh PDF Galeri"
                      className="h-8 px-2.5 rounded-lg btn-accent disabled:opacity-60 inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer transition-opacity"
                    >
                      <HugeiconsIcon icon={Download04Icon} size={13} strokeWidth={2} />
                      <span>{exportingKey === week.weekKey ? '...' : 'PDF'}</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        )}
      </section>

      {pdfTemplateNode}
    </div>
  );
}
