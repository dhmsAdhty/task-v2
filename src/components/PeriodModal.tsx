import { useEffect, useMemo, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Calendar03Icon, Cancel01Icon } from '@hugeicons/core-free-icons';
import { endOfMonth, format, parseISO, startOfMonth, subDays } from 'date-fns';
import {
  buildCustomCyclePeriod,
  buildWeekSlices,
  formatDateShort,
  formatIsoDate,
  getCyclePeriod,
  todayIso,
} from '../lib/cycle';
import { LIMITS } from '../lib/validation';

interface PeriodModalProps {
  open: boolean;
  onClose: () => void;
  selectedDate: string;
  cycleStartDay: number;
  customPeriod: { startDate: string; endDate: string } | null;
  onSaveCycleStartDay: (day: number) => Promise<void>;
  onApplyCustomPeriod: (startDate: string, endDate: string) => void;
  onClearCustomPeriod: () => void;
}

const CYCLE_PRESETS = [1, 10, 15, 21, 25, 28];

export function PeriodModal({
  open,
  onClose,
  selectedDate,
  cycleStartDay,
  customPeriod,
  onSaveCycleStartDay,
  onApplyCustomPeriod,
  onClearCustomPeriod,
}: PeriodModalProps) {
  const [mode, setMode] = useState<'monthly' | 'custom'>(customPeriod ? 'custom' : 'monthly');
  const [dayDraft, setDayDraft] = useState<number>(cycleStartDay || 1);
  const [startDraft, setStartDraft] = useState<string>(customPeriod?.startDate || '');
  const [endDraft, setEndDraft] = useState<string>(customPeriod?.endDate || '');
  const [saving, setSaving] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(customPeriod ? 'custom' : 'monthly');
    setDayDraft(Math.max(LIMITS.CYCLE_START_MIN, Math.min(LIMITS.CYCLE_START_MAX, cycleStartDay || 1)));
    const fallbackCycle = getCyclePeriod(selectedDate, cycleStartDay || 1);
    setStartDraft(customPeriod?.startDate || fallbackCycle.startDate);
    setEndDraft(customPeriod?.endDate || fallbackCycle.endDate);
    setCustomError(null);
  }, [open, customPeriod, cycleStartDay, selectedDate]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const monthlyPreview = useMemo(
    () => getCyclePeriod(selectedDate, dayDraft),
    [selectedDate, dayDraft]
  );

  const customPreview = useMemo(() => {
    if (!startDraft || !endDraft) return null;
    try {
      const p = buildCustomCyclePeriod(startDraft, endDraft);
      const weeks = buildWeekSlices(p);
      return { period: p, weekCount: weeks.length };
    } catch {
      return null;
    }
  }, [startDraft, endDraft]);

  if (!open) return null;

  const handleApplyPresetRange = (preset: '7d' | '14d' | '30d' | 'month') => {
    const today = parseISO(todayIso());
    if (preset === '7d') {
      setStartDraft(formatIsoDate(subDays(today, 6)));
      setEndDraft(formatIsoDate(today));
    } else if (preset === '14d') {
      setStartDraft(formatIsoDate(subDays(today, 13)));
      setEndDraft(formatIsoDate(today));
    } else if (preset === '30d') {
      setStartDraft(formatIsoDate(subDays(today, 29)));
      setEndDraft(formatIsoDate(today));
    } else {
      setStartDraft(formatIsoDate(startOfMonth(today)));
      setEndDraft(formatIsoDate(endOfMonth(today)));
    }
  };

  const handleSaveMonthly = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveCycleStartDay(dayDraft);
      if (customPeriod) onClearCustomPeriod();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCustom = () => {
    if (!startDraft || !endDraft) {
      setCustomError('Tanggal mulai dan tanggal akhir wajib diisi.');
      return;
    }
    if (startDraft > endDraft) {
      setCustomError('Tanggal mulai tidak boleh lebih besar dari tanggal akhir.');
      return;
    }
    if (!customPreview) {
      setCustomError('Rentang tanggal tidak valid. Periksa kembali input Anda.');
      return;
    }
    setCustomError(null);
    onApplyCustomPeriod(customPreview.period.startDate, customPreview.period.endDate);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="period-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3.5 sm:p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#252C38] rounded-2xl overflow-hidden shadow-[0_18px_40px_rgba(15,23,42,0.16)] dark:shadow-[0_20px_48px_rgba(0,0,0,0.6)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#EBEEF2] dark:border-[#202631] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center shrink-0">
              <HugeiconsIcon icon={Calendar03Icon} size={17} strokeWidth={1.9} />
            </span>
            <div>
              <h3 id="period-modal-title" className="font-display text-sm sm:text-base font-bold leading-tight">
                Atur Tanggal Periode
              </h3>
              <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">
                Berlaku untuk Rekap KPI & Laporan Mingguan
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan periode"
            className="w-8 h-8 rounded-lg hover:bg-[#F3F5F8] dark:hover:bg-[#1F2630] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={17} strokeWidth={2} />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F2F4F7] dark:bg-[#0E1217]">
            <button
              type="button"
              onClick={() => setMode('monthly')}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'monthly'
                  ? 'bg-white dark:bg-[#1D2430] text-[#11151B] dark:text-[#EDF0F4]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              Siklus Bulanan
            </button>
            <button
              type="button"
              onClick={() => setMode('custom')}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'custom'
                  ? 'bg-white dark:bg-[#1D2430] text-[#11151B] dark:text-[#EDF0F4]'
                  : 'text-[#5B6472] dark:text-[#9AA3B2]'
              }`}
            >
              Rentang Kustom
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {mode === 'monthly' ? (
            <>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-semibold text-[#374151] dark:text-[#CBD5E1]">
                    Tanggal mulai siklus setiap bulan
                  </p>
                  <span className="font-mono text-xs font-bold text-accent tabular-nums">
                    Tgl {dayDraft}
                  </span>
                </div>

                {/* Quick presets */}
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {CYCLE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDayDraft(preset)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        dayDraft === preset
                          ? 'bg-[#171B22] text-white dark:bg-[#EDF0F4] dark:text-[#11151B]'
                          : 'bg-[#F3F5F8] dark:bg-[#1A2029] text-[#5B6472] dark:text-[#9AA3B2] hover:bg-[#E7EBF1] dark:hover:bg-[#242C38]'
                      }`}
                    >
                      Tgl {preset}
                    </button>
                  ))}
                </div>

                {/* 1-28 compact day grid */}
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: LIMITS.CYCLE_START_MAX }, (_, idx) => idx + 1).map((day) => {
                    const active = day === dayDraft;
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => setDayDraft(day)}
                        className={`h-8 rounded-lg text-xs font-medium tabular-nums cursor-pointer transition-colors ${
                          active
                            ? 'btn-accent font-bold'
                            : 'bg-[#F7F8FA] dark:bg-[#0F1318] border border-[#EBEEF2] dark:border-[#202631] text-[#3B4453] dark:text-[#C5CDD8] hover:border-[#C5CDD9] dark:hover:border-[#364152]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0F1318] border border-[#E8ECF2] dark:border-[#232A34]">
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Pratinjau periode aktif</p>
                <p className="font-display text-sm font-bold mt-0.5 tabular-nums">
                  {formatDateShort(monthlyPreview.startDate)} – {formatDateShort(monthlyPreview.endDate)}
                </p>
                <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums">
                  {monthlyPreview.totalDays} hari · Disimpan permanen di profil akun Anda
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3.5 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveMonthly()}
                  disabled={saving}
                  className="h-9 px-4 text-xs font-semibold btn-accent disabled:opacity-60 rounded-xl cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Siklus'}
                </button>
              </div>
            </>
          ) : (
            <>
              <div>
                <p className="text-xs font-semibold text-[#374151] dark:text-[#CBD5E1] mb-2">
                  Pintasan cepat
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { key: '7d', label: '7 Hari' },
                      { key: '14d', label: '14 Hari' },
                      { key: '30d', label: '30 Hari' },
                      { key: 'month', label: 'Bulan Ini' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => handleApplyPresetRange(p.key)}
                      className="py-1.5 px-2 rounded-lg text-[11px] font-medium bg-[#F3F5F8] dark:bg-[#1A2029] text-[#4B5563] dark:text-[#C5CDD8] hover:bg-[#E7EBF1] dark:hover:bg-[#242C38] cursor-pointer whitespace-nowrap"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2]">
                    Dari tanggal
                  </span>
                  <input
                    type="date"
                    value={startDraft}
                    onChange={(e) => {
                      setStartDraft(e.target.value);
                      if (customError) setCustomError(null);
                    }}
                    className="mt-1.5 w-full h-10 px-3 text-sm rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] font-mono tabular-nums"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2]">
                    Sampai tanggal
                  </span>
                  <input
                    type="date"
                    value={endDraft}
                    onChange={(e) => {
                      setEndDraft(e.target.value);
                      if (customError) setCustomError(null);
                    }}
                    className="mt-1.5 w-full h-10 px-3 text-sm rounded-xl border border-[#E5E8EE] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318] font-mono tabular-nums"
                  />
                </label>
              </div>

              {customError && (
                <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                  {customError}
                </p>
              )}

              {customPreview && (
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0F1318] border border-[#E8ECF2] dark:border-[#232A34]">
                  <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7]">Pratinjau rentang kustom</p>
                  <p className="font-display text-sm font-bold mt-0.5 tabular-nums">
                    {formatDateShort(customPreview.period.startDate)} – {formatDateShort(customPreview.period.endDate)}
                  </p>
                  <p className="text-[11px] text-[#6E7785] dark:text-[#8D97A7] mt-0.5 tabular-nums">
                    {customPreview.period.totalDays} hari · Otomatis dipecah menjadi {customPreview.weekCount} minggu
                  </p>
                  <p className="text-[10.5px] text-[#7D8796] dark:text-[#7E899B] mt-1">
                    {format(parseISO(customPreview.period.startDate), 'dd/MM/yyyy')} s.d.{' '}
                    {format(parseISO(customPreview.period.endDate), 'dd/MM/yyyy')}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                {customPeriod ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClearCustomPeriod();
                      onClose();
                    }}
                    className="h-9 px-3 text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4] cursor-pointer"
                  >
                    Reset otomatis
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-9 px-3.5 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCustom}
                    className="h-9 px-4 text-xs font-semibold btn-accent rounded-xl cursor-pointer"
                  >
                    Terapkan Rentang
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
