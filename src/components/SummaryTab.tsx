import { useMemo, useRef, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Calendar03Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Clock01Icon,
  Copy01Icon,
  Download04Icon,
  PlusSignIcon,
  Search01Icon,
  Upload04Icon,
} from '@hugeicons/core-free-icons';
import type { CyclePeriod, DesignFile, TabKey, TaskItem } from '../types';
import {
  buildCategoryDistribution,
  buildDailyTrendSeries,
  buildDailyWhatsAppReport,
  formatDateLong,
  formatDateShort,
  formatDayMonth,
  formatIsoDate,
  isDateInRange,
  shiftCycleAnchor,
  shiftIsoDate,
  todayIso,
} from '../lib/cycle';
import { PRIORITY_LABELS, STATUS_LABELS, formatBytes } from '../lib/validation';
import { exportElementToPdf } from '../lib/pdf';
import { getAccentChartColor, type AccentPreset, type DensityMode } from '../lib/appearance';
import { CustomSelect } from './CustomSelect';
import { SummarySkeleton } from './AppSkeletons';

interface SummaryTabProps {
  loading?: boolean;
  workspaceName: string;
  displayName: string;
  selectedDate: string;
  onChangeDate: (date: string) => void;
  onNavigateTab: (tab: TabKey) => void;
  onOpenQuickJump: () => void;
  onCycleStatus: (task: TaskItem) => Promise<void>;
  cycle: CyclePeriod;
  cycleStartDay: number;
  isCustomPeriod?: boolean;
  onOpenPeriodModal?: () => void;
  onShiftCycle?: (deltaMonths: number) => void;
  monthlyTarget: number;
  categories: string[];
  tasks: TaskItem[];
  files: DesignFile[];
  darkMode: boolean;
  accent: AccentPreset;
  density: DensityMode;
  onToast: (message: string) => void;
}

export function SummaryTab({
  loading = false,
  workspaceName,
  displayName,
  selectedDate,
  onChangeDate,
  onNavigateTab,
  onOpenQuickJump,
  onCycleStatus,
  cycle,
  cycleStartDay,
  isCustomPeriod,
  onOpenPeriodModal,
  onShiftCycle,
  monthlyTarget,
  categories,
  tasks,
  files,
  darkMode,
  accent,
  density,
  onToast,
}: SummaryTabProps) {
  const pdfRef = useRef<HTMLDivElement | null>(null);
  const [chartMode, setChartMode] = useState<'status' | 'area' | 'bar' | 'cumulative'>('status');
  const [scheduleCat, setScheduleCat] = useState<string>('all');
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const dayTasks = useMemo(
    () => tasks.filter((t) => t.date === selectedDate),
    [tasks, selectedDate]
  );

  const dayFiles = useMemo(
    () => files.filter((f) => f.date === selectedDate),
    [files, selectedDate]
  );

  const cycleTasks = useMemo(
    () => tasks.filter((t) => isDateInRange(t.date, cycle.startDate, cycle.endDate)),
    [tasks, cycle]
  );

  const cycleFiles = useMemo(
    () => files.filter((f) => isDateInRange(f.date, cycle.startDate, cycle.endDate)),
    [files, cycle]
  );

  const metrics = useMemo(() => {
    const dayDone = dayTasks.filter((t) => t.status === 'done').length;
    const dayRate = dayTasks.length > 0 ? Math.round((dayDone / dayTasks.length) * 100) : 0;

    const cycleDone = cycleTasks.filter((t) => t.status === 'done').length;
    const cycleInProgress = cycleTasks.filter((t) => t.status === 'in_progress').length;
    const cycleTodo = cycleTasks.filter((t) => t.status === 'todo').length;
    const cycleHighPending = cycleTasks.filter((t) => t.status !== 'done' && t.priority === 'high').length;
    const remaining = Math.max(0, monthlyTarget - cycleDone);
    const kpiPct = monthlyTarget > 0 ? Math.min(100, Math.round((cycleDone / monthlyTarget) * 100)) : 0;

    const activeDaySet = new Set<string>();
    for (const t of cycleTasks) activeDaySet.add(t.date);
    for (const f of cycleFiles) activeDaySet.add(f.date);
    const activeDays = activeDaySet.size;
    const avgPerActiveDay = activeDays > 0 ? (cycleDone / activeDays).toFixed(1) : '0.0';

    const totalUploadMs = cycleFiles.reduce((s, f) => s + (f.uploadMs || 0), 0);
    const totalBytes = cycleFiles.reduce((s, f) => s + (f.sizeBytes || 0), 0);
    const avgUploadSec = cycleFiles.length > 0 ? (totalUploadMs / cycleFiles.length / 1000).toFixed(2) : '0.00';

    return {
      dayDone,
      dayTotal: dayTasks.length,
      dayRate,
      cycleDone,
      cycleInProgress,
      cycleTodo,
      cycleHighPending,
      cycleTotal: cycleTasks.length,
      remaining,
      kpiPct,
      activeDays,
      avgPerActiveDay,
      fileCount: cycleFiles.length,
      fileBytes: totalBytes,
      avgUploadSec,
    };
  }, [dayTasks, cycleTasks, cycleFiles, monthlyTarget]);

  // 4-column Schedule timeline inspired by T-Desk reference
  const scheduleDays = useMemo(() => {
    const start = parseISO(selectedDate);
    return Array.from({ length: 4 }, (_, idx) => {
      const d = addDays(start, idx);
      const iso = formatIsoDate(d);
      const dayItems = tasks
        .filter((t) => t.date === iso)
        .filter((t) => (scheduleCat === 'all' ? true : t.category === scheduleCat))
        .sort((a, b) => (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99'));
      return {
        iso,
        dayNum: format(d, 'd'),
        dayName: format(d, 'EEEE', { locale: idLocale }),
        tasks: dayItems,
      };
    });
  }, [selectedDate, tasks, scheduleCat]);

  const scheduleRangeLabel = `${formatDayMonth(scheduleDays[0].iso)} – ${formatDayMonth(scheduleDays[3].iso)}`;

  const workloadGroups = useMemo(() => {
    const total =
      metrics.cycleInProgress + metrics.cycleTodo + metrics.cycleDone + metrics.cycleHighPending;
    const scaleBars = (count: number) => {
      if (count <= 0) return 0;
      if (total <= 38) return Math.max(2, count);
      return Math.max(2, Math.round((count / total) * 38));
    };
    return [
      { key: 'in_progress', label: 'Berproses', count: metrics.cycleInProgress, bars: scaleBars(metrics.cycleInProgress), color: '#3B82F6' },
      { key: 'todo', label: 'Belum', count: metrics.cycleTodo, bars: scaleBars(metrics.cycleTodo), color: '#F59E0B' },
      { key: 'done', label: 'Selesai', count: metrics.cycleDone, bars: scaleBars(metrics.cycleDone), color: '#10B981' },
      { key: 'high', label: 'Prioritas', count: metrics.cycleHighPending, bars: scaleBars(metrics.cycleHighPending), color: '#EF4444' },
    ];
  }, [metrics]);

  const trendSeries = useMemo(
    () => buildDailyTrendSeries(cycle, tasks, files),
    [cycle, tasks, files]
  );

  const categoryData = useMemo(
    () => buildCategoryDistribution(cycleTasks),
    [cycleTasks]
  );

  const scheduleCatOptions = useMemo(
    () => [
      { value: 'all', label: 'Semua kategori' },
      ...categories.map((cat) => ({ value: cat, label: cat })),
    ],
    [categories]
  );

  const handleCopyWhatsApp = async () => {
    const text = buildDailyWhatsAppReport({
      workspaceName,
      dateStr: selectedDate,
      tasks: dayTasks,
      files: dayFiles,
      monthlyDone: metrics.cycleDone,
      monthlyTarget,
    });
    try {
      await navigator.clipboard.writeText(text);
      onToast('Format laporan harian disalin untuk WhatsApp.');
    } catch {
      onToast('Gagal menyalin otomatis. Silakan coba lagi.');
    }
  };

  const handleExportPdf = async () => {
    if (!pdfRef.current || exporting) return;
    setExporting(true);
    try {
      await exportElementToPdf(pdfRef.current, `dhims-rekap-harian-${selectedDate}.pdf`);
      onToast('PDF rekap harian berhasil diunduh.');
    } catch {
      onToast('Gagal membuat PDF rekap harian.');
    } finally {
      setExporting(false);
    }
  };

  const axisColor = darkMode ? '#8D97A7' : '#6E7785';
  const gridColor = darkMode ? '#232A34' : '#E6EAF0';
  const accentColor = getAccentChartColor(accent, darkMode);
  const secondaryChartColor = darkMode ? '#64748B' : '#94A3B8';
  const padCard = density === 'compact' ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5 md:p-6';

  const ringRadius = 21;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (metrics.kpiPct / 100) * ringCirc;

  const firstName = displayName.split(/\s+/)[0] || displayName;
  const totalStatusForPdf = Math.max(1, metrics.cycleInProgress + metrics.cycleTodo + metrics.cycleDone);

  if (loading && tasks.length === 0 && files.length === 0) {
    return <SummarySkeleton />;
  }

  return (
    <div className={density === 'compact' ? 'space-y-4' : 'space-y-6'}>
      {/* Crisp T-Desk Dashboard Top Row */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl md:text-[28px] font-bold tracking-tight">
            Dashboard
          </h2>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums">
            Halo, {firstName} · Siklus {cycle.label} · {formatDateShort(selectedDate)}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          <button
            type="button"
            onClick={onOpenQuickJump}
            className="h-10 sm:h-9 w-full sm:w-52 px-3 inline-flex items-center gap-2 text-xs text-[#6E7785] dark:text-[#8D97A7] rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:border-[#CFD5DF] dark:hover:border-[#3A4556] transition-colors cursor-pointer"
          >
            <HugeiconsIcon icon={Search01Icon} size={14} strokeWidth={1.85} className="shrink-0" />
            <span className="truncate">Cari tugas atau berkas...</span>
          </button>

          <div className="grid grid-cols-3 sm:flex sm:items-center gap-2">
            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className="h-10 sm:h-9 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] whitespace-nowrap cursor-pointer"
            >
              <HugeiconsIcon icon={Copy01Icon} size={14} strokeWidth={1.85} className="shrink-0" />
              <span className="sm:hidden">WA</span>
              <span className="hidden sm:inline">Salin WA</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exporting}
              className="h-10 sm:h-9 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <HugeiconsIcon icon={Download04Icon} size={14} strokeWidth={1.85} className="shrink-0" />
              <span className="sm:hidden">{exporting ? '...' : 'PDF'}</span>
              <span className="hidden sm:inline">{exporting ? 'Mencetak...' : 'Unduh PDF'}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('tasks')}
              className="h-10 sm:h-9 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 text-xs font-semibold btn-accent rounded-xl whitespace-nowrap cursor-pointer shadow-xs"
            >
              <HugeiconsIcon icon={PlusSignIcon} size={14} strokeWidth={2} className="shrink-0" />
              <span className="sm:hidden">Tugas</span>
              <span className="hidden sm:inline">Tugas Baru</span>
            </button>
          </div>
        </div>
      </section>

      {/* Signature 2-Column Hero Row: Workload by Status + KPI Target Focus */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Workload by Status vertical barcode chart + switcher */}
        <div className={`lg:col-span-8 surface-card ${padCard} flex flex-col justify-between`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="font-display text-base font-semibold">Beban Kerja per Status</h3>
              <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] tabular-nums">
                {metrics.cycleTotal} tugas pada siklus {cycle.label}
              </p>
            </div>

            <div className="grid grid-cols-4 sm:flex items-center gap-1 p-1 bg-[#F1F3F6] dark:bg-[#1C212A] rounded-xl w-full sm:w-auto">
              {(
                [
                  { key: 'status', label: 'Status' },
                  { key: 'area', label: 'Tren' },
                  { key: 'bar', label: 'Batang' },
                  { key: 'cumulative', label: 'Kumulatif' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setChartMode(opt.key)}
                  className={`px-2 sm:px-2.5 py-1.5 sm:py-1 text-[11px] sm:text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap transition-colors text-center ${
                    chartMode === opt.key
                      ? 'bg-white dark:bg-[#2A3240] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#5B6472] dark:text-[#9AA3B2]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {chartMode === 'status' ? (
            <div className="flex-1 flex flex-col justify-end">
              {metrics.cycleTotal === 0 ? (
                <div className="h-36 flex items-center justify-center text-sm text-[#6E7785] dark:text-[#8D97A7]">
                  Belum ada tugas pada siklus ini. Tambahkan tugas pertama Anda untuk melihat distribusi beban kerja.
                </div>
              ) : (
                <>
                  <div className="flex items-end gap-3 overflow-x-auto pb-2 pt-2">
                    {workloadGroups.map((group) => (
                      <div key={group.key} className="flex flex-col shrink-0">
                        <div className="flex items-center gap-1.5 mb-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: group.color }}
                          />
                          <span className="text-[11px] font-medium text-[#4B5563] dark:text-[#C5CDD8] tabular-nums whitespace-nowrap">
                            {group.count} Tugas
                          </span>
                        </div>
                        <div className="flex items-end gap-[5px] h-20 pl-1 border-l border-[#E2E6EC] dark:border-[#2A3340]">
                          {group.bars === 0 ? (
                            <div className="w-[6px] h-2 rounded-full bg-[#E5E8EE] dark:bg-[#232A34]" />
                          ) : (
                            Array.from({ length: group.bars }, (_, idx) => (
                              <span
                                key={idx}
                                className="w-[6px] rounded-full transition-all duration-200"
                                style={{
                                  backgroundColor: group.color,
                                  height: `${idx === group.bars - 1 && group.count > 1 ? 76 : 64}px`,
                                  opacity: 0.78 + (idx % 3) * 0.08,
                                }}
                              />
                            ))
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 pt-4 border-t border-[#EBEEF2] dark:border-[#1F2630] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#5B6472] dark:text-[#9AA3B2]">
                    {workloadGroups.map((g) => (
                      <span key={g.key} className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: g.color }}
                        />
                        {g.label}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'bar' ? (
                  <BarChart data={trendSeries} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="dayLabel"
                      tick={{ fill: axisColor, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: axisColor, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: darkMode ? '#14181E' : '#FFFFFF',
                        border: `1px solid ${gridColor}`,
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                      labelFormatter={(_, payload) => {
                        const row = payload?.[0]?.payload;
                        return row?.date ? formatDateShort(row.date) : '';
                      }}
                    />
                    <Bar dataKey="selesai" name="Tugas selesai" fill={accentColor} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="berkas" name="Berkas diunggah" fill={secondaryChartColor} radius={[4, 4, 0, 0]} />
                  </BarChart>
                ) : (
                  <AreaChart data={trendSeries} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dhimsTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={accentColor} stopOpacity={0.22} />
                        <stop offset="95%" stopColor={accentColor} stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="dayLabel"
                      tick={{ fill: axisColor, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: axisColor, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: darkMode ? '#14181E' : '#FFFFFF',
                        border: `1px solid ${gridColor}`,
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                      labelFormatter={(_, payload) => {
                        const row = payload?.[0]?.payload;
                        return row?.date ? formatDateShort(row.date) : '';
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey={chartMode === 'area' ? 'selesai' : 'kumulatif'}
                      name={chartMode === 'area' ? 'Tugas selesai' : 'Kumulatif selesai'}
                      stroke={accentColor}
                      strokeWidth={2}
                      fill="url(#dhimsTrendFill)"
                    />
                    {chartMode === 'area' && (
                      <Area
                        type="monotone"
                        dataKey="berkas"
                        name="Berkas diunggah"
                        stroke={secondaryChartColor}
                        strokeWidth={1.5}
                        fillOpacity={0}
                      />
                    )}
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: KPI Target & Archive Focus Card */}
        <div className={`lg:col-span-4 surface-card ${padCard} flex flex-col justify-between gap-4`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-semibold">Target KPI Siklus</h3>
            <div className="flex items-center gap-1">
              {onOpenPeriodModal && (
                <button
                  type="button"
                  onClick={onOpenPeriodModal}
                  className="h-7 px-2 inline-flex items-center justify-center rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] text-[11px] font-medium whitespace-nowrap cursor-pointer"
                >
                  {isCustomPeriod ? 'Kustom' : 'Periode'}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onShiftCycle
                    ? onShiftCycle(-1)
                    : onChangeDate(shiftCycleAnchor(selectedDate, cycleStartDay, -1))
                }
                aria-label="Siklus sebelumnya"
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={ChevronLeftIcon} size={14} strokeWidth={1.85} />
              </button>
              <button
                type="button"
                onClick={() =>
                  onShiftCycle
                    ? onShiftCycle(1)
                    : onChangeDate(shiftCycleAnchor(selectedDate, cycleStartDay, 1))
                }
                aria-label="Siklus berikutnya"
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-[#E5E8EE] dark:border-[#262E3A] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={ChevronRightIcon} size={14} strokeWidth={1.85} />
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#EBEEF2] dark:border-[#232A34] flex items-center justify-between gap-3">
            <div>
              <p className="font-mono text-2xl font-bold tabular-nums">
                {metrics.cycleDone}
                <span className="text-sm font-normal text-[#6E7785] dark:text-[#8D97A7]">
                  /{monthlyTarget}
                </span>
              </p>
              <p className="text-xs text-[#5B6472] dark:text-[#9AA3B2] mt-0.5 tabular-nums">
                {metrics.remaining === 0 ? 'Target tercapai' : `Sisa ${metrics.remaining} tugas`}
              </p>
            </div>

            <div className="relative w-14 h-14 shrink-0">
              <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                <circle cx="28" cy="28" r={ringRadius} fill="none" stroke={gridColor} strokeWidth="5" />
                <circle
                  cx="28"
                  cy="28"
                  r={ringRadius}
                  fill="none"
                  stroke={accentColor}
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-mono text-[11px] font-semibold tabular-nums">
                {metrics.kpiPct}%
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
            <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#EBEEF2] dark:border-[#232A34]">
              <p className="text-[#6E7785] dark:text-[#8D97A7]">Hari aktif</p>
              <p className="font-mono text-base font-semibold mt-0.5">
                {metrics.activeDays}/{cycle.totalDays}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#10141A] border border-[#EBEEF2] dark:border-[#232A34]">
              <p className="text-[#6E7785] dark:text-[#8D97A7]">Output berkas</p>
              <p className="font-mono text-base font-semibold mt-0.5">{metrics.fileCount}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('files')}
            className="w-full h-10 inline-flex items-center justify-center gap-2 text-xs font-semibold btn-accent rounded-xl cursor-pointer transition-colors"
          >
            <HugeiconsIcon icon={Upload04Icon} size={14} strokeWidth={1.85} />
            Unggah Hasil Desain
          </button>
        </div>
      </section>

      {/* Signature 4-Day Schedule Timeline (T-Desk inspired) */}
      <section className={`surface-card ${padCard}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#EBEEF2] dark:border-[#1F2630] mb-4">
          <div>
            <h3 className="font-display text-base font-semibold">Jadwal Tugas</h3>
            <p className="text-xs text-[#6E7785] dark:text-[#8D97A7]">
              Klik kartu tugas untuk menyorot atau mengubah status dengan cepat.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            <div className="inline-flex items-center justify-between h-9 w-full sm:w-auto rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] overflow-hidden">
              <button
                type="button"
                onClick={() => onChangeDate(shiftIsoDate(selectedDate, -1))}
                aria-label="Mundur satu hari"
                className="w-9 h-full inline-flex items-center justify-center hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={ChevronLeftIcon} size={14} strokeWidth={1.85} />
              </button>
              <span className="px-2.5 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={1.85} className="text-[#6E7785]" />
                {scheduleRangeLabel}
              </span>
              <button
                type="button"
                onClick={() => onChangeDate(shiftIsoDate(selectedDate, 1))}
                aria-label="Maju satu hari"
                className="w-9 h-full inline-flex items-center justify-center hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={ChevronRightIcon} size={14} strokeWidth={1.85} />
              </button>
            </div>

            <div className="w-full sm:w-auto">
              <CustomSelect
                value={scheduleCat}
                onChange={setScheduleCat}
                options={scheduleCatOptions}
                size="sm"
                align="right"
                ariaLabel="Filter kategori jadwal"
              />
            </div>
          </div>
        </div>

        <p className="text-[11px] text-[#8892A0] mb-2 sm:hidden">
          Geser ke samping untuk melihat hari berikutnya
        </p>
        <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-1 no-scrollbar sm:grid sm:grid-cols-2 xl:grid-cols-4 sm:overflow-visible sm:pb-0 sm:gap-3.5">
          {scheduleDays.map((day) => {
            const isSelectedDay = day.iso === selectedDate;
            return (
              <div
                key={day.iso}
                className="w-[82vw] max-w-[290px] shrink-0 snap-start sm:w-auto sm:max-w-none rounded-xl p-2.5 bg-[#F8F9FB] dark:bg-[#10141A] border border-[#EBEEF2] dark:border-[#1F2630] flex flex-col min-h-[180px] sm:min-h-[210px]"
              >
                <button
                  type="button"
                  onClick={() => onChangeDate(day.iso)}
                  className="px-2 pb-2.5 mb-2 border-b border-[#E5E8EE] dark:border-[#232A34] flex items-baseline justify-between cursor-pointer"
                >
                  <span className={`font-display text-sm font-semibold capitalize ${isSelectedDay ? 'text-accent' : ''}`}>
                    {day.dayNum} {day.dayName}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#6E7785] dark:text-[#8D97A7]">
                    {day.tasks.length}
                  </span>
                </button>

                {day.tasks.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-[#8892A0] px-2 text-center">
                    Tidak ada jadwal
                  </div>
                ) : (
                  <div className="space-y-2.5 flex-1">
                    {day.tasks.map((task) => {
                      const isSpot = focusedTaskId === task.id;
                      const statusColor =
                        task.status === 'done'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : task.status === 'in_progress'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-[#6E7785] dark:text-[#9AA3B2]';
                      return (
                        <div
                          key={task.id}
                          onClick={() => setFocusedTaskId(isSpot ? null : task.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setFocusedTaskId(isSpot ? null : task.id);
                            }
                          }}
                          className={`rounded-xl p-3.5 transition-all cursor-pointer border ${
                            isSpot
                              ? 'bg-[#171B22] text-white border-[#171B22] shadow-[0_14px_30px_rgba(15,23,42,0.28)]'
                              : 'bg-white dark:bg-[#161B22] border-[#E8ECF2] dark:border-[#262E3A] hover:border-[#CFD5DF] dark:hover:border-[#3A4556]'
                          }`}
                        >
                          <p className={`text-[11px] mb-1 ${isSpot ? 'text-white/70' : 'text-[#6E7785] dark:text-[#8D97A7]'}`}>
                            {task.category} · {PRIORITY_LABELS[task.priority]}
                          </p>
                          <p
                            className={`text-sm font-semibold leading-snug ${
                              !isSpot && task.status === 'done' ? 'line-through opacity-60' : ''
                            }`}
                          >
                            {task.title}
                          </p>
                          {task.dueTime && (
                            <p
                              className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-mono tabular-nums ${
                                isSpot ? 'text-white/75' : 'text-[#6E7785] dark:text-[#8D97A7]'
                              }`}
                            >
                              <HugeiconsIcon icon={Clock01Icon} size={12} strokeWidth={1.85} />
                              {task.dueTime}
                            </p>
                          )}

                          <div className="mt-3 pt-2 border-t border-black/5 dark:border-white/10 flex items-center justify-between gap-2">
                            <span className={`text-[11px] font-semibold ${isSpot ? 'text-white/90' : statusColor}`}>
                              {STATUS_LABELS[task.status]}
                            </span>
                            {isSpot && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onCycleStatus(task);
                                }}
                                className="px-2.5 py-1 text-[11px] font-semibold rounded-lg btn-accent cursor-pointer"
                              >
                                Ubah status
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Bottom Analytics Row: Activity Heatmap + Category Progress Bars */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={`lg:col-span-7 surface-card ${padCard}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-display text-sm font-semibold">Peta Aktivitas Siklus</h3>
              <p className="text-xs text-[#6E7785] dark:text-[#8D97A7]">
                Klik tanggal untuk memfokuskan jadwal dan laporan harian.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
              <span>Kosong</span>
              <span className="w-3 h-3 rounded-sm bg-[#EBEEF2] dark:bg-[#1C212A]" />
              <span className="w-3 h-3 rounded-sm opacity-40 bg-accent-solid" />
              <span className="w-3 h-3 rounded-sm opacity-70 bg-accent-solid" />
              <span className="w-3 h-3 rounded-sm bg-accent-solid" />
              <span>Tinggi</span>
            </div>
          </div>
          <div className="grid grid-cols-7 sm:flex sm:flex-wrap gap-1.5">
            {trendSeries.map((day) => {
              const score = day.selesai + day.berkas;
              const isSelected = day.date === selectedDate;
              const isTodayCell = day.date === todayIso();
              let opacityClass = '';
              let bgClass = 'bg-[#EBEEF2] dark:bg-[#1C212A] text-[#5B6472] dark:text-[#8D97A7]';
              if (score >= 4) {
                bgClass = 'bg-accent-solid text-white dark:text-[#0B1418] font-semibold';
              } else if (score >= 2) {
                bgClass = 'bg-accent-solid text-white dark:text-[#0B1418]';
                opacityClass = 'opacity-70';
              } else if (score >= 1) {
                bgClass = 'bg-accent-solid text-white dark:text-[#0B1418]';
                opacityClass = 'opacity-40';
              }

              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => onChangeDate(day.date)}
                  title={`${formatDateShort(day.date)}: ${day.selesai} selesai, ${day.berkas} berkas`}
                  className={`aspect-square sm:w-8 sm:h-8 rounded-lg text-[11px] font-mono tabular-nums flex items-center justify-center transition-transform hover:scale-105 cursor-pointer ${bgClass} ${opacityClass} ${
                    isSelected
                      ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#14181E] ring-[#11151B] dark:ring-white'
                      : isTodayCell
                        ? 'border border-[#11151B]/40 dark:border-white/50'
                        : ''
                  }`}
                >
                  {day.dayLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className={`lg:col-span-5 surface-card ${padCard}`}>
          <h3 className="font-display text-sm font-semibold">Distribusi Kategori</h3>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mb-4">
            Rasio tuntas terhadap total tugas per kategori
          </p>

          {categoryData.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#6E7785] dark:text-[#8D97A7]">
              Belum ada tugas pada siklus ini.
            </div>
          ) : (
            <div className="space-y-3">
              {categoryData.slice(0, 6).map((cat) => {
                const pct = cat.count > 0 ? Math.round((cat.done / cat.count) * 100) : 0;
                return (
                  <div key={cat.category}>
                    <div className="flex items-baseline justify-between text-xs mb-1">
                      <span className="font-medium truncate pr-2">{cat.category}</span>
                      <span className="font-mono tabular-nums text-[#6E7785] dark:text-[#8D97A7] whitespace-nowrap shrink-0">
                        {cat.done}/{cat.count} · {pct}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#EBEEF2] dark:bg-[#1C212A] overflow-hidden">
                      <div
                        className="h-full bg-accent-solid transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Pure hex-safe editorial A4 Daily PDF Template (NO Tailwind oklch colors inside) */}
      <div
        style={{ position: 'fixed', left: '-10000px', top: 0, width: '720px', pointerEvents: 'none' }}
        aria-hidden="true"
      >
        <div
          ref={pdfRef}
          className="pdf-sheet"
          style={{ width: '720px', backgroundColor: '#ffffff', color: '#11151b', padding: '28px 32px' }}
        >
          {/* Editorial Header */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              paddingBottom: '18px',
              borderBottom: `2px solid ${accentColor}`,
              marginBottom: '20px',
            }}
          >
            <div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: accentColor, letterSpacing: '-0.02em' }}>
                .dhims
              </div>
              <div style={{ fontSize: '21px', fontWeight: 700, color: '#11151b', marginTop: '4px' }}>
                Laporan Harian — {workspaceName}
              </div>
              <div style={{ fontSize: '12px', color: '#5b6472', marginTop: '2px', textTransform: 'capitalize' }}>
                {formatDateLong(selectedDate)} · Disusun oleh {displayName}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '10px', color: '#6e7785', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Siklus Aktif
              </div>
              <div style={{ fontSize: '13px', fontWeight: 700, color: '#11151b', marginTop: '2px' }}>
                {cycle.label}
              </div>
              <div style={{ fontSize: '10px', color: '#6e7785', marginTop: '2px' }}>
                {formatDateShort(cycle.startDate)} – {formatDateShort(cycle.endDate)}
              </div>
            </div>
          </div>

          {/* 4-column flat KPI summary */}
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '8px 0', margin: '0 -8px 20px -8px' }}>
            <tbody>
              <tr>
                {[
                  { label: 'Penyelesaian Hari Ini', val: `${metrics.dayRate}%`, sub: `${metrics.dayDone} dari ${metrics.dayTotal} tugas` },
                  { label: 'Progres KPI Siklus', val: `${metrics.cycleDone}/${monthlyTarget}`, sub: `${metrics.kpiPct}% tercapai` },
                  { label: 'Hari Aktif Siklus', val: `${metrics.activeDays} hari`, sub: `Rata-rata ${metrics.avgPerActiveDay}/hari` },
                  { label: 'Output Berkas', val: `${dayFiles.length} file`, sub: `Siklus: ${metrics.fileCount} file` },
                ].map((box) => (
                  <td
                    key={box.label}
                    style={{
                      width: '25%',
                      padding: '12px 14px',
                      backgroundColor: '#f8f9fb',
                      border: '1px solid #e5e8ee',
                      borderRadius: '8px',
                      verticalAlign: 'top',
                    }}
                  >
                    <div style={{ fontSize: '10px', color: '#6e7785', fontWeight: 600 }}>{box.label}</div>
                    <div style={{ fontSize: '19px', fontWeight: 700, color: '#11151b', marginTop: '4px' }}>{box.val}</div>
                    <div style={{ fontSize: '10px', color: '#5b6472', marginTop: '2px' }}>{box.sub}</div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>

          {/* Proportional status bar */}
          <div style={{ marginBottom: '22px', padding: '12px 14px', border: '1px solid #e5e8ee', borderRadius: '8px' }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: '#11151b', marginBottom: '8px' }}>
              Distribusi Status Tugas Siklus
            </div>
            <div style={{ display: 'flex', height: '10px', borderRadius: '5px', overflow: 'hidden', backgroundColor: '#ebedf2' }}>
              <div style={{ width: `${(metrics.cycleDone / totalStatusForPdf) * 100}%`, backgroundColor: '#10b981' }} />
              <div style={{ width: `${(metrics.cycleInProgress / totalStatusForPdf) * 100}%`, backgroundColor: '#3b82f6' }} />
              <div style={{ width: `${(metrics.cycleTodo / totalStatusForPdf) * 100}%`, backgroundColor: '#f59e0b' }} />
            </div>
            <div style={{ marginTop: '8px', fontSize: '10px', color: '#4b5563' }}>
              Selesai: <strong>{metrics.cycleDone}</strong> &nbsp;·&nbsp; Berproses: <strong>{metrics.cycleInProgress}</strong> &nbsp;·&nbsp; Belum: <strong>{metrics.cycleTodo}</strong>
            </div>
          </div>

          {/* Daily task table */}
          <div style={{ fontSize: '12px', fontWeight: 700, color: '#11151b', marginBottom: '8px' }}>
            Daftar Tugas Harian ({dayTasks.length})
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px', marginBottom: '22px' }}>
            <thead>
              <tr style={{ backgroundColor: '#f1f3f6' }}>
                <th style={{ padding: '8px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151', width: '32px' }}>No</th>
                <th style={{ padding: '8px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151' }}>Nama Tugas</th>
                <th style={{ padding: '8px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151', width: '110px' }}>Kategori</th>
                <th style={{ padding: '8px', textAlign: 'left', borderBottom: '1px solid #d1d5db', color: '#374151', width: '78px' }}>Prioritas</th>
                <th style={{ padding: '8px', textAlign: 'right', borderBottom: '1px solid #d1d5db', color: '#374151', width: '82px' }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {dayTasks.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: '14px 8px', color: '#6e7785', textAlign: 'center', borderBottom: '1px solid #ebedf2' }}>
                    Tidak ada tugas tercatat pada tanggal ini.
                  </td>
                </tr>
              ) : (
                dayTasks.map((t, idx) => {
                  const statusBg =
                    t.status === 'done' ? '#ecfdf5' : t.status === 'in_progress' ? '#fffbeb' : '#f3f4f6';
                  const statusFg =
                    t.status === 'done' ? '#047857' : t.status === 'in_progress' ? '#b45309' : '#4b5563';
                  return (
                    <tr
                      key={t.id}
                      className="pdf-break-inside-avoid"
                      style={{ backgroundColor: idx % 2 === 1 ? '#fafbfc' : '#ffffff' }}
                    >
                      <td style={{ padding: '8px', borderBottom: '1px solid #ebedf2', color: '#6e7785' }}>{idx + 1}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #ebedf2', color: '#11151b', fontWeight: 600 }}>
                        {t.title}
                        {t.dueTime ? (
                          <span style={{ fontWeight: 400, color: '#6e7785', fontSize: '10px', marginLeft: '6px' }}>
                            ({t.dueTime})
                          </span>
                        ) : null}
                      </td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #ebedf2', color: '#4b5563' }}>{t.category}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #ebedf2', color: '#4b5563' }}>{PRIORITY_LABELS[t.priority]}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #ebedf2', textAlign: 'right' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 7px',
                            borderRadius: '4px',
                            fontSize: '10px',
                            fontWeight: 700,
                            backgroundColor: statusBg,
                            color: statusFg,
                          }}
                        >
                          {STATUS_LABELS[t.status]}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {dayFiles.length > 0 && (
            <div className="pdf-break-inside-avoid" style={{ marginBottom: '20px' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#11151b', marginBottom: '8px' }}>
                Output Berkas Desain ({dayFiles.length})
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                <tbody>
                  {dayFiles.map((f, idx) => (
                    <tr key={f.id} style={{ backgroundColor: idx % 2 === 1 ? '#fafbfc' : '#ffffff' }}>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #ebedf2', fontWeight: 600, color: '#11151b' }}>{f.name}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #ebedf2', color: '#4b5563', width: '90px' }}>{f.category}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #ebedf2', color: '#6e7785', textAlign: 'right', width: '110px' }}>
                        {f.ext.toUpperCase()} · {formatBytes(f.sizeBytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Footer */}
          <div
            style={{
              marginTop: '24px',
              paddingTop: '10px',
              borderTop: '1px solid #e5e8ee',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '10px',
              color: '#8892a0',
            }}
          >
            <span>Dibuat melalui .dhims Creative Workspace</span>
            <span>{workspaceName} · {formatDateShort(selectedDate)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
