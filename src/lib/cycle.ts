import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import type { CyclePeriod, DesignFile, TaskItem, WeekSlice } from '../types';
import { STATUS_LABELS } from './validation';

export function todayIso(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

export function formatIsoDate(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

export function formatDateLong(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'EEEE, d MMMM yyyy', { locale: idLocale });
  } catch {
    return dateStr;
  }
}

export function formatDateShort(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'd MMM yyyy', { locale: idLocale });
  } catch {
    return dateStr;
  }
}

export function formatDayMonth(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'd MMM', { locale: idLocale });
  } catch {
    return dateStr;
  }
}

export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  return formatIsoDate(addDays(parseISO(dateStr), deltaDays));
}

export function getCyclePeriod(anchorDateStr: string, cycleStartDay: number): CyclePeriod {
  const safeDay = Math.max(1, Math.min(28, Math.round(cycleStartDay || 1)));
  const anchor = parseISO(anchorDateStr);

  if (safeDay === 1) {
    const start = startOfMonth(anchor);
    const end = endOfMonth(anchor);
    const startDate = formatIsoDate(start);
    const endDate = formatIsoDate(end);
    return {
      key: `cyc_${startDate}_${endDate}`,
      label: format(start, 'MMMM yyyy', { locale: idLocale }),
      startDate,
      endDate,
      totalDays: differenceInCalendarDays(end, start) + 1,
    };
  }

  let start: Date;
  if (anchor.getDate() >= safeDay) {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), safeDay);
  } else {
    const prev = subMonths(anchor, 1);
    start = new Date(prev.getFullYear(), prev.getMonth(), safeDay);
  }
  const nextCycleStart = addMonths(start, 1);
  const end = subDays(nextCycleStart, 1);
  const startDate = formatIsoDate(start);
  const endDate = formatIsoDate(end);

  return {
    key: `cyc_${startDate}_${endDate}`,
    label: `${format(start, 'd MMM', { locale: idLocale })} – ${format(end, 'd MMM yyyy', { locale: idLocale })}`,
    startDate,
    endDate,
    totalDays: differenceInCalendarDays(end, start) + 1,
  };
}

export function buildCustomCyclePeriod(rawStart: string, rawEnd: string): CyclePeriod {
  const startDate = rawStart <= rawEnd ? rawStart : rawEnd;
  const endDate = rawStart <= rawEnd ? rawEnd : rawStart;
  const start = parseISO(startDate);
  const end = parseISO(endDate);
  const totalDays = Math.max(1, differenceInCalendarDays(end, start) + 1);
  return {
    key: `custom_${startDate}_${endDate}`,
    label: `${format(start, 'd MMM', { locale: idLocale })} – ${format(end, 'd MMM yyyy', { locale: idLocale })}`,
    startDate,
    endDate,
    totalDays,
  };
}

export function shiftCycleAnchor(anchorDateStr: string, cycleStartDay: number, deltaMonths: number): string {
  const cycle = getCyclePeriod(anchorDateStr, cycleStartDay);
  const start = parseISO(cycle.startDate);
  const shifted = addMonths(start, deltaMonths);
  return formatIsoDate(shifted);
}

/**
 * Splits active period into dynamic 7-day weeks with automatic end-of-period adjustment.
 */
export function buildWeekSlices(cycle: CyclePeriod): WeekSlice[] {
  const slices: WeekSlice[] = [];
  const periodEnd = parseISO(cycle.endDate);
  let cursor = parseISO(cycle.startDate);
  let index = 1;

  while (cursor <= periodEnd) {
    const rawEnd = addDays(cursor, 6);
    const isAdjusted = rawEnd > periodEnd;
    const sliceEnd = isAdjusted ? periodEnd : rawEnd;
    const startDate = formatIsoDate(cursor);
    const endDate = formatIsoDate(sliceEnd);
    const days = differenceInCalendarDays(sliceEnd, cursor) + 1;

    slices.push({
      weekKey: `w${index}_${startDate}_${endDate}`,
      index,
      label: `Minggu ${index}`,
      rangeLabel: `${formatDayMonth(startDate)} – ${formatDateShort(endDate)}`,
      startDate,
      endDate,
      days,
      isAdjusted: days < 7,
    });

    cursor = addDays(sliceEnd, 1);
    index += 1;
  }

  return slices;
}

export function isDateInRange(dateStr: string, startDate: string, endDate: string): boolean {
  return dateStr >= startDate && dateStr <= endDate;
}

export function buildDailyTrendSeries(
  cycle: CyclePeriod,
  tasks: TaskItem[],
  files: DesignFile[]
): Array<{ date: string; dayLabel: string; selesai: number; total: number; kumulatif: number; berkas: number }> {
  const taskMap = new Map<string, { total: number; done: number }>();
  for (const t of tasks) {
    if (!isDateInRange(t.date, cycle.startDate, cycle.endDate)) continue;
    const cur = taskMap.get(t.date) || { total: 0, done: 0 };
    cur.total += 1;
    if (t.status === 'done') cur.done += 1;
    taskMap.set(t.date, cur);
  }

  const fileMap = new Map<string, number>();
  for (const f of files) {
    if (!isDateInRange(f.date, cycle.startDate, cycle.endDate)) continue;
    fileMap.set(f.date, (fileMap.get(f.date) || 0) + 1);
  }

  const rows: Array<{
    date: string;
    dayLabel: string;
    selesai: number;
    total: number;
    kumulatif: number;
    berkas: number;
  }> = [];

  let cursor = parseISO(cycle.startDate);
  const end = parseISO(cycle.endDate);
  let cumulativeDone = 0;

  while (cursor <= end) {
    const iso = formatIsoDate(cursor);
    const t = taskMap.get(iso) || { total: 0, done: 0 };
    cumulativeDone += t.done;
    rows.push({
      date: iso,
      dayLabel: format(cursor, 'd', { locale: idLocale }),
      selesai: t.done,
      total: t.total,
      kumulatif: cumulativeDone,
      berkas: fileMap.get(iso) || 0,
    });
    cursor = addDays(cursor, 1);
  }

  return rows;
}

export function buildCategoryDistribution(tasks: TaskItem[]): Array<{ category: string; count: number; done: number }> {
  const map = new Map<string, { count: number; done: number }>();
  for (const t of tasks) {
    const cur = map.get(t.category) || { count: 0, done: 0 };
    cur.count += 1;
    if (t.status === 'done') cur.done += 1;
    map.set(t.category, cur);
  }
  return Array.from(map.entries())
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.count - a.count);
}

export function buildDailyWhatsAppReport(params: {
  workspaceName: string;
  dateStr: string;
  tasks: TaskItem[];
  files: DesignFile[];
  monthlyDone: number;
  monthlyTarget: number;
}): string {
  const { workspaceName, dateStr, tasks, files, monthlyDone, monthlyTarget } = params;
  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const rate = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
  const kpiPct = monthlyTarget > 0 ? Math.min(100, Math.round((monthlyDone / monthlyTarget) * 100)) : 0;

  const lines: string[] = [
    `*Laporan Harian — ${workspaceName}*`,
    `${formatDateLong(dateStr)}`,
    ``,
    `Ringkasan: ${doneCount}/${tasks.length} tugas selesai (${rate}%)`,
    `KPI Siklus: ${monthlyDone}/${monthlyTarget} (${kpiPct}%)`,
    `Output Berkas: ${files.length} file`,
  ];

  if (tasks.length > 0) {
    lines.push(``, `*Daftar Tugas:*`);
    tasks.forEach((t, i) => {
      lines.push(`${i + 1}. [${STATUS_LABELS[t.status]}] ${t.title} — ${t.category}`);
    });
  } else {
    lines.push(``, `Tidak ada tugas tercatat pada tanggal ini.`);
  }

  if (files.length > 0) {
    lines.push(``, `*Arsip Desain (${files.length}):*`);
    files.slice(0, 15).forEach((f) => {
      lines.push(`- ${f.name} (${f.ext.toUpperCase()} · ${f.category})`);
    });
    if (files.length > 15) {
      lines.push(`- ...dan ${files.length - 15} file lainnya.`);
    }
  }

  return lines.join('\n');
}

export function buildWeeklyWhatsAppReport(params: {
  workspaceName: string;
  week: WeekSlice;
  note: string;
  tasks: TaskItem[];
  files: DesignFile[];
}): string {
  const { workspaceName, week, note, tasks, files } = params;
  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const lines: string[] = [
    `*Laporan ${week.label} — ${workspaceName}*`,
    `Periode: ${week.rangeLabel} (${week.days} hari)`,
    ``,
    `Tugas Tuntas: ${doneCount}/${tasks.length}`,
    `Total Desain: ${files.length} file`,
  ];

  if (note.trim()) {
    lines.push(``, `*Catatan Mingguan:*`, note.trim());
  }

  if (files.length > 0) {
    lines.push(``, `*Output Desain:*`);
    files.slice(0, 20).forEach((f, idx) => {
      lines.push(`${idx + 1}. ${f.name} (${f.ext.toUpperCase()} · ${f.category})`);
    });
    if (files.length > 20) {
      lines.push(`...dan ${files.length - 20} file lainnya.`);
    }
  }

  return lines.join('\n');
}
