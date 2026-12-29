import { useEffect, useState, type FormEvent } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Cancel01Icon, Logout01Icon, PlusSignIcon, ShieldCheckIcon } from '@hugeicons/core-free-icons';
import type { User } from 'firebase/auth';
import type { DesignFile, FolderItem, TabKey, TaskItem, UserProfile, WeeklyNote } from '../types';
import { LIMITS, clampInt, sanitizeString } from '../lib/validation';
import {
  ACCENT_OPTIONS,
  type AppearanceSettings,
  type DensityMode,
  type ThemeMode,
} from '../lib/appearance';
import { CustomSelect } from './CustomSelect';
import { ConfirmModal } from './ConfirmModal';
import { PWAInstallButton } from './PWAInstallButton';
import { ImportMigrationCard } from './ImportMigrationCard';
import { StorageAndBackupCard } from './StorageAndBackupCard';
import { RecycleBinCard } from './RecycleBinCard';

interface AccountTabProps {
  user: User;
  profile: UserProfile;
  appearance: AppearanceSettings;
  darkMode: boolean;
  onUpdateAppearance: (patch: Partial<AppearanceSettings>) => void;
  onSaveProfile: (patch: {
    displayName: string;
    workspaceName: string;
    monthlyTarget: number;
    cycleStartDay: number;
    categories: string[];
  }) => Promise<void>;
  onSignOut: () => Promise<void>;
  onToast: (message: string) => void;
  files: DesignFile[];
  allFiles: DesignFile[];
  trashedFiles: DesignFile[];
  folders: FolderItem[];
  tasks: TaskItem[];
  allTasks: TaskItem[];
  trashedTasks: TaskItem[];
  weeklyNotes: WeeklyNote[];
  onRestoreFile: (file: DesignFile) => Promise<void>;
  onRestoreTask: (task: TaskItem) => Promise<void>;
  onPermanentDeleteFile: (file: DesignFile) => Promise<void>;
  onPermanentDeleteTask: (task: TaskItem) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
  onSeedSignedUrl: (storedName: string, url: string) => void;
  onProfileCategoriesMerged: (categories: string[]) => void;
}

export function AccountTab({
  user,
  profile,
  appearance,
  darkMode,
  onUpdateAppearance,
  onSaveProfile,
  onSignOut,
  onToast,
  files,
  allFiles,
  trashedFiles,
  folders,
  tasks,
  allTasks,
  trashedTasks,
  weeklyNotes,
  onRestoreFile,
  onRestoreTask,
  onPermanentDeleteFile,
  onPermanentDeleteTask,
  onEmptyTrash,
  onSeedSignedUrl,
  onProfileCategoriesMerged,
}: AccountTabProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [workspaceName, setWorkspaceName] = useState(profile.workspaceName);
  const [monthlyTarget, setMonthlyTarget] = useState(String(profile.monthlyTarget));
  const [cycleStartDay, setCycleStartDay] = useState(String(profile.cycleStartDay));
  const [categories, setCategories] = useState<string[]>(profile.categories);
  const [newCategory, setNewCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [pendingRemoveCat, setPendingRemoveCat] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(profile.displayName);
    setWorkspaceName(profile.workspaceName);
    setMonthlyTarget(String(profile.monthlyTarget));
    setCycleStartDay(String(profile.cycleStartDay));
    setCategories(profile.categories);
  }, [profile]);

  const handleAddCategory = () => {
    const clean = sanitizeString(newCategory, LIMITS.CATEGORY_MAX);
    if (!clean) {
      setCatError('Nama kategori tidak boleh kosong.');
      return;
    }
    if (categories.length >= LIMITS.CATEGORIES_MAX) {
      setCatError(`Maksimal ${LIMITS.CATEGORIES_MAX} kategori.`);
      return;
    }
    if (categories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setCatError('Kategori tersebut sudah tersedia.');
      return;
    }
    setCatError(null);
    setCategories((prev) => [...prev, clean]);
    setNewCategory('');
  };

  const handleRequestRemoveCategory = (cat: string) => {
    if (categories.length <= 1) {
      setCatError('Minimal harus ada 1 kategori aktif.');
      onToast('Minimal harus ada 1 kategori aktif.');
      return;
    }
    setCatError(null);
    setPendingRemoveCat(cat);
  };

  const handleConfirmRemoveCategory = () => {
    if (!pendingRemoveCat) return;
    const target = pendingRemoveCat;
    setCategories((prev) => prev.filter((item) => item !== target));
    setPendingRemoveCat(null);
    onToast(`Kategori "${target}" dihapus. Klik Simpan pengaturan untuk menerapkan.`);
  };

  const handleConfirmSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
      setConfirmSignOut(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const errors: Record<string, string> = {};
    const cleanName = sanitizeString(displayName, LIMITS.DISPLAY_NAME_MAX);
    const cleanWs = sanitizeString(workspaceName, LIMITS.WORKSPACE_NAME_MAX);
    const rawTarget = Number(monthlyTarget);
    const rawCycleDay = Number(cycleStartDay);

    if (!cleanName) errors.displayName = 'Nama desainer wajib diisi.';
    if (!cleanWs) errors.workspaceName = 'Nama workspace wajib diisi.';
    if (!Number.isFinite(rawTarget) || rawTarget < LIMITS.MONTHLY_TARGET_MIN || rawTarget > LIMITS.MONTHLY_TARGET_MAX) {
      errors.monthlyTarget = `Target harus antara ${LIMITS.MONTHLY_TARGET_MIN}–${LIMITS.MONTHLY_TARGET_MAX}.`;
    }
    if (!Number.isFinite(rawCycleDay) || rawCycleDay < LIMITS.CYCLE_START_MIN || rawCycleDay > LIMITS.CYCLE_START_MAX) {
      errors.cycleStartDay = `Tanggal siklus harus antara ${LIMITS.CYCLE_START_MIN}–${LIMITS.CYCLE_START_MAX}.`;
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      onToast('Periksa kembali kolom pengaturan yang ditandai.');
      return;
    }

    setFormErrors({});
    const target = clampInt(rawTarget, LIMITS.MONTHLY_TARGET_MIN, LIMITS.MONTHLY_TARGET_MAX);
    const cycleDay = clampInt(rawCycleDay, LIMITS.CYCLE_START_MIN, LIMITS.CYCLE_START_MAX);

    setSaving(true);
    try {
      await onSaveProfile({
        displayName: cleanName,
        workspaceName: cleanWs,
        monthlyTarget: target,
        cycleStartDay: cycleDay,
        categories,
      });
      onToast('Pengaturan workspace berhasil disimpan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <section className="pb-5 border-b border-[#E2E6EC] dark:border-[#232A34] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-full object-cover border border-[#E2E6EC] dark:border-[#232A34]"
            />
          ) : (
            <div className="w-12 h-12 rounded-full btn-accent flex items-center justify-center font-display font-bold text-lg">
              {profile.displayName.charAt(0).toUpperCase()}
            </div>
          )}
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight">{profile.displayName}</h2>
            <p className="text-sm text-[#5B6472] dark:text-[#9AA3B2]">{user.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setConfirmSignOut(true)}
          className="h-10 sm:h-9 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/50 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
        >
          <HugeiconsIcon icon={Logout01Icon} size={14} strokeWidth={1.85} />
          Keluar akun
        </button>
      </section>

      {/* Appearance & Display Selector */}
      <section className="surface-card p-4 sm:p-6 space-y-5">
        <div>
          <h3 className="font-display text-base font-semibold">Tampilan & Preferensi Studio</h3>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
            Ubah tema, aksen warna, kepadatan daftar, dan halaman awal workspace.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-2">
              Mode tema
            </label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#ECEFF3] dark:bg-[#1C212A] rounded-lg">
              {(
                [
                  { key: 'light', label: 'Terang' },
                  { key: 'dark', label: 'Gelap' },
                  { key: 'system', label: 'Otomatis' },
                ] as Array<{ key: ThemeMode; label: string }>
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => onUpdateAppearance({ themeMode: m.key })}
                  className={`py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                    appearance.themeMode === m.key
                      ? 'bg-white dark:bg-[#2A3240] text-[#11151B] dark:text-[#EDF0F4]'
                      : 'text-[#5B6472] dark:text-[#9AA3B2]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-2">
              Kepadatan tata letak
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#ECEFF3] dark:bg-[#1C212A] rounded-lg">
              {(
                [
                  { key: 'comfortable', label: 'Nyaman' },
                  { key: 'compact', label: 'Ringkas' },
                ] as Array<{ key: DensityMode; label: string }>
              ).map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => onUpdateAppearance({ density: d.key })}
                  className={`py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                    appearance.density === d.key
                      ? 'bg-white dark:bg-[#2A3240] text-[#11151B] dark:text-[#EDF0F4]'
                      : 'text-[#5B6472] dark:text-[#9AA3B2]'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2">
          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-2">
              Aksen warna studio
            </label>
            <div className="grid grid-cols-4 gap-2">
              {ACCENT_OPTIONS.map((opt) => {
                const active = appearance.accent === opt.key;
                const swatch = darkMode ? opt.swatchDark : opt.swatchLight;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onUpdateAppearance({ accent: opt.key })}
                    className={`flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-accent-solid bg-accent-soft'
                        : 'border-[#E2E6EC] dark:border-[#232A34] hover:bg-[#F7F8FA] dark:hover:bg-[#1C212A]'
                    }`}
                  >
                    <span
                      className="w-5 h-5 rounded-full"
                      style={{ backgroundColor: swatch }}
                    />
                    <span className="text-[11px] font-medium">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-2">
              Halaman awal saat dibuka
            </label>
            <CustomSelect
              value={appearance.defaultTab}
              onChange={(val) => onUpdateAppearance({ defaultTab: val as TabKey })}
              ariaLabel="Halaman awal saat dibuka"
              options={[
                { value: 'summary', label: 'Ringkasan (Dashboard)' },
                { value: 'tasks', label: 'Tugas Harian' },
                { value: 'files', label: 'Arsip Berkas' },
                { value: 'shares', label: 'Laporan Mingguan' },
              ]}
            />
          </div>
        </div>
      </section>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="surface-card p-4 sm:p-6 space-y-5"
      >
        <div>
          <h3 className="font-display text-base font-semibold">Konfigurasi Workspace & KPI</h3>
          <p className="text-xs text-[#6E7785] dark:text-[#8D97A7] mt-0.5">
            Atur identitas laporan, target bulanan, dan tanggal reset siklus kerja.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
              Nama desainer
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                if (formErrors.displayName) setFormErrors((prev) => ({ ...prev, displayName: '' }));
              }}
              maxLength={LIMITS.DISPLAY_NAME_MAX}
              className="w-full h-10 px-3 text-sm rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
            />
            {formErrors.displayName && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                {formErrors.displayName}
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
              Nama workspace / studio
            </label>
            <input
              type="text"
              value={workspaceName}
              onChange={(e) => {
                setWorkspaceName(e.target.value);
                if (formErrors.workspaceName) setFormErrors((prev) => ({ ...prev, workspaceName: '' }));
              }}
              maxLength={LIMITS.WORKSPACE_NAME_MAX}
              className="w-full h-10 px-3 text-sm rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
            />
            {formErrors.workspaceName && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                {formErrors.workspaceName}
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
              Target tugas selesai per siklus
            </label>
            <input
              type="number"
              min={LIMITS.MONTHLY_TARGET_MIN}
              max={LIMITS.MONTHLY_TARGET_MAX}
              value={monthlyTarget}
              onChange={(e) => {
                setMonthlyTarget(e.target.value);
                if (formErrors.monthlyTarget) setFormErrors((prev) => ({ ...prev, monthlyTarget: '' }));
              }}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
            />
            {formErrors.monthlyTarget && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                {formErrors.monthlyTarget}
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-1.5">
              Tanggal mulai siklus (1–28)
            </label>
            <input
              type="number"
              min={LIMITS.CYCLE_START_MIN}
              max={LIMITS.CYCLE_START_MAX}
              value={cycleStartDay}
              onChange={(e) => {
                setCycleStartDay(e.target.value);
                if (formErrors.cycleStartDay) setFormErrors((prev) => ({ ...prev, cycleStartDay: '' }));
              }}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
            />
            {formErrors.cycleStartDay && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                {formErrors.cycleStartDay}
              </p>
            )}
          </div>
        </div>

        <div className="pt-2 border-t border-[#EBEEF2] dark:border-[#1F2630]">
          <label className="block text-xs font-medium text-[#5B6472] dark:text-[#9AA3B2] mb-2">
            Kategori desain ({categories.length}/{LIMITS.CATEGORIES_MAX})
          </label>
          <div className="flex flex-wrap gap-2 mb-3">
            {categories.map((cat) => (
              <span
                key={cat}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
              >
                {cat}
                <button
                  type="button"
                  onClick={() => handleRequestRemoveCategory(cat)}
                  aria-label={`Hapus kategori ${cat}`}
                  className="text-[#6E7785] hover:text-red-600 cursor-pointer"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
                </button>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2 max-w-sm">
            <input
              type="text"
              value={newCategory}
              onChange={(e) => {
                setNewCategory(e.target.value);
                if (catError) setCatError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCategory();
                }
              }}
              maxLength={LIMITS.CATEGORY_MAX}
              placeholder="Tambah kategori baru..."
              className="flex-1 h-9 px-3 text-xs rounded-lg border border-[#E2E6EC] dark:border-[#28303D] bg-[#F7F8FA] dark:bg-[#0F1318]"
            />
            <button
              type="button"
              onClick={handleAddCategory}
              className="h-9 inline-flex items-center gap-1 px-3 text-xs font-medium rounded-lg border border-[#E2E6EC] dark:border-[#28303D] hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
            >
              <HugeiconsIcon icon={PlusSignIcon} size={14} strokeWidth={2} />
              Tambah
            </button>
          </div>
          {catError && (
            <p role="alert" className="mt-1.5 text-[11px] font-medium text-red-600 dark:text-red-400">
              {catError}
            </p>
          )}
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-5 text-sm font-medium btn-accent disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {saving ? 'Menyimpan...' : 'Simpan pengaturan'}
          </button>
        </div>
      </form>

      <StorageAndBackupCard
        uid={user.uid}
        profile={profile}
        allFiles={allFiles}
        allTasks={allTasks}
        folders={folders}
        weeklyNotes={weeklyNotes}
        onToast={onToast}
      />

      <RecycleBinCard
        trashedFiles={trashedFiles}
        trashedTasks={trashedTasks}
        onRestoreFile={onRestoreFile}
        onRestoreTask={onRestoreTask}
        onPermanentDeleteFile={onPermanentDeleteFile}
        onPermanentDeleteTask={onPermanentDeleteTask}
        onEmptyTrash={onEmptyTrash}
      />

      <ImportMigrationCard
        uid={user.uid}
        profile={profile}
        existingFiles={files}
        existingFolders={folders}
        existingTasks={tasks}
        onSeedSignedUrl={onSeedSignedUrl}
        onProfileCategoriesMerged={onProfileCategoriesMerged}
        onToast={onToast}
      />

      <PWAInstallButton variant="card" onToast={onToast} />

      <div className="bg-white dark:bg-[#14181E] border border-[#E2E6EC] dark:border-[#232A34] rounded-xl p-6 space-y-2.5">
        <div className="flex items-center gap-2">
          <HugeiconsIcon icon={ShieldCheckIcon} size={17} strokeWidth={1.9} className="text-accent shrink-0" />
          <h3 className="font-display text-sm font-semibold">Keamanan & Infrastruktur .dhims</h3>
        </div>
        <p className="text-xs text-[#5B6472] dark:text-[#9AA3B2] leading-relaxed">
          Data tugas, target KPI, dan catatan mingguan tersinkronisasi melalui Cloud Firestore privat per akun Google terverifikasi. Berkas desain diperiksa format aslinya saat diunggah, dilindungi tanda tangan kriptografis berbatas waktu, pembatasan laju permintaan, dan header keamanan browser. Penyimpanan offline aplikasi hanya mencakup kerangka tampilan tanpa menyimpan berkas privat Anda.
        </p>
      </div>

      <ConfirmModal
        open={confirmSignOut}
        title="Keluar dari akun ini?"
        description="Sesi Anda di browser ini akan ditutup. Data tugas dan berkas tetap aman tersimpan di cloud."
        detail={user.email || profile.displayName}
        confirmLabel="Ya, Keluar"
        cancelLabel="Batal"
        variant="danger"
        icon={Logout01Icon}
        busy={signingOut}
        onConfirm={handleConfirmSignOut}
        onCancel={() => setConfirmSignOut(false)}
      />

      <ConfirmModal
        open={Boolean(pendingRemoveCat)}
        title="Hapus kategori ini?"
        description="Kategori akan dihapus dari daftar pilihan aktif setelah Anda menekan tombol Simpan pengaturan."
        detail={pendingRemoveCat || undefined}
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        variant="danger"
        onConfirm={handleConfirmRemoveCategory}
        onCancel={() => setPendingRemoveCat(null)}
      />
    </div>
  );
}
