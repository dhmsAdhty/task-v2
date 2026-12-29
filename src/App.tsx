import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import {
  ArrowUpDownIcon,
  Calendar03Icon,
  Cancel01Icon,
  CloudUploadIcon,
  Folder01Icon,
  Folder02Icon,
  Home04Icon,
  Moon02Icon,
  PlusSignIcon,
  PreferenceHorizontalIcon,
  Search01Icon,
  Share08Icon,
  Sun03Icon,
  Task01Icon,
  TaskAdd01Icon,
  User03Icon,
} from '@hugeicons/core-free-icons';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
} from './lib/firebase';
import {
  DEFAULT_CATEGORIES,
  LIMITS,
  getParentSubfolderPath,
  joinSubfolderPath,
  normalizeSubfolderPath,
  sanitizeFolderName,
  type TaskPriority,
  type TaskStatus,
} from './lib/validation';
import {
  buildCustomCyclePeriod,
  buildWeekSlices,
  formatDayMonth,
  getCyclePeriod,
  isDateInRange,
  shiftCycleAnchor,
  todayIso,
} from './lib/cycle';
import {
  deleteServerFile,
  getSignedUrlsBatch,
  streamUploadFile,
} from './lib/upload';
import {
  ACCENT_OPTIONS,
  loadAppearance,
  resolveDarkMode,
  saveAppearance,
  type AppearanceSettings,
  type DensityMode,
  type ThemeMode,
} from './lib/appearance';
import type {
  DesignFile,
  FolderItem,
  TabKey,
  TaskItem,
  UploadQueueItem,
  UserProfile,
  WeekSlice,
  WeeklyNote,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthView } from './components/AuthView';
import { TasksTab } from './components/TasksTab';
import { FilesTab } from './components/FilesTab';
import { SummaryTab } from './components/SummaryTab';
import { SharesTab } from './components/SharesTab';
import { AccountTab } from './components/AccountTab';
import { PeriodModal } from './components/PeriodModal';
import { PublicShareView } from './components/PublicShareView';
import { WorkspaceBootSkeleton } from './components/AppSkeletons';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

const NAV_ITEMS: Array<{ key: TabKey; label: string; mobileLabel: string; icon: IconSvgElement }> = [
  { key: 'summary', label: 'Dashboard', mobileLabel: 'Beranda', icon: Home04Icon },
  { key: 'tasks', label: 'Tugas', mobileLabel: 'Tugas', icon: Task01Icon },
  { key: 'files', label: 'Berkas', mobileLabel: 'Berkas', icon: Folder02Icon },
  { key: 'shares', label: 'Berbagi', mobileLabel: 'Berbagi', icon: Share08Icon },
];

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  todo: 'in_progress',
  in_progress: 'done',
  done: 'todo',
};

function WorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [appearance, setAppearance] = useState<AppearanceSettings>(() => loadAppearance());
  const [darkMode, setDarkMode] = useState<boolean>(() => resolveDarkMode(loadAppearance().themeMode));
  const [activeTab, setActiveTab] = useState<TabKey>(() => loadAppearance().defaultTab);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso());
  const [customPeriod, setCustomPeriod] = useState<{ startDate: string; endDate: string } | null>(() => {
    try {
      const raw = localStorage.getItem('dhims_custom_period');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { startDate?: string; endDate?: string };
      if (parsed?.startDate && parsed?.endDate) {
        return { startDate: parsed.startDate, endDate: parsed.endDate };
      }
      return null;
    } catch {
      return null;
    }
  });
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [pendingFileCategory, setPendingFileCategory] = useState<string | undefined>(undefined);
  const [pendingFileDate, setPendingFileDate] = useState<string | null>(null);
  const [pendingWeekKey, setPendingWeekKey] = useState<string | null>(null);

  const [showAppearanceMenu, setShowAppearanceMenu] = useState(false);
  const [showQuickJump, setShowQuickJump] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [files, setFiles] = useState<DesignFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(true);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(true);
  const [weeklyNotes, setWeeklyNotes] = useState<Record<string, WeeklyNote>>({});
  const [notesLoading, setNotesLoading] = useState(true);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [signingKeys, setSigningKeys] = useState<Record<string, boolean>>({});
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      saveAppearance(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const sync = () => {
      const nextDark = resolveDarkMode(appearance.themeMode);
      setDarkMode(nextDark);
      document.documentElement.classList.toggle('dark', nextDark);
      document.documentElement.setAttribute('data-accent', appearance.accent);
    };
    sync();

    if (appearance.themeMode === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
  }, [appearance.themeMode, appearance.accent]);

  useEffect(() => {
    if (!showAppearanceMenu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowAppearanceMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showAppearanceMenu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowQuickJump((prev) => !prev);
        setQuickQuery('');
      } else if (e.key === 'Escape') {
        setShowQuickJump(false);
        setShowAppearanceMenu(false);
        setShowQuickActions(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setProfile(null);
        setProfileLoading(false);
        setTasks([]);
        setTasksLoading(false);
        setFiles([]);
        setFilesLoading(false);
        setFolders([]);
        setFoldersLoading(false);
        setWeeklyNotes({});
        setNotesLoading(false);
        setSignedUrls({});
        setSigningKeys({});
        setUploadQueue([]);
      } else {
        setProfileLoading(true);
        setTasksLoading(true);
        setFilesLoading(true);
        setFoldersLoading(true);
        setNotesLoading(true);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    let active = true;

    const loadOrCreateProfile = async () => {
      const path = `users/${uid}`;
      try {
        const snap = await getDoc(doc(db, 'users', uid));
        if (!active) return;
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        } else {
          const initialName = (user.displayName || user.email?.split('@')[0] || 'Desainer').slice(
            0,
            LIMITS.DISPLAY_NAME_MAX
          );
          const payload = {
            ownerId: uid,
            displayName: initialName,
            workspaceName: '.dhims Studio',
            monthlyTarget: 40,
            cycleStartDay: 1,
            categories: DEFAULT_CATEGORIES,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(doc(db, 'users', uid), payload);
          const fresh = await getDoc(doc(db, 'users', uid));
          if (active && fresh.exists()) {
            setProfile(fresh.data() as UserProfile);
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, path);
      } finally {
        if (active) setProfileLoading(false);
      }
    };

    void loadOrCreateProfile();
    return () => {
      active = false;
    };
  }, [authReady, user]);

  const uid = user?.uid || null;
  useEffect(() => {
    if (!authReady || !uid) return;

    const tasksPath = `users/${uid}/tasks`;
    const tasksQuery = query(
      collection(db, tasksPath),
      where('ownerId', '==', uid),
      limit(300)
    );
    const unsubTasks = onSnapshot(
      tasksQuery,
      (snapshot) => {
        const rows: TaskItem[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TaskItem, 'id'>),
        }));
        rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
        setTasks(rows);
        setTasksLoading(false);
      },
      (err) => {
        setTasksLoading(false);
        handleFirestoreError(err, OperationType.LIST, tasksPath);
      }
    );

    const filesPath = `users/${uid}/files`;
    const filesQuery = query(
      collection(db, filesPath),
      where('ownerId', '==', uid),
      limit(200)
    );
    const unsubFiles = onSnapshot(
      filesQuery,
      (snapshot) => {
        const rows: DesignFile[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DesignFile, 'id'>),
        }));
        rows.sort((a, b) => {
          if (a.date !== b.date) return a.date < b.date ? 1 : -1;
          const ta = a.createdAt?.toMillis?.() || 0;
          const tb = b.createdAt?.toMillis?.() || 0;
          return tb - ta;
        });
        setFiles(rows);
        setFilesLoading(false);
      },
      (err) => {
        setFilesLoading(false);
        handleFirestoreError(err, OperationType.LIST, filesPath);
      }
    );

    const foldersPath = `users/${uid}/folders`;
    const foldersQuery = query(
      collection(db, foldersPath),
      where('ownerId', '==', uid),
      limit(300)
    );
    const unsubFolders = onSnapshot(
      foldersQuery,
      (snapshot) => {
        const rows: FolderItem[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<FolderItem, 'id'>),
        }));
        rows.sort((a, b) => a.path.localeCompare(b.path));
        setFolders(rows);
        setFoldersLoading(false);
      },
      (err) => {
        setFoldersLoading(false);
        handleFirestoreError(err, OperationType.LIST, foldersPath);
      }
    );

    const notesPath = `users/${uid}/weeklyNotes`;
    const notesQuery = query(
      collection(db, notesPath),
      where('ownerId', '==', uid),
      limit(60)
    );
    const unsubNotes = onSnapshot(
      notesQuery,
      (snapshot) => {
        const map: Record<string, WeeklyNote> = {};
        for (const d of snapshot.docs) {
          map[d.id] = d.data() as WeeklyNote;
        }
        setWeeklyNotes(map);
        setNotesLoading(false);
      },
      (err) => {
        setNotesLoading(false);
        handleFirestoreError(err, OperationType.LIST, notesPath);
      }
    );

    return () => {
      unsubTasks();
      unsubFiles();
      unsubFolders();
      unsubNotes();
    };
  }, [authReady, uid]);

  const ensureSignedUrls = useCallback(async (names: string[]) => {
    const clean = Array.from(new Set(names.filter(Boolean)));
    if (clean.length === 0) return;
    setSigningKeys((prev) => {
      const next = { ...prev };
      for (const n of clean) next[n] = true;
      return next;
    });
    try {
      const urls = await getSignedUrlsBatch(clean);
      if (Object.keys(urls).length > 0) {
        setSignedUrls((prev) => ({ ...prev, ...urls }));
      }
    } finally {
      setSigningKeys((prev) => {
        const next = { ...prev };
        for (const n of clean) delete next[n];
        return next;
      });
    }
  }, []);

  useEffect(() => {
    if (!uid || files.length === 0) return;
    const names = files.flatMap((f) => [f.thumbName, f.storedName].filter(Boolean));
    void ensureSignedUrls(names);
  }, [uid, files, ensureSignedUrls]);

  const cycle = useMemo(
    () =>
      customPeriod
        ? buildCustomCyclePeriod(customPeriod.startDate, customPeriod.endDate)
        : getCyclePeriod(selectedDate, profile?.cycleStartDay || 1),
    [customPeriod, selectedDate, profile?.cycleStartDay]
  );

  const sidebarWeeks = useMemo(() => {
    const slices = buildWeekSlices(cycle);
    const today = todayIso();
    return slices.map((w) => {
      const fileCount = files.filter((f) => isDateInRange(f.date, w.startDate, w.endDate)).length;
      const taskCount = tasks.filter((t) => isDateInRange(t.date, w.startDate, w.endDate)).length;
      return {
        ...w,
        fileCount,
        taskCount,
        isCurrent: isDateInRange(today, w.startDate, w.endDate),
      };
    });
  }, [cycle, files, tasks]);

  const sidebarDateFolders = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of files) {
      if (!isDateInRange(f.date, cycle.startDate, cycle.endDate)) continue;
      map.set(f.date, (map.get(f.date) || 0) + 1);
    }
    for (const folder of folders) {
      if (!isDateInRange(folder.date, cycle.startDate, cycle.endDate)) continue;
      if (!map.has(folder.date)) map.set(folder.date, 0);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 6)
      .map(([date, count]) => ({ date, count }));
  }, [cycle, files, folders]);

  const handleApplyCustomPeriod = useCallback((startDate: string, endDate: string) => {
    const next = { startDate, endDate };
    setCustomPeriod(next);
    try {
      localStorage.setItem('dhims_custom_period', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    showToast('Rentang periode kustom diterapkan.');
  }, [showToast]);

  const handleClearCustomPeriod = useCallback(() => {
    setCustomPeriod(null);
    try {
      localStorage.removeItem('dhims_custom_period');
    } catch {
      // ignore storage errors
    }
    showToast('Kembali ke siklus bulanan otomatis.');
  }, [showToast]);

  const handleShiftCycle = useCallback(
    (deltaMonths: number) => {
      if (customPeriod) {
        setCustomPeriod(null);
        try {
          localStorage.removeItem('dhims_custom_period');
        } catch {
          // ignore storage errors
        }
      }
      setSelectedDate((prev) => shiftCycleAnchor(prev, profile?.cycleStartDay || 1, deltaMonths));
    },
    [customPeriod, profile?.cycleStartDay]
  );

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Gagal masuk dengan Google. Pastikan pop-up diizinkan lalu coba lagi.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleCreateTask = async (payload: {
    title: string;
    category: string;
    priority: TaskPriority;
    date: string;
    dueTime: string;
    notes: string;
  }) => {
    if (!uid) return;
    const path = `users/${uid}/tasks`;
    try {
      await addDoc(collection(db, path), {
        ownerId: uid,
        title: payload.title,
        category: payload.category,
        status: 'todo' as TaskStatus,
        priority: payload.priority,
        date: payload.date,
        dueTime: payload.dueTime,
        notes: payload.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Tugas ditambahkan.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const handleUpdateTask = async (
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
  ) => {
    if (!uid) return;
    const path = `users/${uid}/tasks/${taskId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'tasks', taskId), {
        title: payload.title,
        category: payload.category,
        status: payload.status,
        priority: payload.priority,
        date: payload.date,
        dueTime: payload.dueTime,
        notes: payload.notes,
        updatedAt: serverTimestamp(),
      });
      showToast('Perubahan tugas disimpan.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleCycleStatus = async (task: TaskItem) => {
    if (!uid) return;
    const path = `users/${uid}/tasks/${task.id}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'tasks', task.id), {
        status: NEXT_STATUS[task.status],
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!uid) return;
    const path = `users/${uid}/tasks/${taskId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'tasks', taskId), {
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Tugas dipindahkan ke Tempat Sampah.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleRestoreTask = async (task: TaskItem) => {
    if (!uid) return;
    const path = `users/${uid}/tasks/${task.id}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'tasks', task.id), {
        deletedAt: null,
        updatedAt: serverTimestamp(),
      });
      showToast('Tugas dipulihkan.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handlePermanentDeleteTask = async (task: TaskItem) => {
    if (!uid) return;
    const path = `users/${uid}/tasks/${task.id}`;
    try {
      await deleteDoc(doc(db, 'users', uid, 'tasks', task.id));
      showToast('Tugas dihapus permanen.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const ensureFolderDocExists = useCallback(
    async (date: string, rawSubfolderPath: string) => {
      if (!uid) return '';
      const cleanPath = normalizeSubfolderPath(rawSubfolderPath);
      if (!cleanPath || !LIMITS.DATE_PATTERN.test(date)) return '';

      const segments = cleanPath.split('/').filter(Boolean);
      let running = '';
      for (const seg of segments) {
        const parentPath = running;
        running = running ? `${running}/${seg}` : seg;
        const already = folders.some(
          (f) => f.date === date && f.path.toLowerCase() === running.toLowerCase()
        );
        if (!already) {
          const foldersPath = `users/${uid}/folders`;
          try {
            await addDoc(collection(db, foldersPath), {
              ownerId: uid,
              date,
              name: seg,
              path: running,
              parentPath,
              createdAt: serverTimestamp(),
            });
          } catch {
            // Non-blocking: file still stores subfolder string cleanly
          }
        }
      }
      return cleanPath;
    },
    [uid, folders]
  );

  const handleUploadFiles = async (
    fileList: File[],
    opts: { category: string; date: string; taskId: string; subfolder?: string }
  ) => {
    if (!uid || fileList.length === 0) return;

    const cleanSubfolder = normalizeSubfolderPath(opts.subfolder);
    if (cleanSubfolder) {
      await ensureFolderDocExists(opts.date, cleanSubfolder);
    }

    const batchItems: Array<{ file: File; localId: string }> = fileList.map((file) => ({
      file,
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    }));

    setUploadQueue((prev) => [
      ...batchItems.map(({ file, localId }) => ({
        localId,
        name: file.name,
        sizeBytes: file.size,
        originalSizeBytes: file.size,
        convertedWebp: false,
        loadedBytes: 0,
        progress: 0,
        speedMbps: 0,
        elapsedMs: 0,
        status: 'queued' as const,
      })),
      ...prev,
    ]);

    const concurrency = 4;
    let cursor = 0;
    let totalSavedBytes = 0;
    let convertedCount = 0;

    const runWorker = async () => {
      while (cursor < batchItems.length) {
        const current = batchItems[cursor];
        cursor += 1;
        if (!current) break;

        setUploadQueue((prev) =>
          prev.map((q) => (q.localId === current.localId ? { ...q, status: 'converting' } : q))
        );

        try {
          const uploaded = await streamUploadFile({
            file: current.file,
            onPreparing: () => {
              setUploadQueue((prev) =>
                prev.map((q) => (q.localId === current.localId ? { ...q, status: 'converting' } : q))
              );
            },
            onUploading: (meta) => {
              setUploadQueue((prev) =>
                prev.map((q) =>
                  q.localId === current.localId
                    ? {
                        ...q,
                        status: 'uploading',
                        name: meta.name,
                        sizeBytes: meta.sizeBytes,
                        originalSizeBytes: meta.originalSizeBytes,
                        convertedWebp: meta.convertedWebp,
                      }
                    : q
                )
              );
            },
            onProgress: (info) => {
              setUploadQueue((prev) =>
                prev.map((q) =>
                  q.localId === current.localId
                    ? {
                        ...q,
                        loadedBytes: info.loaded,
                        progress: info.progress,
                        speedMbps: info.speedMbps,
                        elapsedMs: info.elapsedMs,
                      }
                    : q
                )
              );
            },
          });

          if (uploaded.convertedWebp && uploaded.originalSizeBytes > uploaded.sizeBytes) {
            totalSavedBytes += uploaded.originalSizeBytes - uploaded.sizeBytes;
            convertedCount += 1;
          }

          const filePath = `users/${uid}/files/${uploaded.fileId}`;
          try {
            await setDoc(doc(db, 'users', uid, 'files', uploaded.fileId), {
              ownerId: uid,
              fileId: uploaded.fileId,
              name: uploaded.name.slice(0, LIMITS.FILE_NAME_MAX),
              storedName: uploaded.storedName,
              thumbName: uploaded.thumbName,
              category: opts.category.slice(0, LIMITS.CATEGORY_MAX),
              mimeType: uploaded.mimeType.slice(0, 120),
              ext: uploaded.ext.slice(0, 16),
              sizeBytes: Math.round(uploaded.sizeBytes),
              uploadMs: Math.round(uploaded.uploadMs),
              date: opts.date,
              taskId: opts.taskId || '',
              subfolder: cleanSubfolder,
              createdAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, filePath);
          }

          setSignedUrls((prev) => ({
            ...prev,
            ...(uploaded.url ? { [uploaded.storedName]: uploaded.url } : {}),
            ...(uploaded.thumbName && uploaded.thumbUrl
              ? { [uploaded.thumbName]: uploaded.thumbUrl }
              : {}),
          }));

          setUploadQueue((prev) =>
            prev.map((q) =>
              q.localId === current.localId
                ? {
                    ...q,
                    status: 'done',
                    progress: 100,
                    name: uploaded.name,
                    sizeBytes: uploaded.sizeBytes,
                    originalSizeBytes: uploaded.originalSizeBytes,
                    convertedWebp: uploaded.convertedWebp,
                  }
                : q
            )
          );
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Gagal mengunggah.';
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.localId === current.localId ? { ...q, status: 'error', error: errMsg } : q
            )
          );
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, batchItems.length) }, () => runWorker())
    );
    const savedMb = (totalSavedBytes / (1024 * 1024)).toFixed(1);
    const webpSummary =
      convertedCount > 0 && totalSavedBytes > 10_240
        ? ` (${convertedCount} dikonversi ke WebP, hemat ${savedMb} MB)`
        : '';
    showToast(
      cleanSubfolder
        ? `${batchItems.length} berkas masuk ke ${opts.date} / ${cleanSubfolder}${webpSummary}.`
        : `${batchItems.length} berkas masuk ke folder ${opts.date}${webpSummary}.`
    );
  };

  const handleUpdateFile = async (
    fileId: string,
    patch: { name: string; category: string; date: string; taskId: string; subfolder: string }
  ) => {
    if (!uid) return;
    const cleanSubfolder = normalizeSubfolderPath(patch.subfolder);
    if (cleanSubfolder) {
      await ensureFolderDocExists(patch.date, cleanSubfolder);
    }
    const path = `users/${uid}/files/${fileId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'files', fileId), {
        name: patch.name,
        category: patch.category,
        date: patch.date,
        taskId: patch.taskId,
        subfolder: cleanSubfolder,
      });
      showToast('Info berkas diperbarui.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleMoveFileToFolder = async (fileId: string, date: string, subfolder: string) => {
    if (!uid) return;
    const cleanSubfolder = normalizeSubfolderPath(subfolder);
    const path = `users/${uid}/files/${fileId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'files', fileId), {
        date,
        subfolder: cleanSubfolder,
      });
      showToast(
        cleanSubfolder
          ? `Berkas dipindahkan ke ${cleanSubfolder}.`
          : `Berkas dipindahkan ke folder ${date}.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleCreateSubfolder = async (
    date: string,
    parentPath: string,
    rawName: string
  ): Promise<string | null> => {
    if (!uid || !LIMITS.DATE_PATTERN.test(date)) return null;
    const cleanName = sanitizeFolderName(rawName);
    if (!cleanName) return null;
    const cleanParent = normalizeSubfolderPath(parentPath);
    const nextPath = joinSubfolderPath(cleanParent, cleanName);

    const existing = folders.find(
      (f) => f.date === date && f.path.toLowerCase() === nextPath.toLowerCase()
    );
    if (existing) {
      showToast(`Subfolder "${cleanName}" sudah ada.`);
      return existing.path;
    }

    const foldersPath = `users/${uid}/folders`;
    try {
      await addDoc(collection(db, foldersPath), {
        ownerId: uid,
        date,
        name: cleanName,
        path: nextPath,
        parentPath: cleanParent,
        createdAt: serverTimestamp(),
      });
      showToast(`Subfolder "${cleanName}" dibuat.`);
      return nextPath;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, foldersPath);
      return null;
    }
  };

  const handleRenameSubfolder = async (
    date: string,
    oldPath: string,
    newRawName: string
  ): Promise<string | null> => {
    if (!uid) return null;
    const cleanOld = normalizeSubfolderPath(oldPath);
    const cleanName = sanitizeFolderName(newRawName);
    if (!cleanOld || !cleanName) return null;

    const parentPath = getParentSubfolderPath(cleanOld);
    const newPath = joinSubfolderPath(parentPath, cleanName);
    if (newPath === cleanOld) return cleanOld;

    const collision = folders.some(
      (f) => f.date === date && f.path.toLowerCase() === newPath.toLowerCase()
    );
    if (collision) {
      showToast(`Nama subfolder "${cleanName}" sudah digunakan.`);
      return null;
    }

    try {
      const affectedFolders = folders.filter(
        (f) => f.date === date && (f.path === cleanOld || f.path.startsWith(`${cleanOld}/`))
      );
      await Promise.all(
        affectedFolders.map((f) => {
          const updatedPath =
            f.path === cleanOld ? newPath : `${newPath}${f.path.slice(cleanOld.length)}`;
          const updatedParent = getParentSubfolderPath(updatedPath);
          const updatedName = f.path === cleanOld ? cleanName : f.name;
          return updateDoc(doc(db, 'users', uid, 'folders', f.id), {
            name: updatedName,
            path: updatedPath,
            parentPath: updatedParent,
          });
        })
      );

      const affectedFiles = files.filter((f) => {
        const sub = normalizeSubfolderPath(f.subfolder);
        return f.date === date && (sub === cleanOld || sub.startsWith(`${cleanOld}/`));
      });
      await Promise.all(
        affectedFiles.map((f) => {
          const sub = normalizeSubfolderPath(f.subfolder);
          const updatedSub = sub === cleanOld ? newPath : `${newPath}${sub.slice(cleanOld.length)}`;
          return updateDoc(doc(db, 'users', uid, 'files', f.id), {
            subfolder: updatedSub,
          });
        })
      );

      showToast(`Subfolder diubah menjadi "${cleanName}".`);
      return newPath;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/folders`);
      return null;
    }
  };

  const handleDeleteSubfolder = async (date: string, targetPath: string): Promise<void> => {
    if (!uid) return;
    const cleanTarget = normalizeSubfolderPath(targetPath);
    if (!cleanTarget) return;
    const parentPath = getParentSubfolderPath(cleanTarget);

    try {
      const affectedFiles = files.filter((f) => {
        const sub = normalizeSubfolderPath(f.subfolder);
        return f.date === date && (sub === cleanTarget || sub.startsWith(`${cleanTarget}/`));
      });
      await Promise.all(
        affectedFiles.map((f) =>
          updateDoc(doc(db, 'users', uid, 'files', f.id), {
            subfolder: parentPath,
          })
        )
      );

      const affectedFolders = folders.filter(
        (f) => f.date === date && (f.path === cleanTarget || f.path.startsWith(`${cleanTarget}/`))
      );
      await Promise.all(
        affectedFolders.map((f) => deleteDoc(doc(db, 'users', uid, 'folders', f.id)))
      );

      showToast(
        affectedFiles.length > 0
          ? `Subfolder dihapus (${affectedFiles.length} berkas dipindah ke atas).`
          : 'Subfolder dihapus.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/folders`);
    }
  };

  const handleDeleteFile = async (file: DesignFile) => {
    if (!uid) return;
    const path = `users/${uid}/files/${file.id}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'files', file.id), {
        deletedAt: serverTimestamp(),
      });
      showToast('Berkas dipindahkan ke Tempat Sampah.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleRestoreFile = async (file: DesignFile) => {
    if (!uid) return;
    const path = `users/${uid}/files/${file.id}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'files', file.id), {
        deletedAt: null,
      });
      showToast('Berkas dipulihkan.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handlePermanentDeleteFile = async (file: DesignFile) => {
    if (!uid) return;
    const path = `users/${uid}/files/${file.id}`;
    try {
      await deleteServerFile(file.storedName, file.thumbName).catch(() => {});
      await deleteDoc(doc(db, 'users', uid, 'files', file.id));
      showToast('Berkas dihapus permanen.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleEmptyTrash = async () => {
    if (!uid) return;
    const trashedF = files.filter((f) => Boolean(f.deletedAt));
    const trashedT = tasks.filter((t) => Boolean(t.deletedAt));
    try {
      for (const f of trashedF) {
        await deleteServerFile(f.storedName, f.thumbName).catch(() => {});
        await deleteDoc(doc(db, 'users', uid, 'files', f.id));
      }
      for (const t of trashedT) {
        await deleteDoc(doc(db, 'users', uid, 'tasks', t.id));
      }
      showToast('Tempat sampah berhasil dikosongkan.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
    }
  };

  const handleSaveWeeklyNote = async (week: WeekSlice, note: string) => {
    if (!uid) return;
    const path = `users/${uid}/weeklyNotes/${week.weekKey}`;
    const existing = weeklyNotes[week.weekKey];
    try {
      if (existing) {
        await updateDoc(doc(db, 'users', uid, 'weeklyNotes', week.weekKey), {
          note: note.slice(0, LIMITS.WEEKLY_NOTE_MAX),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'users', uid, 'weeklyNotes', week.weekKey), {
          ownerId: uid,
          weekKey: week.weekKey,
          startDate: week.startDate,
          endDate: week.endDate,
          note: note.slice(0, LIMITS.WEEKLY_NOTE_MAX),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const handleSaveProfile = async (patch: {
    displayName: string;
    workspaceName: string;
    monthlyTarget: number;
    cycleStartDay: number;
    categories: string[];
  }) => {
    if (!uid) return;
    const path = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        displayName: patch.displayName,
        workspaceName: patch.workspaceName,
        monthlyTarget: patch.monthlyTarget,
        cycleStartDay: patch.cycleStartDay,
        categories: patch.categories,
        updatedAt: serverTimestamp(),
      });
      setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleSaveCycleStartDay = async (rawDay: number) => {
    if (!uid) return;
    const cycleStartDay = Math.max(LIMITS.CYCLE_START_MIN, Math.min(LIMITS.CYCLE_START_MAX, Math.round(rawDay)));
    const path = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        cycleStartDay,
        updatedAt: serverTimestamp(),
      });
      setProfile((prev) => (prev ? { ...prev, cycleStartDay } : prev));
      showToast(`Tanggal mulai siklus diperbarui ke tgl ${cycleStartDay}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const allNav = useMemo(
    () => [
      ...NAV_ITEMS,
      { key: 'account' as TabKey, label: 'Akun', mobileLabel: 'Akun', icon: User03Icon },
    ],
    []
  );

  const activeTasks = useMemo(() => tasks.filter((t) => !t.deletedAt), [tasks]);
  const trashedTasks = useMemo(() => tasks.filter((t) => Boolean(t.deletedAt)), [tasks]);
  const activeFiles = useMemo(() => files.filter((f) => !f.deletedAt), [files]);
  const trashedFiles = useMemo(() => files.filter((f) => Boolean(f.deletedAt)), [files]);

  const quickResults = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    const pages = allNav.filter((n) => !q || n.label.toLowerCase().includes(q));
    const matchedTasks = q
      ? activeTasks.filter((t) => t.title.toLowerCase().includes(q)).slice(0, 5)
      : [];
    const matchedFiles = q
      ? activeFiles.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 5)
      : [];
    return { pages, matchedTasks, matchedFiles };
  }, [quickQuery, activeTasks, activeFiles, allNav]);

  if (!authReady) {
    return <WorkspaceBootSkeleton />;
  }

  if (!user) {
    return (
      <AuthView
        onSignIn={handleSignIn}
        signingIn={signingIn}
        authError={authError}
        darkMode={darkMode}
        onToggleTheme={() => updateAppearance({ themeMode: darkMode ? 'light' : 'dark' })}
      />
    );
  }

  const effectiveProfile: UserProfile = profile || {
    ownerId: user.uid,
    displayName: user.displayName || user.email?.split('@')[0] || 'Desainer',
    workspaceName: '.dhims Studio',
    monthlyTarget: 40,
    cycleStartDay: 1,
    categories: DEFAULT_CATEGORIES,
    createdAt: null,
    updatedAt: null,
  };

  const activeNavLabel = allNav.find((n) => n.key === activeTab)?.label || 'Dashboard';
  const activeCoreIndex = NAV_ITEMS.findIndex((n) => n.key === activeTab);
  const hasActiveCoreTab = activeCoreIndex >= 0;
  const thumbTranslateClasses = [
    'translate-x-0',
    'translate-x-full',
    'translate-x-[200%]',
    'translate-x-[300%]',
  ];
  const activeThumbClass = thumbTranslateClasses[activeCoreIndex] || 'translate-x-0';

  return (
    <div className="min-h-screen bg-[#F6F7F9] dark:bg-[#0C0F13] text-[#11151B] dark:text-[#EDF0F4]">
      <div className="w-full max-w-[1520px] mx-auto min-h-screen flex 2xl:border-x 2xl:border-[#E8ECF2] dark:2xl:border-[#1E242E]">
      {/* T-Desk Inspired Studio Sidebar */}
      <aside className="hidden md:flex md:flex-col w-60 shrink-0 border-r border-[#E8ECF2] dark:border-[#1E242E] bg-[#F6F7F9] dark:bg-[#101318] sticky top-0 self-start h-screen px-3.5 py-4">
        <div className="px-2 mb-4 flex items-center justify-between">
          <span className="font-display text-xl font-extrabold tracking-tight whitespace-nowrap shrink-0">
            .dhims
          </span>
          <button
            type="button"
            onClick={() => {
              setShowQuickJump(true);
              setQuickQuery('');
            }}
            aria-label="Cari cepat"
            title="Cari cepat (Ctrl+K)"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6E7785] dark:text-[#8D97A7] hover:bg-white dark:hover:bg-[#1A2029] transition-colors cursor-pointer"
          >
            <HugeiconsIcon icon={Search01Icon} size={17} strokeWidth={1.85} />
          </button>
        </div>

        {/* Profile / Workspace card switcher */}
        <button
          type="button"
          onClick={() => setActiveTab('account')}
          className="mb-5 w-full px-2.5 py-2 rounded-xl bg-white dark:bg-[#171C24] border border-[#E5E8EE] dark:border-[#242C38] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-center justify-between gap-2.5 hover:border-[#CFD5DF] dark:hover:border-[#364152] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={effectiveProfile.displayName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-lg object-cover shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-lg btn-accent flex items-center justify-center text-xs font-bold shrink-0">
                {effectiveProfile.displayName.charAt(0).toUpperCase()}
              </div>
            )}
            <span className="text-xs font-semibold truncate">{effectiveProfile.displayName}</span>
          </div>
          <HugeiconsIcon icon={ArrowUpDownIcon} size={14} strokeWidth={1.9} className="text-[#8892A0] shrink-0" />
        </button>

        <nav className="space-y-1">
          {NAV_ITEMS.map(({ key, label, icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#1A2029] text-[#11151B] dark:text-[#EDF0F4] border border-[#E5E8EE] dark:border-[#283140] shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
                    : 'text-[#5B6472] dark:text-[#9AA3B2] border border-transparent hover:text-[#11151B] dark:hover:text-[#EDF0F4] hover:bg-white/60 dark:hover:bg-[#171C24]/60'
                }`}
              >
                <HugeiconsIcon
                  icon={icon}
                  size={17}
                  strokeWidth={active ? 2 : 1.75}
                  className={`shrink-0 ${active ? 'text-accent' : ''}`}
                />
                {label}
              </button>
            );
          })}
        </nav>

        {/* Period-Synced Weekly Shortcuts & Available Date Folders */}
        <div className="mt-6 pt-4 border-t border-[#E5E8EE] dark:border-[#1E242E] flex-1 overflow-y-auto no-scrollbar space-y-5">
          {/* Weekly Report Shortcuts */}
          <div>
            <div className="px-2 mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E7785] dark:text-[#8D97A7]">
                Mingguan
              </span>
              <button
                type="button"
                onClick={() => setShowPeriodModal(true)}
                title="Atur tanggal periode"
                aria-label="Atur tanggal periode"
                className="w-6 h-6 inline-flex items-center justify-center rounded-md text-[#6E7785] dark:text-[#8D97A7] hover:text-accent hover:bg-white dark:hover:bg-[#1A2029] transition-colors cursor-pointer"
              >
                <HugeiconsIcon icon={Calendar03Icon} size={13} strokeWidth={1.9} />
              </button>
            </div>
            <p className="px-2 mb-2 text-[10.5px] text-[#8892A0] dark:text-[#7A8596] truncate tabular-nums">
              {cycle.label}
            </p>
            <div className="space-y-0.5">
              {sidebarWeeks.map((w) => {
                const countTotal = w.fileCount + w.taskCount;
                return (
                  <button
                    key={w.weekKey}
                    type="button"
                    onClick={() => {
                      setPendingWeekKey(w.weekKey);
                      setActiveTab('shares');
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-[#4B5563] dark:text-[#A9B3C2] hover:text-[#11151B] dark:hover:text-[#EDF0F4] hover:bg-white/70 dark:hover:bg-[#171C24] rounded-lg transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          w.isCurrent ? 'bg-accent-solid' : 'bg-[#CBD2DC] dark:bg-[#3A4454]'
                        }`}
                      />
                      <span className="truncate font-medium">{w.label}</span>
                    </span>
                    <span className="text-[10.5px] text-[#8892A0] dark:text-[#6E7785] tabular-nums shrink-0">
                      {countTotal > 0 ? countTotal : `${w.days}h`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Available Date Folders in Active Period */}
          <div>
            <div className="px-2 mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E7785] dark:text-[#8D97A7]">
                Folder Periode
              </span>
              {sidebarDateFolders.length > 0 && (
                <span className="text-[10px] text-[#8892A0] dark:text-[#6E7785] tabular-nums">
                  {sidebarDateFolders.length}
                </span>
              )}
            </div>
            {sidebarDateFolders.length === 0 ? (
              <p className="px-2 text-[11px] text-[#8892A0] dark:text-[#6E7785] leading-relaxed">
                Belum ada folder berkas pada periode ini.
              </p>
            ) : (
              <div className="space-y-0.5">
                {sidebarDateFolders.map((folder) => (
                  <button
                    key={folder.date}
                    type="button"
                    onClick={() => {
                      setPendingFileDate(folder.date);
                      setActiveTab('files');
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-[#5B6472] dark:text-[#9AA3B2] hover:text-[#11151B] dark:hover:text-[#EDF0F4] hover:bg-white/70 dark:hover:bg-[#171C24] rounded-lg transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <HugeiconsIcon icon={Folder01Icon} size={14} strokeWidth={1.75} className="shrink-0 text-[#8892A0]" />
                      <span className="truncate tabular-nums">{formatDayMonth(folder.date)}</span>
                    </span>
                    <span className="text-[10.5px] text-[#8892A0] dark:text-[#6E7785] tabular-nums shrink-0">
                      {folder.count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-[#E5E8EE] dark:border-[#1E242E] space-y-1">
          <PWAInstallButton variant="sidebar" onToast={showToast} />
          <button
            type="button"
            onClick={() => setActiveTab('account')}
            className={`w-full flex items-center gap-3 px-3 py-2 text-xs font-medium rounded-xl transition-colors cursor-pointer ${
              activeTab === 'account'
                ? 'bg-white dark:bg-[#1A2029] text-[#11151B] dark:text-[#EDF0F4] border border-[#E5E8EE] dark:border-[#283140]'
                : 'text-[#5B6472] dark:text-[#9AA3B2] border border-transparent hover:text-[#11151B] dark:hover:text-[#EDF0F4]'
            }`}
          >
            <HugeiconsIcon icon={User03Icon} size={15} strokeWidth={1.8} className="shrink-0" />
            Akun & Pengaturan
          </button>
        </div>
      </aside>

      {/* Main Workspace Surface */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-3.5 sm:px-4 md:px-8 border-b border-[#E8ECF2] dark:border-[#1E242E] bg-white/95 dark:bg-[#101318]/95 backdrop-blur-md flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <span className="md:hidden font-display text-lg font-extrabold tracking-tight whitespace-nowrap shrink-0">
              .dhims
            </span>
            <span className="md:hidden text-[#CBD2DC] dark:text-[#3A4352]">/</span>
            <span className="text-xs md:text-sm font-medium text-[#4B5563] dark:text-[#C5CDD8] truncate">
              <span className="hidden md:inline text-[#6E7785] dark:text-[#8D97A7]">
                {effectiveProfile.workspaceName} /{' '}
              </span>
              {activeNavLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                setShowQuickJump(true);
                setQuickQuery('');
              }}
              aria-label="Cari cepat"
              className="md:hidden w-9 h-9 inline-flex items-center justify-center rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] text-[#4B5563] dark:text-[#C5CDD8] cursor-pointer"
            >
              <HugeiconsIcon icon={Search01Icon} size={17} strokeWidth={1.85} />
            </button>

            <button
              type="button"
              onClick={() => setShowAppearanceMenu((v) => !v)}
              aria-label="Pilih tampilan"
              className="h-9 w-9 sm:w-auto sm:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] transition-colors whitespace-nowrap cursor-pointer"
            >
              <HugeiconsIcon icon={PreferenceHorizontalIcon} size={16} strokeWidth={1.85} />
              <span className="hidden sm:inline">Tampilan</span>
            </button>

            <button
              type="button"
              onClick={() => updateAppearance({ themeMode: darkMode ? 'light' : 'dark' })}
              aria-label="Ubah tema"
              className="w-9 h-9 inline-flex items-center justify-center rounded-xl border border-[#E5E8EE] dark:border-[#262E3A] bg-white dark:bg-[#14181E] hover:bg-[#F3F5F8] dark:hover:bg-[#1C212A] transition-colors cursor-pointer"
            >
              <HugeiconsIcon icon={darkMode ? Sun03Icon : Moon02Icon} size={17} strokeWidth={1.85} />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowQuickActions(false);
                setActiveTab('account');
              }}
              aria-label="Akun & Pengaturan"
              className={`md:hidden w-9 h-9 rounded-full overflow-hidden inline-flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                activeTab === 'account'
                  ? 'ring-2 ring-accent-solid ring-offset-2 ring-offset-white dark:ring-offset-[#101318]'
                  : 'border border-[#E5E8EE] dark:border-[#262E3A]'
              }`}
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={effectiveProfile.displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="w-full h-full btn-accent flex items-center justify-center text-xs font-bold">
                  {effectiveProfile.displayName.charAt(0).toUpperCase()}
                </span>
              )}
            </button>

            {showAppearanceMenu && (
              <div className="absolute right-0 top-11 w-[min(16rem,calc(100vw-1.75rem))] bg-white dark:bg-[#14181E] border border-[#E5E8EE] dark:border-[#28303D] rounded-2xl p-4 shadow-[0_14px_34px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.5)] z-40 space-y-4">
                <div>
                  <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7] mb-1.5">
                    Mode tema
                  </p>
                  <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#ECEFF3] dark:bg-[#1C212A] rounded-xl">
                    {(
                      [
                        { key: 'light', label: 'Terang' },
                        { key: 'dark', label: 'Gelap' },
                        { key: 'system', label: 'Oto' },
                      ] as Array<{ key: ThemeMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => updateAppearance({ themeMode: m.key })}
                        className={`py-1.5 text-[11px] font-medium rounded-lg cursor-pointer ${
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
                  <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7] mb-1.5">
                    Aksen warna
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {ACCENT_OPTIONS.map((opt) => {
                      const active = appearance.accent === opt.key;
                      const swatch = darkMode ? opt.swatchDark : opt.swatchLight;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          title={opt.label}
                          onClick={() => updateAppearance({ accent: opt.key })}
                          className={`flex flex-col items-center gap-1 py-1.5 rounded-xl border cursor-pointer ${
                            active
                              ? 'border-accent-solid bg-accent-soft'
                              : 'border-[#E5E8EE] dark:border-[#232A34]'
                          }`}
                        >
                          <span className="w-4 h-4 rounded-full" style={{ backgroundColor: swatch }} />
                          <span className="text-[10px]">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7] mb-1.5">
                    Kepadatan
                  </p>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#ECEFF3] dark:bg-[#1C212A] rounded-xl">
                    {(
                      [
                        { key: 'comfortable', label: 'Nyaman' },
                        { key: 'compact', label: 'Ringkas' },
                      ] as Array<{ key: DensityMode; label: string }>
                    ).map((d) => (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() => updateAppearance({ density: d.key })}
                        className={`py-1.5 text-[11px] font-medium rounded-lg cursor-pointer ${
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

                <div className="pt-3 border-t border-[#EBEEF2] dark:border-[#232A34]">
                  <PWAInstallButton variant="menu" onToast={showToast} />
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 w-full px-3.5 sm:px-4 md:px-8 py-4 md:py-6 pb-32 md:pb-10">
          <div key={activeTab} className="animate-tab-enter">
          {activeTab === 'summary' && (
            <SummaryTab
              loading={profileLoading || tasksLoading || filesLoading}
              workspaceName={effectiveProfile.workspaceName}
              displayName={effectiveProfile.displayName}
              selectedDate={selectedDate}
              onChangeDate={setSelectedDate}
              onNavigateTab={setActiveTab}
              onOpenQuickJump={() => {
                setShowQuickJump(true);
                setQuickQuery('');
              }}
              onCycleStatus={handleCycleStatus}
              cycle={cycle}
              cycleStartDay={effectiveProfile.cycleStartDay}
              isCustomPeriod={Boolean(customPeriod)}
              onOpenPeriodModal={() => setShowPeriodModal(true)}
              onShiftCycle={handleShiftCycle}
              monthlyTarget={effectiveProfile.monthlyTarget}
              categories={effectiveProfile.categories}
              tasks={activeTasks}
              files={activeFiles}
              darkMode={darkMode}
              accent={appearance.accent}
              density={appearance.density}
              onToast={showToast}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksTab
              loading={profileLoading || tasksLoading}
              selectedDate={selectedDate}
              onChangeDate={setSelectedDate}
              tasks={activeTasks}
              files={activeFiles}
              categories={effectiveProfile.categories}
              density={appearance.density}
              onCreateTask={handleCreateTask}
              onUpdateTask={handleUpdateTask}
              onCycleStatus={handleCycleStatus}
              onDeleteTask={handleDeleteTask}
            />
          )}

          {activeTab === 'files' && (
            <FilesTab
              loading={profileLoading || filesLoading || foldersLoading}
              signingKeys={signingKeys}
              selectedDate={selectedDate}
              initialCategoryFilter={pendingFileCategory}
              onConsumeCategoryFilter={() => setPendingFileCategory(undefined)}
              initialOpenDate={pendingFileDate}
              onConsumeInitialOpenDate={() => setPendingFileDate(null)}
              files={activeFiles}
              folders={folders}
              tasks={activeTasks}
              categories={effectiveProfile.categories}
              signedUrls={signedUrls}
              uploadQueue={uploadQueue}
              onUploadFiles={handleUploadFiles}
              onUpdateFile={handleUpdateFile}
              onMoveFileToFolder={handleMoveFileToFolder}
              onCreateSubfolder={handleCreateSubfolder}
              onRenameSubfolder={handleRenameSubfolder}
              onDeleteSubfolder={handleDeleteSubfolder}
              onDeleteFile={handleDeleteFile}
              onClearFinishedQueue={() =>
                setUploadQueue((prev) =>
                  prev.filter(
                    (q) => q.status === 'converting' || q.status === 'uploading' || q.status === 'queued',
                  ),
                )
              }
              onToast={showToast}
            />
          )}

          {activeTab === 'shares' && (
            <SharesTab
              loading={profileLoading || tasksLoading || filesLoading || notesLoading}
              signingKeys={signingKeys}
              workspaceName={effectiveProfile.workspaceName}
              cycle={cycle}
              cycleStartDay={effectiveProfile.cycleStartDay}
              isCustomPeriod={Boolean(customPeriod)}
              onOpenPeriodModal={() => setShowPeriodModal(true)}
              onShiftCycle={handleShiftCycle}
              initialWeekKey={pendingWeekKey}
              onConsumeInitialWeek={() => setPendingWeekKey(null)}
              tasks={activeTasks}
              files={activeFiles}
              weeklyNotes={weeklyNotes}
              signedUrls={signedUrls}
              accent={appearance.accent}
              darkMode={darkMode}
              onSaveWeeklyNote={handleSaveWeeklyNote}
              onEnsureSignedUrls={ensureSignedUrls}
              onToast={showToast}
            />
          )}

          {activeTab === 'account' && (
            <AccountTab
              user={user}
              profile={effectiveProfile}
              appearance={appearance}
              darkMode={darkMode}
              onUpdateAppearance={updateAppearance}
              onSaveProfile={handleSaveProfile}
              onSignOut={handleSignOut}
              onToast={showToast}
              files={activeFiles}
              allFiles={files}
              trashedFiles={trashedFiles}
              folders={folders}
              tasks={activeTasks}
              allTasks={tasks}
              trashedTasks={trashedTasks}
              weeklyNotes={Object.values(weeklyNotes)}
              onRestoreFile={handleRestoreFile}
              onRestoreTask={handleRestoreTask}
              onPermanentDeleteFile={handlePermanentDeleteFile}
              onPermanentDeleteTask={handlePermanentDeleteTask}
              onEmptyTrash={handleEmptyTrash}
              onSeedSignedUrl={(storedName, url) =>
                setSignedUrls((prev) => ({ ...prev, [storedName]: url }))
              }
              onProfileCategoriesMerged={(categories) =>
                setProfile((prev) => (prev ? { ...prev, categories } : prev))
              }
            />
          )}
          </div>
        </main>
      </div>
      </div>

      {/* Mobile Quick Actions Backdrop */}
      {showQuickActions && (
        <div
          aria-hidden="true"
          onClick={() => setShowQuickActions(false)}
          className="md:hidden fixed inset-0 z-20 bg-black/15 dark:bg-black/40 backdrop-blur-[2px] animate-fade-in"
        />
      )}

      {/* Mobile Floating Pill Bottom Navigation + Detached Primary Action Button */}
      <nav
        aria-label="Navigasi utama"
        className="md:hidden fixed inset-x-0 bottom-0 z-30 pointer-events-none flex justify-center px-3.5 pb-[max(0.85rem,env(safe-area-inset-bottom))]"
      >
        <div className="relative w-full max-w-[420px] flex items-center gap-2.5">
          {/* Quick Actions Floating Sheet */}
          {showQuickActions && (
            <div
              role="menu"
              aria-label="Aksi cepat"
              className="pointer-events-auto absolute right-0 bottom-[calc(100%+12px)] w-56 p-1.5 rounded-2xl bg-white/95 dark:bg-[#1A1F27]/95 backdrop-blur-xl border border-[#E8ECF2] dark:border-[#2A323F] nav-pill-shell animate-pop-in space-y-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowQuickActions(false);
                  setActiveTab('files');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-medium text-[#11151B] dark:text-[#EDF0F4] hover:bg-[#F3F5F8] dark:hover:bg-[#242B36] active:scale-[0.98] transition-all cursor-pointer"
              >
                <span className="w-8 h-8 rounded-xl bg-accent-soft text-accent inline-flex items-center justify-center shrink-0">
                  <HugeiconsIcon icon={CloudUploadIcon} size={18} strokeWidth={1.9} />
                </span>
                <span className="min-w-0">
                  <span className="block leading-tight">Unggah Berkas</span>
                  <span className="block text-[11px] font-normal text-[#6E7785] dark:text-[#8D97A7]">
                    Otomatis WebP & folder
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowQuickActions(false);
                  setActiveTab('tasks');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-sm font-medium text-[#11151B] dark:text-[#EDF0F4] hover:bg-[#F3F5F8] dark:hover:bg-[#242B36] active:scale-[0.98] transition-all cursor-pointer"
              >
                <span className="w-8 h-8 rounded-xl bg-[#F1F3F6] dark:bg-[#242B36] text-[#3B4453] dark:text-[#DCE2EA] inline-flex items-center justify-center shrink-0">
                  <HugeiconsIcon icon={TaskAdd01Icon} size={18} strokeWidth={1.9} />
                </span>
                <span className="min-w-0">
                  <span className="block leading-tight">Tambah Tugas</span>
                  <span className="block text-[11px] font-normal text-[#6E7785] dark:text-[#8D97A7]">
                    Catat pekerjaan baru
                  </span>
                </span>
              </button>

              <div className="my-1 border-t border-[#EBEEF3] dark:border-[#252C38]" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowQuickActions(false);
                  setActiveTab('account');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left text-xs font-medium text-[#4B5563] dark:text-[#C5CDD8] hover:bg-[#F3F5F8] dark:hover:bg-[#242B36] active:scale-[0.98] transition-all cursor-pointer"
              >
                <span className="w-7 h-7 rounded-lg bg-[#F1F3F6] dark:bg-[#242B36] inline-flex items-center justify-center shrink-0">
                  <HugeiconsIcon icon={User03Icon} size={15} strokeWidth={1.85} />
                </span>
                <span>Akun & Pengaturan</span>
              </button>
            </div>
          )}

          {/* Left Main Floating Capsule (4 Core Tabs with Hugeicons) */}
          <div className="pointer-events-auto relative flex-1 min-w-0 p-1.5 rounded-full bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-md nav-pill-shell">
            {/* Single flat GPU-accelerated sliding active pill */}
            <div aria-hidden="true" className="absolute inset-1.5 pointer-events-none">
              <div
                className={`h-full w-1/4 rounded-full nav-pill-thumb will-change-transform transform-gpu ${activeThumbClass} ${
                  hasActiveCoreTab ? 'opacity-100 scale-100' : 'opacity-0 scale-95'
                }`}
              />
            </div>

            <div className="relative z-10 grid grid-cols-4 items-center">
              {NAV_ITEMS.map(({ key, mobileLabel, icon }) => {
                const active = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setShowQuickActions(false);
                      if (key === activeTab) {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        return;
                      }
                      setActiveTab(key);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`relative flex flex-col items-center justify-center gap-1 h-[52px] px-1 rounded-full text-[10px] leading-none whitespace-nowrap cursor-pointer select-none transition-[color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.95] focus-visible:outline-offset-[-2px] ${
                      active
                        ? 'text-white dark:text-[#11151B] font-semibold'
                        : 'text-[#5A6472] dark:text-[#98A2B3] font-medium hover:text-[#171B22] dark:hover:text-[#EDF0F4]'
                    }`}
                  >
                    <HugeiconsIcon
                      icon={icon}
                      size={19}
                      strokeWidth={active ? 2 : 1.7}
                      className="will-change-transform transform-gpu transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    />
                    <span className="tracking-[0.01em]">{mobileLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Detached Flat Circular Quick Action Button */}
          <button
            type="button"
            aria-label={showQuickActions ? 'Tutup aksi cepat' : 'Buka aksi cepat'}
            aria-expanded={showQuickActions}
            onClick={() => setShowQuickActions((v) => !v)}
            className="pointer-events-auto shrink-0 w-[64px] h-[64px] rounded-full nav-fab-circle inline-flex items-center justify-center cursor-pointer select-none active:scale-[0.94] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            <HugeiconsIcon
              icon={PlusSignIcon}
              size={22}
              strokeWidth={2}
              className={`will-change-transform transform-gpu transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                showQuickActions ? 'rotate-45' : 'rotate-0'
              }`}
            />
          </button>
        </div>
      </nav>

      {/* Quick Jump Modal (Ctrl/Cmd + K) */}
      {showQuickJump && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-4 sm:pt-20 p-3.5 sm:p-4 bg-black/50"
          onClick={() => setShowQuickJump(false)}
        >
          <div
            className="w-full max-w-lg surface-card overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#EBEEF2] dark:border-[#232A34]">
              <HugeiconsIcon icon={Search01Icon} size={17} strokeWidth={1.85} className="text-[#6E7785] shrink-0" />
              <input
                type="text"
                autoFocus
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Pindah halaman, cari tugas, atau cari berkas..."
                className="flex-1 bg-transparent text-sm outline-none"
              />
              <button
                type="button"
                onClick={() => setShowQuickJump(false)}
                aria-label="Tutup pencarian"
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] cursor-pointer"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.9} />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-2">
              <div>
                <p className="px-2.5 py-1 text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">
                  Navigasi
                </p>
                {quickResults.pages.map(({ key, label, icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setActiveTab(key);
                      setShowQuickJump(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] text-left cursor-pointer"
                  >
                    <HugeiconsIcon icon={icon} size={16} strokeWidth={1.85} className="text-accent shrink-0" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              {quickResults.matchedTasks.length > 0 && (
                <div>
                  <p className="px-2.5 py-1 text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">
                    Tugas
                  </p>
                  {quickResults.matchedTasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSelectedDate(t.date);
                        setActiveTab('tasks');
                        setShowQuickJump(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] text-left cursor-pointer"
                    >
                      <span className="truncate">{t.title}</span>
                      <span className="text-[11px] text-[#6E7785] font-mono shrink-0">{t.date}</span>
                    </button>
                  ))}
                </div>
              )}
              {quickResults.matchedFiles.length > 0 && (
                <div>
                  <p className="px-2.5 py-1 text-[11px] font-medium text-[#6E7785] dark:text-[#8D97A7]">
                    Berkas
                  </p>
                  {quickResults.matchedFiles.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedDate(f.date);
                        setActiveTab('files');
                        setShowQuickJump(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded-lg hover:bg-[#F1F3F6] dark:hover:bg-[#1C212A] text-left cursor-pointer"
                    >
                      <span className="truncate">{f.name}</span>
                      <span className="text-[11px] text-[#6E7785] font-mono shrink-0">{f.ext.toUpperCase()}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Period Configuration Modal */}
      <PeriodModal
        open={showPeriodModal}
        onClose={() => setShowPeriodModal(false)}
        selectedDate={selectedDate}
        cycleStartDay={effectiveProfile.cycleStartDay}
        customPeriod={customPeriod}
        onSaveCycleStartDay={handleSaveCycleStartDay}
        onApplyCustomPeriod={handleApplyCustomPeriod}
        onClearCustomPeriod={handleClearCustomPeriod}
      />

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-28 md:bottom-6 right-4 md:right-6 z-50 px-4 py-2.5 text-xs font-medium text-white bg-[#171B22] dark:bg-[#232A34] border border-white/10 rounded-xl shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [shareToken] = useState<string | null>(() => {
    try {
      const token = new URLSearchParams(window.location.search).get('share');
      return token && /^[A-Za-z0-9_-]{16,64}$/.test(token) ? token : null;
    } catch {
      return null;
    }
  });
  const [publicDark, setPublicDark] = useState<boolean>(() => {
    const mode = loadAppearance().themeMode;
    return resolveDarkMode(mode);
  });

  useEffect(() => {
    if (!shareToken) return;
    document.documentElement.classList.toggle('dark', publicDark);
  }, [shareToken, publicDark]);

  if (shareToken) {
    return (
      <ErrorBoundary>
        <OfflineIndicator />
        <PublicShareView
          token={shareToken}
          darkMode={publicDark}
          onToggleTheme={() => setPublicDark((d) => !d)}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <OfflineIndicator />
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
