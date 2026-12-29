import { useMemo, useState, type FormEvent } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Cancel01Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Clock01Icon,
  Delete02Icon,
  GridViewIcon,
  LeftToRightListBulletIcon,
  Link01Icon,
  PencilEdit02Icon,
  PlusSignIcon,
  Search01Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons';
import type { DesignFile, TaskItem } from '../types';
import {
  LIMITS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  sanitizeString,
  type TaskPriority,
  type TaskStatus,
} from '../lib/validation';
import { formatDateLong, formatIsoDate, shiftIsoDate, todayIso } from '../lib/cycle';
import type { DensityMode } from '../lib/appearance';
import { CustomSelect } from './CustomSelect';
import { ConfirmModal } from './ConfirmModal';
import { TasksSkeleton } from './AppSkeletons';

interface TasksTabProps {
  loading?: boolean;
  selectedDate: string;
  onChangeDate: (date: string) => void;
  tasks: TaskItem[];
  files: DesignFile[];
  categories: string[];
  density: DensityMode;
  onCreateTask: (payload: {
    title: string;
    category: string;
    priority: TaskPriority;
    date: string;
    dueTime: string;
    notes: string;
  }) => Promise<void>;
  onUpdateTask: (
    taskId: string,
    payload: {
      title: string;
      category: string;
      status: TaskStatus;
      priority: TaskPriority;
      date: string;
      dueTime: string;
      notes: string;
    }
  ) => Promise<void>;
  onCycleStatus: (task: TaskItem) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
}

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  todo: 'in_progress',
  in_progress: 'done',
  done: 'todo',
};

const STATUS_STYLE: Record<TaskStatus, string> = {
  todo: 'text-[#5B6472] dark:text-[#9AA3B2] border-[#D8DDE6] dark:border-[#2C3440] bg-white dark:bg-[#14181E]',
  in_progress:
    'text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40',
  done: 'text-accent border-accent bg-accent-soft',
};

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Rendah' },
  { value: 'medium', label: 'Normal' },
  { value: 'high', label: 'Prioritas' },
];

const STATUS_OPTIONS = [
  { value: 'todo', label: 'Belum' },
  { value: 'in_progress', label: 'Berproses' },
  { value: 'done', label: 'Selesai' },
];

const SORT_OPTIONS = [
  { value: 'status', label: 'Status' },
  { value: 'priority', label: 'Prioritas' },
  { value: 'time', label: 'Jam' },
  { value: 'category', label: 'Kategori' },
];

export function TasksTab({
  loading = false,
  selectedDate,
  onChangeDate,
  tasks,
  files,
  categories,
  density,
  onCreateTask,
  onUpdateTask,
  onCycleStatus,
  onDeleteTask,
}: TasksTabProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(categories[0] || 'Feed');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueTime, setDueTime] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [sortBy, setSortBy] = useState<'status' | 'priority' | 'time' | 'category'>('status');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [catFilter, setCatFilter] = useState<string>('all');

  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editStatus, setEditStatus] = useState<TaskStatus>('todo');
  const [editPriority, setEditPriority] = useState<TaskPriority>('medium');
  const [editDate, setEditDate] = useState('');
  const [editDueTime, setEditDueTime] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [pendingDeleteTask, setPendingDeleteTask] = useState<TaskItem | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);

  const categoryOptions = useMemo(
    () => categories.map((cat) => ({ value: cat, label: cat })),
    [categories]
  );

  const filterCategoryOptions = useMemo(
    () => [{ value: 'all', label: 'Semua kategori' }, ...categoryOptions],
    [categoryOptions]
  );

  const weekStrip = useMemo(() => {
    const base = parseISO(selectedDate);
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(base, i - 3);
      const iso = formatIsoDate(d);
      const count = tasks.filter((t) => t.date === iso).length;
      const done = tasks.filter((t) => t.date === iso && t.status === 'done').length;
      return {
        iso,
        dayName: format(d, 'EEE', { locale: idLocale }),
        dayNum: format(d, 'd'),
        count,
        done,
      };
    });
  }, [selectedDate, tasks]);

  const dayTasks = useMemo(
    () => tasks.filter((t) => t.date === selectedDate),
    [tasks, selectedDate]
  );

  const fileCountByTask = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of files) {
      if (f.taskId) map.set(f.taskId, (map.get(f.taskId) || 0) + 1);
    }
    return map;
  }, [files]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = dayTasks
      .filter((t) => (statusFilter === 'all' ? true : t.status === statusFilter))
      .filter((t) => (catFilter === 'all' ? true : t.category === catFilter))
      .filter((t) =>
        q
          ? t.title.toLowerCase().includes(q) ||
            t.category.toLowerCase().includes(q) ||
            t.notes.toLowerCase().includes(q)
          : true
      );

    const statusRank = { in_progress: 0, todo: 1, done: 2 };
    const pRank = { high: 0, medium: 1, low: 2 };

    return list.sort((a, b) => {
      if (sortBy === 'priority') return pRank[a.priority] - pRank[b.priority];
      if (sortBy === 'time') return (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99');
      if (sortBy === 'category') return a.category.localeCompare(b.category);
      if (statusRank[a.status] !== statusRank[b.status]) return statusRank[a.status] - statusRank[b.status];
      return pRank[a.priority] - pRank[b.priority];
    });
  }, [dayTasks, statusFilter, catFilter, search, sortBy]);

  const stats = useMemo(() => {
    const done = dayTasks.filter((t) => t.status === 'done').length;
    const inProgress = dayTasks.filter((t) => t.status === 'in_progress').length;
    const total = dayTasks.length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { done, inProgress, total, pct };
  }, [dayTasks]);

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cleanTitle = sanitizeString(title, LIMITS.TASK_TITLE_MAX);
    if (!cleanTitle) {
      setQuickError('Judul tugas wajib diisi sebelum menambahkan.');
      return;
    }
    setQuickError(null);
    setSubmitting(true);
    try {
      await onCreateTask({
        title: cleanTitle,
        category: categories.includes(category) ? category : categories[0] || 'Feed',
        priority,
        date: selectedDate,
        dueTime: LIMITS.TIME_PATTERN.test(dueTime) ? dueTime : '',
        notes: '',
      });
      setTitle('');
      setDueTime('');
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (task: TaskItem) => {
    setEditingTask(task);
    setEditTitle(task.title);
    setEditCategory(task.category);
    setEditStatus(task.status);
    setEditPriority(task.priority);
    setEditDate(task.date);
    setEditDueTime(task.dueTime);
    setEditNotes(task.notes);
    setEditError(null);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingTask || savingEdit) return;
    const cleanTitle = sanitizeString(editTitle, LIMITS.TASK_TITLE_MAX);
    if (!cleanTitle) {
      setEditError('Judul tugas tidak boleh kosong.');
      return;
    }
    if (!LIMITS.DATE_PATTERN.test(editDate)) {
      setEditError('Tanggal tugas tidak valid.');
      return;
    }
    setEditError(null);
    setSavingEdit(true);
    try {
      await onUpdateTask(editingTask.id, {
        title: cleanTitle,
        category: editCategory || categories[0] || 'Feed',
        status: editStatus,
        priority: editPriority,
        date: editDate,
        dueTime: LIMITS.TIME_PATTERN.test(editDueTime) ? editDueTime : '',
        notes: sanitizeString(editNotes, LIMITS.TASK_NOTES_MAX),
      });
      setEditingTask(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteTask || deletingTask) return;
    setDeletingTask(true);
    try {
      await onDeleteTask(pendingDeleteTask.id);
      setPendingDeleteTask(null);
    } finally {
      setDeletingTask(false);
    }
  };

  const handleMoveStatus = async (task: TaskItem, nextStatus: TaskStatus) => {
    if (task.status === nextStatus) return;
    await onUpdateTask(task.id, {
      title: task.title,
      category: task.category,
      status: nextStatus,
      priority: task.priority,
      date: task.date,
      dueTime: task.dueTime,
      notes: task.notes,
    });
  };

  const isToday = selectedDate === todayIso();
  const rowPad = density === 'compact' ? 'px-4 py-2.5' : 'px-4 md:px-5 py-3.5';
  const hasFilters = statusFilter !== 'all' || catFilter !== 'all' || search.trim().length > 0;

  if (loading && tasks.length === 0) {
    return <TasksSkeleton />;
  }

  return (
    <div className={density === 'compact' ? 'space-y-4' : 'space-y-6'}>
      {/* Date hero & daily completion bar */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-[#E8ECF2] dark:border-[#222934]">
        <div>
          <div className="flex items-center justify-between sm:justify-start gap-2 mb-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeDate(shiftIsoDate(selectedDate, -1))}
                aria-label="Hari sebelumnya"
                className="w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] transition-colors cursor-pointer"
              >
                <HugeiconsIcon icon={ChevronLeftIcon} size={16} strokeWidth={1.85} />
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (LIMITS.DATE_PATTERN.test(e.target.value)) onChangeDate(e.target.value);
                }}
                className="h-9 sm:h-8 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E]"
              />
              <button
                type="button"
                onClick={() => onChangeDate(shiftIsoDate(selectedDate, 1))}
                aria-label="Hari berikutnya"
                className="w-9 h-9 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] transition-colors cursor-pointer"
              >
                <HugeiconsIcon icon={ChevronRightIcon} size={16} strokeWidth={1.85} />
              </button>
            </div>
            {!isToday && (
              <button
                type="button"
                onClick={() => onChangeDate(todayIso())}
                className="h-9 sm:h-8 px-3 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Hari ini
              </button>
            )}
          </div>
          <h2 className="font-display text-xl sm:text-2xl md:text-3xl font-bold tracking-tight capitalize">
            {formatDateLong(selectedDate)}
          </h2>
          <p className="text-sm text-[#5B6472] dark:text-[#9AA3B2] mt-1 tabular-nums">
            {stats.total} tugas · {stats.inProgress} berproses · {stats.done} selesai
          </p>
        </div>

        <div className="w-full md:w-72 shrink-0">
          <div className="flex items-baseline justify-between mb-2">
            <span className="text-xs text-[#5B6472] dark:text-[#9AA3B2]">Penyelesaian harian</span>
            <span className="font-mono text-lg font-semibold tabular-nums">{stats.pct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#E6EAF0] dark:bg-[#1F2630] overflow-hidden">
            <div
              className="h-full bg-accent-solid transition-all duration-300"
              style={{ width: `${stats.pct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Interactive 7-day strip */}
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {weekStrip.map((d) => {
          const active = d.iso === selectedDate;
          const isT = d.iso === todayIso();
          return (
            <button
              key={d.iso}
              type="button"
              onClick={() => onChangeDate(d.iso)}
              className={`min-w-0 py-2 sm:py-2.5 px-0.5 sm:px-1 rounded-xl border text-center transition-all cursor-pointer ${
                active
                  ? 'btn-accent border-accent-solid shadow-sm'
                  : 'bg-white dark:bg-[#14181E] border-[#E8ECF2] dark:border-[#222934] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A]'
              }`}
            >
              <div className={`text-[10px] sm:text-[11px] capitalize truncate ${active ? 'opacity-85' : 'text-[#6E7785] dark:text-[#8D97A7]'}`}>
                {d.dayName.slice(0, 3)}
              </div>
              <div className={`font-mono text-xs sm:text-sm font-semibold tabular-nums mt-0.5 ${!active && isT ? 'text-accent' : ''}`}>
                {d.dayNum}
              </div>
              <div className={`text-[9px] sm:text-[10px] font-mono tabular-nums mt-0.5 ${active ? 'opacity-85' : 'text-[#6E7785] dark:text-[#8D97A7]'}`}>
                {d.count > 0 ? `${d.done}/${d.count}` : '—'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Quick add task bar with CustomSelect (compact 2-col on mobile) */}
      <form onSubmit={handleQuickAdd} noValidate className="surface-card p-3.5 sm:p-4">
        <div className="grid grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3 items-center">
          <div className="col-span-2 lg:col-span-5">
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (quickError) setQuickError(null);
              }}
              maxLength={LIMITS.TASK_TITLE_MAX}
              placeholder="Tambah tugas harian..."
              aria-invalid={Boolean(quickError)}
              className={`w-full h-10 px-3.5 text-sm rounded-xl border bg-[#F7F8FA] dark:bg-[#0F1318] placeholder:text-[#8892A0] ${
                quickError
                  ? 'border-red-400 dark:border-red-500'
                  : 'border-[#E5E8EE] dark:border-[#28303D]'
              }`}
            />
          </div>
          <div className="col-span-1 lg:col-span-2">
            <CustomSelect
              value={category}
              onChange={setCategory}
              options={categoryOptions}
              ariaLabel="Kategori tugas"
            />
          </div>
          <div className="col-span-1 lg:col-span-2">
            <CustomSelect
              value={priority}
              onChange={(v) => setPriority(v as TaskPriority)}
              options={PRIORITY_OPTIONS}
              ariaLabel="Prioritas tugas"
            />
          </div>
          <div className="col-span-1 lg:col-span-1">
            <input
              type="time"
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
              aria-label="Tenggat jam"
              className="w-full h-10 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
            />
          </div>
          <div className="col-span-1 lg:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs sm:text-sm font-semibold btn-accent disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} className="shrink-0" />
              <span className="sm:hidden">{submitting ? '...' : 'Tambah'}</span>
              <span className="hidden sm:inline">{submitting ? 'Menyimpan...' : 'Tambah Tugas'}</span>
            </button>
          </div>
        </div>
        {quickError && (
          <p role="alert" className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
            {quickError}
          </p>
        )}
      </form>

      {/* Filters, view selector, custom sort & search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-[#ECEFF3] dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#222934] rounded-xl w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#232A34] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              <HugeiconsIcon icon={LeftToRightListBulletIcon} size={14} strokeWidth={1.85} />
              Daftar
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap cursor-pointer ${
                viewMode === 'board'
                  ? 'bg-white dark:bg-[#232A34] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              <HugeiconsIcon icon={GridViewIcon} size={14} strokeWidth={1.85} />
              Papan
            </button>
          </div>

          {viewMode === 'list' && (
            <div className="grid grid-cols-4 sm:flex items-center gap-1 p-1 bg-[#ECEFF3] dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#222934] rounded-xl w-full sm:w-auto">
              {(
                [
                  { key: 'all', label: 'Semua' },
                  { key: 'todo', label: 'Belum' },
                  { key: 'in_progress', label: 'Proses' },
                  { key: 'done', label: 'Selesai' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStatusFilter(item.key)}
                  className={`px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer text-center ${
                    statusFilter === item.key
                      ? 'bg-white dark:bg-[#232A34] text-[#11151B] dark:text-[#EDF0F4] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#5B6472] dark:text-[#9AA3B2]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <CustomSelect
              value={catFilter}
              onChange={setCatFilter}
              options={filterCategoryOptions}
              size="sm"
              ariaLabel="Filter kategori"
            />

            <CustomSelect
              value={sortBy}
              onChange={(v) => setSortBy(v as 'status' | 'priority' | 'time' | 'category')}
              options={SORT_OPTIONS}
              prefix="Urut:"
              size="sm"
              align="right"
              ariaLabel="Urutkan tugas"
            />
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-48">
              <HugeiconsIcon icon={Search01Icon} size={14} strokeWidth={1.85} className="text-[#8892A0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari tugas..."
                className="w-full h-9 pl-8 pr-3 text-xs rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] placeholder:text-[#8892A0]"
              />
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setCatFilter('all');
                  setSearch('');
                }}
                className="h-9 px-2.5 text-xs font-medium text-accent hover:underline cursor-pointer whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* View Output: List OR Swipeable 3-column Kanban Board */}
      {viewMode === 'board' ? (
        <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-1 no-scrollbar md:grid md:grid-cols-3 md:gap-4 md:overflow-visible md:pb-0">
          {(['todo', 'in_progress', 'done'] as const).map((colStatus) => {
            const colTasks = filteredTasks.filter((t) => t.status === colStatus);
            return (
              <section
                key={colStatus}
                className="w-[84vw] max-w-[320px] shrink-0 snap-start md:w-auto md:max-w-none surface-card overflow-hidden flex flex-col"
              >
                <div className="px-4 py-3.5 border-b border-[#EBEEF2] dark:border-[#1F2630] flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold">{STATUS_LABELS[colStatus]}</h3>
                  <span className="font-mono text-xs tabular-nums text-[#6E7785] dark:text-[#8D97A7]">
                    {colTasks.length}
                  </span>
                </div>
                <div className="p-3 space-y-2.5 flex-1 min-h-[160px]">
                  {colTasks.length === 0 ? (
                    <p className="text-xs text-[#8892A0] text-center py-8">Kosong</p>
                  ) : (
                    colTasks.map((task) => (
                      <div
                        key={task.id}
                        className="p-3.5 rounded-xl border border-[#E8ECF2] dark:border-[#232A34] bg-[#F9FAFB] dark:bg-[#10141A]"
                      >
                        <p className={`text-sm font-medium leading-snug ${colStatus === 'done' ? 'line-through text-[#8892A0]' : ''}`}>
                          {task.title}
                        </p>
                        <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-1 tabular-nums">
                          {task.category} · {PRIORITY_LABELS[task.priority]}
                          {task.dueTime ? ` · ${task.dueTime}` : ''}
                        </p>
                        <div className="mt-3 pt-2 border-t border-[#EBEEF2] dark:border-[#1F2630] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1">
                            {colStatus !== 'todo' && (
                              <button
                                type="button"
                                onClick={() => void handleMoveStatus(task, 'todo')}
                                className="px-2 py-0.5 text-[10px] rounded-md border border-[#D8DDE6] dark:border-[#2C3440] hover:bg-white dark:hover:bg-[#1C212A] cursor-pointer"
                              >
                                Belum
                              </button>
                            )}
                            {colStatus !== 'in_progress' && (
                              <button
                                type="button"
                                onClick={() => void handleMoveStatus(task, 'in_progress')}
                                className="px-2 py-0.5 text-[10px] rounded-md border border-[#D8DDE6] dark:border-[#2C3440] hover:bg-white dark:hover:bg-[#1C212A] cursor-pointer"
                              >
                                Proses
                              </button>
                            )}
                            {colStatus !== 'done' && (
                              <button
                                type="button"
                                onClick={() => void handleMoveStatus(task, 'done')}
                                className="px-2 py-0.5 text-[10px] rounded-md btn-accent cursor-pointer"
                              >
                                Selesai
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openEdit(task)}
                              aria-label="Edit tugas"
                              className="w-6 h-6 inline-flex items-center justify-center rounded-md hover:bg-[#ECEFF3] dark:hover:bg-[#232A34] text-[#6E7785] cursor-pointer"
                            >
                              <HugeiconsIcon icon={PencilEdit02Icon} size={12} strokeWidth={1.85} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteTask(task)}
                              aria-label="Hapus tugas"
                              className="w-6 h-6 inline-flex items-center justify-center rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 text-[#6E7785] hover:text-red-600 cursor-pointer"
                            >
                              <HugeiconsIcon icon={Delete02Icon} size={12} strokeWidth={1.85} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="surface-card overflow-hidden">
          {filteredTasks.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <h3 className="font-display text-base font-semibold mb-1">
                {dayTasks.length === 0 ? 'Belum ada tugas di tanggal ini' : 'Tidak ada tugas yang cocok'}
              </h3>
              <p className="text-sm text-[#5B6472] dark:text-[#9AA3B2]">
                {dayTasks.length === 0
                  ? 'Tambahkan pekerjaan kreatif pertama Anda melalui kolom di atas.'
                  : 'Ubah kata kunci pencarian atau filter status untuk melihat tugas lainnya.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#EBEEF2] dark:divide-[#1F2630]">
              {filteredTasks.map((task) => {
                const attachedCount = fileCountByTask.get(task.id) || 0;
                return (
                  <div
                    key={task.id}
                    className={`${rowPad} flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F9FAFB] dark:hover:bg-[#191E26] transition-colors`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => void onCycleStatus(task)}
                        title={`Ubah status ke ${STATUS_LABELS[NEXT_STATUS[task.status]]}`}
                        aria-label={`Ubah status tugas ${task.title}`}
                        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          task.status === 'done'
                            ? 'bg-accent-solid border-accent-solid text-white'
                            : task.status === 'in_progress'
                              ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-300'
                              : 'border-[#CBD2DC] dark:border-[#3A4352] hover-border-accent'
                        }`}
                      >
                        {task.status === 'done' && <HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2.2} />}
                        {task.status === 'in_progress' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-medium leading-snug break-words ${
                            task.status === 'done'
                              ? 'line-through text-[#8892A0] dark:text-[#6C7686]'
                              : ''
                          }`}
                        >
                          {task.title}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6E7785] dark:text-[#8D97A7]">
                          <span>{task.category}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              task.priority === 'high'
                                ? 'text-red-600 dark:text-red-400 font-medium'
                                : ''
                            }
                          >
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                          {task.dueTime && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                <HugeiconsIcon icon={Clock01Icon} size={12} strokeWidth={1.85} />
                                {task.dueTime}
                              </span>
                            </>
                          )}
                          {attachedCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <HugeiconsIcon icon={Link01Icon} size={12} strokeWidth={1.85} />
                                {attachedCount} berkas
                              </span>
                            </>
                          )}
                        </div>
                        {task.notes && density === 'comfortable' && (
                          <p className="mt-1 text-xs text-[#5B6472] dark:text-[#9AA3B2] line-clamp-1">
                            {task.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => void onCycleStatus(task)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          STATUS_STYLE[task.status]
                        }`}
                      >
                        {STATUS_LABELS[task.status]}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(task)}
                        aria-label="Edit tugas"
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#5B6472] dark:text-[#9AA3B2] hover:bg-[#ECEFF3] dark:hover:bg-[#232A34] transition-colors cursor-pointer"
                      >
                        <HugeiconsIcon icon={PencilEdit02Icon} size={14} strokeWidth={1.85} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteTask(task)}
                        aria-label="Hapus tugas"
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#5B6472] dark:text-[#9AA3B2] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.85} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Edit Task Modal */}
      {editingTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          onClick={() => setEditingTask(null)}
        >
          <div
            className="w-full max-w-lg surface-card p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-display text-lg font-bold">Edit Tugas</h3>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                aria-label="Tutup dialog"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.85} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} noValidate className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                  Judul tugas
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => {
                    setEditTitle(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  maxLength={LIMITS.TASK_TITLE_MAX}
                  className="w-full h-10 px-3.5 text-sm rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                />
                {editError && (
                  <p role="alert" className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    {editError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Kategori
                  </label>
                  <CustomSelect
                    value={editCategory}
                    onChange={setEditCategory}
                    options={categoryOptions}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Status
                  </label>
                  <CustomSelect
                    value={editStatus}
                    onChange={(v) => setEditStatus(v as TaskStatus)}
                    options={STATUS_OPTIONS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Prioritas
                  </label>
                  <CustomSelect
                    value={editPriority}
                    onChange={(v) => setEditPriority(v as TaskPriority)}
                    options={PRIORITY_OPTIONS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Tanggal
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-10 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                    Tenggat
                  </label>
                  <input
                    type="time"
                    value={editDueTime}
                    onChange={(e) => setEditDueTime(e.target.value)}
                    className="w-full h-10 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
                  Catatan singkat
                </label>
                <textarea
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  maxLength={LIMITS.TASK_NOTES_MAX}
                  rows={3}
                  placeholder="Brief warna, ukuran kanvas, atau revisi klien..."
                  className="w-full p-3 text-sm rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="px-4 py-2 text-sm font-medium rounded-xl border border-[#E5E8EE] dark:border-[#28303D] hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-medium btn-accent disabled:opacity-60 rounded-xl cursor-pointer"
                >
                  {savingEdit ? 'Menyimpan...' : 'Simpan perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDeleteTask)}
        title="Hapus tugas ini?"
        description="Tindakan ini akan menghapus tugas secara permanen dari daftar harian Anda."
        detail={
          pendingDeleteTask
            ? `${pendingDeleteTask.title} · ${pendingDeleteTask.category} · ${pendingDeleteTask.date}`
            : undefined
        }
        confirmLabel="Ya, Hapus Tugas"
        cancelLabel="Batal"
        variant="danger"
        icon={Delete02Icon}
        busy={deletingTask}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDeleteTask(null)}
      />
    </div>
  );
}
