export function SkeletonBox({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton rounded-lg ${className}`} />;
}

export function WorkspaceBootSkeleton() {
  return (
    <div
      role="status"
      aria-label="Memuat workspace"
      className="min-h-screen bg-[#F6F7F9] dark:bg-[#0C0F13]"
    >
      <div className="w-full max-w-[1520px] mx-auto min-h-screen flex 2xl:border-x 2xl:border-[#E8ECF2] dark:2xl:border-[#1E242E]">
        {/* Sidebar Skeleton */}
        <aside className="hidden md:flex md:flex-col w-60 shrink-0 border-r border-[#E8ECF2] dark:border-[#1E242E] bg-[#F6F7F9] dark:bg-[#101318] px-3.5 py-4 gap-4">
          <div className="px-2 flex items-center justify-between">
            <SkeletonBox className="h-6 w-20" />
            <SkeletonBox className="h-8 w-8 rounded-lg" />
          </div>
          <SkeletonBox className="h-11 w-full rounded-xl" />
          <div className="space-y-2 mt-1">
            <SkeletonBox className="h-10 w-full rounded-xl" />
            <SkeletonBox className="h-10 w-full rounded-xl" />
            <SkeletonBox className="h-10 w-full rounded-xl" />
            <SkeletonBox className="h-10 w-full rounded-xl" />
          </div>
          <div className="mt-4 pt-4 border-t border-[#E5E8EE] dark:border-[#1E242E] space-y-2">
            <SkeletonBox className="h-3 w-20 mx-2" />
            <SkeletonBox className="h-7 w-full rounded-lg" />
            <SkeletonBox className="h-7 w-full rounded-lg" />
            <SkeletonBox className="h-7 w-full rounded-lg" />
            <SkeletonBox className="h-7 w-full rounded-lg" />
          </div>
        </aside>

        {/* Main Shell Skeleton */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-14 px-4 md:px-8 border-b border-[#E8ECF2] dark:border-[#1E242E] bg-white dark:bg-[#101318] flex items-center justify-between">
            <SkeletonBox className="h-4 w-44" />
            <div className="flex items-center gap-2">
              <SkeletonBox className="h-9 w-24 rounded-xl hidden sm:block" />
              <SkeletonBox className="h-9 w-9 rounded-xl" />
            </div>
          </header>
          <main className="p-4 md:p-8">
            <SummarySkeleton />
          </main>
        </div>
      </div>
    </div>
  );
}

export function SummarySkeleton() {
  return (
    <div role="status" aria-label="Memuat ringkasan dashboard" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <SkeletonBox className="h-3.5 w-36" />
          <SkeletonBox className="h-8 w-64 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBox className="h-9 w-36 rounded-xl" />
          <SkeletonBox className="h-9 w-28 rounded-xl" />
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="surface-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <SkeletonBox className="h-3 w-20" />
              <SkeletonBox className="h-8 w-8 rounded-lg" />
            </div>
            <SkeletonBox className="h-8 w-16" />
            <SkeletonBox className="h-2.5 w-28" />
          </div>
        ))}
      </div>

      {/* Bento Content */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 surface-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <SkeletonBox className="h-5 w-40" />
            <SkeletonBox className="h-4 w-24" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2 p-3 rounded-xl border border-[#EBEEF2] dark:border-[#222934]">
                <SkeletonBox className="h-3 w-12" />
                <SkeletonBox className="h-5 w-8" />
                <SkeletonBox className="h-12 w-full rounded-lg" />
                <SkeletonBox className="h-12 w-full rounded-lg" />
              </div>
            ))}
          </div>
        </div>

        <div className="xl:col-span-5 surface-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <SkeletonBox className="h-5 w-36" />
            <SkeletonBox className="h-4 w-20" />
          </div>
          <SkeletonBox className="h-40 w-full rounded-xl" />
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: 28 }).map((_, i) => (
              <SkeletonBox key={i} className="h-7 rounded-md" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TasksSkeleton() {
  return (
    <div role="status" aria-label="Memuat daftar tugas" className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonBox className="h-7 w-48" />
          <SkeletonBox className="h-3.5 w-64 max-w-full" />
        </div>
        <div className="flex gap-2">
          <SkeletonBox className="h-9 w-28 rounded-xl" />
          <SkeletonBox className="h-9 w-28 rounded-xl" />
        </div>
      </div>

      {/* 7-day strip */}
      <div className="surface-card p-3 grid grid-cols-7 gap-2">
        {Array.from({ length: 7 }).map((_, i) => (
          <SkeletonBox key={i} className="h-14 rounded-xl" />
        ))}
      </div>

      {/* Quick add bar */}
      <div className="surface-card p-4 flex flex-col sm:flex-row gap-2.5">
        <SkeletonBox className="h-10 flex-1 rounded-xl" />
        <SkeletonBox className="h-10 w-32 rounded-xl" />
        <SkeletonBox className="h-10 w-28 rounded-xl" />
      </div>

      {/* Task rows */}
      <div className="surface-card divide-y divide-[#EBEEF2] dark:divide-[#222934]">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <SkeletonBox className="h-6 w-6 rounded-full shrink-0" />
              <div className="space-y-1.5 flex-1 max-w-md">
                <SkeletonBox className="h-4 w-3/4" />
                <SkeletonBox className="h-3 w-1/2" />
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <SkeletonBox className="h-6 w-16 rounded-md" />
              <SkeletonBox className="h-8 w-8 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FilesSkeleton() {
  return (
    <div role="status" aria-label="Memuat arsip berkas" className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-2">
          <SkeletonBox className="h-7 w-48" />
          <SkeletonBox className="h-3.5 w-72 max-w-full" />
        </div>
        <div className="flex gap-2">
          <SkeletonBox className="h-9 w-28 rounded-xl" />
          <SkeletonBox className="h-9 w-36 rounded-xl" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 surface-card p-5 space-y-3">
          <SkeletonBox className="h-4 w-32" />
          <SkeletonBox className="h-10 w-24" />
          <SkeletonBox className="h-2.5 w-full rounded-full" />
          <div className="grid grid-cols-3 gap-2 pt-2">
            <SkeletonBox className="h-12 rounded-xl" />
            <SkeletonBox className="h-12 rounded-xl" />
            <SkeletonBox className="h-12 rounded-xl" />
          </div>
        </div>
        <div className="lg:col-span-7 surface-card p-5 space-y-3">
          <SkeletonBox className="h-4 w-40" />
          <SkeletonBox className="h-28 w-full rounded-xl" />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="surface-card overflow-hidden">
            <SkeletonBox className="aspect-[16/10] w-full rounded-none" />
            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <SkeletonBox className="h-4 w-28" />
                <SkeletonBox className="h-5 w-12 rounded-md" />
              </div>
              <SkeletonBox className="h-3 w-40" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SharesSkeleton() {
  return (
    <div role="status" aria-label="Memuat laporan mingguan" className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-2">
          <SkeletonBox className="h-7 w-52" />
          <SkeletonBox className="h-3.5 w-72 max-w-full" />
        </div>
        <div className="flex gap-2">
          <SkeletonBox className="h-9 w-32 rounded-xl" />
          <SkeletonBox className="h-9 w-36 rounded-xl" />
        </div>
      </div>

      <div className="surface-card p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <SkeletonBox className="h-20 rounded-xl" />
        <SkeletonBox className="h-20 rounded-xl" />
        <SkeletonBox className="h-20 rounded-xl" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="surface-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <SkeletonBox className="h-5 w-28" />
              <SkeletonBox className="h-5 w-20 rounded-md" />
            </div>
            <SkeletonBox className="aspect-[16/9] w-full rounded-xl" />
            <div className="flex items-center justify-between pt-1">
              <SkeletonBox className="h-3.5 w-36" />
              <SkeletonBox className="h-8 w-24 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShareLinkCardSkeleton() {
  return (
    <div role="status" aria-label="Memuat status tautan klien" className="space-y-3 py-1">
      <div className="flex items-center justify-between gap-3">
        <SkeletonBox className="h-4 w-44" />
        <SkeletonBox className="h-5 w-24 rounded-md" />
      </div>
      <SkeletonBox className="h-10 w-full rounded-xl" />
      <div className="flex flex-wrap gap-2">
        <SkeletonBox className="h-8 w-24 rounded-lg" />
        <SkeletonBox className="h-8 w-24 rounded-lg" />
        <SkeletonBox className="h-8 w-28 rounded-lg" />
      </div>
    </div>
  );
}

export function PublicShareSkeleton() {
  return (
    <div
      role="status"
      aria-label="Memuat galeri laporan klien"
      className="min-h-screen bg-[#F6F7F9] dark:bg-[#0C0F13] text-[#11151B] dark:text-[#EDF0F4]"
    >
      <header className="h-14 border-b border-[#E8ECF2] dark:border-[#1E242E] bg-white dark:bg-[#101318]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <SkeletonBox className="h-5 w-16" />
            <SkeletonBox className="h-4 w-32" />
          </div>
          <div className="flex items-center gap-2">
            <SkeletonBox className="h-9 w-28 rounded-xl" />
            <SkeletonBox className="h-9 w-9 rounded-xl" />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="surface-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <SkeletonBox className="h-4 w-32" />
              <SkeletonBox className="h-8 w-72 max-w-full" />
              <SkeletonBox className="h-4 w-56" />
            </div>
            <SkeletonBox className="h-8 w-36 rounded-lg" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <SkeletonBox key={i} className="h-16 rounded-xl" />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            <div className="flex items-center justify-between">
              <SkeletonBox className="h-5 w-40" />
              <SkeletonBox className="h-9 w-40 rounded-xl" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="surface-card overflow-hidden">
                  <SkeletonBox className="aspect-[4/3] w-full rounded-none" />
                  <div className="p-3.5 space-y-2">
                    <SkeletonBox className="h-4 w-3/4" />
                    <SkeletonBox className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4 space-y-4">
            <div className="surface-card p-5 space-y-3">
              <SkeletonBox className="h-5 w-44" />
              <SkeletonBox className="h-10 w-full rounded-xl" />
              <SkeletonBox className="h-9 w-full rounded-xl" />
              <SkeletonBox className="h-24 w-full rounded-xl" />
              <SkeletonBox className="h-10 w-full rounded-xl" />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
